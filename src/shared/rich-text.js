/**
 * Small, DOM-free helpers for the rich notes editor.
 *
 * The editor is a contenteditable element, but the only markup the extension
 * creates itself is `<mark>` for highlights. Everything else is reduced to a
 * tiny whitelist when a note is saved or loaded. Keeping this module free of
 * browser globals makes the storage migration and export code testable under
 * Node as well as in the extension.
 */

export const HIGHLIGHT_COLORS = Object.freeze({
  yellow: "#ffe58a",
  pink: "#ffc2d9",
  blue: "#b8ddff",
  green: "#c8f3c8",
});

export const HIGHLIGHT_LABELS = Object.freeze({
  yellow: "Yellow",
  pink: "Pink",
  blue: "Blue",
  green: "Green",
});

const COLOR_NAMES = new Set(Object.keys(HIGHLIGHT_COLORS));
const ALLOWED_TAGS = new Set([
  "br",
  "div",
  "p",
  "b",
  "strong",
  "i",
  "em",
  "u",
  "ul",
  "ol",
  "li",
  "mark",
]);
const CLOSING_BREAK_TAGS = new Set(["div", "p", "li", "ul", "ol"]);
const TAG_PATTERN = /<\/?([a-zA-Z][\w:-]*)([^>]*)>/g;
const DANGEROUS_BLOCK =
  /<(script|style|iframe|object|embed|template|noscript|svg|math)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const DANGEROUS_TAG =
  /<\/?(?:script|style|iframe|object|embed|template|noscript|svg|math)\b[^>]*>/gi;

const NAMED_ENTITIES = {
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  nbsp: " ",
  quot: '"',
};

const RGB_COLORS = new Map(
  Object.entries(HIGHLIGHT_COLORS).map(([name, hex]) => [
    hexToRgb(hex).join(","),
    name,
  ]),
);

export function sanitizeHtml(value) {
  const html = stripDangerousBlocks(value);
  if (!html) return "";

  let output = "";
  let cursor = 0;
  TAG_PATTERN.lastIndex = 0;

  for (const match of html.matchAll(TAG_PATTERN)) {
    output += html.slice(cursor, match.index);
    cursor = match.index + match[0].length;

    const name = match[1].toLowerCase();
    const attributes = match[2] ?? "";
    const isClosing = match[0].startsWith("</");

    if (!ALLOWED_TAGS.has(name)) {
      // Unknown elements are unwrapped: keep their text, drop the tag.
      continue;
    }

    if (name === "br") {
      if (!isClosing) output += "<br>";
      continue;
    }

    if (isClosing) {
      output += `</${name}>`;
      continue;
    }

    if (name === "mark") {
      const color = highlightColor(attributes);
      output += color
        ? `<mark data-ytn-color="${color}" style="background-color: ${HIGHLIGHT_COLORS[color]}; color: #111820;">`
        : "<mark>";
      continue;
    }

    output += `<${name}>`;
  }

  output += html.slice(cursor);
  return output;
}

export function plainTextToHtml(value) {
  return escapeHtml(String(value ?? "").replace(/\r\n?/g, "\n")).replace(
    /\n/g,
    "<br>",
  );
}

export function htmlToPlainText(value) {
  const html = stripDangerousBlocks(value);
  let output = "";
  let cursor = 0;
  TAG_PATTERN.lastIndex = 0;

  for (const match of html.matchAll(TAG_PATTERN)) {
    output += decodeEntities(html.slice(cursor, match.index));
    cursor = match.index + match[0].length;

    const name = match[1].toLowerCase();
    const isClosing = match[0].startsWith("</");

    if (name === "br" && !isClosing) {
      output += "\n";
    } else if (name === "li" && !isClosing) {
      output += "\n";
    } else if (CLOSING_BREAK_TAGS.has(name) && isClosing) {
      output += "\n";
    }
  }

  output += decodeEntities(html.slice(cursor));
  return normalizeText(output);
}

export function htmlToMarkdown(value) {
  const html = sanitizeHtml(value);
  let output = "";
  let cursor = 0;
  TAG_PATTERN.lastIndex = 0;

  for (const match of html.matchAll(TAG_PATTERN)) {
    output += html.slice(cursor, match.index);
    cursor = match.index + match[0].length;

    const name = match[1].toLowerCase();
    const attributes = match[2] ?? "";
    const isClosing = match[0].startsWith("</");

    if (name === "br") {
      if (!isClosing) output += "\n";
      continue;
    }

    if (name === "mark") {
      if (isClosing) {
        output += "</mark>";
      } else {
        const color = highlightColor(attributes);
        output += color
          ? `<mark data-ytn-color="${color}" style="background-color: ${HIGHLIGHT_COLORS[color]};">`
          : "<mark>";
      }
      continue;
    }

    if (name === "b" || name === "strong") {
      output += "**";
      continue;
    }

    if (name === "i" || name === "em") {
      output += "*";
      continue;
    }

    if (name === "u") {
      output += isClosing ? "</u>" : "<u>";
      continue;
    }

    if (name === "li") {
      output += isClosing ? "\n" : "- ";
      continue;
    }

    if (CLOSING_BREAK_TAGS.has(name)) {
      if (isClosing) output += "\n";
      continue;
    }
  }

  output += html.slice(cursor);
  return normalizeText(output);
}

export function noteToHtml(note) {
  const stored = typeof note?.html === "string" ? sanitizeHtml(note.html) : "";
  if (stored && htmlToPlainText(stored).trim()) return stored;
  return plainTextToHtml(note?.content ?? "");
}

export function isBlankHtml(value) {
  return htmlToPlainText(value).trim() === "";
}

export function highlightColor(attributes) {
  const source = String(attributes ?? "");
  const dataMatch = source.match(
    /\bdata-ytn-color\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i,
  );
  const named = normalizeColorName(
    dataMatch?.[1] ?? dataMatch?.[2] ?? dataMatch?.[3],
  );
  if (named) return named;

  const styleMatch = source.match(/\bbackground(?:-color)?\s*:\s*([^;"']+)/i);
  return normalizeColorName(styleMatch?.[1]);
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function normalizeColorName(value) {
  const color = String(value ?? "").trim().toLowerCase();
  if (!color) return null;
  if (COLOR_NAMES.has(color)) return color;

  const hexMatch = color.match(/^#([0-9a-f]{6})$/i);
  if (hexMatch) {
    const rgb = hexToRgb(`#${hexMatch[1]}`).join(",");
    return RGB_COLORS.get(rgb) ?? null;
  }

  const rgbMatch = color.match(
    /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*[\d.]+)?\s*\)$/i,
  );
  if (rgbMatch) {
    const rgb = rgbMatch.slice(1, 4).map((part) => Number(part)).join(",");
    return RGB_COLORS.get(rgb) ?? null;
  }

  return null;
}

function hexToRgb(hex) {
  const value = hex.replace("#", "");
  return [
    Number.parseInt(value.slice(0, 2), 16),
    Number.parseInt(value.slice(2, 4), 16),
    Number.parseInt(value.slice(4, 6), 16),
  ];
}

function decodeEntities(value) {
  return String(value ?? "")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) =>
      safeCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, decimal) =>
      safeCodePoint(Number.parseInt(decimal, 10)),
    )
    .replace(/&([a-z]+);/gi, (match, name) => NAMED_ENTITIES[name.toLowerCase()] ?? match);
}

function safeCodePoint(code) {
  if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return "";
  try {
    return String.fromCodePoint(code);
  } catch {
    return "";
  }
}

function stripDangerousBlocks(value) {
  return String(value ?? "")
    .replace(DANGEROUS_BLOCK, "")
    .replace(DANGEROUS_TAG, "");
}

function normalizeText(value) {
  return String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\n+/, "")
    .replace(/\n+$/, "");
}
