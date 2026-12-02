"use strict";

const VERSION_CACHE_TTL_MS = 30 * 60 * 1000;
const VERSION_CACHE_MAX_AGE_MS = 6 * 60 * 60 * 1000;
const VERSION_FETCH_TIMEOUT_MS = 10 * 1000;
const WA_WEB_SERVICE_WORKER_URL = "https://web.whatsapp.com/sw.js";

let cachedCurrentVersion = null;
let pendingVersionFetch = null;
let lastVersionStatus = {
  version: null,
  source: "not-checked",
  checkedAt: null,
};

function isValidVersion(version) {
  return Array.isArray(version)
    && version.length === 3
    && version.every((part) => Number.isSafeInteger(part) && part > 0);
}

function parseWhatsAppWebVersion(source) {
  // WhatsApp currently embeds SiteData as an escaped JavaScript string in
  // sw.js, so client_revision may appear as either "client_revision" or
  // \"client_revision\". MD Baileys 4.2.9 only matches the first form.
  const match = String(source || "").match(/\\*"client_revision\\*"\s*:\s*(\d+)/);
  if (!match) return null;

  const revision = Number(match[1]);
  return Number.isSafeInteger(revision) && revision > 0
    ? [2, 3000, revision]
    : null;
}

async function fetchCurrentWhatsAppWebVersion(timeoutMs = VERSION_FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(WA_WEB_SERVICE_WORKER_URL, {
      method: "GET",
      headers: {
        // The upstream Chrome 120 user-agent currently gets HTTP 400 from
        // WhatsApp Web. A generic browser user-agent returns the service worker.
        "User-Agent": "Mozilla/5.0",
        Accept: "*/*",
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`Failed to fetch WhatsApp Web version: ${response.status} ${response.statusText}`);
    }

    const version = parseWhatsAppWebVersion(await response.text());
    if (!version) {
      throw new Error("WhatsApp Web client revision not found in sw.js.");
    }

    return { version, isLatest: true };
  } finally {
    clearTimeout(timeout);
  }
}

function versionUnavailableError(cause) {
  const error = new Error(
    "WhatsApp Web did not provide a current client version; no pairing code was generated.",
  );
  error.code = "waVersionUnavailable";
  if (cause) error.cause = cause;
  return error;
}

function selectWhatsAppVersion({ latest, cached, bundled, requiresCurrent }) {
  if (latest?.isLatest === true && isValidVersion(latest.version)) {
    return {
      version: [...latest.version],
      source: latest.fromCache ? "cache" : "whatsapp-web",
    };
  }

  if (cached && isValidVersion(cached.version)) {
    return { version: [...cached.version], source: "cache" };
  }

  if (requiresCurrent) {
    throw versionUnavailableError(latest?.error);
  }

  if (isValidVersion(bundled?.version)) {
    return { version: [...bundled.version], source: "bundled" };
  }

  throw versionUnavailableError(latest?.error);
}

function fetchWithTimeout(fetcher, timeoutMs) {
  let timeout;
  const timedOut = new Promise((_, reject) => {
    timeout = setTimeout(
      () => reject(new Error(`Fetching the WhatsApp Web version timed out after ${timeoutMs} ms.`)),
      timeoutMs,
    );
  });

  return Promise.race([
    Promise.resolve().then(fetcher),
    timedOut,
  ]).finally(() => clearTimeout(timeout));
}

async function fetchLatestOnce(fetchLatestWaWebVersion, fetchCurrentWaWebVersion, timeoutMs, now) {
  if (!pendingVersionFetch) {
    pendingVersionFetch = (async () => {
      let result = {
        isLatest: false,
        error: new Error("Baileys does not expose fetchLatestWaWebVersion."),
      };

      if (typeof fetchLatestWaWebVersion === "function") {
        try {
          result = await fetchWithTimeout(fetchLatestWaWebVersion, timeoutMs);
        } catch (error) {
          result = { isLatest: false, error };
        }
      }

      // MD Baileys 4.2.9 can return its bundled revision with isLatest=false
      // when its parser misses the escaped client_revision field. Read the
      // same public sw.js response with the compatible parser before failing.
      if (result?.isLatest !== true || !isValidVersion(result.version)) {
        try {
          const current = await fetchWithTimeout(
            () => fetchCurrentWaWebVersion(timeoutMs),
            timeoutMs,
          );
          if (current?.isLatest === true && isValidVersion(current.version)) {
            result = current;
          } else {
            result = {
              ...current,
              isLatest: false,
              error: current?.error || result?.error,
            };
          }
        } catch (error) {
          result = { isLatest: false, error };
        }
      }

      return result;
    })()
      .then((result) => {
        if (result?.isLatest === true && isValidVersion(result.version)) {
          cachedCurrentVersion = {
            version: [...result.version],
            fetchedAt: now(),
          };
        }
        return result;
      })
      .catch((error) => ({ isLatest: false, error }))
      .finally(() => {
        pendingVersionFetch = null;
      });
  }

  return pendingVersionFetch;
}

async function getWhatsAppVersion({
  fetchLatestWaWebVersion,
  fetchCurrentWaWebVersion = fetchCurrentWhatsAppWebVersion,
  fetchLatestBaileysVersion,
  requiresCurrent = true,
  timeoutMs = VERSION_FETCH_TIMEOUT_MS,
  now = Date.now,
} = {}) {
  const checkedAt = now();
  const cacheAge = cachedCurrentVersion
    ? checkedAt - cachedCurrentVersion.fetchedAt
    : Infinity;
  let latest = null;

  try {
    if (cachedCurrentVersion && cacheAge < VERSION_CACHE_TTL_MS) {
      latest = {
        version: cachedCurrentVersion.version,
        isLatest: true,
        fromCache: true,
      };
    } else {
      latest = await fetchLatestOnce(
        fetchLatestWaWebVersion,
        fetchCurrentWaWebVersion,
        timeoutMs,
        now,
      );
    }

    const cached = cachedCurrentVersion && cacheAge < VERSION_CACHE_MAX_AGE_MS
      ? cachedCurrentVersion
      : null;

    let selected;
    if ((latest?.isLatest === true && isValidVersion(latest.version)) || cached) {
      selected = selectWhatsAppVersion({ latest, cached, requiresCurrent });
    } else if (requiresCurrent) {
      selected = selectWhatsAppVersion({ latest, requiresCurrent });
    } else {
      let bundled = null;
      try {
        if (typeof fetchLatestBaileysVersion === "function") {
          bundled = await fetchLatestBaileysVersion();
        }
      } catch {}
      selected = selectWhatsAppVersion({ latest, bundled, requiresCurrent: false });
    }

    lastVersionStatus = {
      version: [...selected.version],
      source: selected.source,
      checkedAt: new Date(now()).toISOString(),
    };
    return selected;
  } catch (error) {
    lastVersionStatus = {
      version: null,
      source: "unavailable",
      checkedAt: new Date(now()).toISOString(),
    };
    throw error;
  }
}

function isBrowserTuple(value) {
  return Array.isArray(value)
    && value.length === 3
    && value.every((part) => typeof part === "string" && part.trim())
    && value[1].toLowerCase() === "chrome";
}

function resolveBrowser(Browsers) {
  const candidates = [];
  if (typeof Browsers === "function") candidates.push(() => Browsers("Chrome"));
  if (typeof Browsers?.ubuntu === "function") candidates.push(() => Browsers.ubuntu("Chrome"));
  if (typeof Browsers?.macOS === "function") candidates.push(() => Browsers.macOS("Chrome"));
  if (typeof Browsers?.windows === "function") candidates.push(() => Browsers.windows("Chrome"));

  for (const createBrowser of candidates) {
    try {
      const browser = createBrowser();
      if (isBrowserTuple(browser)) return browser;
    } catch {}
  }

  return ["Ubuntu", "Chrome", "22.04.4"];
}

function getWhatsAppVersionStatus() {
  return {
    ...lastVersionStatus,
    version: lastVersionStatus.version ? [...lastVersionStatus.version] : null,
  };
}

function resetCacheForTests() {
  cachedCurrentVersion = null;
  pendingVersionFetch = null;
  lastVersionStatus = {
    version: null,
    source: "not-checked",
    checkedAt: null,
  };
}

module.exports = {
  getWhatsAppVersion,
  getWhatsAppVersionStatus,
  resolveBrowser,
  selectWhatsAppVersion,
  parseWhatsAppWebVersion,
  resetCacheForTests,
};
