/**
 * Options page for Lecture Notes for YouTube.
 *
 * Panel settings (theme, opacity, font size, default export format, close
 * prompt) are written to extension storage and applied live to open panels
 * through the content script's `storage.onChanged` handler. The notes library
 * lists every saved draft, and the backup tools export/import all notes as a
 * single JSON file.
 */
import { api, callApi, getStorageLocal } from "../shared/browser.js";
import {
  DEFAULT_SETTINGS,
  SETTINGS_KEY,
  getSettings,
  updateSettings,
} from "../shared/storage.js";
import { deleteNote, listNotes, loadNote, saveNote } from "../shared/notes.js";
import { exportAllNotes, importBackup, validateBackup } from "../shared/backup.js";
import { EXPORT_FORMATS, buildExport, formatInfo } from "../shared/export.js";
import { htmlToPlainText } from "../shared/rich-text.js";

const LOG = "[Lecture Notes]";

const versionEl = document.getElementById("version");
if (versionEl && api.runtime?.getManifest) {
  try {
    versionEl.textContent = api.runtime.getManifest().version;
  } catch {
    // Version display is cosmetic only.
  }
}

const els = {
  opacity: document.getElementById("setting-opacity"),
  opacityValue: document.getElementById("setting-opacity-value"),
  fontSize: document.getElementById("setting-font-size"),
  theme: document.getElementById("setting-theme"),
  saveFormat: document.getElementById("setting-save-format"),
  askBeforeClose: document.getElementById("setting-ask-before-close"),
  settingsStatus: document.getElementById("settings-status"),
  libraryExportFormat: document.getElementById("library-export-format"),
  librarySearch: document.getElementById("library-search"),
  libraryRefresh: document.getElementById("library-refresh"),
  libraryCount: document.getElementById("library-count"),
  libraryList: document.getElementById("library-list"),
  libraryEmpty: document.getElementById("library-empty"),
  backupExport: document.getElementById("backup-export"),
  backupImportField: document.getElementById("backup-import-field"),
  backupImport: document.getElementById("backup-import"),
  backupImportBtn: document.getElementById("backup-import-btn"),
  backupStatus: document.getElementById("backup-status"),
  storageInfo: document.getElementById("storage-info"),
  storageRefresh: document.getElementById("storage-refresh"),
  renameDialog: document.getElementById("rename-dialog"),
  renameInput: document.getElementById("rename-input"),
  renameCancel: document.getElementById("rename-cancel"),
  renameSave: document.getElementById("rename-save"),
  renameStatus: document.getElementById("rename-status"),
};

let settings = { ...DEFAULT_SETTINGS };
let notes = [];
let search = "";
let libraryFormat = settings.saveFormat;
let saveTimer = null;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function escapeHtml(unsafe) {
  return String(unsafe ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[ch]));
}

function el(tag, attributes = {}, children = []) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value === null || value === undefined || value === false) continue;
    node.setAttribute(name, value === true ? "" : String(value));
  }
  for (const child of children) {
    if (child == null) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

function setStatus(el, text, kind = "muted") {
  if (!el) return;
  el.textContent = text;
  el.className =
    kind === "ok" ? "status ok" : kind === "bad" ? "status bad" : "status muted";
}

// ---------- Settings ----------

function populateForm() {
  if (els.opacity) {
    const percent = Math.round(settings.opacity * 100);
    els.opacity.value = String(percent);
    if (els.opacityValue) els.opacityValue.textContent = `${percent}%`;
    els.opacity.addEventListener("input", (event) => {
      const value = clamp(Number(event.target.value) / 100, 0.5, 1);
      if (els.opacityValue) els.opacityValue.textContent = `${Math.round(value * 100)}%`;
      saveSetting({ opacity: value });
    });
  }
  if (els.fontSize) {
    els.fontSize.value = String(settings.fontSize);
    els.fontSize.addEventListener("change", () =>
      saveSetting({ fontSize: Number(els.fontSize.value) }),
    );
  }
  if (els.theme) {
    els.theme.value = settings.theme;
    els.theme.addEventListener("change", () =>
      saveSetting({ theme: els.theme.value }),
    );
  }
  if (els.saveFormat) {
    els.saveFormat.value = settings.saveFormat;
    els.saveFormat.addEventListener("change", () =>
      saveSetting({ saveFormat: els.saveFormat.value }),
    );
  }
  if (els.askBeforeClose) {
    els.askBeforeClose.checked = settings.askBeforeClose;
    els.askBeforeClose.addEventListener("change", () =>
      saveSetting({ askBeforeClose: els.askBeforeClose.checked }),
    );
  }
}

function saveSetting(patch) {
  settings = { ...settings, ...patch };
  setStatus(els.settingsStatus, "Saving…");
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try {
      await updateSettings(settings);
      setStatus(els.settingsStatus, "Saved", "ok");
      setTimeout(() => setStatus(els.settingsStatus, ""), 1500);
    } catch (error) {
      console.error(LOG, "Could not save settings", error);
      setStatus(els.settingsStatus, "Could not save settings", "bad");
    }
  }, 300);
}

async function loadSettings() {
  try {
    settings = await getSettings();
    populateForm();
    libraryFormat = settings.saveFormat;
    if (els.libraryExportFormat) els.libraryExportFormat.value = libraryFormat;
  } catch (error) {
    console.error(LOG, "Could not load settings", error);
    setStatus(els.settingsStatus, "Could not load settings", "bad");
  }
}

// Keep the form in sync if settings change elsewhere (another options tab, or
// another browser writing storage while this page is open).
if (api.storage?.onChanged) {
  api.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local" || !(SETTINGS_KEY in changes)) return;
    const next = changes[SETTINGS_KEY].newValue;
    if (next && typeof next === "object") {
      settings = { ...DEFAULT_SETTINGS, ...next };
      populateForm();
      libraryFormat = settings.saveFormat;
      if (els.libraryExportFormat) els.libraryExportFormat.value = libraryFormat;
    }
  });
}

// ---------- Notes library ----------

function formatDate(timestamp) {
  if (!Number.isFinite(timestamp)) return "—";
  return new Date(timestamp).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function previewText(note) {
  const text = htmlToPlainText(note.html ?? note.content ?? "").trim();
  return text.length > 120 ? `${text.slice(0, 120)}…` : text;
}

async function loadLibrary() {
  try {
    notes = await listNotes();
  } catch (error) {
    console.error(LOG, "Could not list notes", error);
    setStatus(els.backupStatus, "Could not load the notes library", "bad");
    return;
  }
  renderLibrary();
}

function renderLibrary() {
  const query = search.toLowerCase();
  const filtered = notes.filter((note) => {
    if (!query) return true;
    const haystack = `${note.title ?? ""} ${htmlToPlainText(
      note.html ?? "",
    )}`.toLowerCase();
    return haystack.includes(query);
  });

  if (els.libraryCount) {
    els.libraryCount.textContent = `${filtered.length} note${
      filtered.length !== 1 ? "s" : ""
    }`;
  }
  if (els.libraryEmpty) els.libraryEmpty.hidden = filtered.length > 0;
  if (els.libraryList) els.libraryList.replaceChildren();

  for (const note of filtered) {
    const title = escapeHtml(note.title || `Untitled (${note.videoId})`);
    const meta = escapeHtml(`${note.videoId} · ${formatDate(note.updatedAt)}`);
    const preview = previewText(note);
    const url = `https://www.youtube.com/watch?v=${note.videoId}`;
    const item = el(
      "li",
      { class: "library-item" },
      [
        el(
          "div",
          { class: "library-info" },
          [
            el("div", { class: "library-title" }, title),
            el("div", { class: "library-meta" }, meta),
            preview && el("div", { class: "library-preview" }, preview),
            el(
              "div",
              { style: "margin-top:6px" },
              [
                el(
                  "a",
                  {
                    class: "library-youtube-link",
                    href: url,
                    target: "_blank",
                    rel: "noopener",
                  },
                  "Open on YouTube",
                ),
              ],
              // style attr is a string, not a node; flatten below
            ),
          ],
        ),
        el(
          "div",
          { class: "library-actions" },
          [
            el("button", {
              type: "button",
              "data-action": "export",
              "data-video-id": note.videoId,
            }, "Export"),
            el("button", {
              type: "button",
              "data-action": "rename",
              "data-video-id": note.videoId,
            }, "Rename"),
            el("button", {
              type: "button",
              "data-action": "delete",
              "data-video-id": note.videoId,
            }, "Delete"),
          ],
        ),
      ].filter((child) => child !== undefined && child !== null),
    );
    els.libraryList.append(item);
  }
}

async function deleteNoteFromLibrary(videoId) {
  if (
    !window.confirm("Delete this note? This cannot be undone.")
  ) {
    return;
  }
  try {
    await deleteNote(videoId);
    await loadLibrary();
  } catch (error) {
    console.error(LOG, "Could not delete note", error);
    setStatus(els.backupStatus, "Could not delete note", "bad");
  }
}

async function renameNoteFromLibrary(videoId) {
  const note = notes.find((n) => n.videoId === videoId);
  if (!note) return;
  if (!els.renameDialog || !els.renameInput) return;

  els.renameInput.value = note.title;
  els.renameStatus.textContent = "";
  els.renameDialog.showModal();

  // Store the videoId on the dialog for the save handler to use.
  els.renameDialog.dataset.videoId = videoId;
}

async function saveRename() {
  const videoId = els.renameDialog?.dataset.videoId;
  const newTitle = els.renameInput?.value?.trim();
  if (!videoId || !newTitle) {
    setStatus(els.renameStatus, "Please enter a title", "bad");
    return;
  }

  const note = notes.find((n) => n.videoId === videoId);
  if (!note) {
    setStatus(els.renameStatus, "Note not found", "bad");
    return;
  }

  try {
    const updated = {
      ...note,
      title: newTitle,
      updatedAt: Date.now(),
    };
    await saveNote(updated);
    els.renameDialog.close();
    await loadLibrary();
    setStatus(els.settingsStatus, "Note renamed", "ok");
    setTimeout(() => setStatus(els.settingsStatus, ""), 1500);
  } catch (error) {
    console.error(LOG, "Could not rename note", error);
    setStatus(els.renameStatus, "Could not rename note", "bad");
  }
}

async function exportNoteFromLibrary(videoId) {
  const note = notes.find((n) => n.videoId === videoId);
  if (!note) return;
  const format = formatInfo(libraryFormat).id;
  const exportedAt = Date.now();
  const exported = buildExportForDownload(note, format, exportedAt);
  downloadBlob(exported);
  setStatus(els.backupStatus, `Exported ${note.videoId}`, "ok");
  setTimeout(() => setStatus(els.backupStatus, ""), 1500);
}

function buildExportForDownload(note, format, exportedAt) {
  return buildExport(note, format, exportedAt);
}

function downloadBlob(exported) {
  const blob = new Blob([exported.content], {
    type: `${exported.mime};charset=utf-8`,
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = exported.filename;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

// ---------- Backup ----------

async function readFileAsText(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error("Could not read file"));
    reader.readAsText(file);
  });
}

async function exportBackup() {
  try {
    const backup = await exportAllNotes();
    const text = JSON.stringify(backup, null, 2);
    const date = new Date(backup.exportedAt).toISOString().slice(0, 10);
    downloadBlob({
      content: text,
      filename: `lecture-notes-backup-${date}.json`,
      mime: "application/json",
      extension: "json",
    });
    setStatus(els.backupStatus, "Backup exported", "ok");
    setTimeout(() => setStatus(els.backupStatus, ""), 1500);
  } catch (error) {
    console.error(LOG, "Could not export backup", error);
    setStatus(els.backupStatus, "Could not export backup", "bad");
  }
}

async function importBackupFile() {
  const file = els.backupImport?.files?.[0];
  if (!file) return;
  const modeRadio = Array.from(
    document.querySelectorAll('input[name="backup-mode"]'),
  ).find((radio) => radio.checked);
  const mode = modeRadio?.value ?? "merge";
  if (
    mode === "replace"
      ? !window.confirm(
          "This will replace all existing notes. Continue?",
        )
      : !window.confirm(
          "Import notes? Duplicates keep the newer version.",
        )
  ) {
    return;
  }
  try {
    const data = JSON.parse(await readFileAsText(file));
    validateBackup(data);
    const result = await importBackup(data, mode);
    await loadLibrary();
    await readStorageUsage();
    els.backupImport.value = "";
    if (els.backupImportField) els.backupImportField.hidden = true;
    setStatus(
      els.backupStatus,
      `Imported ${result.imported} note${
        result.imported !== 1 ? "s" : ""
      }${result.skipped ? ` (${result.skipped} skipped)` : ""}`,
      "ok",
    );
    setTimeout(() => setStatus(els.backupStatus, ""), 2500);
  } catch (error) {
    console.error(LOG, "Could not import backup", error);
    setStatus(els.backupStatus, error.message || "Could not import backup", "bad");
  }
}

// ---------- Storage usage ----------

async function readStorageUsage() {
  const storage = getStorageLocal();
  let used = null;
  try {
    used = await callApi(storage?.getBytesInUse, storage, null);
  } catch {
    // getBytesInUse is not available in this browser.
  }
  let quota = null;
  try {
    quota = api.storage?.QUOTA_BYTES ?? null;
  } catch {
    quota = null;
  }
  const count = notes.length;
  const usedText =
    used === null ? "unavailable" : `${(used / 1024).toFixed(1)} KB`;
  const quotaText =
    quota === null ? "≈5 MB (browser default)" : `${(quota / 1024 / 1024).toFixed(1)} MB`;
  if (els.storageInfo) {
    els.storageInfo.textContent = `${count} note${
      count !== 1 ? "s" : ""
    } · ${usedText} used of ${quotaText}`;
  }
}

// ---------- Wiring ----------

async function init() {
  await loadSettings();
  await loadLibrary();
  await readStorageUsage();

  if (els.libraryExportFormat) {
    for (const item of EXPORT_FORMATS) {
      const option = document.createElement("option");
      option.value = item.id;
      option.textContent = item.label;
      els.libraryExportFormat.append(option);
    }
    els.libraryExportFormat.value = libraryFormat;
    els.libraryExportFormat.addEventListener("change", () => {
      libraryFormat = els.libraryExportFormat.value;
    });
  }

  if (els.librarySearch) {
    els.librarySearch.addEventListener("input", (event) => {
      search = event.target.value;
      renderLibrary();
    });
  }
  if (els.libraryRefresh) {
    els.libraryRefresh.addEventListener("click", () => {
      void loadLibrary();
      void readStorageUsage();
    });
  }
  if (els.libraryList) {
    els.libraryList.addEventListener("click", (event) => {
      const button = event.target.closest("button");
      if (!button || !button.dataset.videoId) return;
      const videoId = button.dataset.videoId;
      if (button.dataset.action === "export") {
        void exportNoteFromLibrary(videoId);
      } else if (button.dataset.action === "rename") {
        void renameNoteFromLibrary(videoId);
      } else if (button.dataset.action === "delete") {
        void deleteNoteFromLibrary(videoId);
      }
    });
  }
  if (els.storageRefresh) {
    els.storageRefresh.addEventListener("click", () => void readStorageUsage());
  }
  if (els.backupExport) {
    els.backupExport.addEventListener("click", () => void exportBackup());
  }
  if (els.backupImport) {
    els.backupImport.addEventListener("change", () => {
      if (els.backupImportField) {
        els.backupImportField.hidden = !els.backupImport.files?.length;
      }
    });
  }
  if (els.backupImportBtn) {
    els.backupImportBtn.addEventListener("click", () => void importBackupFile());
  }
  if (els.renameSave) {
    els.renameSave.addEventListener("click", () => void saveRename());
  }
  if (els.renameCancel) {
    els.renameCancel.addEventListener("click", () => {
      els.renameDialog.close();
    });
  }
  if (els.renameDialog) {
    els.renameDialog.addEventListener("close", () => {
      els.renameInput.value = "";
      els.renameStatus.textContent = "";
    });
  }
}

init();
