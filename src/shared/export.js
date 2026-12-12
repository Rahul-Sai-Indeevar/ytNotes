import {
  escapeHtml,
  htmlToMarkdown,
  htmlToPlainText,
  noteToHtml,
} from "./rich-text.js";

const INVALID_FILENAME = /[<>:"/\\|?*\u0000-\u001f]/g;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
const KNOWN_EXTENSION = /\.(?:md|markdown|txt|text|doc|docx|html|htm)$/i;

export const EXPORT_FORMATS = Object.freeze([
  {
    id: "md",
    label: "Markdown (.md)",
    extension: "md",
    mime: "text/markdown",
  },
  {
    id: "txt",
    label: "Plain text (.txt)",
    extension: "txt",
    mime: "text/plain",
  },
  {
    id: "doc",
    label: "Word-compatible (.doc)",
    extension: "doc",
    mime: "application/msword",
  },
  {
    id: "html",
    label: "Web page (.html)",
    extension: "html",
    mime: "text/html",
  },
]);

const FORMAT_BY_ID = new Map(EXPORT_FORMATS.map((format) => [format.id, format]));

export function formatInfo(format) {
  return FORMAT_BY_ID.get(String(format ?? "").toLowerCase()) ?? FORMAT_BY_ID.get("md");
}

export function normalizeFormat(format) {
  return formatInfo(format).id;
}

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

export function exportBaseName(note, exportedAt = Date.now()) {
  const title = sanitizeFilename(note?.title, "youtube-notes");
  const videoId = sanitizeFilename(note?.videoId, "video", 24);
  const date = new Date(exportedAt).toISOString().slice(0, 10);
  return `${title} - ${videoId} - ${date}`;
}

export function exportFilename(note, format = "md", exportedAt = Date.now()) {
  const extension = formatInfo(format).extension;
  return `${exportBaseName(note, exportedAt)}.${extension}`;
}

export function filenameForFormat(value, format = "md", fallback = "youtube-notes") {
  const extension = formatInfo(format).extension;
  const fallbackName = sanitizeFilename(fallback, "youtube-notes");
  const cleaned = sanitizeFilename(value, fallbackName).replace(
    KNOWN_EXTENSION,
    "",
  );
  return `${cleaned || fallbackName}.${extension}`;
}

export function buildExport(note, format = "md", exportedAt = Date.now(), options = {}) {
  const info = formatInfo(format);
  const title = singleLine(note?.title) || "YouTube lecture";
  const videoId = singleLine(note?.videoId) || "unknown";
  const url = singleLine(note?.url);
  const channel = singleLine(note?.channel);
  const notesHtml = noteToHtml(note);
  const content = String(
    note?.content ?? htmlToPlainText(notesHtml),
  );
  const metadata = {
    title,
    videoId,
    url,
    channel,
    exportedAt,
  };

  let body;
  if (info.id === "txt") {
    body = buildTextExport(metadata, content);
  } else if (info.id === "md") {
    body = buildMarkdownExport(metadata, htmlToMarkdown(notesHtml));
  } else {
    body = buildHtmlExport(metadata, notesHtml, info.id === "doc");
  }

  return {
    format: info.id,
    extension: info.extension,
    mime: info.mime,
    filename: options.filename
      ? filenameForFormat(
          options.filename,
          info.id,
          exportBaseName(note, exportedAt),
        )
      : exportFilename(note, info.id, exportedAt),
    content: body,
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

function buildMarkdownExport(meta, notes) {
  const lines = [`# ${meta.title}`, ""];
  if (meta.url) lines.push(`- **Video:** ${meta.url}`);
  lines.push(`- **Video ID:** ${meta.videoId}`);
  if (meta.channel) lines.push(`- **Channel:** ${meta.channel}`);
  lines.push(`- **Exported:** ${new Date(meta.exportedAt).toISOString()}`);
  lines.push("", "---", "", notes);
  return lines.join("\n");
}

function buildTextExport(meta, notes) {
  const lines = [meta.title, ""];
  if (meta.url) lines.push(`Video: ${meta.url}`);
  lines.push(`Video ID: ${meta.videoId}`);
  if (meta.channel) lines.push(`Channel: ${meta.channel}`);
  lines.push(`Exported: ${new Date(meta.exportedAt).toISOString()}`);
  lines.push("", "---", "", notes);
  return lines.join("\n");
}

function buildHtmlExport(meta, notesHtml, word) {
  const exported = new Date(meta.exportedAt).toISOString();
  const metaItems = [`<li><strong>Video ID:</strong> ${escapeHtml(meta.videoId)}</li>`];
  if (meta.url) {
    const href = escapeAttribute(meta.url);
    metaItems.unshift(
      `<li><strong>Video:</strong> <a href="${href}">${escapeHtml(meta.url)}</a></li>`,
    );
  }
  if (meta.channel) {
    metaItems.push(
      `<li><strong>Channel:</strong> ${escapeHtml(meta.channel)}</li>`,
    );
  }
  metaItems.push(`<li><strong>Exported:</strong> ${escapeHtml(exported)}</li>`);

  const wordMarkup = word
    ? ' xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"'
    : "";
  const wordHead = word
    ? '<meta name="ProgId" content="Word.Document">' +
      "<!--[if gte mso 9]><xml><w:WordDocument>" +
      "<w:View>Print</w:View><w:Zoom>100</w:Zoom>" +
      "</w:WordDocument></xml><![endif]-->"
    : "";

  return `<!doctype html>
<html${wordMarkup}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${wordHead}
<title>${escapeHtml(meta.title)}</title>
<style>
  body { margin: 0; padding: 28px; color: #16181d; background: #fff; font: 11pt/1.55 Calibri, "Segoe UI", Arial, sans-serif; }
  h1 { margin: 0 0 10px; font-size: 20pt; line-height: 1.2; }
  .ytn-meta { margin: 0 0 16px; padding: 0; list-style: none; color: #555b66; font-size: 9.5pt; }
  .ytn-meta li { margin: 2px 0; overflow-wrap: anywhere; }
  .ytn-rule { border: 0; border-top: 1px solid #d9dce2; margin: 16px 0; }
  .ytn-notes { white-space: pre-wrap; overflow-wrap: anywhere; }
  .ytn-notes mark { color: #111820; border-radius: 2px; padding: 0 1px; }
</style>
</head>
<body>
<article>
  <h1>${escapeHtml(meta.title)}</h1>
  <ul class="ytn-meta">${metaItems.join("")}</ul>
  <hr class="ytn-rule">
  <div class="ytn-notes">${notesHtml}</div>
</article>
</body>
</html>
`;
}

function singleLine(value) {
  return String(value ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .trim();
}

function escapeAttribute(value) {
  return escapeHtml(value).replace(/"/g, "&quot;");
}
