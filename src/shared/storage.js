import {
  callApi,
  getStorageLocal,
  isExtensionContextValid,
} from "./browser.js";

export const SETTINGS_KEY = "ytn:v1:settings";

export const MIN_WIDTH = 280;
export const MIN_HEIGHT = 180;
export const MARGIN = 8;
export const HEADER_HEIGHT = 44;

export const DEFAULT_SETTINGS = Object.freeze({
  version: 1,
  open: true,
  minimized: false,
  x: null,
  y: null,
  width: 380,
  height: 440,
  opacity: 0.88,
  theme: "auto",
  fontSize: 14,
  saveFormat: "md",
  askBeforeClose: true,
});

let cache = null;
let cachePromise = null;
let writeChain = Promise.resolve();
let unavailableWarningShown = false;

export async function getSettings() {
  if (cache) return cache;
  if (cachePromise) return cachePromise;
  cachePromise = (async () => {
    const storage = getStorageLocal();
    try {
      const result = await callApi(
        storage?.get,
        storage,
        SETTINGS_KEY,
      );
      cache = normalizeSettings(result?.[SETTINGS_KEY]);
    } catch (error) {
      warnStorageFailure("read settings", error);
      cache = { ...DEFAULT_SETTINGS };
    }
    return cache;
  })();
  return cachePromise;
}

export async function updateSettings(patch) {
  const current = await getSettings();
  cache = normalizeSettings({ ...current, ...patch });
  const next = cache;
  writeChain = writeChain
    .then(() => {
      const storage = getStorageLocal();
      return callApi(storage?.set, storage, {
        [SETTINGS_KEY]: next,
      });
    })
    .catch((error) => {
      warnStorageFailure("save settings", error);
    });
  await writeChain;
  return next;
}

function warnStorageFailure(action, error) {
  if (!isExtensionContextValid()) {
    if (!unavailableWarningShown) {
      unavailableWarningShown = true;
      console.warn(
        "[Lecture Notes] Extension reloaded — refresh YouTube to reconnect.",
      );
    }
    return;
  }
  console.warn(`[Lecture Notes] Could not ${action}`, error);
}

export function normalizeSettings(raw) {
  const value = raw && typeof raw === "object" ? raw : {};
  const width = numberInRange(value.width, MIN_WIDTH, 1600, DEFAULT_SETTINGS.width);
  const height = numberInRange(
    value.height,
    MIN_HEIGHT,
    2400,
    DEFAULT_SETTINGS.height,
  );
  return {
    ...DEFAULT_SETTINGS,
    ...value,
    version: 1,
    open: typeof value.open === "boolean" ? value.open : DEFAULT_SETTINGS.open,
    minimized:
      typeof value.minimized === "boolean"
        ? value.minimized
        : DEFAULT_SETTINGS.minimized,
    x: Number.isFinite(value.x) ? value.x : null,
    y: Number.isFinite(value.y) ? value.y : null,
    width,
    height,
    opacity: numberInRange(value.opacity, 0.5, 1, DEFAULT_SETTINGS.opacity),
    fontSize: numberInRange(value.fontSize, 12, 20, DEFAULT_SETTINGS.fontSize),
    saveFormat: ["md", "txt", "doc", "html"].includes(value.saveFormat)
      ? value.saveFormat
      : DEFAULT_SETTINGS.saveFormat,
  };
}

function numberInRange(value, min, max, fallback) {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}
