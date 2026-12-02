/*
┏━━━━━━━━━━━━━━━┓
┃  DENTSU MINI BOT
┣━━━━━━━━━━━━━━━┛
┃ Point d'entrée unique pour Baileys.

┃ Le bot est passé de @whiskeysockets/baileys 7.0.0-rc14 à
┃ @mdsockets/baileys 4.2.9. Les deux paquets n'exposent pas les mêmes formes :

┃   import("@mdsockets/baileys")        -> { default: { makeWASocket, proto… },
┃                                           makeWASocket, useMultiFileAuthState… }
┃   require("@mdsockets/baileys")       -> { default: [Function makeWASocket], … }

┃ `loadBaileys()` renvoie donc TOUJOURS un objet où :
┃   - `default` est la FONCTION makeWASocket (comme avant),
┃   - les utilitaires (useMultiFileAuthState, Browsers, generateWAMessage…)
┃     sont disponibles à la fois à la racine et sur `default`.

┃ Tous les fichiers du bot passent par ce module : un seul endroit à corriger
┃ si le paquet change encore de forme.
┗━━━━━━━━━━━━━━━┛
*/

const PACKAGE = "@mdsockets/baileys";

let cached = null;

// Normalise n'importe quelle forme d'export en l'objet attendu par le bot.
function normalize(moduleNamespace) {
  const ns = moduleNamespace || {};
  const fallback = ns.default && typeof ns.default === "object" ? ns.default : {};
  // La fonction makeWASocket : export direct, ou portée par `default`.
  const makeWASocket =
    (typeof ns.makeWASocket === "function" && ns.makeWASocket) ||
    (typeof ns.default === "function" && ns.default) ||
    (typeof fallback.makeWASocket === "function" && fallback.makeWASocket);

  if (typeof makeWASocket !== "function") {
    throw new Error(`${PACKAGE}: makeWASocket introuvable dans les exports.`);
  }

  const flat = { ...fallback, ...ns };
  // Tout ce qu'un fichier peut destructurer après avoir déréférencé `default`.
  return { ...flat, default: makeWASocket };
}

// Chargement synchrone (require) : utilisé par les commandes et groupStatus.
function loadBaileysSync() {
  if (!cached) cached = normalize(require(PACKAGE));
  return cached;
}

// Chargement asynchrone (import) : utilisé par lib/whatsapp.js.
function loadBaileys() {
  if (!cached) {
    cached = import(PACKAGE)
      .then(normalize)
      .catch((error) => {
        cached = null;
        throw error;
      });
  }
  return cached;
}

module.exports = { loadBaileys, loadBaileysSync, PACKAGE };
