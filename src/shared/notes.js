import { api, callApi } from "./browser.js";
import {
  htmlToPlainText,
  plainTextToHtml,
  sanitizeHtml,
} from "./rich-text.js";

export const NOTE_PREFIX = "ytn:v1:note:";

export function noteKey(videoId) {
  return `${NOTE_PREFIX}${videoId}`;
}

export async function loadNote(videoId) {
  const key = noteKey(videoId);
  const result = await callApi(api.storage.local.get, api.storage.local, key);
  return normalizeNote(result?.[key], videoId);
}

export async function saveNote(note) {
  await callApi(api.storage.local.set, api.storage.local, {
    [noteKey(note.videoId)]: note,
  });
}

export async function deleteNote(videoId) {
  await callApi(api.storage.local.remove, api.storage.local, noteKey(videoId));
}

export async function listNotes() {
  const all = (await callApi(api.storage.local.get, api.storage.local, null)) ?? {};
  return Object.entries(all)
    .filter(([key]) => key.startsWith(NOTE_PREFIX))
    .map(([key, value]) => normalizeNote(value, key.slice(NOTE_PREFIX.length)))
    .filter(Boolean)
    .sort((a, b) => b.updatedAt - a.updatedAt);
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
