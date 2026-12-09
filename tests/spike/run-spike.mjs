import { chromium, firefox } from "playwright";
import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const pageUrl = pathToFileURL(resolve(here, "keyboard.html")).href;
const resultsPath = resolve(here, "results.json");
const undoShortcut = process.platform === "darwin" ? "Meta+Z" : "Control+Z";

const variants = ["shadow-only", "slotted-no-firewall", "slotted-firewall"];

const browsers = [
  {
    name: "Chrome",
    launch: () => chromium.launch({ channel: "chrome", headless: true }),
  },
  {
    name: "Edge",
    launch: () => chromium.launch({ channel: "msedge", headless: true }),
  },
  {
    name: "Firefox",
    launch: () => firefox.launch({ headless: true }),
  },
];

const results = [];
let coreFailure = false;

for (const browserConfig of browsers) {
  console.log(`\n=== ${browserConfig.name} ===`);
  let browser;
  try {
    browser = await browserConfig.launch();
    const page = await browser.newPage();
    await page.goto(pageUrl);
    await page.waitForFunction(() => Boolean(window.__spike));

    const browserResult = { browser: browserConfig.name, variants: {} };

    for (const variant of variants) {
      const focusOk = await page.evaluate((name) => {
        window.__spike.reset();
        return window.__spike.focus(name);
      }, variant);

      await page.keyboard.type("a b");
      await page.keyboard.press("ArrowLeft");
      await page.keyboard.type("X");
      const typing = await page.evaluate(
        (name) => window.__spike.state(name),
        variant,
      );

      await page.keyboard.press(undoShortcut);
      const undo = await page.evaluate(
        (name) => window.__spike.state(name),
        variant,
      );

      await page.keyboard.press("End");
      await page.keyboard.press("Backspace");
      const backspace = await page.evaluate(
        (name) => window.__spike.state(name),
        variant,
      );

      await page.keyboard.press("Enter");
      await page.keyboard.type("line2");
      const enter = await page.evaluate(
        (name) => window.__spike.state(name),
        variant,
      );

      const counters = enter.counters;
      const pageEvents = Object.values(counters).reduce(
        (sum, value) => sum + value,
        0,
      );
      const valueAfterTyping = typing.value;
      const valueAfterUndo = undo.value;
      const valueAfterBackspace = backspace.value;
      const valueAfterEnter = enter.value;

      const checks = {
        focused: focusOk,
        typed: valueAfterTyping === "a Xb",
        caretMoved: typing.selectionStart === 3,
        undoWorked: valueAfterUndo !== valueAfterTyping,
        backspaceWorked: valueAfterBackspace.length < valueAfterUndo.length,
        enterWorked: typeof valueAfterEnter === "string" && valueAfterEnter.includes("\n"),
        firewallStoppedPageEvents:
          variant === "slotted-firewall" ? pageEvents === 0 : null,
      };

      const expectedShadowTarget =
        variant === "shadow-only"
          ? String(typing.lastTargets.windowCapture ?? "").includes(
              "shadow-only-host",
            )
          : true;
      const expectedTextareaTarget =
        variant === "shadow-only"
          ? true
          : String(typing.lastTargets.windowCapture ?? "").includes(
              "slotted-",
            );
      checks.shadowRetargetingObserved =
        variant === "shadow-only" ? expectedShadowTarget : null;
      checks.textareaTargetObserved =
        variant === "slotted-no-firewall" || variant === "slotted-firewall"
          ? expectedTextareaTarget
          : null;
      checks.guardWouldRecognizeTyping =
        variant === "slotted-no-firewall"
          ? counters.guarded > 0 && counters.hijacked === 0
          : null;

      const variantCorePass =
        checks.focused &&
        checks.typed &&
        checks.caretMoved &&
        checks.undoWorked &&
        checks.backspaceWorked &&
        checks.enterWorked &&
        (variant !== "slotted-firewall" || checks.firewallStoppedPageEvents);
      if (!variantCorePass) coreFailure = true;

      browserResult.variants[variant] = {
        checks,
        valueAfterTyping,
        valueAfterUndo,
        valueAfterBackspace,
        valueAfterEnter,
        counters,
        lastTargets: typing.lastTargets,
      };

      console.log(
        `${variant.padEnd(22)} typed=${format(checks.typed)} caret=${format(
          checks.caretMoved,
        )} undo=${format(checks.undoWorked)} backspace=${format(
          checks.backspaceWorked,
        )} enter=${format(checks.enterWorked)} pageEvents=${pageEvents} target=${
          typing.lastTargets.windowCapture ?? "none"
        }`,
      );
    }

    results.push(browserResult);
    await browser.close();
  } catch (error) {
    console.error(`${browserConfig.name} could not run: ${error.message}`);
    results.push({
      browser: browserConfig.name,
      error: error.message,
    });
    coreFailure = true;
    try {
      await browser?.close();
    } catch {
      // Ignore cleanup failures.
    }
  }
}

writeFileSync(resultsPath, `${JSON.stringify({ when: new Date().toISOString(), results }, null, 2)}\n`);

console.log(`\nResults written to ${resultsPath}`);
if (coreFailure) {
  console.error("Spike failed: at least one core editing assertion did not pass.");
  process.exitCode = 1;
}

function format(value) {
  return value === null ? "n/a" : value ? "yes" : "NO";
}
