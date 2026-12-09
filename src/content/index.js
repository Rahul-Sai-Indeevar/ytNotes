import { api } from "../shared/browser.js";
import { NotesPanel } from "./panel.js";
import { installKeyboardFirewall } from "./keyboard.js";

const LOG = "[Lecture Notes]";
const REFRESH_FALLBACK_MS = 1000;

let panel = null;
let panelPromise = null;
let currentVideoId = null;
let refreshTimer = null;
let titleAttempts = 0;
let lastHref = location.href;

if (window.top === window && !globalThis.__lectureNotesInitialized) {
  globalThis.__lectureNotesInitialized = true;
  installKeyboardFirewall(() => panel);
  init();
}

function init() {
  whenBodyReady(() => {
    void refresh();

    document.addEventListener("yt-navigate-finish", () => scheduleRefresh());
    document.addEventListener("yt-navigate-start", () => scheduleRefresh(50));
    document.addEventListener("yt-page-data-updated", () => scheduleRefresh(120));
    window.addEventListener("popstate", () => scheduleRefresh());
    window.addEventListener("hashchange", () => scheduleRefresh());
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") void panel?.flush();
    });
    window.addEventListener("pagehide", () => void panel?.flush());

    setInterval(() => {
      if (location.href !== lastHref) {
        lastHref = location.href;
        scheduleRefresh();
      }
    }, REFRESH_FALLBACK_MS);

    api.runtime.onMessage.addListener((message) => {
      if (message?.type === "toggle-panel") {
        void handleToggle();
      }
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

function scheduleRefresh(delay = 0) {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    void refresh();
  }, delay);
}

async function refresh() {
  const info = getVideoInfo();
  if (!info) {
    void panel?.flush();
    panel?.setVisible(false);
    return;
  }

  const created = await ensurePanel();
  if (!created) return;

  // The URL may have changed while the panel was being created.
  const latest = getVideoInfo();
  if (!latest) {
    void panel.flush();
    panel.setVisible(false);
    return;
  }

  panel.setVisible(true);
  if (currentVideoId !== latest.id) {
    titleAttempts = 0;
  }
  currentVideoId = latest.id;
  await panel.setVideo(latest);

  if (!latest.title && titleAttempts < 6) {
    titleAttempts += 1;
    scheduleRefresh(700);
  }
}

async function ensurePanel() {
  if (panel) return panel;
  if (!panelPromise) {
    panelPromise = (async () => {
      try {
        const created = new NotesPanel();
        await created.mount();
        panel = created;
        return created;
      } catch (error) {
        console.error(LOG, "Could not create the notes panel", error);
        return null;
      } finally {
        panelPromise = null;
      }
    })();
  }
  return panelPromise;
}

async function handleToggle() {
  const info = getVideoInfo();
  if (!info) return;

  const created = await ensurePanel();
  if (!created) return;
  panel.setVisible(true);
  currentVideoId = info.id;
  await panel.setVideo(info);
  panel.toggle();
}

function getVideoInfo() {
  if (location.hostname !== "www.youtube.com") return null;
  if (location.pathname !== "/watch") return null;
  const id = new URLSearchParams(location.search).get("v") ?? "";
  if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return null;

  return {
    id,
    title: getVideoTitle(),
    url: location.href,
  };
}

function getVideoTitle() {
  const meta = document
    .querySelector('meta[property="og:title"]')
    ?.getAttribute("content")
    ?.trim();
  if (meta) return meta;

  const docTitle = document.title
    .replace(/\s*-\s*YouTube\s*$/i, "")
    .trim();
  if (docTitle && docTitle.toLowerCase() !== "youtube") return docTitle;
  return "";
}
