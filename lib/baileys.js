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

// ⚠️ Deux caches SÉPARÉS (bug corrigé).
// Avant, un seul `cached` servait aux deux chargements : dès que
// `loadBaileys()` (asynchrone, appelé au démarrage de la session) avait rempli
// le cache avec une Promise, `loadBaileysSync()` renvoyait cette Promise.
// `const { downloadMediaMessage } = loadBaileysSync()` donnait alors
// `undefined` → « ❌ Erreur vv: downloadMediaMessage is not a function ».
let syncCached = null;
let asyncCached = null;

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
  // `default` reste la fonction makeWASocket.
  const merged = { ...flat, default: makeWASocket };
  // Filet de sécurité : ces utilitaires doivent toujours être des fonctions.
  // S'ils manquent à la racine (autre version du paquet), on les reprend de
  // `default` quand il est un objet.
  for (const [name, value] of Object.entries(fallback)) {
    if (merged[name] === undefined) merged[name] = value;
  }
  return merged;
}

// Chargement synchrone (require) : utilisé par les commandes et groupStatus.
// Ne dépend JAMAIS du chargement asynchrone.
function loadBaileysSync() {
  if (!syncCached) syncCached = normalize(require(PACKAGE));
  return syncCached;
}

// Chargement asynchrone (import) : utilisé par lib/whatsapp.js.
function loadBaileys() {
  if (!asyncCached) {
    asyncCached = import(PACKAGE)
      .then(normalize)
      .catch((error) => {
        asyncCached = null;
        throw error;
      });
  }
  return asyncCached;
}

// Version à utiliser DANS UNE COMMANDE (async) : renvoie toujours un objet
// utilisable, même si lib/whatsapp.js a déjà chargé Baileys en asynchrone.
// `require` est instantané grâce au cache de Node, et c'est la forme qui
// contient réellement les utilitaires (downloadMediaMessage, etc.).
async function ensureBaileys() {
  try {
    return loadBaileysSync();
  } catch (error) {
    return loadBaileys();
  }
}

module.exports = { loadBaileys, loadBaileysSync, ensureBaileys, PACKAGE };
