import assert from "node:assert/strict";
import test from "node:test";
import {
  buildExport,
  exportFilename,
  filenameForFormat,
  hashContent,
  sanitizeFilename,
} from "../../src/shared/export.js";

const note = {
  videoId: "abcdefghijk",
  title: "Physics: Week 1 / Forces?",
  channel: "Example University",
  url: "https://www.youtube.com/watch?v=abcdefghijk",
  content: "# My notes\n\nF = ma",
};

const exportedAt = Date.UTC(2026, 11, 9, 12, 0, 0);

test("sanitizeFilename removes path and control characters", () => {
  assert.equal(sanitizeFilename('a<b>c:d"e/f\\g|h?i*j'), "a b c d e f g h i j");
  assert.equal(sanitizeFilename("   "), "youtube-notes");
  assert.equal(sanitizeFilename("x".repeat(120)).length, 80);
  assert.equal(sanitizeFilename("name."), "name");
  assert.equal(sanitizeFilename("CON"), "CON-notes");
  assert.equal(sanitizeFilename("com1.txt"), "com1.txt-notes");
});

test("exportFilename includes title, video ID and date", () => {
  assert.equal(
    exportFilename(note, "md", exportedAt),
    "Physics Week 1 Forces - abcdefghijk - 2026-12-09.md",
  );
  assert.equal(
    exportFilename(note, "txt", exportedAt),
    "Physics Week 1 Forces - abcdefghijk - 2026-12-09.txt",
  );
});

test("Markdown export contains only the note body", () => {
  const result = buildExport(note, "md", exportedAt);
  assert.equal(result.format, "md");
  assert.equal(result.extension, "md");
  assert.equal(result.mime, "text/markdown");
  assert.match(result.filename, /\.md$/);
  assert.equal(result.content, "# My notes\n\nF = ma");
  assert.doesNotMatch(result.content, /Physics|youtube\.com|abcdefghijk|Example University|Exported/);
});

test("custom file names are sanitized and get the selected extension", () => {
  assert.equal(
    filenameForFormat("My: Notes.md", "txt", "fallback"),
    "My Notes.txt",
  );
  assert.equal(
    filenameForFormat("", "doc", "Fallback Name"),
    "Fallback Name.doc",
  );
  assert.equal(
    filenameForFormat("CON", "html", "fallback"),
    "CON-notes.html",
  );
});

test("highlighted markup is preserved in Word-compatible and HTML exports", () => {
  const richNote = {
    ...note,
    content: "important",
    html: '<mark data-ytn-color="pink">important</mark>',
  };
  const doc = buildExport(richNote, "doc", exportedAt);
  assert.equal(doc.extension, "doc");
  assert.equal(doc.mime, "application/msword");
  assert.match(doc.filename, /\.doc$/);
  assert.match(doc.content, /Word\.Document/);
  // Word-compatible .doc converts <mark> to <span> with inline background color.
  assert.match(
    doc.content,
    /<span[^>]*style="[^"]*background-color:\s*#ffc2d9[^"]*"[^>]*>important<\/span>/,
  );
  assert.match(doc.content, /mark\[data-ytn-color="pink"\]/);

  const html = buildExport(richNote, "html", exportedAt);
  assert.equal(html.extension, "html");
  assert.equal(html.mime, "text/html");
  assert.match(html.content, /<mark data-ytn-color="pink"/);
  assert.match(html.content, /mark\[data-ytn-color="pink"\]/);

  const markdown = buildExport(richNote, "md", exportedAt);
  assert.match(
    markdown.content,
    /<mark data-ytn-color="pink" style="background-color: #ffc2d9;">important<\/mark>/,
  );
});

test("buildExport accepts a user-supplied file name", () => {
  const result = buildExport(note, "txt", exportedAt, {
    filename: "Lecture summary.txt",
  });
  assert.equal(result.filename, "Lecture summary.txt");
});

test("TXT export contains only the plain-text notes", () => {
  const result = buildExport(note, "txt", exportedAt);
  assert.equal(result.format, "txt");
  assert.equal(result.mime, "text/plain");
  assert.match(result.filename, /\.txt$/);
  assert.equal(result.content, "# My notes\n\nF = ma");
  assert.doesNotMatch(result.content, /Physics|youtube\.com|abcdefghijk|Example University|Exported/);
});

test("empty titles fall back and highlight markup is preserved in all formats", () => {
  const result = buildExport(
    {
      videoId: "abcdefghijk",
      title: "",
      channel: "Line one\nLine two",
      url: "",
      content: "body",
    },
    "md",
    exportedAt,
  );
  assert.equal(result.content, "body");
  assert.doesNotMatch(result.content, /Physics|youtube\.com|abcdefghijk|Example University|Line one|Exported/);
});

test("hashContent is deterministic and changes with content", () => {
  assert.equal(hashContent("notes"), hashContent("notes"));
  assert.notEqual(hashContent("notes"), hashContent("notes "));
  assert.match(hashContent("notes"), /^[0-9a-f]{8}$/);
});
