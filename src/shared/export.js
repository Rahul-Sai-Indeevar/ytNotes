import {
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
  const notesHtml = noteToHtml(note);
  const content = String(
    note?.content ?? htmlToPlainText(notesHtml),
  );

  let body;
  if (info.id === "txt") {
    body = content;
  } else if (info.id === "md") {
    body = htmlToMarkdown(notesHtml);
  } else {
    body = buildHtmlExport(notesHtml, info.id === "doc");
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

function buildHtmlExport(notesHtml, word) {
  const wordMarkup = word
    ? ' xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"'
    : "";
  const wordHead = word
    ? '<meta name="ProgId" content="Word.Document">' +
      "<!--[if gte mso 9]><xml><w:WordDocument>" +
      "<w:View>Print</w:View><w:Zoom>100</w:Zoom>" +
      "</w:WordDocument></xml><![endif]-->"
    : "";

  // Word's HTML import often ignores <mark> elements and attribute selectors in
  // <style> blocks, so convert highlights to <span> with inline background color
  // for the Word-compatible .doc export. Inline styles are preserved for both.
  let bodyHtml = notesHtml;
  if (word) {
    bodyHtml = notesHtml.replace(
      /<mark\s+data-ytn-color="([^"]+)"\s+style="([^"]*)">([\s\S]*?)<\/mark>/gi,
      (match, color, style, inner) => {
        // The style attribute from sanitizeHtml already carries
        // background-color; reuse it as-is for Word compatibility.
        return `<span style="${style}">${inner}</span>`;
      },
    );
  }

  return `<!doctype html>
<html${wordMarkup}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${wordHead}
<title>Notes</title>
<style>
  body { margin: 0; padding: 28px; color: #16181d; background: #fff; font: 11pt/1.55 Calibri, "Segoe UI", Arial, sans-serif; }
  .ytn-notes { white-space: pre-wrap; overflow-wrap: anywhere; }
  .ytn-notes mark { color: #111820; border-radius: 2px; padding: 0 1px; }
  .ytn-notes mark[data-ytn-color="yellow"] { background-color: #ffe58a; }
  .ytn-notes mark[data-ytn-color="pink"] { background-color: #ffc2d9; }
  .ytn-notes mark[data-ytn-color="blue"] { background-color: #b8ddff; }
  .ytn-notes mark[data-ytn-color="green"] { background-color: #c8f3c8; }
</style>
</head>
<body>
<div class="ytn-notes">${bodyHtml}</div>
</body>
</html>
`;
}
