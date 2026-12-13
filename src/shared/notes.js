import { callApi, getStorageLocal } from "./browser.js";
import {
  htmlToPlainText,
  plainTextToHtml,
  sanitizeHtml,
} from "./rich-text.js";

export const NOTE_PREFIX = "ytn:v1:note:";
export const CONFLICT_PREFIX = "ytn:v1:conflict:";

export function noteKey(videoId) {
  return `${NOTE_PREFIX}${videoId}`;
}

export function conflictKey(videoId) {
  return `${CONFLICT_PREFIX}${videoId}`;
}

export async function loadNote(videoId) {
  const key = noteKey(videoId);
  const storage = getStorageLocal();
  const result = await callApi(storage?.get, storage, key);
  return normalizeNote(result?.[key], videoId);
}

export async function saveNote(note) {
  const storage = getStorageLocal();
  await callApi(storage?.set, storage, {
    [noteKey(note.videoId)]: note,
  });
}

export async function deleteNote(videoId) {
  const storage = getStorageLocal();
  await callApi(storage?.remove, storage, noteKey(videoId));
}

export async function listNotes() {
  const storage = getStorageLocal();
  const all = (await callApi(storage?.get, storage, null)) ?? {};
  return Object.entries(all)
    .filter(([key]) => key.startsWith(NOTE_PREFIX))
    .map(([key, value]) => normalizeNote(value, key.slice(NOTE_PREFIX.length)))
    .filter(Boolean)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function listNoteKeys() {
  const storage = getStorageLocal();
  const all = (await callApi(storage?.get, storage, null)) ?? {};
  return Object.keys(all).filter((key) => key.startsWith(NOTE_PREFIX));
}

export async function deleteAllNotes() {
  const storage = getStorageLocal();
  const keys = await listNoteKeys();
  await Promise.all(
    keys.map((key) => callApi(storage?.remove, storage, key)),
  );
}

export async function saveConflictBackup(note) {
  const normalized = normalizeNote(note, note?.videoId ?? "");
  if (!normalized?.videoId) throw new TypeError("A video ID is required");
  const now = Date.now();
  const backup = {
    ...normalized,
    backedUpAt: finiteOr(note.backedUpAt, now),
    reason: typeof note.reason === "string" ? note.reason : "conflict",
  };
  const storage = getStorageLocal();
  await callApi(storage?.set, storage, {
    [conflictKey(backup.videoId)]: backup,
  });
  return backup;
}

export async function loadConflictBackup(videoId) {
  const key = conflictKey(videoId);
  const storage = getStorageLocal();
  const result = await callApi(storage?.get, storage, key);
  const raw = result?.[key];
  const note = normalizeNote(raw, videoId);
  if (!note) return null;
  return {
    ...note,
    backedUpAt: finiteOr(raw?.backedUpAt, note.updatedAt),
    reason: typeof raw?.reason === "string" ? raw.reason : "conflict",
  };
}

export async function deleteConflictBackup(videoId) {
  const storage = getStorageLocal();
  await callApi(storage?.remove, storage, conflictKey(videoId));
}

export function normalizeNote(raw, videoId) {
  if (!raw || typeof raw !== "object") return null;
  const now = Date.now();
  const storedHtml = typeof raw.html === "string" ? sanitizeHtml(raw.html) : "";
  const content =
    typeof raw.content === "string"
      ? raw.content
      : storedHtml
        ? htmlToPlainText(storedHtml)
        : "";
  const html =
    storedHtml && htmlToPlainText(storedHtml).trim()
      ? storedHtml
      : plainTextToHtml(content);
  const createdAt = finiteOr(raw.createdAt, now);
  return {
    videoId: typeof raw.videoId === "string" && raw.videoId ? raw.videoId : videoId,
    title: typeof raw.title === "string" ? raw.title : "",
    channel: typeof raw.channel === "string" ? raw.channel : "",
    url: typeof raw.url === "string" ? raw.url : "",
    content,
    html,
    createdAt,
    updatedAt: finiteOr(raw.updatedAt, createdAt),
    lastExportedAt: Number.isFinite(raw.lastExportedAt)
      ? raw.lastExportedAt
      : null,
    lastExportedHash:
      typeof raw.lastExportedHash === "string" ? raw.lastExportedHash : null,
  };
}

function finiteOr(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}
