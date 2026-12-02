/*
┏━━━━━━━━━━━━━━━┓
┃  DENTSU MINI BOT
┣━━━━━━━━━━━━━━━┛
┃ Système de serveurs de sessions WhatsApp.
┃
┃ 4 serveurs indépendants de 20 sessions chacun. Un utilisateur choisit
┃ son serveur (site de jumelage ou boutons Telegram) et sa session est
┃ rangée dans le dossier de CE serveur : auth_info/server-N/<numéro>.
┃
┃ Pourquoi : des sessions enregistrées à l'ancien emplacement unique ne
┃ se reconnectent plus. Un serveur neuf donne un emplacement propre, sans
┃ toucher aux sessions des autres utilisateurs.
┃
┃ Les anciennes sessions (auth_info/<numéro>) restent chargées telles
┃ quelles : rien n'est supprimé. Elles ne comptent pas dans les 4 serveurs.
┗━━━━━━━━━━━━━━━┛
*/

const fs = require("fs");
const path = require("path");
const { DATA_ROOT, AUTH_ROOT, ensureDir } = require("./paths");

const SERVER_COUNT = 4;
const MAX_PER_SERVER = 20;
const SERVERS = Object.freeze(
  Array.from({ length: SERVER_COUNT }, (_, index) => index + 1),
);

// Index de correspondance session -> serveur, persistant.
// { "<numéro>": { server: 1..4, folder: "server-1/24206…", createdAt } }
const INDEX_FILE = path.join(DATA_ROOT, "servers.json");
let indexCache = null;

function readIndex() {
  if (indexCache) return indexCache;
  try {
    const raw = fs.readFileSync(INDEX_FILE, "utf8");
    const parsed = JSON.parse(raw);
    indexCache = parsed && typeof parsed === "object" && parsed.sessions ? parsed : { sessions: {} };
  } catch {
    indexCache = { sessions: {} };
  }
  if (!indexCache.sessions) indexCache.sessions = {};
  return indexCache;
}

function writeIndex(data) {
  indexCache = data;
  try {
    ensureDir(DATA_ROOT);
    fs.writeFileSync(INDEX_FILE, JSON.stringify(data, null, 2));
  } catch (error) {
    console.error("❌ servers.json write error:", error.message);
  }
}

function isValidServer(server) {
  const value = Number(server);
  return SERVERS.includes(value) ? value : null;
}

function folderFor(server, phone) {
  const number = String(phone || "").replace(/\D/g, "");
  const slot = isValidServer(server);
  if (!slot || !number) return null;
  return `server-${slot}/${number}`;
}

// Dossier d'authentification d'une session, d'après l'index (ou l'ancien
// emplacement plat si la session date d'avant les serveurs).
function authSubdirFor(phone) {
  const number = String(phone || "").replace(/\D/g, "");
  if (!number) return null;
  const entry = readIndex().sessions[number];
  if (entry && entry.folder) return entry.folder;
  const legacy = path.join(AUTH_ROOT, number);
  if (fs.existsSync(path.join(legacy, "creds.json"))) return number;
  return null;
}

function serverOf(phone) {
  const number = String(phone || "").replace(/\D/g, "");
  const entry = readIndex().sessions[number];
  return entry ? isValidServer(entry.server) : null;
}

// Liste les sessions réellement présentes sur le disque pour un serveur.
function sessionsOn(server) {
  const slot = isValidServer(server);
  if (!slot) return [];
  const dir = path.join(AUTH_ROOT, `server-${slot}`);
  if (!fs.existsSync(dir)) return [];
  try {
    return fs
      .readdirSync(dir)
      .filter((sub) => fs.existsSync(path.join(dir, sub, "creds.json")))
      .map((sub) => ({
        phone: sub,
        server: slot,
        folder: `server-${slot}/${sub}`,
        hasCreds: true,
      }));
  } catch {
    return [];
  }
}

// Places réservées le temps d'un jumelage (QR ou code) : elles comptent
// comme occupées jusqu'à la connexion ou l'expiration.
const reservations = new Map(); // id -> { server, phone, at }
const RESERVATION_TTL_MS = 10 * 60 * 1000;

function reserve(server, id, phone = null) {
  const slot = isValidServer(server);
  if (!slot || !id) return false;
  pruneReservations();
  reservations.set(String(id), { server: slot, phone: phone ? String(phone).replace(/\D/g, "") : null, at: Date.now() });
  return true;
}

function release(id) {
  reservations.delete(String(id));
}

function releaseByPhone(phone) {
  const number = String(phone || "").replace(/\D/g, "");
  if (!number) return;
  for (const [id, item] of reservations) {
    if (item.phone === number) reservations.delete(id);
  }
}

function pruneReservations() {
  const now = Date.now();
  for (const [id, item] of reservations) {
    if (now - item.at > RESERVATION_TTL_MS || !isValidServer(item.server)) reservations.delete(id);
  }
}

// Occupation de chaque serveur : sessions réelles + jumelages en cours
// (dossiers créés mais pas encore reliés à WhatsApp).
function occupancy(extraReserved = {}) {
  pruneReservations();
  const data = readIndex();
  return SERVERS.map((server) => {
    const used = new Set(sessionsOn(server).map((s) => s.phone));
    for (const [phone, entry] of Object.entries(data.sessions)) {
      if (isValidServer(entry.server) === server) used.add(phone);
    }
    for (const item of reservations.values()) {
      if (item.server === server) used.add(item.phone || `reserved-${Math.random()}`);
    }
    const reserved = extraReserved[server] || [];
    for (const phone of reserved) used.add(String(phone));
    return {
      server,
      used: used.size,
      max: MAX_PER_SERVER,
      free: Math.max(0, MAX_PER_SERVER - used.size),
      full: used.size >= MAX_PER_SERVER,
    };
  });
}

function hasCapacity(server, phone) {
  const slot = isValidServer(server);
  if (!slot) return false;
  // Une session déjà sur ce serveur ne prend pas de place supplémentaire.
  const current = serverOf(phone);
  if (current === slot) return true;
  return !occupancy()[slot - 1].full;
}

// Enregistre (ou déplace) la session d'un numéro sur un serveur.
function assign(phone, server, folderOverride = null) {
  const number = String(phone || "").replace(/\D/g, "");
  const slot = isValidServer(server);
  if (!number || !slot) return null;
  const data = readIndex();
  data.sessions[number] = {
    server: slot,
    folder: folderOverride || folderFor(slot, number),
    createdAt: data.sessions[number]?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  writeIndex(data);
  return data.sessions[number];
}

// Retire une session de l'index (le dossier est supprimé à part).
function unassign(phone) {
  const number = String(phone || "").replace(/\D/g, "");
  const data = readIndex();
  if (data.sessions[number]) {
    delete data.sessions[number];
    writeIndex(data);
  }
}

// Dossiers possibles d'un même numéro (ancien emplacement + tous les
// serveurs) : sert à éviter deux sessions concurrentes pour un compte.
function allFoldersFor(phone) {
  const number = String(phone || "").replace(/\D/g, "");
  if (!number) return [];
  const folders = new Set();
  const entry = readIndex().sessions[number];
  if (entry?.folder) folders.add(entry.folder);
  folders.add(number);
  for (const server of SERVERS) folders.add(`server-${server}/${number}`);
  return [...folders].filter((folder) => fs.existsSync(path.join(AUTH_ROOT, folder)));
}

// Efface les dossiers de session d'un numéro (auth uniquement).
function removeFolders(phone) {
  let removed = 0;
  for (const folder of allFoldersFor(phone)) {
    try {
      fs.rmSync(path.join(AUTH_ROOT, folder), { recursive: true, force: true });
      removed += 1;
    } catch (error) {
      console.error(`❌ remove ${folder}:`, error.message);
    }
  }
  unassign(phone);
  return removed;
}

// Une session est « liée » seulement si Baileys l'a marquée enregistrée.
// Un dossier avec `creds.json` mais `registered: false` est le reste d'un
// jumelage qui n'a jamais abouti (code refusé, redémarrage pendant le
// jumelage). Le relancer au démarrage ouvrait un socket qui se battait avec
// le nouveau jumelage : le téléphone affichait « Impossible de connecter
// l'appareil ». Ces dossiers sont désormais ignorés au démarrage.
function isRegisteredFolder(folder) {
  try {
    const raw = fs.readFileSync(path.join(AUTH_ROOT, folder, "creds.json"), "utf8");
    return JSON.parse(raw)?.registered === true;
  } catch {
    return false;
  }
}

// Toutes les sessions stockées, quel que soit leur emplacement.
// Utilisé au démarrage pour reprendre les sessions après un redéploiement.
function listStoredSessions() {
  const found = new Map();
  const data = readIndex();

  // 1) Ancien emplacement plat : auth_info/<numéro>/creds.json
  try {
    for (const sub of fs.readdirSync(AUTH_ROOT)) {
      if (sub.startsWith("server-") || sub.startsWith("qr-")) continue;
      if (!isRegisteredFolder(sub)) continue;
      if (!/^\d{6,}$/.test(sub)) continue; // abonnés Telegram, etc.
      found.set(sub, { phone: sub, folder: sub, server: null, legacy: true });
    }
  } catch {}

  // 2) Sessions rangées par serveur.
  for (const server of SERVERS) {
    for (const session of sessionsOn(server)) {
      if (!isRegisteredFolder(session.folder)) continue;
      found.set(session.phone, { ...session, legacy: false });
    }
  }

  // 3) Sessions QR encore vivantes (rebranchement après redémarrage).
  try {
    for (const sub of fs.readdirSync(AUTH_ROOT)) {
      if (!sub.startsWith("qr-")) continue;
      if (!isRegisteredFolder(sub)) continue;
      found.set(sub, { phone: sub, folder: sub, server: serverOf(sub), legacy: false });
    }
  } catch {}

  // L'index fait foi pour le serveur d'une session déjà rangée.
  for (const [phone, entry] of Object.entries(data.sessions)) {
    if (found.has(phone)) found.get(phone).server = isValidServer(entry.server);
  }

  return [...found.values()];
}

// Supprime les dossiers laissés par des jumelages jamais aboutis et retire
// leur ligne de l'index. Sans ça, chaque échec consommait une place de
// serveur pour toujours (et l'ancien socket pouvait être relancé).
function pruneUnregisteredSessions() {
  const removed = [];
  const scan = (folder) => {
    if (isRegisteredFolder(folder)) return;
    try {
      fs.rmSync(path.join(AUTH_ROOT, folder), { recursive: true, force: true });
      removed.push(folder);
      const phone = folder.split("/").pop();
      if (!/^qr-/.test(phone)) unassign(phone);
    } catch (error) {
      console.error(`❌ purge ${folder}:`, error.message);
    }
  };
  try {
    for (const sub of fs.readdirSync(AUTH_ROOT)) {
      if (sub.startsWith("qr-")) continue;
      if (sub.startsWith("server-")) {
        let entries = [];
        try { entries = fs.readdirSync(path.join(AUTH_ROOT, sub)); } catch {}
        for (const entry of entries) scan(`${sub}/${entry}`);
      } else if (/^\d{6,}$/.test(sub)) {
        scan(sub);
      }
    }
  } catch {}
  if (removed.length) {
    console.log(`🧹 ${removed.length} session(s) de jumelage incomplète(s) supprimée(s) :`, removed.join(", "));
  }
  return removed;
}

module.exports = {
  SERVERS,
  SERVER_COUNT,
  MAX_PER_SERVER,
  isValidServer,
  folderFor,
  authSubdirFor,
  serverOf,
  sessionsOn,
  occupancy,
  hasCapacity,
  isRegisteredFolder,
  pruneUnregisteredSessions,
  assign,
  unassign,
  allFoldersFor,
  removeFolders,
  listStoredSessions,
  reserve,
  release,
  releaseByPhone,
};
