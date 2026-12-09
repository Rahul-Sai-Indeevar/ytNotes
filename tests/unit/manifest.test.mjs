import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const readJson = (path) => JSON.parse(readFileSync(join(root, path), "utf8"));

const base = readJson("src/manifest/base.json");
const chrome = readJson("src/manifest/chrome.json");
const firefox = readJson("src/manifest/firefox.json");
const pkg = readJson("package.json");

test("content script runs early on YouTube only", () => {
  assert.equal(base.content_scripts.length, 1);
  const script = base.content_scripts[0];
  assert.deepEqual(script.matches, ["https://www.youtube.com/*"]);
  assert.equal(script.run_at, "document_start");
  assert.equal(script.all_frames, false);
});

test("permissions stay minimal", () => {
  assert.deepEqual(base.permissions.sort(), ["activeTab", "storage"]);
  assert.deepEqual(base.host_permissions, ["https://www.youtube.com/*"]);
  assert.ok(!base.permissions.includes("tabs"));
  assert.ok(!base.permissions.includes("downloads"));
});

test("Chromium uses an MV3 service worker", () => {
  assert.equal(chrome.background.service_worker, "background.js");
  assert.equal(chrome.background.scripts, undefined);
  assert.match(chrome.minimum_chrome_version, /^\d+$/);
});

test("Firefox uses an event page and declares no data collection", () => {
  assert.deepEqual(firefox.background.scripts, ["background.js"]);
  assert.equal(firefox.background.service_worker, undefined);
  assert.ok(firefox.browser_specific_settings.gecko.id.includes("@"));
  assert.deepEqual(
    firefox.browser_specific_settings.gecko.data_collection_permissions,
    { required: ["none"] },
  );
});

test("package version is a valid extension version", () => {
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
});
