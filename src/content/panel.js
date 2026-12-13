import panelCss from "./panel.css";
import {
  api,
  getStorageLocal,
  isExtensionContextValid,
} from "../shared/browser.js";
import {
  EXPORT_FORMATS,
  buildExport,
  exportBaseName,
  formatInfo,
  hashContent,
  normalizeFormat,
} from "../shared/export.js";
import {
  deleteConflictBackup,
  deleteNote,
  loadConflictBackup,
  loadNote,
  noteKey,
  saveConflictBackup,
  saveNote,
} from "../shared/notes.js";
import {
  HIGHLIGHT_COLORS,
  HIGHLIGHT_LABELS,
  htmlToPlainText,
  noteToHtml,
  plainTextToHtml,
  sanitizeHtml,
} from "../shared/rich-text.js";
import {
  HEADER_HEIGHT,
  MARGIN,
  MIN_HEIGHT,
  MIN_WIDTH,
  SETTINGS_KEY,
  getSettings,
  normalizeSettings,
  updateSettings,
} from "../shared/storage.js";

const SVG_NS = "http://www.w3.org/2000/svg";

const ICON_PATHS = {
  minimize: ["M5 12h14"],
  save: ["M12 3v12", "m7 10 5 5 5-5", "M5 21h14"],
  copy: [
    "M9 9h11v11H9z",
    "M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1",
  ],
  clear: [
    "M3 6h18",
    "M8 6V4h8v2",
    "M19 6l-1 14H6L5 6",
    "M10 11v5",
    "M14 11v5",
  ],
  close: ["M6 6l12 12", "M18 6 6 18"],
  pencil: ["M12 20h9", "M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"],
};

export class NotesPanel {
  constructor() {
    this.host = null;
    this.shadow = null;
    this.settings = null;
    this.geom = null;
    this.videoId = null;
    this.videoTitle = "";
    this.videoUrl = "";
    this.visible = true;
    this.abort = new AbortController();
    this.drag = null;
    this.resizeState = null;
    this.opacityTimer = null;
    this.geometryTimer = null;

    this.note = null;
    this.dirty = false;
    this.lastSavedContent = "";
    this.lastSavedHtml = "";
    this.saveTimer = null;
    this.maxWaitTimer = null;
    this.writeChain = Promise.resolve();
    this.loadToken = 0;
    this.undoClear = null;
    this.undoTimer = null;
    this.conflict = null;
    this.conflictActive = false;
    this.conflictBackupHash = "";
    this.recovery = null;
    this.mountContainer = null;
    this.exportedHash = "";
    this.dialogEl = null;
    this.dialogResolver = null;
    this.dialogReturnFocus = null;
    this.savedRange = null;
    this.onStorageChanged = (changes, areaName) =>
      this.handleStorageChanged(changes, areaName);
  }

  async mount() {
    if (this.host) return this;

    this.settings = await getSettings();
    this.geom = {
      x: this.settings.x,
      y: this.settings.y,
      width: this.settings.width,
      height: this.settings.height,
    };

    this.build();
    this.applyAll();
    this.applySettings();
    this.attachEvents();
    try {
      api.storage?.onChanged?.addListener(this.onStorageChanged);
    } catch (error) {
      console.warn("[Lecture Notes] Could not watch note changes", error);
    }
    try {
      const manifest = api.runtime?.getManifest?.();
      const version = manifest?.version ?? "unknown";
      if (!window.__lectureNotesVersionLogged) {
        window.__lectureNotesVersionLogged = true;
        console.info(`[Lecture Notes] content script v${version} loaded`);
      }
    } catch {
      // Version logging is best-effort only.
    }
    return this;
  }

  build() {
    const host = document.createElement("lecture-notes-host");
    host.setAttribute("data-lecture-notes-panel", "");
    host.dataset.mode = this.settings.open ? "open" : "closed";
    this.host = host;

    const shadow = host.attachShadow({ mode: "open" });
    this.shadow = shadow;

    const style = document.createElement("style");
    style.textContent = panelCss;

    const panel = el("div", {
      class: "ytn-panel",
      role: "region",
      "aria-label": "Lecture notes",
    });
    panel.dataset.minimized = String(this.settings.minimized);
    this.panel = panel;

    const header = el("header", { class: "ytn-header" });
    this.header = header;

    const grip = el("span", { class: "ytn-grip", "aria-hidden": "true" });
    grip.textContent = "⋮⋮";

    const title = el("span", { class: "ytn-title", title: "Notes" });
    title.textContent = "Notes";
    this.titleEl = title;

    const actions = el("div", { class: "ytn-actions" });

    const minimize = makeButton("minimize", "Minimize notes panel", "minimize");
    minimize.addEventListener("click", () => this.toggleMinimize());

    const save = makeButton("save", "Download notes", "save");
    save.addEventListener("click", () => void this.save());

    const copy = makeButton("copy", "Copy notes", "copy");
    copy.addEventListener("click", () => void this.copy());

    const clear = makeButton("clear", "Clear notes", "clear");
    clear.addEventListener("click", () => void this.requestClear());

    const close = makeButton("close", "Close notes panel", "close");
    close.addEventListener("click", () => void this.requestClose());

    actions.append(minimize, save, copy, clear, close);
    header.append(grip, title, actions);

    const formatBar = el("div", { class: "ytn-format" });
    const formatLabel = el("span", {
      class: "ytn-format-label",
      "aria-hidden": "true",
    });
    formatLabel.textContent = "Highlight";
    formatBar.append(formatLabel);
    for (const [color, value] of Object.entries(HIGHLIGHT_COLORS)) {
      const swatch = el("button", {
        class: "ytn-swatch",
        type: "button",
        "data-color": color,
        title: `${HIGHLIGHT_LABELS[color]} highlight`,
        "aria-label": `${HIGHLIGHT_LABELS[color]} highlight`,
      });
      swatch.style.backgroundColor = value;
      swatch.addEventListener("pointerdown", (event) => event.preventDefault());
      swatch.addEventListener("click", () => this.applyHighlight(color));
      formatBar.append(swatch);
    }
    const clearSwatch = el("button", {
      class: "ytn-swatch ytn-swatch-clear",
      type: "button",
      "data-color": "none",
      title: "Remove highlight",
      "aria-label": "Remove highlight",
    });
    clearSwatch.textContent = "×";
    clearSwatch.addEventListener("pointerdown", (event) => event.preventDefault());
    clearSwatch.addEventListener("click", () => this.clearHighlight());
    formatBar.append(clearSwatch);
    this.formatBar = formatBar;

    const editor = el("div", { class: "ytn-editor" });
    const slot = document.createElement("slot");
    const placeholder = el("div", {
      class: "ytn-placeholder",
      "aria-hidden": "true",
    });
    placeholder.textContent = "Start typing your lecture notes…";
    this.placeholder = placeholder;
    editor.append(slot, placeholder);

    const conflict = el("div", { class: "ytn-conflict", hidden: true });
    const conflictText = el("span", { class: "ytn-conflict-text" });
    conflictText.textContent = "Another tab changed this note.";
    const reloadButton = document.createElement("button");
    reloadButton.type = "button";
    reloadButton.className = "ytn-mini-button";
    reloadButton.dataset.action = "reload";
    reloadButton.textContent = "Reload";
    reloadButton.addEventListener("click", () => this.reloadConflict());
    const keepButton = document.createElement("button");
    keepButton.type = "button";
    keepButton.className = "ytn-mini-button";
    keepButton.dataset.action = "keep";
    keepButton.textContent = "Keep mine";
    keepButton.addEventListener("click", () => this.keepConflict());
    conflict.append(conflictText, reloadButton, keepButton);
    this.conflictEl = conflict;

    const recovery = el("div", {
      class: "ytn-conflict ytn-recovery",
      hidden: true,
      role: "status",
    });
    const recoveryText = el("span", { class: "ytn-conflict-text" });
    recoveryText.textContent =
      "Unsaved local changes from another tab were preserved.";
    const restoreButton = document.createElement("button");
    restoreButton.type = "button";
    restoreButton.className = "ytn-mini-button";
    restoreButton.dataset.action = "restore";
    restoreButton.textContent = "Restore";
    restoreButton.addEventListener("click", () => void this.restoreRecovery());
    const discardButton = document.createElement("button");
    discardButton.type = "button";
    discardButton.className = "ytn-mini-button";
    discardButton.dataset.action = "discard";
    discardButton.textContent = "Discard";
    discardButton.addEventListener("click", () => void this.discardRecovery());
    recovery.append(recoveryText, restoreButton, discardButton);
    this.recoveryEl = recovery;

    const footer = el("div", { class: "ytn-footer" });
    const status = el("span", {
      class: "ytn-status",
      "aria-live": "polite",
    });
    status.textContent = "New draft";
    this.statusEl = status;

    const undo = document.createElement("button");
    undo.type = "button";
    undo.className = "ytn-undo";
    undo.textContent = "Undo";
    undo.title = "Undo clear";
    undo.hidden = true;
    undo.addEventListener("click", () => this.undoClearAction());
    this.undoEl = undo;

    const count = el("span", { class: "ytn-count" });
    this.countEl = count;

    const opacityLabel = el("label", {
      class: "ytn-opacity",
      title: "Panel opacity",
    });
    const opacity = document.createElement("input");
    opacity.type = "range";
    opacity.min = "50";
    opacity.max = "100";
    opacity.step = "1";
    opacity.value = String(Math.round(this.settings.opacity * 100));
    opacity.setAttribute("aria-label", "Panel opacity");
    this.opacityEl = opacity;
    opacityLabel.append(opacity);

    footer.append(status, undo, count, opacityLabel);

    const resize = el("div", {
      class: "ytn-resize",
      role: "separator",
      "aria-label": "Resize notes panel",
      title: "Drag to resize",
      tabindex: "0",
    });
    this.resizeEl = resize;

    panel.append(header, editor, recovery, conflict, footer, resize);

    const launcher = document.createElement("button");
    launcher.type = "button";
    launcher.className = "ytn-launcher";
    launcher.setAttribute("aria-label", "Open lecture notes");
    launcher.title = "Open lecture notes";
    launcher.append(svgIcon("pencil"));
    const launcherText = document.createElement("span");
    launcherText.textContent = "Notes";
    launcher.append(launcherText);
    this.launcher = launcher;
    launcher.addEventListener("click", () => this.open({ focus: true }));

    const dialogBackdrop = el("div", {
      class: "ytn-dialog-backdrop",
      hidden: true,
    });
    const dialog = el("div", {
      class: "ytn-dialog",
      role: "dialog",
      "aria-modal": "true",
      "aria-labelledby": "ytn-dialog-title",
    });
    const dialogTitle = el("h2", {
      class: "ytn-dialog-title",
      id: "ytn-dialog-title",
    });
    const dialogMessage = el("p", { class: "ytn-dialog-message" });
    const dialogBody = el("div", { class: "ytn-dialog-body" });
    const dialogActions = el("div", { class: "ytn-dialog-actions" });
    dialog.append(dialogTitle, dialogMessage, dialogBody, dialogActions);
    dialogBackdrop.append(dialog);
    dialogBackdrop.addEventListener("click", (event) => {
      if (event.target === dialogBackdrop) this.resolveDialog("cancel");
    });
    this.dialogEl = dialogBackdrop;
    this.dialogTitleEl = dialogTitle;
    this.dialogMessageEl = dialogMessage;
    this.dialogBodyEl = dialogBody;
    this.dialogActionsEl = dialogActions;

    shadow.append(style, panel, launcher, dialogBackdrop);

    panel.insertBefore(formatBar, editor);

    const notesEditor = document.createElement("div");
    notesEditor.className = "ytn-editor-input";
    notesEditor.setAttribute("contenteditable", "true");
    notesEditor.setAttribute("role", "textbox");
    notesEditor.setAttribute("aria-multiline", "true");
    notesEditor.setAttribute("aria-label", "Lecture notes");
    notesEditor.setAttribute("autocomplete", "off");
    notesEditor.setAttribute("autocapitalize", "off");
    notesEditor.setAttribute("spellcheck", "true");
    notesEditor.dir = "auto";
    applyEditorStyles(notesEditor, this.settings.fontSize);
    this.editor = notesEditor;
    host.appendChild(notesEditor);

    const container = document.body ?? document.documentElement;
    container.appendChild(host);
    this.mountContainer = container;
    this.updateFromInput();
  }

  attachEvents() {
    const { signal } = this.abort;

    this.editor.addEventListener("input", () => this.handleInput(), {
      signal,
    });
    this.editor.addEventListener("paste", (event) => this.handlePaste(event), {
      signal,
    });
    document.addEventListener(
      "selectionchange",
      () => this.rememberSelection(),
      { signal },
    );

    this.header.addEventListener("pointerdown", (event) => this.startDrag(event), {
      signal,
    });
    this.header.addEventListener("pointermove", (event) => this.moveDrag(event), {
      signal,
    });
    this.header.addEventListener("pointerup", (event) => this.endDrag(event), {
      signal,
    });
    this.header.addEventListener(
      "pointercancel",
      (event) => this.endDrag(event),
      { signal },
    );
    this.header.addEventListener("dblclick", (event) => {
      if (event.target.closest("button")) return;
      this.toggleMinimize();
    }, { signal });

    this.resizeEl.addEventListener(
      "pointerdown",
      (event) => this.startResize(event),
      { signal },
    );
    this.resizeEl.addEventListener(
      "pointermove",
      (event) => this.moveResize(event),
      { signal },
    );
    this.resizeEl.addEventListener(
      "pointerup",
      (event) => this.endResize(event),
      { signal },
    );
    this.resizeEl.addEventListener(
      "pointercancel",
      (event) => this.endResize(event),
      { signal },
    );

    this.opacityEl.addEventListener(
      "input",
      () => this.updateOpacity(),
      { signal },
    );

    this.panel.addEventListener(
      "pointerdown",
      (event) => {
        if (
          event.target === this.panel ||
          event.target.classList?.contains("ytn-editor") ||
          event.target.classList?.contains("ytn-placeholder")
        ) {
          this.focusEditor();
        }
      },
      { signal },
    );

    // Keep panel interactions away from YouTube's player/document handlers.
    // This matters especially in fullscreen, where the host lives inside
    // #movie_player and click events would otherwise bubble to the player.
    for (const type of [
      "pointerdown",
      "mousedown",
      "mouseup",
      "click",
      "dblclick",
      "auxclick",
      "contextmenu",
      "touchstart",
      "touchend",
      "paste",
      "cut",
      "copy",
    ]) {
      this.host.addEventListener(
        type,
        (event) => event.stopPropagation(),
        { signal },
      );
    }

    // Backup for the early window-capture firewall. If a browser ever misses
    // the window listener, key events still stop at the panel host before
    // reaching document bubble listeners.
    for (const type of ["keydown", "keyup", "keypress"]) {
      this.host.addEventListener(
        type,
        (event) => event.stopPropagation(),
        { signal },
      );
    }

    window.addEventListener("resize", () => this.scheduleGeometryClamp(), {
      signal,
    });
  }

  applyAll() {
    this.host.dataset.mode = this.settings.open ? "open" : "closed";
    this.panel.dataset.minimized = String(this.settings.minimized);
    this.opacityEl.value = String(Math.round(this.settings.opacity * 100));
    this.applyHostStyles();
    this.updateFromInput();
  }

  applySettings() {
    if (!this.settings) return;
    if (this.editor) {
      applyEditorStyles(this.editor, this.settings.fontSize);
    }
    const theme = this.settings.theme;
    if (theme === "light") {
      this.host.style.colorScheme = "light";
    } else if (theme === "dark") {
      this.host.style.colorScheme = "dark";
    } else {
      this.host.style.removeProperty("color-scheme");
    }
    this.applyHostStyles();
  }

  applyHostStyles() {
    if (!this.host) return;
    const base =
      "all: initial; position: fixed !important; z-index: 2147483000 !important; " +
      "display: block !important; pointer-events: none !important; box-sizing: border-box !important;";

    if (!this.visible) {
      this.host.style.cssText = `${base} display: none !important;`;
      return;
    }

    if (!this.settings.open) {
      this.host.style.cssText =
        `${base} left: auto !important; top: 50% !important; right: 0 !important; ` +
        "bottom: auto !important; width: auto !important; height: auto !important; " +
        "transform: translateY(-50%) !important;";
      this.host.style.setProperty("--ytn-alpha", String(this.settings.opacity));
      return;
    }

    const geometry = this.clampedGeometry();
    this.geom.x = geometry.x;
    this.geom.y = geometry.y;
    this.geom.width = geometry.width;
    if (!this.settings.minimized) {
      this.geom.height = geometry.height;
    }

    const height = this.settings.minimized ? HEADER_HEIGHT : geometry.height;
    this.host.style.cssText =
      `${base} left: ${Math.round(geometry.x)}px !important; ` +
      `top: ${Math.round(geometry.y)}px !important; right: auto !important; ` +
      `bottom: auto !important; width: ${Math.round(geometry.width)}px !important; ` +
      `height: ${Math.round(height)}px !important; transform: none !important;`;
    this.host.style.setProperty("--ytn-alpha", String(this.settings.opacity));
  }

  setMountContainer(container, { force = false } = {}) {
    if (!this.host) return false;
    const fallback = document.body ?? document.documentElement;
    const target =
      container &&
      container.isConnected &&
      container !== document.documentElement &&
      !(container instanceof HTMLVideoElement)
        ? container
        : fallback;
    if (!target) return false;
    const active = document.activeElement;
    const hadEditorFocus = Boolean(
      active && active !== this.host && this.host.contains(active),
    );
    this.mountContainer = target;
    if (force || this.host.parentNode !== target) {
      target.appendChild(this.host);
      this.applyHostStyles();
      if (hadEditorFocus) {
        requestAnimationFrame(() => this.focusEditor());
      }
    }
    return this.host.parentNode === target;
  }

  ensureMounted() {
    if (!this.host) return false;
    const fallback = document.body ?? document.documentElement;
    const target = this.mountContainer?.isConnected
      ? this.mountContainer
      : fallback;
    if (!target) return false;
    if (!this.host.isConnected || this.host.parentNode !== target) {
      target.appendChild(this.host);
      this.applyHostStyles();
      return true;
    }
    return false;
  }

  clampedGeometry() {
    const viewportWidth = Math.max(200, window.innerWidth);
    const viewportHeight = Math.max(200, window.innerHeight);
    const maxWidth = Math.max(160, viewportWidth - 2 * MARGIN);
    const maxHeight = Math.max(120, viewportHeight - 2 * MARGIN);
    const minWidth = Math.min(MIN_WIDTH, maxWidth);
    const minHeight = Math.min(MIN_HEIGHT, maxHeight);

    let width = clamp(Number(this.geom.width) || 380, minWidth, maxWidth);
    let height = clamp(Number(this.geom.height) || 440, minHeight, maxHeight);

    const defaultX = Math.max(MARGIN, viewportWidth - width - 24);
    const defaultY = Math.max(
      MARGIN,
      Math.min(88, viewportHeight - height - MARGIN),
    );

    let x =
      this.geom.x == null
        ? defaultX
        : clamp(this.geom.x, MARGIN, Math.max(MARGIN, viewportWidth - width - MARGIN));
    let y =
      this.geom.y == null
        ? defaultY
        : clamp(
            this.geom.y,
            MARGIN,
            Math.max(
              MARGIN,
              viewportHeight -
                (this.settings.minimized ? HEADER_HEIGHT : height) -
                MARGIN,
            ),
          );

    return { x, y, width, height };
  }

  startDrag(event) {
    if (event.button !== 0 || event.target.closest("button, input")) return;
    if (!this.settings.open) return;
    event.preventDefault();
    const rect = this.host.getBoundingClientRect();
    this.drag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      left: rect.left,
      top: rect.top,
      moved: false,
    };
    this.header.setPointerCapture(event.pointerId);
  }

  moveDrag(event) {
    if (!this.drag || this.drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - this.drag.startX;
    const dy = event.clientY - this.drag.startY;
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) this.drag.moved = true;

    const geometry = this.clampedGeometry();
    const width = geometry.width;
    const height = this.settings.minimized ? HEADER_HEIGHT : geometry.height;
    this.geom.x = clamp(
      this.drag.left + dx,
      MARGIN,
      Math.max(MARGIN, window.innerWidth - width - MARGIN),
    );
    this.geom.y = clamp(
      this.drag.top + dy,
      MARGIN,
      Math.max(MARGIN, window.innerHeight - height - MARGIN),
    );
    this.applyHostStyles();
  }

  endDrag(event) {
    if (!this.drag || this.drag.pointerId !== event.pointerId) return;
    const moved = this.drag.moved;
    this.drag = null;
    try {
      this.header.releasePointerCapture(event.pointerId);
    } catch {
      // The pointer may already have been released.
    }
    if (moved) {
      this.persist({ x: this.geom.x, y: this.geom.y });
    }
  }

  startResize(event) {
    if (event.button !== 0 || this.settings.minimized) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = this.host.getBoundingClientRect();
    this.resizeState = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      width: rect.width,
      height: rect.height,
      left: rect.left,
      top: rect.top,
    };
    this.resizeEl.setPointerCapture(event.pointerId);
  }

  moveResize(event) {
    if (!this.resizeState || this.resizeState.pointerId !== event.pointerId) {
      return;
    }
    const maxWidth = Math.max(160, window.innerWidth - this.resizeState.left - MARGIN);
    const maxHeight = Math.max(120, window.innerHeight - this.resizeState.top - MARGIN);
    this.geom.width = clamp(
      this.resizeState.width + (event.clientX - this.resizeState.startX),
      Math.min(MIN_WIDTH, maxWidth),
      maxWidth,
    );
    this.geom.height = clamp(
      this.resizeState.height + (event.clientY - this.resizeState.startY),
      Math.min(MIN_HEIGHT, maxHeight),
      maxHeight,
    );
    this.applyHostStyles();
  }

  endResize(event) {
    if (!this.resizeState || this.resizeState.pointerId !== event.pointerId) {
      return;
    }
    this.resizeState = null;
    try {
      this.resizeEl.releasePointerCapture(event.pointerId);
    } catch {
      // The pointer may already have been released.
    }
    this.persist({ width: this.geom.width, height: this.geom.height });
  }

  scheduleGeometryClamp() {
    clearTimeout(this.geometryTimer);
    this.geometryTimer = setTimeout(() => {
      if (!this.settings.open) return;
      const geometry = this.clampedGeometry();
      this.geom = {
        ...this.geom,
        x: geometry.x,
        y: geometry.y,
        width: geometry.width,
        height: geometry.height,
      };
      this.applyHostStyles();
      this.persist({
        x: geometry.x,
        y: geometry.y,
        width: geometry.width,
        height: geometry.height,
      });
    }, 160);
  }

  updateOpacity() {
    const opacity = clamp(Number(this.opacityEl.value) / 100, 0.5, 1);
    this.settings.opacity = opacity;
    this.host.style.setProperty("--ytn-alpha", String(opacity));
    clearTimeout(this.opacityTimer);
    this.opacityTimer = setTimeout(() => {
      this.persist({ opacity });
    }, 220);
  }

  editorSnapshot() {
    const html = sanitizeHtml(this.editor?.innerHTML ?? "");
    return { html, text: htmlToPlainText(html) };
  }

  updateFromInput() {
    if (!this.editor) return;
    const { text } = this.editorSnapshot();
    if (this.placeholder) this.placeholder.hidden = text.length > 0;
    const trimmed = text.trim();
    const words = trimmed ? trimmed.split(/\s+/).length : 0;
    if (this.countEl) {
      this.countEl.textContent = `${words} ${plural(words, "word")} · ${
        text.length
      } ${plural(text.length, "char")}`;
    }
  }

  setEditorHtml(html) {
    if (!this.editor) return;
    const safe = sanitizeHtml(html);
    const parsed = new DOMParser().parseFromString(safe, "text/html");
    const nodes = Array.from(parsed.body.childNodes, (node) =>
      document.importNode(node, true),
    );
    this.editor.replaceChildren(...nodes);
    this.savedRange = null;
    this.updateFromInput();
  }

  handlePaste(event) {
    const text = event.clipboardData?.getData("text/plain");
    if (text == null) return;
    event.preventDefault();
    this.insertPlainText(text);
  }

  insertPlainText(text) {
    const selection = window.getSelection();
    const range = selection?.rangeCount
      ? selection.getRangeAt(0)
      : this.savedRange;
    if (!selection || !range || !this.editor?.contains(range.commonAncestorContainer)) {
      return;
    }
    eventlessInsert(range, text);
    selection.removeAllRanges();
    selection.addRange(range);
    this.handleInput();
  }

  rememberSelection() {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      return;
    }
    const range = selection.getRangeAt(0);
    if (this.editor?.contains(range.commonAncestorContainer)) {
      this.savedRange = range.cloneRange();
    }
  }

  applyHighlight(color) {
    if (!HIGHLIGHT_COLORS[color]) return;
    const range = this.selectedEditorRange();
    if (!range) {
      this.setStatus("Select some text to highlight");
      return;
    }

    const fragment = range.extractContents();
    unwrapHighlights(fragment);
    const mark = document.createElement("mark");
    mark.dataset.ytnColor = color;
    mark.style.backgroundColor = HIGHLIGHT_COLORS[color];
    mark.style.color = "#111820";
    mark.append(fragment);
    range.insertNode(mark);
    unwrapAncestorMarks(mark, this.editor);

    const after = document.createRange();
    after.setStartAfter(mark);
    after.collapse(true);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(after);
    this.savedRange = null;
    this.handleInput();
    this.setStatus(`${HIGHLIGHT_LABELS[color]} highlight applied`);
    this.focusEditor();
  }

  clearHighlight() {
    const range = this.selectedEditorRange();
    if (!range) {
      this.setStatus("Select highlighted text first");
      return;
    }

    removeMarksInRange(this.editor, range);
    this.savedRange = null;
    this.handleInput();
    this.setStatus("Highlight removed");
    this.focusEditor();
  }

  selectedEditorRange() {
    const selection = window.getSelection();
    let range = null;
    if (selection?.rangeCount) {
      const candidate = selection.getRangeAt(0);
      if (
        !candidate.collapsed &&
        this.editor?.contains(candidate.commonAncestorContainer)
      ) {
        range = candidate;
      }
    }
    if (!range && this.savedRange && !this.savedRange.collapsed) {
      if (this.editor?.contains(this.savedRange.commonAncestorContainer)) {
        range = this.savedRange;
      }
    }
    return range;
  }

  setStatus(text) {
    if (this.statusEl) this.statusEl.textContent = text;
  }

  async setVideo({ id, title, url }) {
    if (!id) return;

    if (this.videoId === id) {
      this.videoTitle = title || this.videoTitle;
      this.videoUrl = url || this.videoUrl;
      if (this.note) {
        this.note.title = this.videoTitle;
        this.note.url = this.videoUrl;
      }
      this.updateTitle();
      return;
    }

    await this.flush();

    const token = ++this.loadToken;
    this.videoId = id;
    this.videoTitle = title || "";
    this.videoUrl = url || location.href;
    this.note = null;
    this.lastSavedContent = "";
    this.lastSavedHtml = "";
    this.exportedHash = "";
    this.dirty = false;
    this.conflictBackupHash = "";
    this.hideConflict();
    this.hideRecovery();
    this.hideUndo();
    this.updateTitle();
    this.setEditorHtml("");
    this.setStatus("Loading draft…");

    try {
      const note = await loadNote(id);
      if (token !== this.loadToken || this.videoId !== id) return;
      if (note) {
        const html = noteToHtml(note);
        this.note = note;
        this.exportedHash = note.lastExportedHash || "";
        this.setEditorHtml(html);
        this.lastSavedHtml = sanitizeHtml(html);
        this.lastSavedContent = htmlToPlainText(html);
        this.dirty = false;
        this.updateFromInput();
        this.setStatus(
          this.lastSavedContent.trim() ? "Draft restored" : "New draft",
        );
      } else {
        this.setStatus("New draft");
      }
    } catch (error) {
      if (isExtensionContextValid()) {
        console.warn("[Lecture Notes] Could not load the draft", error);
      }
      if (token === this.loadToken) {
        this.setStatus(
          isExtensionContextValid()
            ? "Could not load draft"
            : "Extension reloaded — refresh the page",
        );
      }
    }

    await this.loadRecovery(id, token);
  }

  async loadRecovery(id, token) {
    try {
      const backup = await loadConflictBackup(id);
      if (token !== this.loadToken || this.videoId !== id) return;
      if (!backup) return;
      const backupHtml = sanitizeHtml(noteToHtml(backup));
      if (
        !htmlToPlainText(backupHtml).trim() ||
        backupHtml === this.lastSavedHtml
      ) {
        await deleteConflictBackup(id);
        return;
      }
      this.recovery = backup;
      if (this.recoveryEl) this.recoveryEl.hidden = false;
      this.setStatus("Recovered local changes are available");
    } catch (error) {
      if (isExtensionContextValid()) {
        console.warn("[Lecture Notes] Could not load a conflict backup", error);
      } else if (this.videoId === id) {
        this.setStatus("Extension reloaded — refresh the page");
      }
    }
  }

  hideRecovery() {
    this.recovery = null;
    if (this.recoveryEl) this.recoveryEl.hidden = true;
  }

  async restoreRecovery() {
    const backup = this.recovery;
    if (!backup) return;
    const id = this.videoId;
    const html = sanitizeHtml(noteToHtml(backup));
    this.hideConflict();
    this.setEditorHtml(html);
    this.dirty = true;
    this.setStatus("Restoring recovered changes…");
    await this.flush();
    if (this.videoId !== id) return;
    if (this.lastSavedHtml === html) {
      try {
        await deleteConflictBackup(id);
      } catch (error) {
        console.warn(
          "[Lecture Notes] Could not remove the conflict backup",
          error,
        );
      }
      this.hideRecovery();
      this.setStatus("Recovered changes saved locally");
    } else {
      this.recovery = backup;
      if (this.recoveryEl) this.recoveryEl.hidden = false;
      this.setStatus("Could not save recovered changes — download a copy");
    }
  }

  async discardRecovery() {
    const id = this.videoId;
    this.hideRecovery();
    this.setStatus("Recovered changes discarded");
    try {
      await deleteConflictBackup(id);
    } catch (error) {
      console.warn(
        "[Lecture Notes] Could not remove the conflict backup",
        error,
      );
    }
  }

  updateTitle() {
    if (!this.titleEl) return;
    this.titleEl.title = this.videoTitle
      ? `Notes — ${this.videoTitle}`
      : "Notes";
  }

  handleInput() {
    this.dirty = true;
    this.hideUndo();
    this.updateFromInput();
    this.setStatus("Unsaved changes");
    this.scheduleSave();
  }

  scheduleSave() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      void this.flush();
    }, 500);
    if (!this.maxWaitTimer) {
      this.maxWaitTimer = setTimeout(() => {
        void this.flush();
      }, 2000);
    }
  }

  async flush() {
    clearTimeout(this.saveTimer);
    clearTimeout(this.maxWaitTimer);
    this.saveTimer = null;
    this.maxWaitTimer = null;

    const id = this.videoId;
    if (!id || !this.editor) return;
    if (this.conflictActive) {
      await this.backupLocalConflict(id);
      return;
    }
    const snapshot = this.editorSnapshot();
    const { html, text: content } = snapshot;

    if (!content.trim()) {
      if (!this.note && !this.lastSavedHtml) {
        this.dirty = false;
        this.setStatus("New draft");
        return;
      }
      this.writeChain = this.writeChain
        .then(async () => {
          if (!isExtensionContextValid()) {
            throw new Error("Extension context invalidated");
          }
          await deleteNote(id);
          if (this.videoId !== id) return;
          this.note = null;
          this.lastSavedContent = "";
          this.lastSavedHtml = "";
          if (this.editorSnapshot().text === "") {
            this.dirty = false;
            this.setStatus("Empty draft removed");
          }
        })
        .catch((error) => {
          console.warn("[Lecture Notes] Could not remove the empty draft", error);
          this.dirty = true;
          this.setStatus(
            isExtensionContextValid()
              ? "Could not save - download a copy"
              : "Extension reloaded - refresh the page",
          );
        });
      await this.writeChain;
      return;
    }

    if (html === this.lastSavedHtml && this.note) {
      this.dirty = false;
      this.setStatus("Saved locally");
      return;
    }

    const now = Date.now();
    const note = {
      videoId: id,
      title: this.videoTitle || this.note?.title || "",
      channel: this.note?.channel || "",
      url: this.videoUrl || this.note?.url || location.href,
      content,
      html,
      createdAt: this.note?.createdAt ?? now,
      updatedAt: now,
      lastExportedAt: this.note?.lastExportedAt ?? null,
      lastExportedHash: this.note?.lastExportedHash ?? null,
    };

    this.setStatus("Saving…");
    this.writeChain = this.writeChain
      .then(async () => {
        if (!isExtensionContextValid()) {
          throw new Error("Extension context invalidated");
        }
        await saveNote(note);
        if (this.conflictBackupHash || this.recovery) {
          try {
            await deleteConflictBackup(id);
          } catch (error) {
            console.warn(
              "[Lecture Notes] Could not remove the conflict backup",
              error,
            );
          }
          this.conflictBackupHash = "";
          if (this.videoId === id) this.hideRecovery();
        }
        if (this.videoId !== id) return;
        this.note = note;
        this.lastSavedContent = content;
        this.lastSavedHtml = html;
        if (this.editorSnapshot().html === html) {
          this.dirty = false;
          this.setStatus("Saved locally");
        }
      })
      .catch((error) => {
        console.warn("[Lecture Notes] Could not save the draft", error);
        this.dirty = true;
        this.setStatus(
          isExtensionContextValid()
            ? "Could not save — download a copy"
            : "Extension reloaded — refresh the page",
        );
      });

    await this.writeChain;
  }

  async backupLocalConflict(id) {
    const snapshot = this.editorSnapshot();
    if (
      !snapshot.text.trim() ||
      snapshot.html === this.lastSavedHtml ||
      snapshot.html === this.conflictBackupHash
    ) {
      return;
    }

    const now = Date.now();
    const backup = {
      videoId: id,
      title: this.videoTitle || this.note?.title || "",
      channel: this.note?.channel || "",
      url: this.videoUrl || this.note?.url || location.href,
      content: snapshot.text,
      html: snapshot.html,
      createdAt: this.note?.createdAt ?? now,
      updatedAt: now,
      lastExportedAt: this.note?.lastExportedAt ?? null,
      lastExportedHash: this.note?.lastExportedHash ?? null,
      backedUpAt: now,
      reason: "conflict",
    };

    try {
      await saveConflictBackup(backup);
      this.conflictBackupHash = snapshot.html;
      if (this.videoId === id) {
        this.setStatus("Local changes preserved for recovery");
      }
    } catch (error) {
      console.warn("[Lecture Notes] Could not back up local changes", error);
      this.dirty = true;
      this.setStatus(
        isExtensionContextValid()
          ? "Could not save — download a copy"
          : "Extension reloaded — refresh the page",
      );
    }
  }

  handleStorageChanged(changes, areaName) {
    if (areaName && areaName !== "local") return;

    if (SETTINGS_KEY in changes) {
      const next = changes[SETTINGS_KEY].newValue;
      if (next && typeof next === "object") {
        this.settings = normalizeSettings(next);
        this.applySettings();
      }
      return;
    }

    if (!this.videoId || !(noteKey(this.videoId) in changes)) return;

    const newValue = changes[noteKey(this.videoId)].newValue;
    const newHtml = sanitizeHtml(noteToHtml(newValue));
    const newContent = htmlToPlainText(newHtml);

    if (
      newHtml === this.lastSavedHtml &&
      (newValue?.updatedAt ?? null) === (this.note?.updatedAt ?? null)
    ) {
      return;
    }

    const current = this.editorSnapshot();
    if (current.html === newHtml) {
      this.note = newValue ?? null;
      this.lastSavedHtml = newHtml;
      this.lastSavedContent = newContent;
      this.exportedHash = newValue?.lastExportedHash || "";
      return;
    }

    if (this.dirty || current.html !== this.lastSavedHtml) {
      this.showConflict(newValue);
      return;
    }

    this.applyExternalNote(newValue);
  }

  showConflict(note) {
    this.conflict = note ?? null;
    this.conflictActive = true;
    clearTimeout(this.saveTimer);
    clearTimeout(this.maxWaitTimer);
    this.saveTimer = null;
    this.maxWaitTimer = null;
    if (this.conflictEl) this.conflictEl.hidden = false;
    this.setStatus("Conflict — another tab changed this note");
  }

  hideConflict() {
    this.conflict = null;
    this.conflictActive = false;
    if (this.conflictEl) this.conflictEl.hidden = true;
  }

  reloadConflict() {
    const external = this.conflict;
    const id = this.videoId;
    this.hideConflict();
    this.hideRecovery();
    this.conflictBackupHash = "";
    this.applyExternalNote(external);
    if (id) {
      void deleteConflictBackup(id).catch((error) => {
        console.warn(
          "[Lecture Notes] Could not remove the conflict backup",
          error,
        );
      });
    }
  }

  keepConflict() {
    this.hideConflict();
    this.dirty = true;
    this.setStatus("Keeping this tab's version");
    this.scheduleSave();
  }

  applyExternalNote(note) {
    const html = noteToHtml(note);
    this.note = note ?? null;
    this.exportedHash = note?.lastExportedHash || "";
    this.lastSavedHtml = sanitizeHtml(html);
    this.lastSavedContent = htmlToPlainText(html);
    this.setEditorHtml(html);
    this.dirty = false;
    this.setStatus(
      note ? "Synced from another tab" : "Draft deleted in another tab",
    );
  }

  setVisible(visible) {
    if (this.visible === visible) return;
    if (!visible && this.isDialogOpen()) this.resolveDialog("cancel");
    this.visible = visible;
    this.applyHostStyles();
  }

  open({ focus = false } = {}) {
    if (!this.settings.open) {
      this.settings.open = true;
      this.settings.minimized = false;
      this.applyAll();
      this.persist({ open: true, minimized: false });
    } else if (this.settings.minimized) {
      this.settings.minimized = false;
      this.applyAll();
      this.persist({ minimized: false });
    }
    if (this.videoId && !this.recovery) {
      void this.loadRecovery(this.videoId, this.loadToken);
    }
    if (focus) {
      requestAnimationFrame(() => this.focusEditor());
    }
  }

  async requestClose() {
    if (!this.needsExportPrompt()) {
      this.close();
      return;
    }
    const result = await this.showDialog({
      title: "Close notes?",
      message: this.conflictActive
        ? "Another tab changed this note. Your local version will be kept " +
          "for recovery. Download a copy before closing?"
        : "Your draft is saved locally. Download a copy before closing the panel?",
      actions: [
        { id: "download", label: "Download & close", primary: true },
        { id: "close", label: "Close without downloading" },
        { id: "cancel", label: "Cancel", cancel: true },
      ],
    });
    if (result.action === "download") {
      const saved = await this.save();
      if (saved) this.close();
    } else if (result.action === "close") {
      this.close();
    }
  }

  needsExportPrompt() {
    const { html, text } = this.editorSnapshot();
    if (!text.trim()) return false;
    const exported = this.note?.lastExportedHash || this.exportedHash || "";
    return hashContent(html) !== exported;
  }

  close() {
    if (this.isDialogOpen()) this.resolveDialog("cancel");
    void this.flush();
    this.settings.open = false;
    this.blurEditor();
    this.applyAll();
    this.persist({ open: false });
  }

  toggle() {
    if (this.settings.open) {
      this.close();
    } else {
      this.open({ focus: true });
    }
  }

  toggleMinimize() {
    if (!this.settings.open) {
      this.open({ focus: true });
      return;
    }
    this.settings.minimized = !this.settings.minimized;
    if (this.settings.minimized) this.blurEditor();
    this.applyAll();
    this.persist({ minimized: this.settings.minimized });
  }

  isDialogOpen() {
    return Boolean(this.dialogResolver);
  }

  showDialog({
    title,
    message,
    actions,
    content = null,
    onAction = null,
    initialFocus = null,
  }) {
    if (this.dialogResolver) this.resolveDialog("cancel");
    if (!this.dialogEl) return Promise.resolve({ action: "cancel", value: null });

    this.dialogReturnFocus = this.shadow?.activeElement ?? document.activeElement;
    this.dialogTitleEl.textContent = title;
    this.dialogMessageEl.textContent = message;
    this.dialogMessageEl.hidden = !message;
    this.dialogBodyEl.replaceChildren();
    if (content) this.dialogBodyEl.append(content);
    this.dialogBodyEl.hidden = !content;
    this.dialogActionsEl.replaceChildren();

    for (const action of actions) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "ytn-dialog-button";
      button.dataset.action = action.id;
      if (action.primary) button.classList.add("is-primary");
      if (action.danger) button.classList.add("is-danger");
      if (action.cancel) button.classList.add("is-cancel");
      button.textContent = action.label;
      button.addEventListener("click", () => {
        const value = onAction?.(action.id) ?? null;
        this.resolveDialog(action.id, value);
      });
      this.dialogActionsEl.append(button);
    }

    this.dialogEl.hidden = false;
    const primary =
      this.dialogActionsEl.querySelector(".is-primary") ??
      this.dialogActionsEl.querySelector("button");
    const requested = initialFocus
      ? this.dialogBodyEl.querySelector(initialFocus)
      : null;
    requestAnimationFrame(() =>
      (requested ?? primary)?.focus({ preventScroll: true }),
    );

    return new Promise((resolve) => {
      this.dialogResolver = resolve;
    });
  }

  resolveDialog(action, value = null) {
    if (!this.dialogResolver) return;
    const resolve = this.dialogResolver;
    this.dialogResolver = null;
    this.dialogEl.hidden = true;
    this.dialogActionsEl.replaceChildren();
    this.dialogBodyEl.replaceChildren();
    this.dialogBodyEl.hidden = true;
    resolve({ action, value });

    const returnFocus = this.dialogReturnFocus;
    this.dialogReturnFocus = null;
    requestAnimationFrame(() => {
      if (returnFocus instanceof HTMLElement && returnFocus.isConnected) {
        returnFocus.focus({ preventScroll: true });
      } else if (this.settings.open && !this.settings.minimized) {
        this.focusEditor();
      }
    });
  }

  focusEditor() {
    this.editor?.focus({ preventScroll: true });
  }

  blurEditor() {
    const active = this.shadow?.activeElement ?? document.activeElement;
    if (active && typeof active.blur === "function") active.blur();
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  }

  async save() {
    const snapshot = this.editorSnapshot();
    if (!snapshot.text.trim()) {
      this.setStatus("Nothing to download");
      return false;
    }

    await this.flush();
    const choice = await this.showExportDialog();
    if (choice.action !== "download") return false;

    const current = this.editorSnapshot();
    const format = normalizeFormat(choice.value?.format);
    const exportedAt = Date.now();
    const exported = buildExport(
      {
        videoId: this.videoId,
        title: this.videoTitle || this.note?.title || "",
        channel: this.note?.channel || "",
        url: this.videoUrl || this.note?.url || location.href,
        content: current.text,
        html: current.html,
      },
      format,
      exportedAt,
      { filename: choice.value?.filename },
    );
    this.download(exported);
    await this.markExported(current.html, exportedAt);
    this.setStatus(`Downloaded ${exported.extension.toUpperCase()}`);
    setTimeout(
      () => this.setStatus(this.dirty ? "Unsaved changes" : "Saved locally"),
      2500,
    );
    return true;
  }

  async showExportDialog() {
    const format = normalizeFormat(this.settings.saveFormat);
    const baseName = exportBaseName(
      {
        videoId: this.videoId || "video",
        title: this.videoTitle || this.note?.title || "",
      },
      Date.now(),
    );

    const form = el("div", { class: "ytn-export-form" });
    const formatField = el("label", { class: "ytn-field" });
    formatField.append(el("span", { class: "ytn-field-label" }));
    formatField.firstElementChild.textContent = "Format";
    const formatSelect = document.createElement("select");
    formatSelect.className = "ytn-export-format";
    formatSelect.setAttribute("aria-label", "Download format");
    for (const item of EXPORT_FORMATS) {
      const option = document.createElement("option");
      option.value = item.id;
      option.textContent = item.label;
      formatSelect.append(option);
    }
    formatSelect.value = format;
    formatField.append(formatSelect);

    const nameField = el("label", { class: "ytn-field" });
    nameField.append(el("span", { class: "ytn-field-label" }));
    nameField.firstElementChild.textContent = "File name";
    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.className = "ytn-export-name";
    nameInput.setAttribute("aria-label", "File name");
    nameInput.setAttribute("autocomplete", "off");
    nameInput.spellcheck = false;
    nameInput.value = baseName;
    nameField.append(nameInput);

    const hint = el("span", { class: "ytn-field-hint" });
    const updateHint = () => {
      hint.textContent = `Extension: .${formatInfo(formatSelect.value).extension}`;
    };
    updateHint();

    let nameEdited = false;
    nameInput.addEventListener("input", () => {
      nameEdited = nameInput.value.trim() !== baseName;
    });
    formatSelect.addEventListener("change", () => {
      const selected = normalizeFormat(formatSelect.value);
      this.settings.saveFormat = selected;
      this.persist({ saveFormat: selected });
      if (!nameEdited) nameInput.value = baseName;
      updateHint();
    });
    nameInput.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      this.dialogActionsEl
        ?.querySelector('.ytn-dialog-button[data-action="download"]')
        ?.click();
    });

    form.append(formatField, nameField, hint);

    return this.showDialog({
      title: "Download notes",
      message: "Choose a format and file name for this draft.",
      content: form,
      initialFocus: ".ytn-export-name",
      actions: [
        { id: "download", label: "Download", primary: true },
        { id: "cancel", label: "Cancel", cancel: true },
      ],
      onAction: (action) =>
        action === "download"
          ? {
              format: normalizeFormat(formatSelect.value),
              filename: nameInput.value,
            }
          : null,
    });
  }

  async copy() {
    const snapshot = this.editorSnapshot();
    if (!snapshot.text.trim()) {
      this.setStatus("Nothing to copy");
      return false;
    }

    await this.flush();
    const current = this.editorSnapshot();
    const text = current.text;
    const html = current.html || plainTextToHtml(text);
    const clipboardHtml = `<!doctype html><html><body>${html}</body></html>`;

    let copied = false;
    try {
      if (navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/plain": new Blob([text], { type: "text/plain" }),
            "text/html": new Blob([clipboardHtml], { type: "text/html" }),
          }),
        ]);
        copied = true;
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      // Fall through to the selection-based copy path.
    }
    if (!copied) copied = this.copyFallback(text);

    if (!copied) {
      this.setStatus("Could not copy");
      return false;
    }

    await this.markExported(current.html, Date.now());
    this.setStatus("Copied notes to clipboard");
    setTimeout(
      () => this.setStatus(this.dirty ? "Unsaved changes" : "Saved locally"),
      2500,
    );
    return true;
  }

  copyFallback(text) {
    const helper = document.createElement("textarea");
    helper.value = text;
    helper.setAttribute("readonly", "");
    helper.style.cssText =
      "position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;";
    (document.body ?? document.documentElement).appendChild(helper);
    helper.select();
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } catch {
      copied = false;
    }
    helper.remove();
    this.focusEditor();
    return copied;
  }

  download(exported) {
    const blob = new Blob([exported.content], {
      type: `${exported.mime};charset=utf-8`,
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = exported.filename;
    anchor.style.display = "none";
    (document.body ?? document.documentElement).appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  async markExported(content, exportedAt) {
    const hash = hashContent(content);
    this.exportedHash = hash;
    if (!this.note) return;

    this.note = {
      ...this.note,
      lastExportedAt: exportedAt,
      lastExportedHash: hash,
    };
    const note = this.note;
    this.writeChain = this.writeChain
      .then(async () => {
        if (!isExtensionContextValid()) {
          throw new Error("Extension context invalidated");
        }
        await saveNote(note);
      })
      .catch((error) => {
        console.warn("[Lecture Notes] Could not save export metadata", error);
      });
    await this.writeChain;
  }

  async requestClear() {
    if (!this.editorSnapshot().text) return;
    const result = await this.showDialog({
      title: "Clear notes?",
      message:
        "This removes the saved draft for this video. You can undo for 8 seconds.",
      actions: [
        { id: "clear", label: "Clear notes", primary: true, danger: true },
        { id: "cancel", label: "Cancel", cancel: true },
      ],
    });
    if (result.action === "clear") this.performClear();
  }

  performClear() {
    const { html, text } = this.editorSnapshot();
    if (!text) return;

    this.undoClear = html;
    clearTimeout(this.undoTimer);
    if (this.undoEl) this.undoEl.hidden = false;
    this.undoTimer = setTimeout(() => this.hideUndo(), 8000);

    this.setEditorHtml("");
    this.dirty = true;
    this.focusEditor();
    this.setStatus("Cleared");
    void this.flush();
  }

  hideUndo() {
    this.undoClear = null;
    clearTimeout(this.undoTimer);
    this.undoTimer = null;
    if (this.undoEl) this.undoEl.hidden = true;
  }

  undoClearAction() {
    if (this.undoClear == null) return;
    const html = this.undoClear;
    this.hideUndo();
    this.setEditorHtml(html);
    this.dirty = true;
    this.setStatus("Restored");
    this.scheduleSave();
    this.focusEditor();
  }

  handlePanelKey(event) {
    const path = event.composedPath?.() ?? [];
    const target = path[0];

    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      if (!this.isDialogOpen()) void this.save();
      return true;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      if (this.isDialogOpen()) {
        this.resolveDialog("cancel");
      } else {
        this.blurEditor();
      }
      return true;
    }

    if (target === this.resizeEl) {
      const step = event.shiftKey ? 24 : 8;
      let width = this.geom.width;
      let height = this.geom.height;
      switch (event.key) {
        case "ArrowRight":
          width += step;
          break;
        case "ArrowLeft":
          width -= step;
          break;
        case "ArrowDown":
          height += step;
          break;
        case "ArrowUp":
          height -= step;
          break;
        default:
          return false;
      }
      event.preventDefault();
      const maxWidth = Math.max(160, window.innerWidth - this.geom.x - MARGIN);
      const maxHeight = Math.max(120, window.innerHeight - this.geom.y - MARGIN);
      this.geom.width = clamp(width, Math.min(MIN_WIDTH, maxWidth), maxWidth);
      this.geom.height = clamp(
        height,
        Math.min(MIN_HEIGHT, maxHeight),
        maxHeight,
      );
      this.applyHostStyles();
      this.persist({ width: this.geom.width, height: this.geom.height });
      return true;
    }

    return false;
  }

  persist(patch) {
    if (!getStorageLocal()) {
      this.setStatus("Extension reloaded — refresh the page");
      return;
    }
    void updateSettings(patch).catch((error) => {
      if (isExtensionContextValid()) {
        console.warn("[Lecture Notes] Could not persist panel settings", error);
      }
    });
  }

  getHost() {
    return this.host;
  }

  getEditor() {
    return this.editor;
  }

  destroy() {
    clearTimeout(this.opacityTimer);
    clearTimeout(this.geometryTimer);
    clearTimeout(this.saveTimer);
    clearTimeout(this.maxWaitTimer);
    clearTimeout(this.undoTimer);
    try {
      api.storage.onChanged.removeListener(this.onStorageChanged);
    } catch {
      // The extension context may already be invalidated.
    }
    this.abort.abort();
    this.host?.remove();
    this.host = null;
    this.shadow = null;
    this.editor = null;
    this.panel = null;
    this.launcher = null;
  }
}

function applyEditorStyles(editor, fontSize) {
  const styles = {
    position: "absolute",
    inset: "0",
    "box-sizing": "border-box",
    width: "100%",
    height: "100%",
    margin: "0",
    padding: "12px 14px",
    color: "#eef1f5",
    background: "transparent",
    border: "0",
    "border-radius": "0",
    outline: "none",
    resize: "none",
    "box-shadow": "none",
    "font-family":
      'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
    "font-size": `${fontSize}px`,
    "line-height": "1.55",
    "tab-size": "2",
    overflow: "auto",
    "overflow-wrap": "break-word",
    "overscroll-behavior": "contain",
    "scrollbar-color": "rgba(255, 255, 255, 0.28) transparent",
    "caret-color": "#ff6b63",
    "color-scheme": "dark",
    "white-space": "pre-wrap",
    "word-break": "break-word",
    cursor: "text",
    "user-select": "text",
  };

  for (const [property, value] of Object.entries(styles)) {
    editor.style.setProperty(property, value, "important");
  }
}

function eventlessInsert(range, text) {
  const lines = String(text ?? "").replace(/\r\n?/g, "\n").split("\n");
  const fragment = document.createDocumentFragment();
  for (let index = 0; index < lines.length; index += 1) {
    if (index > 0) fragment.append(document.createElement("br"));
    if (lines[index]) fragment.append(document.createTextNode(lines[index]));
  }
  const last = fragment.lastChild;
  range.deleteContents();
  range.insertNode(fragment);
  if (last) {
    range.setStartAfter(last);
    range.collapse(true);
  }
}

function unwrapHighlights(root) {
  const marks = [];
  if (root?.nodeType === Node.ELEMENT_NODE && root.matches?.("mark")) {
    marks.push(root);
  }
  marks.push(...(root?.querySelectorAll?.("mark") ?? []));
  for (const mark of marks) {
    mark.replaceWith(...mark.childNodes);
  }
}

function unwrapAncestorMarks(node, root) {
  let parent = node.parentElement;
  while (parent && parent !== root) {
    if (parent.matches?.("mark")) {
      parent.replaceWith(...parent.childNodes);
    }
    parent = node.parentElement;
  }
}

function removeMarksInRange(root, range) {
  for (const mark of root?.querySelectorAll?.("mark") ?? []) {
    try {
      if (range.intersectsNode(mark)) {
        mark.replaceWith(...mark.childNodes);
      }
    } catch {
      // A stale range can become invalid after a DOM mutation; skip it.
    }
  }
}

function el(tag, attributes = {}) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value === null || value === undefined || value === false) continue;
    node.setAttribute(name, value === true ? "" : String(value));
  }
  return node;
}

function makeButton(action, label, iconName) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "ytn-button";
  button.dataset.action = action;
  button.setAttribute("aria-label", label);
  button.title = label;
  button.append(svgIcon(iconName));
  return button;
}

function svgIcon(name) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  for (const d of ICON_PATHS[name] ?? []) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function plural(count, word) {
  return count === 1 ? word : `${word}s`;
}
