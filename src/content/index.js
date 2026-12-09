/**
 * Phase 0 scaffold.
 *
 * Proves that the extension can inject a shadow-DOM-isolated host into a
 * YouTube watch page and that the background action/command can toggle it.
 * The real panel, storage, keyboard firewall and export flows arrive in later
 * phases.
 */
import { api } from "../shared/browser.js";

const HOST_TAG = "lecture-notes-host";
const PANEL_LABEL = "Lecture Notes for YouTube";

if (window.top === window && !globalThis.__lectureNotesInitialized) {
  globalThis.__lectureNotesInitialized = true;
  init();
}

function init() {
  whenBodyReady(() => {
    refresh();

    // YouTube is a single-page app. Re-check whenever it navigates.
    document.addEventListener("yt-navigate-finish", refresh);
    window.addEventListener("popstate", refresh);
    document.addEventListener("yt-navigate-start", refresh);

    api.runtime.onMessage.addListener((message) => {
      if (message?.type === "toggle-panel") {
        if (isWatchPage()) {
          if (document.querySelector(HOST_TAG)) {
            unmount();
          } else {
            mount();
          }
        }
        return Promise.resolve({ ok: true });
      }
      return undefined;
    });
  });
}

function whenBodyReady(callback) {
  if (document.body) {
    callback();
    return;
  }

  const observer = new MutationObserver(() => {
    if (document.body) {
      observer.disconnect();
      callback();
    }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
}

function isWatchPage() {
  if (location.hostname !== "www.youtube.com") return false;
  if (location.pathname !== "/watch") return false;
  const id = new URLSearchParams(location.search).get("v") ?? "";
  return /^[A-Za-z0-9_-]{11}$/.test(id);
}

function refresh() {
  if (isWatchPage()) {
    mount();
  } else {
    unmount();
  }
}

function mount() {
  if (document.querySelector(HOST_TAG)) return;

  const host = document.createElement(HOST_TAG);
  host.setAttribute("data-lecture-notes", "scaffold");
  host.style.cssText = [
    "all: initial",
    "position: fixed",
    "right: 24px",
    "bottom: 24px",
    "width: 320px",
    "z-index: 2147483000",
    "display: block",
  ].join(";");

  const shadow = host.attachShadow({ mode: "open" });

  const style = document.createElement("style");
  style.textContent = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .panel {
      color: #f5f5f5;
      font: 13px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif;
      background: rgba(22, 24, 29, 0.9);
      border: 1px solid rgba(255, 255, 255, 0.14);
      border-radius: 12px;
      box-shadow: 0 12px 36px rgba(0, 0, 0, 0.45);
      padding: 12px;
      backdrop-filter: blur(8px);
    }
    .row { display: flex; align-items: center; gap: 8px; }
    h2 { margin: 0; font-size: 13px; font-weight: 650; flex: 1; }
    p { margin: 8px 0 0; color: #b9bec8; }
    button {
      all: unset;
      cursor: pointer;
      color: #b9bec8;
      padding: 2px 6px;
      border-radius: 6px;
      font-size: 16px;
      line-height: 1;
    }
    button:hover { background: rgba(255,255,255,0.12); color: #fff; }
    @supports not (backdrop-filter: blur(8px)) {
      .panel { background: rgba(22, 24, 29, 0.98); }
    }
  `;

  const panel = document.createElement("div");
  panel.className = "panel";
  panel.setAttribute("role", "region");
  panel.setAttribute("aria-label", PANEL_LABEL);

  const row = document.createElement("div");
  row.className = "row";

  const title = document.createElement("h2");
  title.textContent = PANEL_LABEL;

  const closeButton = document.createElement("button");
  closeButton.type = "button";
  closeButton.setAttribute("aria-label", "Close scaffold panel");
  closeButton.title = "Close";
  closeButton.textContent = "×";
  closeButton.addEventListener("click", unmount);

  const body = document.createElement("p");
  body.textContent =
    "Scaffold active. Full panel, autosave and keyboard isolation arrive in the next phases.";

  row.append(title, closeButton);
  panel.append(row, body);
  shadow.append(style, panel);
  document.documentElement.appendChild(host);
}

function unmount() {
  document.querySelector(HOST_TAG)?.remove();
}
