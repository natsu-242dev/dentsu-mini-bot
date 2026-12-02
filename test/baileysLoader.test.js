// Non-régression : « ❌ Erreur vv: downloadMediaMessage is not a function ».
//
// Cause : un seul cache servait au chargement asynchrone ET synchrone de
// Baileys. Dès que lib/whatsapp.js avait appelé loadBaileys(), le cache
// contenait une Promise et loadBaileysSync() renvoyait cette Promise (donc
// `downloadMediaMessage === undefined`).
const { test } = require("node:test");
const assert = require("node:assert");
const { loadBaileys, loadBaileysSync, ensureBaileys } = require("../lib/baileys");

test("le chargement asynchrone ne casse pas le chargement synchrone", async () => {
  // Ordre réel du bot : la session démarre (async) AVANT la première commande.
  await loadBaileys();
  const flat = loadBaileysSync();
  assert.strictEqual(typeof flat, "object");
  assert.strictEqual(typeof flat.downloadMediaMessage, "function");
  assert.strictEqual(typeof flat.prepareWAMessageMedia, "function");
  assert.strictEqual(typeof flat.generateWAMessageFromContent, "function");
});

test("ensureBaileys renvoie les utilitaires après un chargement async", async () => {
  await loadBaileys();
  const flat = await ensureBaileys();
  assert.strictEqual(typeof flat.downloadMediaMessage, "function");
});

test("makeWASocket reste accessible via default", async () => {
  const flat = loadBaileysSync();
  assert.strictEqual(typeof flat.default, "function");
  assert.strictEqual(typeof flat.makeWASocket, "function");
});
