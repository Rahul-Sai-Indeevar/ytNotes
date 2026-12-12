/**
 * Cross-browser WebExtension API access.
 *
 * Firefox exposes the promise-based `browser` namespace. Chromium exposes
 * `chrome`, whose current MV3 APIs also return promises, but using the
 * callback form keeps us compatible with older Chromium versions and Edge.
 */
export const api = globalThis.browser ?? globalThis.chrome;
export const isPromiseStyle = Boolean(globalThis.browser);

export function getStorageLocal() {
  try {
    return api?.storage?.local ?? null;
  } catch {
    // Accessing extension APIs after an extension reload/update can throw.
    return null;
  }
}

export function callApi(fn, thisArg, ...args) {
  if (!fn) {
    return Promise.reject(new Error("WebExtension API is unavailable"));
  }

  if (isPromiseStyle) {
    return fn.apply(thisArg, args);
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (result) => {
      if (settled) return;
      settled = true;
      const error = api.runtime?.lastError;
      if (error) {
        reject(new Error(error.message));
      } else {
        resolve(result);
      }
    };

    try {
      const maybePromise = fn.apply(thisArg, [...args, done]);
      if (maybePromise && typeof maybePromise.then === "function") {
        maybePromise.then(
          (value) => {
            if (!settled) {
              settled = true;
              resolve(value);
            }
          },
          (error) => {
            if (!settled) {
              settled = true;
              reject(error);
            }
          },
        );
      }
    } catch (error) {
      if (!settled) {
        settled = true;
        reject(error);
      }
    }
  });
}

export function isExtensionContextValid() {
  try {
    return Boolean(api?.runtime?.id);
  } catch {
    return false;
  }
}
