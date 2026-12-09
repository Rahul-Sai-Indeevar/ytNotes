/**
 * Background entry point (Chrome service worker / Firefox event page).
 *
 * Phase 0 responsibilities:
 *  - action click toggles the scaffold panel on a YouTube watch page
 *  - keyboard command toggles the same panel
 *  - non-YouTube pages open the options/library page instead
 */
import { api, callApi } from "../shared/browser.js";

const LOG = "[Lecture Notes]";

api.action?.onClicked.addListener((tab) => {
  void toggleForTab(tab);
});

api.commands?.onCommand.addListener((command) => {
  if (command === "toggle-notes") {
    void toggleActiveTab();
  }
});

api.runtime.onMessage.addListener((message) => {
  if (message?.type === "open-options") {
    void callApi(api.runtime.openOptionsPage, api.runtime).catch((error) => {
      console.error(LOG, "Could not open options page", error);
    });
    return Promise.resolve({ ok: true });
  }
  return undefined;
});

async function toggleActiveTab() {
  try {
    const tabs = await callApi(api.tabs.query, api.tabs, {
      active: true,
      currentWindow: true,
    });
    await toggleForTab(tabs?.[0]);
  } catch (error) {
    console.error(LOG, "Could not find the active tab", error);
  }
}

async function toggleForTab(tab) {
  if (!tab?.id) return;

  if (!isWatchUrl(tab.url)) {
    await openOptions();
    return;
  }

  try {
    await callApi(api.tabs.sendMessage, api.tabs, tab.id, {
      type: "toggle-panel",
    });
  } catch (error) {
    // The content script may not be ready yet, or the tab may have navigated.
    console.warn(LOG, "Could not reach the content script", error);
  }
}

function isWatchUrl(url) {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return (
      parsed.hostname === "www.youtube.com" &&
      parsed.pathname === "/watch" &&
      /^[A-Za-z0-9_-]{11}$/.test(parsed.searchParams.get("v") ?? "")
    );
  } catch {
    return false;
  }
}

async function openOptions() {
  try {
    await callApi(api.runtime.openOptionsPage, api.runtime);
  } catch (error) {
    console.error(LOG, "Could not open options page", error);
  }
}
