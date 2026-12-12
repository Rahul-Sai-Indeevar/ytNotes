import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_SETTINGS,
  MIN_HEIGHT,
  MIN_WIDTH,
  normalizeSettings,
} from "../../src/shared/storage.js";

test("missing settings fall back to defaults", () => {
  const settings = normalizeSettings(undefined);
  assert.equal(settings.open, DEFAULT_SETTINGS.open);
  assert.equal(settings.minimized, DEFAULT_SETTINGS.minimized);
  assert.equal(settings.width, DEFAULT_SETTINGS.width);
  assert.equal(settings.height, DEFAULT_SETTINGS.height);
  assert.equal(settings.opacity, DEFAULT_SETTINGS.opacity);
  assert.equal(settings.x, null);
  assert.equal(settings.y, null);
});

test("dimensions, opacity and font size are clamped", () => {
  const settings = normalizeSettings({
    width: 10,
    height: 99_999,
    opacity: 0.1,
    fontSize: 99,
  });
  assert.equal(settings.width, MIN_WIDTH);
  assert.equal(settings.height, 2400);
  assert.equal(settings.opacity, 0.5);
  assert.equal(settings.fontSize, 20);
  assert.ok(settings.height >= MIN_HEIGHT);
});

test("invalid coordinates reset to null", () => {
  const settings = normalizeSettings({ x: "left", y: Number.NaN });
  assert.equal(settings.x, null);
  assert.equal(settings.y, null);
});

test("valid geometry and booleans survive normalization", () => {
  const settings = normalizeSettings({
    version: 99,
    open: false,
    minimized: true,
    x: 12.5,
    y: 40,
    width: 420,
    height: 500,
    opacity: 0.75,
    fontSize: 15,
  });
  assert.equal(settings.version, 1);
  assert.equal(settings.open, false);
  assert.equal(settings.minimized, true);
  assert.equal(settings.x, 12.5);
  assert.equal(settings.y, 40);
  assert.equal(settings.width, 420);
  assert.equal(settings.height, 500);
  assert.equal(settings.opacity, 0.75);
  assert.equal(settings.fontSize, 15);
});

test("non-boolean open/minimized values use defaults", () => {
  const settings = normalizeSettings({ open: "yes", minimized: 1 });
  assert.equal(settings.open, DEFAULT_SETTINGS.open);
  assert.equal(settings.minimized, DEFAULT_SETTINGS.minimized);
});

test("the saved export format is restricted to supported formats", () => {
  assert.equal(normalizeSettings({ saveFormat: "doc" }).saveFormat, "doc");
  assert.equal(
    normalizeSettings({ saveFormat: "exe" }).saveFormat,
    DEFAULT_SETTINGS.saveFormat,
  );
});
