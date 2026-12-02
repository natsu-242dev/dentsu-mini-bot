// Non-régression pour « ❌ Erreur vv: clé média absente ».
//
// Cause : le message CITÉ perd souvent `mediaKey` (WhatsApp ne le recopie
// pas). Le cache de métadonnées ne suffisait donc plus. La correction garde
// le FICHIER dès sa réception ; ces tests vérifient ce stockage.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { saveViewOnceFile, readViewOnceFile, cleanViewOnceFiles, DIR } = require("../lib/viewOnceFiles");

test("enregistre et relit un média", () => {
  const id = `TEST-${Date.now()}`;
  assert.ok(saveViewOnceFile(id, Buffer.from("media")));
  assert.strictEqual(readViewOnceFile(id)?.toString(), "media");
  cleanViewOnceFiles();
});

test("refuse un contenu vide ou trop gros", () => {
  assert.strictEqual(saveViewOnceFile("vide", Buffer.alloc(0)), false);
  assert.strictEqual(saveViewOnceFile("gros", Buffer.alloc(25 * 1024 * 1024)), false);
});

test("ignore un fichier plus vieux qu'une heure", () => {
  const id = `VIEUX-${Date.now()}`;
  saveViewOnceFile(id, Buffer.from("x"));
  const file = path.join(DIR, `${id}.bin`);
  const old = (Date.now() - 2 * 60 * 60 * 1000) / 1000;
  fs.utimesSync(file, old, old);
  assert.strictEqual(readViewOnceFile(id), null);
});

test("un identifiant inconnu ne lève pas d'erreur", () => {
  assert.strictEqual(readViewOnceFile("inconnu-xyz"), null);
  assert.strictEqual(readViewOnceFile(""), null);
});
