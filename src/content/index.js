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
let lastMiniplayerState = false;

if (window.top === window && !globalThis.__lectureNotesInitialized) {
  globalThis.__lectureNotesInitialized = true;
  installKeyboardFirewall(() => panel);
  init();
}

function init() {
  whenBodyReady(() => {
    removeStaleHosts();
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

    for (const eventName of [
      "fullscreenchange",
      "webkitfullscreenchange",
    ]) {
      document.addEventListener(eventName, handleFullscreenChange);
    }

    setInterval(() => {
      if (location.href !== lastHref) {
        lastHref = location.href;
        scheduleRefresh();
      }
      ensurePanelMounted();
      const miniplayer = isMiniplayerActive();
      if (miniplayer !== lastMiniplayerState) {
        lastMiniplayerState = miniplayer;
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

function handleFullscreenChange() {
  syncPanelMount({ force: true });
  requestAnimationFrame(() => syncPanelMount({ force: true }));
  setTimeout(() => syncPanelMount({ force: true }), 200);
}

function ensurePanelMounted() {
  if (!panel) return;
  removeStaleHosts();
  panel.ensureMounted();
  syncPanelMount();
}

function syncPanelMount({ force = false } = {}) {
  if (!panel) return;
  panel.setMountContainer(hostContainer(), { force });
}

function hostContainer() {
  return getFullscreenElement() ?? (document.body ?? document.documentElement);
}

function getFullscreenElement() {
  const apiElement =
    document.fullscreenElement || document.webkitFullscreenElement || null;
  if (isUsableFullscreenElement(apiElement)) return apiElement;
  if (apiElement instanceof HTMLVideoElement) return null;

  const player = document.querySelector(
    "#movie_player.ytp-fullscreen, .html5-video-player.ytp-fullscreen, ytd-player.ytp-fullscreen",
  );
  return isUsableFullscreenElement(player) ? player : null;
}

function isUsableFullscreenElement(element) {
  return Boolean(
    element &&
      element.isConnected &&
      element !== document.body &&
      element !== document.documentElement &&
      !(element instanceof HTMLVideoElement),
  );
}

function removeStaleHosts() {
  for (const node of document.querySelectorAll("lecture-notes-host")) {
    if (node === panel?.getHost()) continue;
    node.remove();
  }
}

function isMiniplayerActive() {
  return Boolean(
    document.querySelector(
      "ytd-miniplayer[active], ytd-app[miniplayer-active], " +
        "#movie_player.ytp-miniplayer, .html5-video-player.ytp-miniplayer",
    ),
  );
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
  lastMiniplayerState = isMiniplayerActive();
  if (!info || lastMiniplayerState) {
    void panel?.flush();
    panel?.setVisible(false);
    return;
  }

  const created = await ensurePanel();
  if (!created) return;

  // The URL may have changed while the panel was being created.
  const latest = getVideoInfo();
  lastMiniplayerState = isMiniplayerActive();
  if (!latest || lastMiniplayerState) {
    void panel.flush();
    panel.setVisible(false);
    return;
  }

  syncPanelMount();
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
        syncPanelMount();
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
  if (!info || isMiniplayerActive()) return;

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
