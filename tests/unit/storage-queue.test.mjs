import assert from "node:assert/strict";
import test from "node:test";

test("consecutive settings updates merge and persist", async () => {
  const store = {};
  globalThis.chrome = {
    runtime: {},
    storage: {
      local: {
        get(key, callback) {
          callback({ [key]: store[key] });
        },
        set(payload, callback) {
          Object.assign(store, payload);
          callback();
        },
      },
    },
  };

  try {
    const { SETTINGS_KEY, getSettings, updateSettings } = await import(
      "../../src/shared/storage.js?queue-test"
    );

    const initial = await getSettings();
    assert.equal(initial.open, true);

    await updateSettings({ x: 40, y: 60 });
    await updateSettings({ width: 420 });
    const merged = await getSettings();

    assert.equal(merged.x, 40);
    assert.equal(merged.y, 60);
    assert.equal(merged.width, 420);
    assert.equal(store[SETTINGS_KEY].x, 40);
    assert.equal(store[SETTINGS_KEY].y, 60);
    assert.equal(store[SETTINGS_KEY].width, 420);
  } finally {
    delete globalThis.chrome;
  }
});
