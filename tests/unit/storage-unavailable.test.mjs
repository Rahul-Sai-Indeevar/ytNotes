import assert from "node:assert/strict";
import test from "node:test";

test("settings and notes fail softly when extension storage is unavailable", async () => {
  globalThis.chrome = { runtime: {} };
  try {
    const { DEFAULT_SETTINGS, getSettings, updateSettings } = await import(
      "../../src/shared/storage.js?storage-unavailable-test"
    );
    const { loadNote, saveNote } = await import(
      "../../src/shared/notes.js?storage-unavailable-test"
    );

    const initial = await getSettings();
    assert.equal(initial.width, DEFAULT_SETTINGS.width);
    assert.equal(initial.open, DEFAULT_SETTINGS.open);

    const updated = await updateSettings({ width: 420 });
    assert.equal(updated.width, 420);

    await assert.rejects(
      loadNote("abcdefghijk"),
      /WebExtension API is unavailable/,
    );
    await assert.rejects(
      saveNote({ videoId: "abcdefghijk", content: "text", html: "text" }),
      /WebExtension API is unavailable/,
    );
  } finally {
    delete globalThis.chrome;
  }
});
