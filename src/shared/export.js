const INVALID_FILENAME = /[<>:"/\\|?*\u0000-\u001f]/g;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

export function sanitizeFilename(value, fallback = "youtube-notes", maxLength = 80) {
  const name = String(value ?? "")
    .replace(INVALID_FILENAME, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/g, "");
  let safe = name || fallback;
  if (WINDOWS_RESERVED.test(safe)) safe = `${safe}-notes`;
  return safe.slice(0, maxLength).replace(/[. ]+$/g, "") || fallback;
}

export function exportFilename(note, format = "md", exportedAt = Date.now()) {
  const title = sanitizeFilename(note?.title, "youtube-notes");
  const videoId = sanitizeFilename(note?.videoId, "video", 24);
  const date = new Date(exportedAt).toISOString().slice(0, 10);
  const extension = format === "txt" ? "txt" : "md";
  return `${title} - ${videoId} - ${date}.${extension}`;
}

export function buildExport(note, format = "md", exportedAt = Date.now()) {
  const safeFormat = format === "txt" ? "txt" : "md";
  const title = singleLine(note?.title) || "YouTube lecture";
  const videoId = singleLine(note?.videoId) || "unknown";
  const url = singleLine(note?.url);
  const channel = singleLine(note?.channel);
  const content = String(note?.content ?? "");
  const lines = [];

  if (safeFormat === "txt") {
    lines.push(title, "");
    if (url) lines.push(`Video: ${url}`);
    lines.push(`Video ID: ${videoId}`);
    if (channel) lines.push(`Channel: ${channel}`);
    lines.push(`Exported: ${new Date(exportedAt).toISOString()}`);
    lines.push("", "---", "", content);
  } else {
    lines.push(`# ${title}`, "");
    if (url) lines.push(`- **Video:** ${url}`);
    lines.push(`- **Video ID:** ${videoId}`);
    if (channel) lines.push(`- **Channel:** ${channel}`);
    lines.push(`- **Exported:** ${new Date(exportedAt).toISOString()}`);
    lines.push("", "---", "", content);
  }

  return {
    format: safeFormat,
    extension: safeFormat,
    mime: safeFormat === "txt" ? "text/plain" : "text/markdown",
    filename: exportFilename(note, safeFormat, exportedAt),
    content: lines.join("\n"),
  };
}

export function hashContent(value) {
  const text = String(value ?? "");
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function singleLine(value) {
  return String(value ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .trim();
}
