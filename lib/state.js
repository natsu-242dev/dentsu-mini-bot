/*
┏━━━━━━━━━━━━━━━┓
┃  𝐍𝐀𝐓𝐒𝐔'𝐒 𝐏𝐑𝐎𝐉𝐄𝐂𝐓
┃ Shared mutable state — toggles per group
┗━━━━━━━━━━━━━━━┛
*/

// Each Map: groupJid -> mode/value
// ANTILINK modes: "off" | "delete" | "kick"
const ANTILINK = new Map();
// jid -> { on, by, at }  (by = numéro de l'admin qui a changé le réglage)
// Absent de la Map = réglage par défaut = ACTIVÉ. Un groupe qui rejoint le bot
// reçoit donc welcome et goodbye sans rien taper, et chaque groupe peut les
// couper séparément.
const WELCOME = new Map();
const GOODBYE = new Map();
const ANTISPAM = new Map();  // jid -> true/false
const AUTO_REACT = new Map(); // jid -> reaction emoji

// Track last messages per user per group for antispam: jid -> Map<userJid, ts[]>
const SPAM_TRACK = new Map();

function setAntilink(jid, mode) { ANTILINK.set(jid, mode); }
function getAntilink(jid) { return ANTILINK.get(jid) || "off"; }

function setWelcome(jid, on, by = "") { WELCOME.set(jid, { on: !!on, by, at: Date.now() }); saveGroupSettings(); }
// Défaut = ON : seule une valeur explicitement `false` coupe les messages.
function isWelcomeOn(jid) { return WELCOME.get(jid)?.on !== false; }

function setGoodbye(jid, on, by = "") { GOODBYE.set(jid, { on: !!on, by, at: Date.now() }); saveGroupSettings(); }
function isGoodbyeOn(jid) { return GOODBYE.get(jid)?.on !== false; }

function setAntispam(jid, on) { ANTISPAM.set(jid, !!on); }
function isAntispamOn(jid) { return !!ANTISPAM.get(jid); }

// Valeur spéciale : une réaction différente (tirée au sort) à chaque message.
const AUTO_REACT_RANDOM = "__random__";
const AUTO_REACT_EMOJIS = [
  "❤️", "🔥", "👍", "😍", "😂", "🤣", "🥰", "😎", "🤩", "👏",
  "🙌", "💯", "⚡", "✨", "🎉", "💥", "👌", "🫶", "😁", "😆",
  "🤗", "😮", "🤯", "🥳", "😇", "💚", "💙", "💜", "🖤", "🤍",
  "🌟", "⭐", "🏆", "💎", "🚀", "🎯", "🍀", "🌹", "👑", "🤝",
  "🙏", "👊", "✌️", "🤞", "🫡", "😜", "🤪", "😏", "🧡", "💛",
];

// Mode d'accès : "public" par défaut (tout le monde), ou "self" (seul le
// compte jumelé). Le réglage persiste dans le dossier de données.
let SELF_MODE = false;
function setSelfMode(on) { SELF_MODE = Boolean(on); }
function isSelfMode() { return SELF_MODE; }

// ── Réglages de groupe : antibot / antitag / antidelete / antidemote ──
const ANTIBOT = new Map();
const ANTITAG = new Map();
const ANTIDELETE = new Map();
const ANTIDEMOTE = new Map();

// ── Persistance des réglages de groupe ───────────────────────────
// Sans ça, « antidemote on » disparaissait à chaque redémarrage du bot
// (Railway redémarre souvent) : le réglage semblait actif, mais plus rien
// ne protégeait le groupe.
const fs = require("fs");
const path = require("path");
const SETTINGS_FILE = path.join(require("./paths").DATA_ROOT, "group-settings.json");

function loadGroupSettings() {
  try {
    if (!fs.existsSync(SETTINGS_FILE)) return;
    const data = JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8"));
    for (const [jid, v] of Object.entries(data.antibot || {})) ANTIBOT.set(jid, !!v);
    for (const [jid, v] of Object.entries(data.antitag || {})) ANTITAG.set(jid, !!v);
    for (const [jid, v] of Object.entries(data.antidelete || {})) ANTIDELETE.set(jid, !!v);
    for (const [jid, v] of Object.entries(data.antidemote || {})) ANTIDEMOTE.set(jid, !!v);
    for (const [jid, v] of Object.entries(data.antispam || {})) ANTISPAM.set(jid, !!v);
    // Accueil / départ : enregistrés par groupe pour que « welcome off » et
    // « goodbye off » survivent aux redémarrages (Railway redéploie souvent).
    for (const [jid, v] of Object.entries(data.welcome || {})) {
      WELCOME.set(jid, typeof v === "object" && v ? { on: v.on !== false, by: v.by || "", at: v.at || 0 } : { on: !!v, by: "", at: 0 });
    }
    for (const [jid, v] of Object.entries(data.goodbye || {})) {
      GOODBYE.set(jid, typeof v === "object" && v ? { on: v.on !== false, by: v.by || "", at: v.at || 0 } : { on: !!v, by: "", at: 0 });
    }
  } catch (error) {
    console.warn("state: réglages de groupe non chargés —", error.message);
  }
}

function saveGroupSettings() {
  try {
    fs.mkdirSync(path.dirname(SETTINGS_FILE), { recursive: true });
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify({
      antibot: Object.fromEntries(ANTIBOT),
      antitag: Object.fromEntries(ANTITAG),
      antidelete: Object.fromEntries(ANTIDELETE),
      antidemote: Object.fromEntries(ANTIDEMOTE),
      antispam: Object.fromEntries(ANTISPAM),
      welcome: Object.fromEntries(WELCOME),
      goodbye: Object.fromEntries(GOODBYE),
      updatedAt: new Date().toISOString(),
    }, null, 2));
  } catch (error) {
    console.warn("state: réglages de groupe non enregistrés —", error.message);
  }
}

function setToggle(map, jid, on) { map.set(jid, !!on); saveGroupSettings(); }
function isToggleOn(map, jid) { return !!map.get(jid); }
function setAntibot(jid, on) { setToggle(ANTIBOT, jid, on); }
function isAntibotOn(jid) { return isToggleOn(ANTIBOT, jid); }
function setAntitag(jid, on) { setToggle(ANTITAG, jid, on); }
function isAntitagOn(jid) { return isToggleOn(ANTITAG, jid); }
function setAntidelete(jid, on) { setToggle(ANTIDELETE, jid, on); }
function isAntideleteOn(jid) { return isToggleOn(ANTIDELETE, jid); }
function setAntidemote(jid, on) { setToggle(ANTIDEMOTE, jid, on); }
function isAntidemoteOn(jid) { return isToggleOn(ANTIDEMOTE, jid); }

// Cache des messages récents (pour .antidelete) : id -> { body, participant }.
const MESSAGE_CACHE = new Map();
function cacheMessage(jid, key, entry) {
  const id = `${jid}|${key.id}`;
  MESSAGE_CACHE.set(id, entry);
  if (MESSAGE_CACHE.size > 800) {
    for (const k of [...MESSAGE_CACHE.keys()].slice(0, 400)) MESSAGE_CACHE.delete(k);
  }
}
function takeCachedMessage(jid, key) {
  const id = `${jid}|${key.id}`;
  const found = MESSAGE_CACHE.get(id);
  if (found) MESSAGE_CACHE.delete(id);
  return found || null;
}

// ── Cache des médias « vue unique » ─────────────────────────────
// WhatsApp ne joint PAS url/directPath au message CITÉ (contextInfo), donc
// `.vv` sur une citation échouait avec « No valid media URL or directPath ».
// On garde donc le média original dès sa réception, et on le retrouve par
// l'identifiant du message cité (stanzaId).
const VIEWONCE_CACHE = new Map();
const VIEWONCE_TTL_MS = 60 * 60 * 1000; // 1 h
const VIEWONCE_FILE = require("./paths").DATA_ROOT + "/viewonce-cache.json";

// Sur Railway, chaque redéploiement vide la mémoire : une vue unique reçue
// juste avant un redémarrage devenait introuvable. On écrit donc les
// métadonnées sur disque (quelques centaines d'octets, jamais le média).
let viewOnceSaveTimer = null;
function loadViewOnceCache() {
  try {
    const raw = require("fs").readFileSync(VIEWONCE_FILE, "utf8");
    const parsed = JSON.parse(raw);
    const now = Date.now();
    for (const entry of Object.values(parsed || {})) {
      if (!entry?.id || !entry?.media) continue;
      if (now - Number(entry.at || 0) > VIEWONCE_TTL_MS) continue;
      VIEWONCE_CACHE.set(String(entry.id), entry);
    }
  } catch {
    // fichier absent (premier démarrage) : rien à charger
  }
}
function saveViewOnceCache() {
  if (viewOnceSaveTimer) return;
  viewOnceSaveTimer = setTimeout(() => {
    viewOnceSaveTimer = null;
    try {
      const now = Date.now();
      const out = {};
      for (const [key, entry] of VIEWONCE_CACHE) {
        if (now - entry.at <= VIEWONCE_TTL_MS) out[key] = entry;
      }
      require("fs").writeFileSync(VIEWONCE_FILE, JSON.stringify(out));
    } catch (error) {
      console.warn("state: cache vue unique non enregistré —", error.message);
    }
  }, 400);
  if (viewOnceSaveTimer.unref) viewOnceSaveTimer.unref();
}

function cacheViewOnce(jid, id, media, type) {
  if (!id || !media) return;
  // On garde AUSSI les médias sans url/directPath : c'est le cas des vues
  // uniques, et `mediaKey` suffit pour redemander le fichier à WhatsApp.
  VIEWONCE_CACHE.set(String(id), {
    jid,
    id: String(id),
    type: type || null,
    at: Date.now(),
    media: {
      url: media.url,
      directPath: media.directPath,
      mediaKey: media.mediaKey,
      mimetype: media.mimetype,
      fileLength: media.fileLength,
      fileSha256: media.fileSha256,
      fileName: media.fileName,
      caption: media.caption,
      ptt: media.ptt,
      viewOnce: media.viewOnce === true,
    },
  });
  if (VIEWONCE_CACHE.size > 500) {
    const now = Date.now();
    for (const [key, entry] of VIEWONCE_CACHE) {
      if (now - entry.at > VIEWONCE_TTL_MS) VIEWONCE_CACHE.delete(key);
    }
    // Le cache contient aussi des médias normaux (filet pour `.vv`) : on
    // supprime d'abord ceux-là, pour ne jamais perdre une vraie vue unique.
    for (const [key, entry] of VIEWONCE_CACHE) {
      if (VIEWONCE_CACHE.size <= 400) break;
      if (!entry.media?.viewOnce) VIEWONCE_CACHE.delete(key);
    }
    while (VIEWONCE_CACHE.size > 400) {
      const oldest = VIEWONCE_CACHE.keys().next().value;
      VIEWONCE_CACHE.delete(oldest);
    }
  }
  saveViewOnceCache();
}

function getViewOnce(id) {
  if (!id) return null;
  const entry = VIEWONCE_CACHE.get(String(id));
  if (!entry) return null;
  if (Date.now() - entry.at > VIEWONCE_TTL_MS) {
    VIEWONCE_CACHE.delete(String(id));
    saveViewOnceCache();
    return null;
  }
  return entry;
}

// Après un « re-upload » réussi, le nouveau chemin est mémorisé pour éviter
// de redemander le fichier à chaque tentative.
function updateViewOnceMedia(id, patch) {
  const entry = getViewOnce(id);
  if (!entry || !patch) return null;
  entry.media = { ...entry.media, ...patch };
  VIEWONCE_CACHE.set(String(id), entry);
  saveViewOnceCache();
  return entry;
}

// Retrouve une vue unique par sa `mediaKey` : quand le message cité perd
// `mediaKey`, la clé média de l'en-tête de téléchargement permet encore de
// retrouver l'entrée du cache. En base64 (clé + iv + mac) comme en hexadécimal.
function findViewOnceByMediaKey(mediaKey) {
  if (!mediaKey) return null;
  const wanted = Buffer.from(mediaKey).toString("hex");
  if (!wanted) return null;
  const now = Date.now();
  for (const entry of VIEWONCE_CACHE.values()) {
    if (now - entry.at > VIEWONCE_TTL_MS) continue;
    if (!entry.media?.mediaKey) continue;
    let hex = "";
    try { hex = Buffer.from(entry.media.mediaKey).toString("hex"); } catch {}
    if (hex && hex === wanted) return entry;
    try {
      if (Buffer.compare(Buffer.from(entry.media.mediaKey), Buffer.from(mediaKey)) === 0) return entry;
    } catch {}
  }
  return null;
}

// Dernier média du même type (vue unique ou média normal reçu récemment).
// Sert de filet à `.vv` : si la citation ne transporte ni identifiant
// exploitable ni `mediaKey`, on retrouve le média d'origine par son type.
// `jid` limite la recherche au même chat pour ne jamais renvoyer le média
// d'une autre conversation.
function latestMediaOfType(type, jid) {
  const now = Date.now();
  let best = null;
  for (const entry of VIEWONCE_CACHE.values()) {
    if (now - entry.at > VIEWONCE_TTL_MS) continue;
    if (type && entry.type !== type) continue;
    if (jid && entry.jid && String(entry.jid) !== String(jid)) continue;
    if (!best || entry.at >= best.at) best = entry;
  }
  return best;
}

// Dernière vue unique du même type : ultime filet quand la citation n'a ni
// identifiant exploitable ni `mediaKey` (cas réel : contexte incomplet).
function latestViewOnceOfType(type) {
  const now = Date.now();
  let best = null;
  for (const entry of VIEWONCE_CACHE.values()) {
    if (now - entry.at > VIEWONCE_TTL_MS) continue;
    // Vraies vues uniques uniquement : ce cache contient aussi des médias
    // normaux (filet pour `.vv`), on ne veut pas les confondre ici.
    if (entry.media?.viewOnce !== true) continue;
    if (type && entry.type !== type) continue;
    if (!best || entry.at >= best.at) best = entry;
  }
  return best;
}

function viewOnceStats() {
  const now = Date.now();
  let fresh = 0;
  let withUrl = 0;
  for (const entry of VIEWONCE_CACHE.values()) {
    if (now - entry.at > VIEWONCE_TTL_MS) continue;
    fresh += 1;
    if (entry.media?.url || entry.media?.directPath) withUrl += 1;
  }
  return { total: VIEWONCE_CACHE.size, fresh, withUrl, ttlMs: VIEWONCE_TTL_MS };
}

function setAutoReact(jid, emoji) {
  if (typeof emoji === "string" && emoji.trim()) AUTO_REACT.set(jid, emoji.trim());
  else AUTO_REACT.delete(jid);
}
// Renvoie l'emoji à utiliser : fixe, ou tiré au sort si le mode aléatoire est actif.
function getAutoReact(jid) {
  const value = AUTO_REACT.get(jid) || "";
  if (value !== AUTO_REACT_RANDOM) return value;
  return AUTO_REACT_EMOJIS[Math.floor(Math.random() * AUTO_REACT_EMOJIS.length)];
}
function isAutoReactRandom(jid) { return AUTO_REACT.get(jid) === AUTO_REACT_RANDOM; }

// Returns true if user is flooding (5 msgs in 7 seconds)
function trackAndCheckFlood(jid, userJid) {
  if (!SPAM_TRACK.has(jid)) SPAM_TRACK.set(jid, new Map());
  const userMap = SPAM_TRACK.get(jid);
  const now = Date.now();
  const arr = (userMap.get(userJid) || []).filter((t) => now - t < 7000);
  arr.push(now);
  userMap.set(userJid, arr);
  return arr.length >= 5;
}

module.exports = {
  setAntilink, getAntilink,
  setWelcome, isWelcomeOn,
  setGoodbye, isGoodbyeOn,
  setAntispam, isAntispamOn,
  setAutoReact, getAutoReact, isAutoReactRandom,
  setSelfMode, isSelfMode,
  setAntibot, isAntibotOn,
  setAntitag, isAntitagOn,
  setAntidelete, isAntideleteOn,
  setAntidemote, isAntidemoteOn,
  cacheMessage, takeCachedMessage,
  cacheViewOnce, getViewOnce, updateViewOnceMedia, viewOnceStats,
  findViewOnceByMediaKey, latestViewOnceOfType, latestMediaOfType,
  AUTO_REACT_RANDOM, AUTO_REACT_EMOJIS,
  trackAndCheckFlood,
  loadGroupSettings, saveGroupSettings,
};

loadViewOnceCache();
loadGroupSettings();
