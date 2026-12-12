import assert from "node:assert/strict";
import test from "node:test";

const store = {};
globalThis.chrome = {
  runtime: {},
  storage: {
    local: {
      get(keys, callback) {
        if (keys === null) {
          callback({ ...store });
          return;
        }
        callback({ [keys]: store[keys] });
      },
      set(payload, callback) {
        Object.assign(store, payload);
        callback();
      },
      remove(keys, callback) {
        for (const key of Array.isArray(keys) ? keys : [keys]) {
          delete store[key];
        }
        callback();
      },
    },
  },
};

const {
  CONFLICT_PREFIX,
  NOTE_PREFIX,
  conflictKey,
  noteKey,
  normalizeNote,
  deleteConflictBackup,
  deleteNote,
  listNotes,
  loadConflictBackup,
  loadNote,
  saveConflictBackup,
  saveNote,
} = await import("../../src/shared/notes.js?notes-test");

test("note keys are namespaced by schema version and video ID", () => {
  assert.equal(noteKey("abcdefghijk"), `${NOTE_PREFIX}abcdefghijk`);
  assert.match(noteKey("abcdefghijk"), /^ytn:v1:note:abcdefghijk$/);
});

test("conflict backups use a separate namespace and round-trip safely", async () => {
  const videoId = "conflict001";
  assert.equal(conflictKey(videoId), `${CONFLICT_PREFIX}${videoId}`);

  const backup = await saveConflictBackup({
    videoId,
    title: "Recovered lecture",
    url: "https://www.youtube.com/watch?v=conflict001",
    content: "local text",
    html: '<mark data-ytn-color="blue" onclick="bad()">local text</mark>',
    createdAt: 100,
    updatedAt: 200,
    lastExportedAt: null,
    lastExportedHash: null,
    backedUpAt: 300,
    reason: "conflict",
  });

  assert.equal(backup.backedUpAt, 300);
  assert.equal(
    backup.html,
    '<mark data-ytn-color="blue" style="background-color: #b8ddff; color: #111820;">local text</mark>',
  );
  assert.deepEqual(await loadConflictBackup(videoId), backup);
  assert.equal((await listNotes()).some((note) => note.videoId === videoId), false);

  await deleteConflictBackup(videoId);
  assert.equal(await loadConflictBackup(videoId), null);
});

test("normalizeNote fills defaults and keeps content", () => {
  const note = normalizeNote(
    {
      title: "Lecture",
      content: "F = ma",
      createdAt: 100,
      updatedAt: 200,
    },
    "abcdefghijk",
  );
  assert.equal(note.videoId, "abcdefghijk");
  assert.equal(note.title, "Lecture");
  assert.equal(note.content, "F = ma");
  assert.equal(note.html, "F = ma");
  assert.equal(note.createdAt, 100);
  assert.equal(note.updatedAt, 200);
  assert.equal(note.lastExportedAt, null);
  assert.equal(note.lastExportedHash, null);
  assert.equal(note.channel, "");
  assert.equal(note.url, "");
});

test("normalizeNote migrates plain text and keeps safe highlights", () => {
  const migrated = normalizeNote(
    { content: "line one\nline two" },
    "abcdefghijk",
  );
  assert.equal(migrated.html, "line one<br>line two");

  const highlighted = normalizeNote(
    {
      content: "important",
      html: '<script>bad()</script><mark data-ytn-color="pink" onclick="bad()">important</mark>',
    },
    "abcdefghijk",
  );
  assert.equal(
    highlighted.html,
    '<mark data-ytn-color="pink" style="background-color: #ffc2d9; color: #111820;">important</mark>',
  );
});

test("normalizeNote rejects non-objects and repairs bad fields", () => {
  assert.equal(normalizeNote(null, "abcdefghijk"), null);
  assert.equal(normalizeNote("text", "abcdefghijk"), null);
  const note = normalizeNote(
    {
      content: 42,
      createdAt: Number.NaN,
      updatedAt: "yesterday",
      lastExportedAt: "soon",
      lastExportedHash: 7,
    },
    "abcdefghijk",
  );
  assert.equal(note.content, "");
  assert.ok(note.createdAt > 0);
  assert.equal(note.updatedAt, note.createdAt);
  assert.equal(note.lastExportedAt, null);
  assert.equal(note.lastExportedHash, null);
});

test("notes save, load, list and delete through storage.local", async () => {
  const note = normalizeNote(
    {
      title: "Week 1",
      content: "Newton's second law",
      createdAt: 10,
      updatedAt: 20,
    },
    "abcdefghijk",
  );

  await saveNote(note);
  assert.deepEqual(store[noteKey("abcdefghijk")], note);
  assert.deepEqual(await loadNote("abcdefghijk"), note);

  const listed = await listNotes();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].content, "Newton's second law");

  await deleteNote("abcdefghijk");
  assert.equal(await loadNote("abcdefghijk"), null);
  assert.equal((await listNotes()).length, 0);
});
