/**
 * JSON backup import/export for all saved lecture notes.
 *
 * Backup shape:
 *   {
 *     version: 1,
 *     exportedAt: number,
 *     notes: [ { videoId, title, channel, url, content, html,
 *                createdAt, updatedAt, lastExportedAt, lastExportedHash } ],
 *     settings: { ... } | null
 *   }
 *
 * Import supports two modes:
 *   - "merge": imported notes overwrite existing notes with the same video ID
 *              only when the imported note is newer; others are added.
 *   - "replace": every existing note is removed before importing.
 */

import { getSettings } from "./storage.js";
import {
  deleteAllNotes,
  listNotes,
  loadNote,
  normalizeNote,
  saveNote,
} from "./notes.js";

export const BACKUP_VERSION = 1;

export function validateBackup(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Backup must be a JSON object.");
  }
  if (value.version !== BACKUP_VERSION) {
    throw new Error(`Unsupported backup version: ${value.version ?? "missing"}.`);
  }
  if (!Array.isArray(value.notes)) {
    throw new Error("Backup must contain a notes list.");
  }
  for (const note of value.notes) {
    if (
      !note ||
      typeof note !== "object" ||
      typeof note.videoId !== "string" ||
      !note.videoId
    ) {
      throw new Error("Every note in a backup needs a video ID.");
    }
  }
  return value;
}

export async function exportAllNotes() {
  const notes = await listNotes();
  let settings = null;
  try {
    settings = await getSettings();
  } catch {
    // Settings are optional in a backup; notes are the important part.
  }
  return {
    version: BACKUP_VERSION,
    exportedAt: Date.now(),
    notes,
    settings,
  };
}

export async function importBackup(data, mode = "merge") {
  validateBackup(data);
  const normalizedMode =
    mode === "replace" ? "replace" : "merge";

  if (normalizedMode === "replace") {
    await deleteAllNotes();
  }

  let imported = 0;
  let skipped = 0;

  for (const raw of data.notes) {
    const note = normalizeNote(raw, raw.videoId);
    if (!note) {
      skipped += 1;
      continue;
    }

    if (normalizedMode === "merge") {
      const existing = await loadNote(note.videoId);
      if (existing && existing.updatedAt >= note.updatedAt) {
        skipped += 1;
        continue;
      }
    }

    await saveNote(note);
    imported += 1;
  }

  return { imported, skipped };
}
