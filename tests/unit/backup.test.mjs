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

function clearStore() {
  for (const key of Object.keys(store)) delete store[key];
}

const {
  BACKUP_VERSION,
  exportAllNotes,
  importBackup,
  validateBackup,
} = await import("../../src/shared/backup.js?backup-test");
const {
  deleteAllNotes,
  listNoteKeys,
  listNotes,
  loadNote,
  saveNote,
} = await import("../../src/shared/notes.js?backup-test");

const baseNote = {
  videoId: "abcdefghijk",
  title: "Physics 101",
  channel: "Example University",
  url: "https://www.youtube.com/watch?v=abcdefghijk",
  content: "F = ma",
  html: "F = ma",
  createdAt: 1000,
  updatedAt: 2000,
  lastExportedAt: null,
  lastExportedHash: null,
};

test("validateBackup accepts a valid backup", () => {
  const ok = validateBackup({ version: 1, notes: [] });
  assert.equal(ok.version, 1);
  assert.ok(Array.isArray(ok.notes));
});

test("validateBackup rejects bad shapes", () => {
  assert.throws(() => validateBackup(null), /JSON object/);
  assert.throws(() => validateBackup("nope"), /JSON object/);
  assert.throws(() => validateBackup({ version: 2, notes: [] }), /Unsupported backup version/);
  assert.throws(() => validateBackup({ version: 1, notes: "nope" }), /notes list/);
  assert.throws(
    () => validateBackup({ version: 1, notes: [{ title: "no video ID" }] }),
    /video ID/,
  );
});

test("exportAllNotes returns notes and settings", async () => {
  clearStore();
  await saveNote(baseNote);
  const backup = await exportAllNotes();
  assert.equal(backup.version, BACKUP_VERSION);
  assert.equal(backup.notes.length, 1);
  assert.equal(backup.notes[0].videoId, "abcdefghijk");
  assert.equal(backup.notes[0].title, "Physics 101");
  assert.equal(typeof backup.exportedAt, "number");
  assert.ok(backup.settings === null || typeof backup.settings === "object");
});

test("listNoteKeys and deleteAllNotes", async () => {
  clearStore();
  await saveNote({ ...baseNote, videoId: "key-one" });
  await saveNote({ ...baseNote, videoId: "key-two" });
  const keys = (await listNoteKeys()).sort();
  assert.deepEqual(keys, ["ytn:v1:note:key-one", "ytn:v1:note:key-two"]);

  await deleteAllNotes();
  assert.deepEqual(await listNotes(), []);
});

test("importBackup merge mode adds notes and keeps newer duplicates", async () => {
  clearStore();
  await saveNote({
    ...baseNote,
    videoId: "existing",
    updatedAt: 5000,
  });

  const result = await importBackup(
    {
      version: 1,
      notes: [
        { ...baseNote, videoId: "new-one", updatedAt: 1 },
        { ...baseNote, videoId: "existing", updatedAt: 100 },
        { ...baseNote, videoId: "existing", updatedAt: 9000 },
      ],
    },
    "merge",
  );

  assert.equal(result.imported, 2);
  assert.equal(result.skipped, 1);

  const all = await listNotes();
  assert.equal(all.length, 2);
  const existing = all.find((note) => note.videoId === "existing");
  assert.equal(existing.updatedAt, 9000);
  const byId = Object.fromEntries(all.map((note) => [note.videoId, note]));
  assert.ok(byId["new-one"]);
});

test("importBackup replace mode removes existing notes first", async () => {
  clearStore();
  await saveNote(baseNote);
  await saveNote({ ...baseNote, videoId: "to-be-removed" });

  const result = await importBackup(
    {
      version: 1,
      notes: [{ ...baseNote, videoId: "only-one" }],
    },
    "replace",
  );

  assert.equal(result.imported, 1);
  assert.equal(result.skipped, 0);

  const all = await listNotes();
  assert.deepEqual(all.map((note) => note.videoId), ["only-one"]);
});

test("importBackup invalid backup throws without touching storage", async () => {
  clearStore();
  await saveNote(baseNote);

  await assert.rejects(
    importBackup({ version: 9, notes: [] }),
    /Unsupported backup version/,
  );

  const all = await listNotes();
  assert.equal(all.length, 1);
});

test("loadNote returns null for a missing video", async () => {
  clearStore();
  assert.equal(await loadNote("does-not-exist"), null);
});
