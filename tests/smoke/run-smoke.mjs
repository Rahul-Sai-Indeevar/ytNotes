import { chromium } from "playwright";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const extensionPath = join(root, "dist/chrome");

if (!existsSync(join(extensionPath, "manifest.json"))) {
  console.error("Build the extension first: npm run build");
  process.exit(1);
}

const fixture = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>Fake Lecture - YouTube</title></head>
  <body>
    <main><h1>Fake YouTube watch page</h1><video></video></main>
  </body>
</html>`;

const watchUrl = "https://www.youtube.com/watch?v=abcdefghijk";
const homeUrl = "https://www.youtube.com/";
const results = [];
let failed = false;

// Chrome 158+ blocks `--load-extension` on the branded build, so automated
// Chromium coverage uses Chrome for Testing (`channel: "chromium"`). The
// branded Chrome and Edge are covered by manual loading in the QA matrix.
for (const [name, channel] of [
  ["Chromium (Chrome engine)", "chromium"],
  ["Edge", "msedge"],
]) {
  const profile = mkdtempSync(join(tmpdir(), "yt-notes-smoke-"));
  let context;
  try {
    context = await chromium.launchPersistentContext(profile, {
      channel,
      headless: true,
      args: [
        `--disable-extensions-except=${extensionPath}`,
        `--load-extension=${extensionPath}`,
        "--no-first-run",
        "--no-default-browser-check",
      ],
    });

    await context.route("https://www.youtube.com/**", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: fixture,
      }),
    );

    const page = await context.newPage();
    await page.bringToFront();
    await page.goto(watchUrl, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("lecture-notes-host", {
      state: "attached",
      timeout: 10_000,
    });

    const shadowText = await page
      .locator("lecture-notes-host")
      .evaluate((host) => host.shadowRoot?.textContent ?? "");

    const mountedOnWatch = shadowText.includes("Scaffold active");

    await page
      .locator("lecture-notes-host")
      .evaluate((host) => host.shadowRoot?.querySelector("button")?.click());
    await page.waitForSelector("lecture-notes-host", {
      state: "detached",
      timeout: 5_000,
    });

    // Exercise the background → content-script toggle path. This is the same
    // path used by the action button and the keyboard command.
    let toggleWorked = null;
    const worker = context.serviceWorkers()[0];
    if (worker) {
      await worker.evaluate(async () => {
        const [tab] = await chrome.tabs.query({
          active: true,
          currentWindow: true,
        });
        await chrome.tabs.sendMessage(tab.id, { type: "toggle-panel" });
      });
      await page.waitForSelector("lecture-notes-host", {
        state: "attached",
        timeout: 5_000,
      });
      await worker.evaluate(async () => {
        const [tab] = await chrome.tabs.query({
          active: true,
          currentWindow: true,
        });
        await chrome.tabs.sendMessage(tab.id, { type: "toggle-panel" });
      });
      await page.waitForSelector("lecture-notes-host", {
        state: "detached",
        timeout: 5_000,
      });
      toggleWorked = true;
    }

    await page.goto(homeUrl, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(500);
    const mountedOnHome = (await page.locator("lecture-notes-host").count()) > 0;

    const pass =
      mountedOnWatch && !mountedOnHome && (toggleWorked === null || toggleWorked);
    if (!pass) failed = true;
    results.push({
      browser: name,
      mountedOnWatch,
      backgroundToggle: toggleWorked,
      mountedOnHome,
      pass,
    });
    console.log(
      `${name}: watch=${mountedOnWatch ? "mounted" : "MISSING"} toggle=${
        toggleWorked === null ? "not tested" : toggleWorked ? "ok" : "FAILED"
      } home=${mountedOnHome ? "MOUNTED (bad)" : "hidden"}`,
    );
  } catch (error) {
    failed = true;
    results.push({ browser: name, error: error.message });
    console.error(`${name}: ${error.message}`);
  } finally {
    await context?.close().catch(() => {});
    rmSync(profile, { recursive: true, force: true });
  }
}

console.log(JSON.stringify({ when: new Date().toISOString(), results }, null, 2));
if (failed) process.exitCode = 1;
