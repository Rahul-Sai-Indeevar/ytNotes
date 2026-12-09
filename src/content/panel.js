import panelCss from "./panel.css";
import { api, isExtensionContextValid } from "../shared/browser.js";
import { deleteNote, loadNote, noteKey, saveNote } from "../shared/notes.js";
import {
  HEADER_HEIGHT,
  MARGIN,
  MIN_HEIGHT,
  MIN_WIDTH,
  getSettings,
  updateSettings,
} from "../shared/storage.js";

const SVG_NS = "http://www.w3.org/2000/svg";

const ICON_PATHS = {
  minimize: ["M5 12h14"],
  save: ["M12 3v12", "m7 10 5 5 5-5", "M5 21h14"],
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
    this.saveTimer = null;
    this.maxWaitTimer = null;
    this.writeChain = Promise.resolve();
    this.loadToken = 0;
    this.undoClear = null;
    this.undoTimer = null;
    this.conflict = null;
    this.conflictActive = false;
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
    this.attachEvents();
    api.storage.onChanged.addListener(this.onStorageChanged);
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
    save.addEventListener("click", () => this.save());

    const clear = makeButton("clear", "Clear notes", "clear");
    clear.addEventListener("click", () => this.clear());

    const close = makeButton("close", "Close notes panel", "close");
    close.addEventListener("click", () => this.close());

    actions.append(minimize, save, clear, close);
    header.append(grip, title, actions);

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

    panel.append(header, editor, conflict, footer, resize);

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

    shadow.append(style, panel, launcher);

    const textarea = document.createElement("textarea");
    textarea.className = "ytn-textarea";
    textarea.setAttribute("aria-label", "Lecture notes");
    textarea.setAttribute("autocomplete", "off");
    textarea.setAttribute("autocapitalize", "off");
    textarea.setAttribute("spellcheck", "true");
    textarea.dir = "auto";
    applyTextareaStyles(textarea, this.settings.fontSize);
    this.textarea = textarea;
    host.appendChild(textarea);

    (document.body ?? document.documentElement).appendChild(host);
    this.updateFromInput();
  }

  attachEvents() {
    const { signal } = this.abort;

    this.textarea.addEventListener("input", () => this.handleInput(), {
      signal,
    });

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

  updateFromInput() {
    if (!this.textarea) return;
    const value = this.textarea.value;
    if (this.placeholder) this.placeholder.hidden = value.length > 0;
    const trimmed = value.trim();
    const words = trimmed ? trimmed.split(/\s+/).length : 0;
    if (this.countEl) {
      this.countEl.textContent = `${words} ${plural(words, "word")} · ${
        value.length
      } ${plural(value.length, "char")}`;
    }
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
    this.dirty = false;
    this.hideConflict();
    this.hideUndo();
    this.updateTitle();
    if (this.textarea) {
      this.textarea.value = "";
      this.updateFromInput();
    }
    this.setStatus("Loading draft…");

    try {
      const note = await loadNote(id);
      if (token !== this.loadToken || this.videoId !== id) return;
      if (note) {
        this.note = note;
        this.textarea.value = note.content;
        this.lastSavedContent = note.content;
        this.dirty = false;
        this.updateFromInput();
        this.setStatus(note.content.trim() ? "Draft restored" : "New draft");
      } else {
        this.setStatus("New draft");
      }
    } catch (error) {
      console.warn("[Lecture Notes] Could not load the draft", error);
      if (token === this.loadToken) {
        this.setStatus(
          isExtensionContextValid()
            ? "Could not load draft"
            : "Extension reloaded — refresh the page",
        );
      }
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
    if (!id || !this.textarea || this.conflictActive) return;
    const content = this.textarea.value;

    if (!content.trim()) {
      if (!this.note && !this.lastSavedContent) {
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
          if (this.textarea?.value === "") {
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

    if (content === this.lastSavedContent && this.note) {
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
        if (this.videoId !== id) return;
        this.note = note;
        this.lastSavedContent = content;
        if (this.textarea.value === content) {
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

  handleStorageChanged(changes, areaName) {
    if (areaName && areaName !== "local") return;
    if (!this.videoId || !(noteKey(this.videoId) in changes)) return;

    const newValue = changes[noteKey(this.videoId)].newValue;
    const newContent =
      typeof newValue?.content === "string" ? newValue.content : "";

    if (
      newContent === this.lastSavedContent &&
      (newValue?.updatedAt ?? null) === (this.note?.updatedAt ?? null)
    ) {
      return;
    }

    if (this.textarea && newContent === this.textarea.value) {
      if (newValue) this.note = newValue;
      this.lastSavedContent = newContent;
      return;
    }

    if (this.dirty || this.textarea?.value !== this.lastSavedContent) {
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
    this.hideConflict();
    this.applyExternalNote(external);
  }

  keepConflict() {
    this.hideConflict();
    this.dirty = true;
    this.setStatus("Keeping this tab's version");
    this.scheduleSave();
  }

  applyExternalNote(note) {
    this.note = note ?? null;
    this.lastSavedContent = note?.content ?? "";
    if (this.textarea) {
      this.textarea.value = note?.content ?? "";
      this.updateFromInput();
    }
    this.dirty = false;
    this.setStatus(
      note ? "Synced from another tab" : "Draft deleted in another tab",
    );
  }

  setVisible(visible) {
    if (this.visible === visible) return;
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
    if (focus) {
      requestAnimationFrame(() => this.focusEditor());
    }
  }

  close() {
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

  focusEditor() {
    this.textarea?.focus({ preventScroll: true });
  }

  blurEditor() {
    const active = this.shadow?.activeElement ?? document.activeElement;
    if (active && typeof active.blur === "function") active.blur();
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  }

  save() {
    const text = this.textarea?.value ?? "";
    if (!text.trim()) {
      this.setStatus("Nothing to download");
      return;
    }

    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `YouTube notes - ${this.videoId ?? "video"}.txt`;
    anchor.style.display = "none";
    (document.body ?? document.documentElement).appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);

    this.setStatus("Downloaded a copy");
    setTimeout(
      () => this.setStatus(this.dirty ? "Unsaved changes" : "Saved locally"),
      2500,
    );
  }

  clear() {
    const value = this.textarea?.value ?? "";
    if (!value) return;
    if (!window.confirm("Clear all notes for this video?")) return;

    this.undoClear = value;
    clearTimeout(this.undoTimer);
    if (this.undoEl) this.undoEl.hidden = false;
    this.undoTimer = setTimeout(() => this.hideUndo(), 8000);

    this.textarea.value = "";
    this.dirty = true;
    this.updateFromInput();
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
    const content = this.undoClear;
    this.hideUndo();
    this.textarea.value = content;
    this.dirty = true;
    this.updateFromInput();
    this.setStatus("Restored");
    this.scheduleSave();
    this.focusEditor();
  }

  handlePanelKey(event) {
    const path = event.composedPath?.() ?? [];
    const target = path[0];

    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      this.save();
      return true;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      this.blurEditor();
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
    void updateSettings(patch).catch((error) => {
      console.warn("[Lecture Notes] Could not persist panel settings", error);
    });
  }

  getHost() {
    return this.host;
  }

  getTextarea() {
    return this.textarea;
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
    this.textarea = null;
    this.panel = null;
    this.launcher = null;
  }
}

function applyTextareaStyles(textarea, fontSize) {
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
  };

  for (const [property, value] of Object.entries(styles)) {
    textarea.style.setProperty(property, value, "important");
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
