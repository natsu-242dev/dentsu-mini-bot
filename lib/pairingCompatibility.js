"use strict";

const VERSION_CACHE_TTL_MS = 30 * 60 * 1000;
const VERSION_CACHE_MAX_AGE_MS = 6 * 60 * 60 * 1000;
const VERSION_FETCH_TIMEOUT_MS = 10 * 1000;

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

async function fetchLatestOnce(fetchLatestWaWebVersion, timeoutMs, now) {
  if (typeof fetchLatestWaWebVersion !== "function") {
    return { isLatest: false, error: new Error("Baileys does not expose fetchLatestWaWebVersion.") };
  }

  if (!pendingVersionFetch) {
    pendingVersionFetch = fetchWithTimeout(fetchLatestWaWebVersion, timeoutMs)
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
      latest = await fetchLatestOnce(fetchLatestWaWebVersion, timeoutMs, now);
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
  resetCacheForTests,
};
