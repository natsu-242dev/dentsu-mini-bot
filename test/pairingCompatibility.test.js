"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  getWhatsAppVersion,
  resolveBrowser,
  selectWhatsAppVersion,
  parseWhatsAppWebVersion,
  resetCacheForTests,
} = require("../lib/pairingCompatibility");

test("uses the live WhatsApp Web version for a new pairing", async () => {
  resetCacheForTests();
  const result = await getWhatsAppVersion({
    fetchLatestWaWebVersion: async () => ({
      version: [2, 3000, 1060000000],
      isLatest: true,
    }),
    fetchCurrentWaWebVersion: async () => {
      throw new Error("The compatible parser should not be needed.");
    },
    fetchLatestBaileysVersion: async () => {
      throw new Error("The bundled version must not be used for pairing.");
    },
    requiresCurrent: true,
  });

  assert.deepEqual(result, {
    version: [2, 3000, 1060000000],
    source: "whatsapp-web",
  });
});

test("parses both plain and escaped WhatsApp Web client revisions", () => {
  assert.deepEqual(
    parseWhatsAppWebVersion('{"client_revision":1056942037}'),
    [2, 3000, 1056942037],
  );
  assert.deepEqual(
    parseWhatsAppWebVersion(String.raw`{\"client_revision\":1056942037}`),
    [2, 3000, 1056942037],
  );
  assert.equal(parseWhatsAppWebVersion('{"client_revision":"unknown"}'), null);
});

test("recovers the current version when MD Baileys misses the escaped field", async () => {
  resetCacheForTests();
  const result = await getWhatsAppVersion({
    fetchLatestWaWebVersion: async () => ({
      version: [2, 3000, 1056653580],
      isLatest: false,
      error: new Error("Client revision not found"),
    }),
    fetchCurrentWaWebVersion: async () => {
      const version = parseWhatsAppWebVersion(
        String.raw`{\"SiteData\":{\"client_revision\":1056942037}}`,
      );
      return { version, isLatest: Boolean(version) };
    },
    fetchLatestBaileysVersion: async () => {
      throw new Error("The bundled version must not be used for pairing.");
    },
    requiresCurrent: true,
  });

  assert.deepEqual(result, {
    version: [2, 3000, 1056942037],
    source: "whatsapp-web",
  });
});

test("does not generate a new pairing with only the bundled version", async () => {
  resetCacheForTests();
  let bundledVersionRequested = false;

  await assert.rejects(
    getWhatsAppVersion({
      fetchLatestWaWebVersion: async () => ({
        version: [2, 3000, 1056653580],
        isLatest: false,
        error: new Error("stale bundled revision"),
      }),
      fetchCurrentWaWebVersion: async () => ({
        version: [2, 3000, 1056653580],
        isLatest: false,
        error: new Error("WhatsApp Web is unavailable."),
      }),
      fetchLatestBaileysVersion: async () => {
        bundledVersionRequested = true;
        return { version: [2, 3000, 1056653580], isLatest: true };
      },
      requiresCurrent: true,
    }),
    (error) => error.code === "waVersionUnavailable",
  );

  assert.equal(bundledVersionRequested, false);
});

test("keeps an existing session online with the bundled fallback", async () => {
  resetCacheForTests();
  const result = await getWhatsAppVersion({
    fetchLatestWaWebVersion: async () => ({
      version: [2, 3000, 1056653580],
      isLatest: false,
    }),
    fetchCurrentWaWebVersion: async () => ({
      version: [2, 3000, 1056653580],
      isLatest: false,
      error: new Error("WhatsApp Web is unavailable."),
    }),
    fetchLatestBaileysVersion: async () => ({
      version: [2, 3000, 1056653580],
      isLatest: true,
    }),
    requiresCurrent: false,
  });

  assert.deepEqual(result, {
    version: [2, 3000, 1056653580],
    source: "bundled",
  });
});

test("uses a recognized Chrome identity for the function-style Baileys export", () => {
  const calls = [];
  const browser = resolveBrowser((name) => {
    calls.push(name);
    return ["Ubuntu", name, "6.8.0"];
  });

  assert.deepEqual(calls, ["Chrome"]);
  assert.deepEqual(browser, ["Ubuntu", "Chrome", "6.8.0"]);
});

test("uses Chrome rather than an unrecognized browser tuple for older exports", () => {
  const browser = resolveBrowser({
    ubuntu: (name) => ["Ubuntu", name, "22.04.4"],
  });

  assert.deepEqual(browser, ["Ubuntu", "Chrome", "22.04.4"]);
});

test("rejects malformed browser tuples and uses a valid Chrome fallback", () => {
  const browser = resolveBrowser(() => ["Safari", "Safari", "16.0"]);
  assert.deepEqual(browser, ["Ubuntu", "Chrome", "22.04.4"]);
});
