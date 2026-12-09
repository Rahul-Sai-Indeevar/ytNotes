import assert from "node:assert/strict";
import test from "node:test";
import {
  buildExport,
  exportFilename,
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

test("Markdown export includes metadata and the note body", () => {
  const result = buildExport(note, "md", exportedAt);
  assert.equal(result.format, "md");
  assert.equal(result.extension, "md");
  assert.equal(result.mime, "text/markdown");
  assert.match(result.filename, /\.md$/);
  assert.match(result.content, /^# Physics: Week 1 \/ Forces\?/);
  assert.match(result.content, /- \*\*Video:\*\* https:\/\/www\.youtube\.com/);
  assert.match(result.content, /- \*\*Video ID:\*\* abcdefghijk/);
  assert.match(result.content, /- \*\*Channel:\*\* Example University/);
  assert.match(result.content, /- \*\*Exported:\*\* 2026-12-09T12:00:00\.000Z/);
  assert.match(result.content, /# My notes\n\nF = ma$/);
});

test("TXT export uses plain metadata", () => {
  const result = buildExport(note, "txt", exportedAt);
  assert.equal(result.format, "txt");
  assert.equal(result.mime, "text/plain");
  assert.match(result.filename, /\.txt$/);
  assert.match(result.content, /^Physics: Week 1 \/ Forces\?\n\nVideo: /);
  assert.match(result.content, /Video ID: abcdefghijk/);
  assert.match(result.content, /Exported: 2026-12-09T12:00:00\.000Z/);
});

test("empty titles fall back and single-line metadata is flattened", () => {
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
  assert.match(result.content, /^# YouTube lecture/);
  assert.match(result.content, /Channel:\*\* Line one Line two/);
  assert.doesNotMatch(result.content, /Video:\*\*/);
});

test("hashContent is deterministic and changes with content", () => {
  assert.equal(hashContent("notes"), hashContent("notes"));
  assert.notEqual(hashContent("notes"), hashContent("notes "));
  assert.match(hashContent("notes"), /^[0-9a-f]{8}$/);
});
