import { chromium } from "playwright";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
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
  <head>
    <meta charset="utf-8" />
    <meta property="og:title" content="Fake Lecture" />
    <title>Fake Lecture - YouTube</title>
  </head>
  <body>
    <main>
      <h1>Fake YouTube watch page</h1>
      <div id="movie_player"><video></video></div>
    </main>
    <lecture-notes-host id="stale-host" data-stale="true"></lecture-notes-host>
    <script>
      window.__pageKeyEvents = 0;
      window.addEventListener("keydown", () => { window.__pageKeyEvents += 1; });
    </script>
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
      acceptDownloads: true,
      args: [
        `--disable-extensions-except=${extensionPath}`,
        `--load-extension=${extensionPath}`,
        "--no-first-run",
        "--no-default-browser-check",
      ],
    });

    await context.grantPermissions(["clipboard-read", "clipboard-write"], {
      origin: "https://www.youtube.com",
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
    await page.waitForSelector("lecture-notes-host[data-lecture-notes-panel]", {
      state: "attached",
      timeout: 10_000,
    });

    const host = page.locator("lecture-notes-host[data-lecture-notes-panel]");
    const mode = async () => host.getAttribute("data-mode");
    const shadowText = async () =>
      host.evaluate((node) => node.shadowRoot?.textContent ?? "");
    const editorText = async () =>
      host.evaluate(
        (node) => node.querySelector(".ytn-editor-input")?.innerText ?? null,
      );

    const staleHostRemoved = await page
      .waitForFunction(
        () =>
          !document.getElementById("stale-host") &&
          document.querySelectorAll("lecture-notes-host").length === 1,
        null,
        { timeout: 3_000 },
      )
      .then(() => true)
      .catch(() => false);
    const mountedOnWatch = (await mode()) === "open" &&
      (await shadowText()).includes("Notes");

    // Typing must work and must not reach the page-level shortcut listener.
    await host.evaluate((node) => {
      const editor = node.querySelector(".ytn-editor-input");
      editor.focus();
      editor.innerHTML = "";
    });
    await page.keyboard.type("a b");
    const typedValue = await editorText();
    const pageKeyEvents = await page.evaluate(() => window.__pageKeyEvents);

    // The content host must migrate into the fullscreen player and return to
    // the body when fullscreen ends. The fake player uses the same class that
    // YouTube adds to its real fullscreen player.
    let fullscreenMigrationWorked = false;
    if (mountedOnWatch) {
      await page.evaluate(() => {
        document.getElementById("movie_player").classList.add("ytp-fullscreen");
        document.dispatchEvent(new Event("fullscreenchange"));
      });
      const enteredFullscreen = await page
        .waitForFunction(
          () => {
            const host = document.querySelector(
              "lecture-notes-host[data-lecture-notes-panel]",
            );
            return (
              host?.parentElement === document.getElementById("movie_player")
            );
          },
          null,
          { timeout: 3_000 },
        )
        .then(() => true)
        .catch(() => false);
      const visibleInFullscreen = await host.isVisible().catch(() => false);

      await page.evaluate(() => {
        document
          .getElementById("movie_player")
          .classList.remove("ytp-fullscreen");
        document.dispatchEvent(new Event("fullscreenchange"));
      });
      const exitedFullscreen = await page
        .waitForFunction(
          () => {
            const host = document.querySelector(
              "lecture-notes-host[data-lecture-notes-panel]",
            );
            return host?.parentElement === document.body;
          },
          null,
          { timeout: 3_000 },
        )
        .then(() => true)
        .catch(() => false);
      const visibleAfterFullscreen = await host.isVisible().catch(() => false);
      fullscreenMigrationWorked =
        enteredFullscreen &&
        visibleInFullscreen &&
        exitedFullscreen &&
        visibleAfterFullscreen;
      if (!fullscreenMigrationWorked) failed = true;
      console.log(
        `  fullscreen migration: ${
          fullscreenMigrationWorked ? "ok" : "FAIL"
        } (in=${enteredFullscreen}, out=${exitedFullscreen})`,
      );
    }

    // If YouTube removes the host while rebuilding its watch page, the
    // watchdog must reattach the existing panel without losing the editor.
    let watchdogWorked = false;
    if (mountedOnWatch) {
      await host.evaluate((node) => node.remove()).catch(() => {});
      await page.waitForTimeout(1_500);
      watchdogWorked = await page
        .waitForFunction(
          () => {
            const host = document.querySelector(
              "lecture-notes-host[data-lecture-notes-panel]",
            );
            return Boolean(host?.isConnected);
          },
          null,
          { timeout: 3_000 },
        )
        .then(() => true)
        .catch(() => false);
      const textAfterWatchdog = await editorText();
      watchdogWorked = watchdogWorked && textAfterWatchdog === "a b";
      if (!watchdogWorked) failed = true;
      console.log(
        `  mount watchdog: ${
          watchdogWorked ? "ok" : `FAIL (${JSON.stringify(textAfterWatchdog)})`
        }`,
      );
    }

    // Miniplayer mode hides the panel; leaving it restores the same draft.
    let miniplayerWorked = false;
    if (mountedOnWatch) {
      const hidden = await page.evaluate(async () => {
        const miniplayer = document.createElement("ytd-miniplayer");
        miniplayer.id = "test-miniplayer";
        miniplayer.setAttribute("active", "");
        document.body.append(miniplayer);
        document.dispatchEvent(new Event("yt-page-data-updated"));
        await new Promise((resolve) => setTimeout(resolve, 500));
        const host = document.querySelector(
          "lecture-notes-host[data-lecture-notes-panel]",
        );
        return getComputedStyle(host).display === "none";
      });
      const restored = await page.evaluate(async () => {
        document.getElementById("test-miniplayer")?.remove();
        document.dispatchEvent(new Event("yt-page-data-updated"));
        await new Promise((resolve) => setTimeout(resolve, 500));
        const host = document.querySelector(
          "lecture-notes-host[data-lecture-notes-panel]",
        );
        return (
          Boolean(host) &&
          getComputedStyle(host).display !== "none" &&
          host.querySelector(".ytn-editor-input")?.innerText === "a b"
        );
      });
      miniplayerWorked = hidden && restored;
      if (!miniplayerWorked) failed = true;
      console.log(
        `  miniplayer hide/restore: ${
          miniplayerWorked ? "ok" : `FAIL (hidden=${hidden}, restored=${restored})`
        }`,
      );
    }

    // Minimize and restore.
    await page
      .locator('lecture-notes-host[data-lecture-notes-panel] .ytn-button[data-action="minimize"]')
      .click();
    await page.waitForTimeout(100);
    const minimizedBox = await host.boundingBox();
    const minimized = Boolean(minimizedBox && minimizedBox.height <= 50);
    await page
      .locator('lecture-notes-host[data-lecture-notes-panel] .ytn-button[data-action="minimize"]')
      .click();
    await page.waitForTimeout(100);

    // Close prompts before closing an unexported draft. Close without a
    // download, then reopen from the launcher.
    await page
      .locator('lecture-notes-host[data-lecture-notes-panel] .ytn-button[data-action="close"]')
      .click();
    const closePromptWorked = await page
      .waitForFunction(
        () => {
          const host = document.querySelector("lecture-notes-host[data-lecture-notes-panel]");
          const dialog = host?.shadowRoot?.querySelector(".ytn-dialog-backdrop");
          return Boolean(dialog && !dialog.hidden);
        },
        null,
        { timeout: 3_000 },
      )
      .then(() => true)
      .catch(() => false);
    await page
      .locator(
        'lecture-notes-host[data-lecture-notes-panel] .ytn-dialog-button[data-action="close"]',
      )
      .click();
    await page.waitForFunction(
      () =>
        document.querySelector("lecture-notes-host[data-lecture-notes-panel]")?.dataset.mode === "closed",
    );
    const closedMode = (await mode()) === "closed";
    const panelHiddenWhenClosed = await page
      .locator("lecture-notes-host[data-lecture-notes-panel] .ytn-panel")
      .isVisible()
      .then((visible) => !visible);

    await page.locator("lecture-notes-host[data-lecture-notes-panel] .ytn-launcher").click();
    await page.waitForFunction(
      () =>
        document.querySelector("lecture-notes-host[data-lecture-notes-panel]")?.dataset.mode === "open",
    );
    const launcherReopened = (await mode()) === "open";

    // Apply a colored highlight to the whole draft. The saved note must retain
    // the mark and restore it after a reload.
    let highlightWorked = false;
    await host.evaluate((node) => {
      const editor = node.querySelector(".ytn-editor-input");
      const range = document.createRange();
      range.selectNodeContents(editor);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    });
    await page
      .locator('lecture-notes-host[data-lecture-notes-panel] .ytn-swatch[data-color="yellow"]')
      .click();
    await page.waitForFunction(
      () =>
        Boolean(
          document.querySelector(
            'lecture-notes-host[data-lecture-notes-panel] .ytn-editor-input mark[data-ytn-color="yellow"]',
          ),
        ),
      null,
      { timeout: 3_000 },
    );

    // Remove the highlight, then apply it again for the persistence check.
    await host.evaluate((node) => {
      const editor = node.querySelector(".ytn-editor-input");
      const mark = editor.querySelector("mark");
      const range = document.createRange();
      range.selectNodeContents(mark);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    });
    await page.locator("lecture-notes-host[data-lecture-notes-panel] .ytn-swatch-clear").click();
    await page.waitForFunction(
      () =>
        !document.querySelector(
          "lecture-notes-host[data-lecture-notes-panel] .ytn-editor-input mark",
        ),
      null,
      { timeout: 3_000 },
    );
    await host.evaluate((node) => {
      const editor = node.querySelector(".ytn-editor-input");
      const range = document.createRange();
      range.selectNodeContents(editor);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    });
    await page
      .locator('lecture-notes-host[data-lecture-notes-panel] .ytn-swatch[data-color="yellow"]')
      .click();
    await page.waitForFunction(
      () =>
        Boolean(
          document.querySelector(
            'lecture-notes-host[data-lecture-notes-panel] .ytn-editor-input mark[data-ytn-color="yellow"]',
          ),
        ),
      null,
      { timeout: 3_000 },
    );

    // Recolor the selected mark, then return it to yellow for persistence.
    await host.evaluate((node) => {
      const mark = node.querySelector(".ytn-editor-input mark");
      const range = document.createRange();
      range.selectNodeContents(mark);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    });
    await page
      .locator('lecture-notes-host[data-lecture-notes-panel] .ytn-swatch[data-color="pink"]')
      .click();
    await page.waitForFunction(
      () =>
        Boolean(
          document.querySelector(
            'lecture-notes-host[data-lecture-notes-panel] .ytn-editor-input mark[data-ytn-color="pink"]',
          ),
        ),
      null,
      { timeout: 3_000 },
    );
    await host.evaluate((node) => {
      const editor = node.querySelector(".ytn-editor-input");
      const range = document.createRange();
      range.selectNodeContents(editor);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    });
    await page
      .locator('lecture-notes-host[data-lecture-notes-panel] .ytn-swatch[data-color="yellow"]')
      .click();
    await page.waitForFunction(
      () =>
        Boolean(
          document.querySelector(
            'lecture-notes-host[data-lecture-notes-panel] .ytn-editor-input mark[data-ytn-color="yellow"]',
          ),
        ),
      null,
      { timeout: 3_000 },
    );
    highlightWorked = true;
    await page.waitForTimeout(700);

    // Download through the format dialog. The user picks both the format and
    // the file name; this test chooses TXT and a custom name.
    let downloadWorked = false;
    await page
      .locator('lecture-notes-host[data-lecture-notes-panel] .ytn-button[data-action="save"]')
      .click();
    await page
      .locator("lecture-notes-host[data-lecture-notes-panel] .ytn-export-format")
      .waitFor({ state: "visible", timeout: 3_000 });
    await page
      .locator("lecture-notes-host[data-lecture-notes-panel] .ytn-export-format")
      .selectOption("txt");
    await page
      .locator("lecture-notes-host[data-lecture-notes-panel] .ytn-export-name")
      .fill("My Custom Notes");
    const downloadPromise = page
      .waitForEvent("download", { timeout: 5_000 })
      .catch(() => null);
    await page
      .locator('lecture-notes-host[data-lecture-notes-panel] .ytn-dialog-button[data-action="download"]')
      .click();
    const download = await downloadPromise;
    if (download) {
      const filename = download.suggestedFilename();
      const path = await download.path();
      const text = path ? readFileSync(path, "utf8") : "";
      downloadWorked =
        filename === "My Custom Notes.txt" &&
        text.includes("a b") &&
        !text.includes("Fake Lecture") &&
        !text.includes("Video ID: abcdefghijk");
      console.log(
        `  download: ${downloadWorked ? "ok" : "FAIL"} (${filename})`,
      );
    }
    if (!downloadWorked) failed = true;

    // Copy must place only the notes on the clipboard, with no title/URL/
    // timestamp metadata.
    await page
      .locator('lecture-notes-host[data-lecture-notes-panel] .ytn-button[data-action="copy"]')
      .click();
    await page.waitForTimeout(250);
    const clipboardText = await page
      .evaluate(() => navigator.clipboard.readText())
      .catch(() => null);
    const clipboardWorked = clipboardText === "a b";
    if (!clipboardWorked) failed = true;
    console.log(
      `  clipboard notes only: ${
        clipboardWorked ? "ok" : `FAIL (${JSON.stringify(clipboardText)})`
      }`,
    );

    await page.waitForTimeout(700);
    await page
      .locator('lecture-notes-host[data-lecture-notes-panel] .ytn-button[data-action="close"]')
      .click();
    await page.waitForTimeout(400);
    const noPromptAfterExport = await page
      .evaluate(() => {
        const host = document.querySelector("lecture-notes-host[data-lecture-notes-panel]");
        const dialog = host?.shadowRoot?.querySelector(".ytn-dialog-backdrop");
        return host?.dataset.mode === "closed" && Boolean(dialog?.hidden);
      })
      .catch(() => false);
    if (!noPromptAfterExport) failed = true;
    console.log(
      `  close after export: ${noPromptAfterExport ? "ok (no prompt)" : "FAIL"}`,
    );
    await page.locator("lecture-notes-host[data-lecture-notes-panel] .ytn-launcher").click();
    await page.waitForFunction(
      () =>
        document.querySelector("lecture-notes-host[data-lecture-notes-panel]")?.dataset.mode === "open",
    );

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
      await page.waitForFunction(
        () =>
          document.querySelector("lecture-notes-host[data-lecture-notes-panel]")?.dataset.mode ===
          "closed",
      );
      await worker.evaluate(async () => {
        const [tab] = await chrome.tabs.query({
          active: true,
          currentWindow: true,
        });
        await chrome.tabs.sendMessage(tab.id, { type: "toggle-panel" });
      });
      await page.waitForFunction(
        () =>
          document.querySelector("lecture-notes-host[data-lecture-notes-panel]")?.dataset.mode === "open",
      );
      toggleWorked = true;
    }

    // Drag the panel, wait for the settings write, then reload and verify the
    // geometry, open state and per-video draft were restored from storage.
    let geometryRestored = null;
    let draftRestored = false;
    let conflictWorked = false;
    let clearDialogWorked = false;
    let clearUndoWorked = false;
    let draftRestoredAfterUndo = false;
    const beforeDrag = await host.boundingBox();
    if (beforeDrag) {
      await page.mouse.move(beforeDrag.x + 60, beforeDrag.y + 22);
      await page.mouse.down();
      await page.mouse.move(
        beforeDrag.x + 60 - 120,
        beforeDrag.y + 22 - 24,
        { steps: 8 },
      );
      await page.mouse.up();
      await page.waitForTimeout(500);
      const afterDrag = await host.boundingBox();
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForSelector("lecture-notes-host[data-lecture-notes-panel]", {
        state: "attached",
        timeout: 10_000,
      });
      await page.waitForTimeout(400);
      const afterReload = await page.locator("lecture-notes-host[data-lecture-notes-panel]").boundingBox();
      geometryRestored = Boolean(
        afterDrag &&
          afterReload &&
          Math.abs(afterDrag.x - afterReload.x) <= 2 &&
          Math.abs(afterDrag.y - afterReload.y) <= 2 &&
          (await page
            .locator("lecture-notes-host[data-lecture-notes-panel]")
            .getAttribute("data-mode")) === "open",
      );
      draftRestored = await page
        .waitForFunction(
          () => {
            const editor = document.querySelector(
              "lecture-notes-host[data-lecture-notes-panel] .ytn-editor-input",
            );
            return (
              editor?.innerText === "a b" &&
              Boolean(editor.querySelector('mark[data-ytn-color="yellow"]'))
            );
          },
          null,
          { timeout: 3_000 },
        )
        .then(() => true)
        .catch(() => false);
      if (!geometryRestored || !draftRestored) failed = true;
      console.log(
        `  geometry persisted: ${geometryRestored ? "ok" : "FAIL"} (${afterDrag?.x},${afterDrag?.y} → ${afterReload?.x},${afterReload?.y})`,
      );
      console.log(`  draft restored: ${draftRestored ? "ok" : "FAIL"}`);
    }

    // Simulate another tab writing the same note while this tab has unsaved
    // edits. The panel must preserve the local text and show the conflict bar
    // instead of silently overwriting either version.
    if (draftRestored && worker) {
      const key = "ytn:v1:note:abcdefghijk";
      const externalNote = {
        videoId: "abcdefghijk",
        title: "Fake Lecture",
        channel: "",
        url: watchUrl,
        content: "remote",
        createdAt: Date.now() - 1_000,
        updatedAt: Date.now(),
        lastExportedAt: null,
        lastExportedHash: null,
      };

      await host.evaluate((node) => {
        const editor = node.querySelector(".ytn-editor-input");
        editor.innerHTML = "a b local";
        editor.dispatchEvent(new Event("input", { bubbles: true }));
        editor.focus();
      });
      await worker.evaluate(
        async ({ noteKey, note }) => {
          await chrome.storage.local.set({ [noteKey]: note });
        },
        { noteKey: key, note: externalNote },
      );

      const conflictVisible = await page
        .waitForFunction(
          () => {
            const host = document.querySelector("lecture-notes-host[data-lecture-notes-panel]");
            const bar = host?.shadowRoot?.querySelector(
              ".ytn-conflict:not(.ytn-recovery)",
            );
            return Boolean(bar && !bar.hidden);
          },
          null,
          { timeout: 3_000 },
        )
        .then(() => true)
        .catch(() => false);
      const localValue = await editorText();
      await page
        .locator(
          'lecture-notes-host[data-lecture-notes-panel] .ytn-conflict:not(.ytn-recovery) .ytn-mini-button[data-action="reload"]',
        )
        .click();
      const synced = await page
        .waitForFunction(
          () =>
            document.querySelector(
              "lecture-notes-host[data-lecture-notes-panel] .ytn-editor-input",
            )?.innerText === "remote",
          null,
          { timeout: 3_000 },
        )
        .then(() => true)
        .catch(() => false);
      const conflictHidden = await page
        .locator(
          "lecture-notes-host[data-lecture-notes-panel] .ytn-conflict:not(.ytn-recovery)",
        )
        .isVisible()
        .then((visible) => !visible)
        .catch(() => false);
      conflictWorked =
        conflictVisible && localValue === "a b local" && synced && conflictHidden;
      console.log(
        `  multi-tab conflict: ${conflictWorked ? "ok" : "FAIL"} (visible=${conflictVisible}, local=${JSON.stringify(localValue)}, reloaded=${synced})`,
      );
    }
    if (!conflictWorked) failed = true;

    // A conflict followed by navigation must preserve the local version as a
    // recoverable backup instead of silently dropping it.
    let conflictRecoveryWorked = false;
    let expectedRestoredValue = "remote";
    if (conflictWorked && worker) {
      const key = "ytn:v1:note:abcdefghijk";
      const backupKey = "ytn:v1:conflict:abcdefghijk";
      const externalNote = {
        videoId: "abcdefghijk",
        title: "Fake Lecture",
        channel: "",
        url: watchUrl,
        content: "remote2",
        createdAt: Date.now() - 1_000,
        updatedAt: Date.now(),
        lastExportedAt: null,
        lastExportedHash: null,
      };

      await host.evaluate((node) => {
        const editor = node.querySelector(".ytn-editor-input");
        editor.innerHTML = "backup me";
        editor.dispatchEvent(new Event("input", { bubbles: true }));
        editor.focus();
      });
      await worker.evaluate(
        async ({ noteKey, note }) => {
          await chrome.storage.local.set({ [noteKey]: note });
        },
        { noteKey: key, note: externalNote },
      );
      const secondConflictVisible = await page
        .waitForFunction(
          () => {
            const host = document.querySelector(
              "lecture-notes-host[data-lecture-notes-panel]",
            );
            const bar = host?.shadowRoot?.querySelector(
              ".ytn-conflict:not(.ytn-recovery)",
            );
            return Boolean(bar && !bar.hidden);
          },
          null,
          { timeout: 3_000 },
        )
        .then(() => true)
        .catch(() => false);

      await page.evaluate(() => {
        history.pushState({}, "", "/watch?v=zzzzzzzzzzz");
        document.dispatchEvent(new Event("yt-navigate-finish"));
      });
      const switchedAway = await page
        .waitForFunction(
          () => {
            const editor = document.querySelector(
              "lecture-notes-host[data-lecture-notes-panel] .ytn-editor-input",
            );
            return editor?.innerText === "";
          },
          null,
          { timeout: 4_000 },
        )
        .then(() => true)
        .catch(() => false);

      await page.evaluate(() => {
        history.pushState({}, "", "/watch?v=abcdefghijk");
        document.dispatchEvent(new Event("yt-navigate-finish"));
      });
      const recoveryVisible = await page
        .waitForFunction(
          () => {
            const host = document.querySelector(
              "lecture-notes-host[data-lecture-notes-panel]",
            );
            const bar = host?.shadowRoot?.querySelector(".ytn-recovery");
            const editor = host?.querySelector(".ytn-editor-input");
            return Boolean(bar && !bar.hidden) && editor?.innerText === "remote2";
          },
          null,
          { timeout: 5_000 },
        )
        .then(() => true)
        .catch(() => false);

      await page
        .locator(
          'lecture-notes-host[data-lecture-notes-panel] .ytn-recovery .ytn-mini-button[data-action="restore"]',
        )
        .click()
        .catch(() => {});
      const restoredLocal = await page
        .waitForFunction(
          () =>
            document.querySelector(
              "lecture-notes-host[data-lecture-notes-panel] .ytn-editor-input",
            )?.innerText === "backup me",
          null,
          { timeout: 3_000 },
        )
        .then(() => true)
        .catch(() => false);
      await page.waitForTimeout(800);
      const savedContent = await worker
        .evaluate(
          async (storageKey) =>
            (await chrome.storage.local.get(storageKey))[storageKey]?.content,
          key,
        )
        .catch(() => null);
      const backupCleared = await worker
        .evaluate(
          async (storageKey) =>
            !(await chrome.storage.local.get(storageKey))[storageKey],
          backupKey,
        )
        .catch(() => false);

      conflictRecoveryWorked =
        secondConflictVisible &&
        switchedAway &&
        recoveryVisible &&
        restoredLocal &&
        savedContent === "backup me" &&
        backupCleared;
      if (conflictRecoveryWorked) expectedRestoredValue = "backup me";
      if (!conflictRecoveryWorked) failed = true;
      console.log(
        `  conflict backup/recovery: ${
          conflictRecoveryWorked ? "ok" : "FAIL"
        } (conflict=${secondConflictVisible}, away=${switchedAway}, prompt=${recoveryVisible}, restored=${restoredLocal}, saved=${JSON.stringify(
          savedContent,
        )}, cleared=${backupCleared})`,
      );
    }

    // Clear through the custom dialog, undo, then confirm the restored draft
    // survives another reload.
    await page
      .locator('lecture-notes-host[data-lecture-notes-panel] .ytn-button[data-action="clear"]')
      .click();
    clearDialogWorked = await page
      .waitForFunction(
        () => {
          const host = document.querySelector("lecture-notes-host[data-lecture-notes-panel]");
          const dialog = host?.shadowRoot?.querySelector(".ytn-dialog-backdrop");
          return Boolean(dialog && !dialog.hidden);
        },
        null,
        { timeout: 3_000 },
      )
      .then(() => true)
      .catch(() => false);
    await page
      .locator(
        'lecture-notes-host[data-lecture-notes-panel] .ytn-dialog-button[data-action="clear"]',
      )
      .click();
    await page.waitForTimeout(600);
    const clearedValue = await editorText();
    const undoVisible = await page
      .locator("lecture-notes-host[data-lecture-notes-panel] .ytn-undo")
      .isVisible()
      .catch(() => false);
    await page.locator("lecture-notes-host[data-lecture-notes-panel] .ytn-undo").click();
    await page.waitForTimeout(800);
    const restoredValue = await editorText();
    clearUndoWorked =
      (clearedValue ?? "").trim() === "" &&
      undoVisible &&
      restoredValue === expectedRestoredValue;
    if (!clearUndoWorked) failed = true;

    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("lecture-notes-host[data-lecture-notes-panel]", {
      state: "attached",
      timeout: 10_000,
    });
    draftRestoredAfterUndo = await page
      .waitForFunction(
        (expected) =>
          document.querySelector(
            "lecture-notes-host[data-lecture-notes-panel] .ytn-editor-input",
          )?.innerText === expected,
        expectedRestoredValue,
        { timeout: 3_000 },
      )
      .then(() => true)
      .catch(() => false);
    if (!draftRestoredAfterUndo) failed = true;
    console.log(
      `  clear/undo: ${clearUndoWorked ? "ok" : "FAIL"} (clear=${JSON.stringify(
        clearedValue,
      )}, undoVisible=${undoVisible}); restored after reload: ${
        draftRestoredAfterUndo ? "ok" : "FAIL"
      }`,
    );

    await page.goto(homeUrl, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(500);
    const visibleOnHome = await page
      .locator("lecture-notes-host[data-lecture-notes-panel]")
      .isVisible()
      .catch(() => false);

    const pass =
      staleHostRemoved &&
      mountedOnWatch &&
      typedValue === "a b" &&
      pageKeyEvents === 0 &&
      fullscreenMigrationWorked &&
      watchdogWorked &&
      miniplayerWorked &&
      minimized &&
      closePromptWorked &&
      highlightWorked &&
      downloadWorked &&
      clipboardWorked &&
      noPromptAfterExport &&
      closedMode &&
      panelHiddenWhenClosed &&
      launcherReopened &&
      (toggleWorked === null || toggleWorked) &&
      (geometryRestored === null || geometryRestored) &&
      draftRestored &&
      conflictWorked &&
      conflictRecoveryWorked &&
      clearUndoWorked &&
      draftRestoredAfterUndo &&
      !visibleOnHome;
    if (!pass) failed = true;

    results.push({
      browser: name,
      staleHostRemoved,
      mountedOnWatch,
      typedValue,
      pageKeyEvents,
      fullscreenMigrationWorked,
      watchdogWorked,
      miniplayerWorked,
      minimized,
      closedMode,
      panelHiddenWhenClosed,
      launcherReopened,
      backgroundToggle: toggleWorked,
      geometryRestored,
      draftRestored,
      conflictWorked,
      conflictRecoveryWorked,
      closePromptWorked,
      highlightWorked,
      downloadWorked,
      clipboardWorked,
      noPromptAfterExport,
      clearDialogWorked,
      clearUndoWorked,
      draftRestoredAfterUndo,
      visibleOnHome,
      pass,
    });
    console.log(
      `${name}: stale=${staleHostRemoved ? "ok" : "FAIL"} watch=${
        mountedOnWatch ? "ok" : "FAIL"
      } typing=${typedValue === "a b" ? "ok" : `FAIL(${typedValue})`} pageKeys=${
        pageKeyEvents
      } fullscreen=${fullscreenMigrationWorked ? "ok" : "FAIL"} watchdog=${
        watchdogWorked ? "ok" : "FAIL"
      } miniplayer=${miniplayerWorked ? "ok" : "FAIL"} minimize=${
        minimized ? "ok" : "FAIL"
      } close=${closedMode && panelHiddenWhenClosed ? "ok" : "FAIL"} prompt=${
        closePromptWorked ? "ok" : "FAIL"
      } highlight=${highlightWorked ? "ok" : "FAIL"} download=${
        downloadWorked ? "ok" : "FAIL"
      } clipboard=${clipboardWorked ? "ok" : "FAIL"} noPrompt=${
        noPromptAfterExport ? "ok" : "FAIL"
      } launcher=${launcherReopened ? "ok" : "FAIL"} toggle=${
        toggleWorked === null ? "n/a" : toggleWorked ? "ok" : "FAIL"
      } draft=${draftRestored ? "ok" : "FAIL"} conflict=${
        conflictWorked ? "ok" : "FAIL"
      } recovery=${conflictRecoveryWorked ? "ok" : "FAIL"} clearDialog=${
        clearDialogWorked ? "ok" : "FAIL"
      } clearUndo=${clearUndoWorked ? "ok" : "FAIL"} draft2=${
        draftRestoredAfterUndo ? "ok" : "FAIL"
      } home=${visibleOnHome ? "VISIBLE (bad)" : "hidden"}`,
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
