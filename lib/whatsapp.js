/*
┏━━━━━━━━━━━━━━━┓
┃  DENTSU MINI BOT
┣━━━━━━━━━━━━━━━┛
┃whatsapp : bot public
┃owner : DENTSU MINI BOT
┃Dev : NatsuTech's Dev 🇨🇬
┗━━━━━━━━━━━━━━━┛
*/

// Toutes les commandes WhatsApp sont gérées dans un grand switch/case
// (PAS de système de plugins). La variable du socket est nommée `natsu`.
// Baileys v7 est un module ESM : on le charge avec import() depuis CommonJS,
// aux points d'utilisation (une seule promesse partagée).
let baileysModulePromise;
// Le chargement de Baileys passe par lib/baileys.js : il normalise les
// exports de @mdsockets/baileys (default = objet) en `default` = makeWASocket.
const { loadBaileys: loadBaileysModule } = require("./baileys");
function loadBaileys() {
  return loadBaileysModule();
}
const {
  getWhatsAppVersion,
  resolveBrowser,
} = require("./pairingCompatibility");
const pino = require("pino");
const path = require("path");
const fs = require("fs");
const axios = require("axios");
const config = require("../config");
const state = require("./state");
const i18n = require("./i18n");
const { buildWaMenu, uptime, WA_TEXT_LIMIT } = require("../menu");
const { buildGroupGreeting } = require("./groupGreeting");
const { buildMenuButtons, buildMenuText } = require("./menuButtons");
const { PREMIUM_TEXT } = require("../commands_extra");
require("../commands_extra"); // charge les commandes additionnelles dans REGISTRY
const { REGISTRY, handleYouTubeAudio } = require("../commands");

const logger = pino({ level: "silent" });
const startTime = Date.now();

function isAutoReactCommandMessage(m) {
  let msg = m?.message;
  for (let depth = 0; depth < 8 && msg; depth += 1) {
    const nested = msg.ephemeralMessage?.message || msg.viewOnceMessage?.message || msg.viewOnceMessageV2?.message || msg.viewOnceMessageV2Extension?.message;
    if (!nested) break;
    msg = nested;
  }
  const body = msg?.conversation || msg?.extendedTextMessage?.text || msg?.imageMessage?.caption || msg?.videoMessage?.caption || msg?.documentMessage?.caption || "";
  const raw = String(body).trim();
  const command = raw.startsWith(config.PREFIX) ? raw.slice(config.PREFIX.length).trim() : raw;
  return /^(?:auto-react|autoreact)(?:\s|$)/i.test(command);
}

// Liste des commandes connues — utilisée pour la détection SANS préfixe
// (un utilisateur peut taper "menu" ou ".menu", les deux marchent).
const KNOWN_COMMANDS = new Set([
  "menu","help","list","bugmenu","ping","alive","runtime","uptime","infobot","owner",
  "play","song","ytmp3","video","ytmp4","tiktok","facebook","instagram","twitter",
  "ai","gpt","gemini","img","wallpaper",
  "sticker","s","getpp",
  "tagall","hidetag","tagadmin","getalladmins","groupinfo",
  "promote","demote","kick","mute","unmute","open","close","grouplink",
  "weather","translate","lyrics",
  "broadcast","bc","join","leave","block","unblock",
]);
try { for (const k of Object.keys(require("../commands").REGISTRY)) KNOWN_COMMANDS.add(k); } catch {}

function normalizeParticipantJid(value) {
  if (!value) return "";
  const text = String(value).trim().toLowerCase();
  const parts = text.split("@");
  const local = (parts[0] || "").split(":")[0];
  const server = parts[1] || "s.whatsapp.net";
  return local ? `${local}@${server}` : "";
}
// jid du groupe -> Set des admins connus (rempli à chaque lecture des métadonnées)
const ADMIN_CACHE = new Map();
function cacheGroupAdmins(jid, participants) {
  try {
    const set = new Set();
    for (const p of participants || []) {
      if (!p || !p.admin) continue;
      const pj = normalizeParticipantJid(p.id);
      if (pj) set.add(pj);
    }
    if (set.size) ADMIN_CACHE.set(jid, set);
  } catch {}
}

function participantIdentitySet(values) {
  const items = Array.isArray(values) ? values : [values];
  const keys = new Set();
  for (const item of items) {
    if (item && typeof item === "object") {
      for (const field of ["id", "jid", "lid", "phoneNumber", "phone_number", "participantAlt"]) {
        if (item[field]) keys.add(normalizeParticipantJid(item[field]));
      }
    } else if (item) keys.add(normalizeParticipantJid(item));
  }
  keys.delete("");
  return keys;
}
function sharesParticipantIdentity(left, right) {
  const a = participantIdentitySet(left);
  const b = participantIdentitySet(right);
  for (const value of a) if (b.has(value)) return true;
  return false;
}
function participantPhone(value) {
  const raw = String(value || "").split("@")[0].split(":")[0];
  return raw.replace(/\D/g, "");
}


// Pré-charge l'image du bot une seule fois : utilisée comme thumbnail
// du lien (externalAdReply) ET comme buffer direct pour l'envoi du menu,
// pour éviter le délai de re-fetch HTTP à chaque commande.
let _menuImageBuffer = null;
// La carte de statut utilise l’avatar Dentsu du menu, chargé par ensureThumbnail().

async function ensureThumbnail() {
  if (_menuImageBuffer) return;
  try {
    let buf;
    const src = config.MENU_IMAGE;
    if (typeof src === "string" && /^https?:\/\//.test(src)) {
      const r = await axios.get(src, { responseType: "arraybuffer", timeout: 15000 });
      buf = Buffer.from(r.data);
    } else if (fs.existsSync(src)) {
      buf = fs.readFileSync(src);
    } else if (config.MENU_IMAGE_FALLBACK) {
      const r = await axios.get(config.MENU_IMAGE_FALLBACK, { responseType: "arraybuffer", timeout: 15000 });
      buf = Buffer.from(r.data);
    }
    if (!buf) throw new Error("menu image not found");
    _menuImageBuffer = buf;
    if (config.contextInfo?.externalAdReply) {
      config.contextInfo.externalAdReply.thumbnail = buf;
    }
    console.log("🖼  Menu image preloaded (", buf.length, "bytes )");
  } catch (e) {
    console.error("thumbnail preload error:", e.message);
  }
}
ensureThumbnail();

// Photo du menu dans l'en-tête du message interactif (même bulle).
// Le buffer est déjà lu par ensureThumbnail(); il faut maintenant l'envoyer
// sur les serveurs WhatsApp (upload) et garder l'imageMessage en cache : la
// préparation coûte plusieurs centaines de ms, on ne la refait pas à chaque
// `.menu`.
let _menuHeaderImage = null;
let _menuHeaderPromise = null;
async function ensureMenuHeaderImage(sock) {
  if (_menuHeaderImage?.imageMessage) return _menuHeaderImage;
  if (_menuHeaderPromise) return _menuHeaderPromise;
  _menuHeaderPromise = (async () => {
    const { loadBaileys } = require("./baileys");
    const { prepareWAMessageMedia } = await loadBaileys();
    if (!_menuImageBuffer) await ensureThumbnail();
    if (!_menuImageBuffer) return null;
    if (typeof sock?.waUploadToServer !== "function") return null;
    const media = await prepareWAMessageMedia(
      { image: _menuImageBuffer },
      {
        upload: (stream, opts) => sock.waUploadToServer(stream, opts),
        mediaTypeOverride: "image",
        options: {},
      },
    );
    if (!media?.imageMessage) return null;
    _menuHeaderImage = media;
    console.log("🖼  En-tête du menu prêt (image uploadée)");
    return media;
  })()
    .catch((error) => {
      console.warn("⚠️ photo du menu indisponible :", error?.message);
      return null;
    })
    .finally(() => { _menuHeaderPromise = null; });
  return _menuHeaderPromise;
}

// Envoie le menu WhatsApp complet dans UN SEUL message : le texte du menu
// (toutes les catégories), le pied de page « Made with ❤️ By NatsuTech's » et
// les boutons WEBSITE / OWNER — une seule bulle, pas deux.
//
// Avant : un message texte puis un SECOND message interactif (celui qui
// affichait « À votre service, Monsieur. »). C'est ce doublon que
// l'utilisateur voyait dans sa capture.
//
// Le menu fait ~2 400 caractères et le corps d'un message interactif est
// documenté autour de 1 024 : on tente quand même le message unique (les
// clients récents l'acceptent), et sinon on envoie UN SEUL message texte
// contenant le menu + les liens. Jamais deux bulles.
async function sendWaMenuMessage(sock, jid, { user = "User", quoted } = {}) {
  const fullMenu = buildWaMenu({ user });
  if (fullMenu.length > WA_TEXT_LIMIT) {
    console.warn(`⚠️ Menu WhatsApp trop long (${fullMenu.length} > ${WA_TEXT_LIMIT}).`);
  }
  if (!_menuImageBuffer) await ensureThumbnail();

  // Réponse native à la commande, avec la photo du bot dans le même message.
  try {
    const headerImage = await ensureMenuHeaderImage(sock);
    const sent = await sendInteractiveMenu(sock, jid, fullMenu, quoted, headerImage);
    if (sent) return fullMenu.length;
  } catch (error) {
    console.warn("⚠️ Menu interactif refusé, repli en texte unique :", error?.message);
  }

  // Si le client refuse l'interactif, le menu reste cité en texte simple.
  const textMenu = buildMenuText(fullMenu);
  await sendWithFallback(sock, jid, { text: textMenu }, { quoted });
  return fullMenu.length;
}

// Construit et envoie le message interactif (menu + boutons).
async function sendInteractiveMenu(sock, jid, menuBody, quoted, headerImage) {
  const { generateWAMessageFromContent } = await loadBaileys();
  const { interactiveMessage } = buildMenuButtons({ menuBody, headerImage });
  // Citation alignée sur la conversation réelle (voir alignQuoted).
  const quotedAligned = quoted && quoted.key?.remoteJid && quoted.key.remoteJid !== jid
    ? { ...quoted, key: { ...quoted.key, remoteJid: jid } }
    : quoted;
  const build = (quotedMessage) => generateWAMessageFromContent(jid, {
    viewOnceMessage: {
      message: {
        messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 },
        interactiveMessage,
      },
    },
  }, { userJid: sock.user?.id, quoted: quotedMessage });
  const send = async (quotedMessage) => {
    const msg = build(quotedMessage);
    await sock.relayMessage(jid, msg.message, { messageId: msg.key.id });
    return msg.key.id;
  };
  try {
    return await send(quotedAligned);
  } catch (error) {
    if (!quotedAligned) throw error;
    console.warn("⚠️ Menu cité refusé, nouvel essai sans citation :", error?.message);
    return send(undefined);
  }
}

// Conservé pour compatibilité (Telegram/anciens appels) : envoie le menu
// complet, boutons inclus, en un seul message.
async function sendMenuButtons(sock, jid, { menuBody = "", user = "User", quoted } = {}) {
  return sendWaMenuMessage(sock, jid, { user, quoted, menuBody });
}

// État global : liste des sessions appairées (pour /listpair côté Telegram)
const pairedSessions = new Set();
// Compteurs de diagnostic (exposés par GET /diag) : rien de secret, juste de
// quoi voir si le bot est connecté et s'il reçoit bien les messages.
const stats = {
  startedAt: new Date().toISOString(),
};

// Une entrée par session (plusieurs numéros possibles).
const sessionStats = new Map();
function statFor(folder) {
  if (!sessionStats.has(folder)) {
    sessionStats.set(folder, {
      folder,
      connected: false,
      connectedAt: null,
      lastClose: null,
      upserts: 0,
      lastUpsertAt: null,
      lastMessage: null,
      viewOnceCached: 0,
      mediaCached: 0,
      viewOnceSaved: 0,
      lastViewOnce: null,
      lastViewOnceError: null,
      errors: [],
    });
  }
  return sessionStats.get(folder);
}
// Map numéro -> socket (utile à /delpair)
const activeSockets = new Map();
const reconnectAttempts = new Map();
const reconnectTimers = new Map();
// Sessions en cours d'ouverture : évite d'en lancer deux en parallèle
// (deux sockets sur le même appareil → WhatsApp détache le compte).
const startingSessions = new Set();
// Callbacks en attente du code de jumelage, par session. Plusieurs demandes
// sur le même numéro partagent la MÊME demande de code (WhatsApp n'en accepte
// qu'une) et reçoivent toutes le même résultat.
const pairingCallbacks = new Map();
// Sessions dont le code a déjà été demandé / livré (évite les doublons quand
// le socket se reconnecte pendant le jumelage).
const pairingSent = new Map();
const pairingDone = new Set();
// Dernier code livré, par dossier : une nouvelle demande dans la minute
// renvoie le MÊME code au lieu d'attendre une notification qui ne viendra
// plus (l'ancien code reste valable ~60 s).
const pairingCodes = new Map();
function addPairingCallback(key, cb) {
  if (typeof cb !== "function") return () => {};
  if (!pairingCallbacks.has(key)) pairingCallbacks.set(key, new Set());
  pairingCallbacks.get(key).add(cb);
  return () => { pairingCallbacks.get(key)?.delete(cb); };
}
function notifyPairing(key, code, error) {
  const list = pairingCallbacks.get(key);
  pairingCallbacks.delete(key);
  for (const cb of list || []) {
    try { cb(code, error || null); } catch (e) { console.error("pairing callback error:", e.message); }
  }
}

// ── Nettoyage d'une session de jumelage abandonnée ────────────────
// Quand un jumelage échoue (code refusé, socket fermé, redémarrage du
// service), le dossier de session garde des identifiants PARTIELS :
// `registered: false` mais `me: { id: "<numéro>@s.whatsapp.net" }` et un
// `pairingCode` périmé.
//
// Au démarrage suivant, Baileys voit `creds.me` et envoie un nœud de
// CONNEXION au lieu d'un nœud d'ENREGISTREMENT : WhatsApp refuse, aucun QR
// n'est émis, et le téléphone affiche « Impossible de connecter l'appareil ».
// La session est alors définitivement bloquée jusqu'à suppression du dossier.
//
// On efface donc toute session NON enregistrée avant de rouvrir un socket.
function clearUnregisteredSession(authDir) {
  const credsPath = path.join(authDir, "creds.json");
  if (!fs.existsSync(credsPath)) return false;
  try {
    const creds = JSON.parse(fs.readFileSync(credsPath, "utf8"));
    if (creds && creds.registered === true) return false;
  } catch {
    // Fichier illisible (écriture interrompue) : inutilisable de toute façon.
  }
  try {
    fs.rmSync(authDir, { recursive: true, force: true });
    console.log("🧹 Session de jumelage incomplète effacée :", path.basename(authDir));
    return true;
  } catch (error) {
    console.error("❌ impossible d'effacer la session incomplète:", error.message);
    return false;
  }
}

function scheduleReconnect(folder, phoneNumber, qrOnly = folder.startsWith("qr-")) {
  if (reconnectTimers.has(folder)) return;

  const attempt = reconnectAttempts.get(folder) || 0;
  const delay = Math.min(4000 * (2 ** attempt), 60_000);
  reconnectAttempts.set(folder, attempt + 1);
  console.log(`🔄 WhatsApp reconnecting in ${Math.ceil(delay / 1000)}s (attempt ${attempt + 1})`);

  const timer = setTimeout(async () => {
    reconnectTimers.delete(folder);
    try {
      await startWhatsApp({ authSubdir: folder, phoneNumber, qrOnly });
    } catch (error) {
      console.error("❌ WhatsApp reconnect failed:", error.message);
      scheduleReconnect(folder, phoneNumber, qrOnly);
    }
  }, delay);
  reconnectTimers.set(folder, timer);
}

// Convertit un numéro ou un identifiant multi-device en JID personnel stable.
function toPersonalJid(value) {
  const number = String(value || "")
    .split("@")[0]
    .split(":")[0]
    .replace(/\D/g, "");
  return number ? `${number}@s.whatsapp.net` : null;
}

// Démarre une session WhatsApp. authSubdir permet d'avoir une session par numéro.
async function startWhatsApp({ phoneNumber, onPairingCode, authSubdir, qrOnly = false, onQr, onConnected, onConnectionClose } = {}) {
  const {
    default: makeWASocket,
    useMultiFileAuthState,
    fetchLatestBaileysVersion,
    fetchLatestWaWebVersion,
    DisconnectReason,
    Browsers,
  } = await loadBaileys();
  let folder = authSubdir || "default";
  const qrMode = Boolean(qrOnly || String(folder).startsWith("qr-"));
  const sessionPhone = qrMode
    ? undefined
    : (phoneNumber || (folder === "default" ? undefined : folder.replace(/^server-\d+\//, "")));
  const socketKey = qrMode ? folder : sessionPhone;
  // Une session rangée sur un serveur garde son dossier (server-N/numéro) :
  // c'est ce qui sépare les 4 serveurs. Sinon on résout via l'index.
  if (!qrMode && sessionPhone && !/^server-\d+\//.test(folder)) {
    const resolved = require("./servers").authSubdirFor(sessionPhone);
    if (resolved) folder = resolved;
  }
  const { authDirFor, ensureDir } = require("./paths");
  const authDir = ensureDir(authDirFor(folder));
  if (!fs.existsSync(authDir)) fs.mkdirSync(authDir, { recursive: true });

  // ── Une seule connexion par session ─────────────────────────────
  // WhatsApp n'autorise qu'UNE connexion par appareil lié. Si on relance un
  // jumelage sur un numéro DÉJÀ connecté, un second socket s'ouvre avec les
  // mêmes identifiants : WhatsApp coupe l'un des deux et l'appareil finit par
  // disparaître de « Appareils liés » — le bot semblait se détacher tout seul.
  // On réutilise donc le socket existant quand la session est déjà enregistrée.
  if (socketKey && startingSessions.has(socketKey)) {
    console.log(`⏳ Ouverture déjà en cours pour ${socketKey} : attente de cette connexion.`);
    for (let i = 0; i < 75 && startingSessions.has(socketKey); i++) {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    if (startingSessions.has(socketKey)) {
      console.warn(`⚠️ Ouverture de ${socketKey} toujours en cours : nouvelle demande ignorée.`);
      if (typeof onPairingCode === "function") {
        setImmediate(() => onPairingCode(null, new Error("A connection for this number is still starting. Please try again in a moment.")));
      }
      return null;
    }
    return startWhatsApp({ phoneNumber, onPairingCode, authSubdir, qrOnly, onQr, onConnected, onConnectionClose });
  }

  if (socketKey) {
    const existing = activeSockets.get(socketKey);
    // `creds.registered` peut être faux alors que `creds.me` est rempli : c'est
    // une session laissée par un jumelage raté. Elle doit être remplacée, pas
    // réutilisée — sinon aucun code n'est jamais émis.
    const existingLinked = Boolean(existing?.authState?.creds?.registered);
    if (existing && existingLinked) {
      // On laisse le temps au socket de finir de s'ouvrir (une reconnexion en
      // cours n'est pas un socket mort).
      for (let i = 0; i < 30 && !existing.ws?.isOpen; i++) {
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      // Session enregistrée : on ne rouvre JAMAIS un second socket (c'est ce
      // qui faisait disparaître l'appareil des « Appareils liés »). Si la
      // connexion est en train de se rétablir, on s'y raccroche.
      console.log(`ℹ️ Session ${socketKey} déjà liée : réutilisation du socket existant.`);
      if (typeof onPairingCode === "function") {
        setImmediate(() => onPairingCode(
          null,
          new Error("Ce numéro est déjà connecté au bot. Déconnecte-le depuis WhatsApp (Appareils connectés) ou avec /delpair avant de refaire un jumelage."),
        ));
      }
      return existing;
    } else if (existing) {
      // Jumelage déjà en cours sur ce numéro. Si le code vient d'être livré
      // (moins de 60 s), on s'y raccroche : le redemander remplacerait la
      // notification déjà affichée sur le téléphone. Passé ce délai (ou si le
      // premier essai a échoué), l'utilisateur redemande bien un NOUVEAU code,
      // sinon il resterait bloqué sur un code expiré.
      // Les maps de suivi sont indexées par DOSSIER (server-N/numéro), pas par
      // numéro seul : c'est `folder` qui fait foi ici.
      const deliveredAt = pairingSent.get(folder) || 0;
      const codeStillFresh = pairingDone.has(folder) && Date.now() - deliveredAt < 60_000;
      if (codeStillFresh) {
        // On renvoie directement le code déjà affiché sur le téléphone : il
        // reste valable une minute et c'est le seul que WhatsApp connaisse.
        const known = pairingCodes.get(folder);
        if (known && typeof onPairingCode === "function") {
          console.log(`ℹ️ Code encore valable pour ${folder} : renvoi du même code.`);
          setImmediate(() => onPairingCode(known));
          return existing;
        }
        console.log(`ℹ️ Jumelage déjà en cours pour ${folder} : attente du code existant.`);
        addPairingCallback(folder, onPairingCode);
        return existing;
      }
      console.log(`🔁 Nouvelle demande de code pour ${folder} (code précédent expiré ou échec).`);
      pairingDone.delete(folder);
      pairingSent.delete(folder);
      // L'ancien socket est FERMÉ avant d'en ouvrir un nouveau : deux sockets
      // simultanés sur le même appareil font détacher le compte par WhatsApp.
      // `__retired` empêche la reconnexion automatique de cet ancien socket.
      existing.__retired = true;
      try { existing.end(undefined); } catch {}
      if (activeSockets.get(socketKey) === existing) activeSockets.delete(socketKey);
    }
  }

  if (socketKey) startingSessions.add(socketKey);
  // Jumelage (pas une session déjà liée) : on repart d'un dossier propre.
  if (!qrMode && sessionPhone) clearUnregisteredSession(authDir);
  const { state: authState, saveCreds } = await useMultiFileAuthState(authDir);
  const pairingVersion = await getWhatsAppVersion({
    fetchLatestWaWebVersion,
    fetchLatestBaileysVersion,
    requiresCurrent: !authState.creds.registered,
  });
  const { version } = pairingVersion;
  if (pairingVersion.source === "whatsapp-web") {
    console.log(`🌐 WhatsApp Web revision: ${version.join(".")}.`);
  } else if (pairingVersion.source === "bundled") {
    console.warn(`⚠️ Version WhatsApp intégrée utilisée pour une session déjà liée : ${version.join(".")}.`);
  }

  // `natsu` = socket WhatsApp (remplace l'ancien `sock`)
  const browser = resolveBrowser(Browsers);
  const natsu = makeWASocket({
    version,
    logger,
    printQRInTerminal: false,
    auth: authState,
    browser,
    syncFullHistory: false,
    markOnlineOnConnect: false,
  });

  if (socketKey) {
    activeSockets.set(socketKey, natsu);
    startingSessions.delete(socketKey);
  }

  // ── Réponses citées : repli automatique ───────────────────────
  // Un message envoyé AVEC citation vers quelqu'un qui n'a jamais écrit au
  // bot est refusé par WhatsApp (et l'erreur est parfois avalée) : le bot
  // paraît alors muet pour tout le monde sauf le compte jumelé. On réessaie
  // donc SANS citation dès qu'un envoi cité échoue.
  const rawSend = natsu.sendMessage.bind(natsu);
  natsu.sendMessage = async (jid, content, options = {}) => {
    options = alignQuoted(jid, options);
    try {
      return await rawSend(jid, content, options);
    } catch (error) {
      const message = error?.message || String(error);
      const kind = Object.keys(content || {}).filter((key) => key !== "contextInfo").join("|");
      console.error(`❌ envoi refusé (${jid}, ${kind}) : ${message}`);
      if (!options || !options.quoted) throw error;
      console.warn(`⚠️ nouvel essai SANS citation (${jid})`);
      const { quoted: _drop, ...rest } = options;
      return rawSend(jid, content, rest);
    }
  };

  // ── Flux pairing code (8 caractères) ─────────────────────────────
  // Cause du « ❌ Pairing error: Connection Closed » sur Telegram/le site :
  // `requestPairingCode` était appelé 3 s après la création du socket, sans
  // attendre que la connexion WhatsApp soit réellement établie. Si elle
  // tombait entre-temps (428/Connection Closed), la demande échouait.
  // On attend maintenant le signal `connection: "open"` (ou le QR, qui prouve
  // que la session est négociée) avant de demander le code, avec plusieurs
  // essais et un diagnostic clair en cas d'échec définitif.
  if (sessionPhone && !qrMode && !natsu.authState.creds.registered) {
    addPairingCallback(folder, onPairingCode);
    const cleaned = sessionPhone.replace(/[^0-9]/g, "");
    // Code aléatoire généré par WhatsApp (format XXXX-XXXX).
    // Avant, un code fixe (DENTSU11) était imposé : WhatsApp refuse souvent
    // une valeur personnalisée, ce qui bloquait le jumelage. Un code imposé
    // n'est demandé que si PAIRING_CODE est explicitement rempli (8 car.).
    const raw = String(config.PAIRING_CODE || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 8);
    const requestCode = async () => {
      if (raw.length === 8) {
        try {
          return await natsu.requestPairingCode(cleaned, raw);
        } catch (error) {
          console.warn("⚠️ Code imposé refusé par WhatsApp, passage au code aléatoire :", error?.message);
        }
      }
      const code = await natsu.requestPairingCode(cleaned);
      // WhatsApp renvoie « ABCD1234 » : on garde le tiret pour l'affichage.
      return code;
    };

    const deliverPairingCode = async () => {
      // Une seule livraison par session : si le socket se reconnecte, le code
      // déjà envoyé ne doit pas être redemandé (cela remplacerait la
      // notification affichée sur le téléphone).
      if (pairingDone.has(folder)) return;
      pairingSent.set(folder, Date.now());
      let lastError;
      for (let attempt = 1; attempt <= 4; attempt += 1) {
        try {
          const code = await requestCode();
          const formatted = code?.match(/.{1,4}/g)?.join("-") || code;
          pairingDone.add(folder);
          pairingCodes.set(folder, formatted);
          notifyPairing(folder, formatted);
          return;
        } catch (e) {
          lastError = e;
          const text = String(e?.message || e);
          // Erreurs définitives : inutile de réessayer.
          if (/custom pairing code must be|not-authorized|forbidden|malformed/i.test(text)) break;
          console.warn(`⚠️ Demande de code échouée (essai ${attempt}/4).`);
          await new Promise((r) => setTimeout(r, 1500 * attempt));
        }
      }
      if (pairingDone.has(folder)) return;
      console.error("❌ Échec de génération du code de jumelage.");
      // Message lisible : « Connection Closed » est une erreur technique de
      // WhatsApp, incompréhensible pour l'utilisateur.
      const reason = String(lastError?.message || "");
      const friendly = /connection closed|connection failure|timed out|timeout/i.test(reason)
        ? "WhatsApp a fermé la connexion avant de donner le code. Vérifie ta connexion internet puis relance le jumelage."
        : reason || "code not generated";
      notifyPairing(folder, null, new Error(friendly));
    };

    // Le flux de jumelage démarre uniquement sur le QR reçu de Baileys.
    let pairingStarted = false;
    const startWhenQrReady = (update) => {
      if (pairingStarted || !update?.qr || !pairingCallbacks.has(folder)) return;
      pairingStarted = true;
      deliverPairingCode();
    };
    natsu.ev.on("connection.update", startWhenQrReady);
    // Ne demande jamais de code avant le signal QR documenté par Baileys.
    // Sans ce signal, la route Web a son propre délai et l'utilisateur reçoit
    // une explication au lieu d'une demande prématurée sur un socket fermé.
    const pairingWatchdog = setTimeout(() => {
      if (pairingDone.has(folder) || !pairingCallbacks.has(folder)) return;
      notifyPairing(folder, null, new Error(
        "WhatsApp n'a pas démarré le jumelage à temps. Vérifie ta connexion puis relance.",
      ));
    }, 40_000);
    if (typeof pairingWatchdog.unref === "function") pairingWatchdog.unref();

    // ── Abandon automatique ────────────────────────────────────────
    // Si l'appareil n'est toujours pas lié 3 minutes après la demande, on
    // ferme le socket. Sinon il restait vivant, se reconnectait en boucle et
    // occupait une place de serveur : les jumelages suivants tombaient sur
    // une connexion fantôme et le code était refusé par le téléphone.
    const pairingAbandon = setTimeout(() => {
      if (natsu.authState?.creds?.registered) return;
      console.log(`🧹 Jumelage non abouti pour ${folder} : socket fermé.`);
      natsu.__retired = true;
      try { natsu.end(undefined); } catch {}
      if (socketKey && activeSockets.get(socketKey) === natsu) activeSockets.delete(socketKey);
      if (socketKey && startingSessions.has(socketKey)) startingSessions.delete(socketKey);
      pairingCodes.delete(folder);
      pairingDone.delete(folder);
      pairingSent.delete(folder);
      const pendingReconnect = reconnectTimers.get(folder);
      if (pendingReconnect) clearTimeout(pendingReconnect);
      reconnectTimers.delete(folder);
      reconnectAttempts.delete(folder);
      try { require("./servers").release(`pair-${sessionPhone}`); } catch {}
      // Délai réglable (tests) : PAIRING_ABANDON_MS, 3 min par défaut.
    }, Number(process.env.PAIRING_ABANDON_MS) || 3 * 60 * 1000);
    if (typeof pairingAbandon.unref === "function") pairingAbandon.unref();
    natsu.ev.on("connection.update", (update) => {
      if (update.connection === "open") clearTimeout(pairingAbandon);
    });
  }

  natsu.ev.on("creds.update", saveCreds);

  natsu.ev.on("connection.update", async (u) => {
    const { connection, lastDisconnect, qr } = u;
    if (qr && qrMode && typeof onQr === "function") {
      try { onQr(qr); } catch (error) { console.error("❌ QR callback error:", error.message); }
    }
    if (connection === "close") {
      if (typeof onConnectionClose === "function") {
        try { onConnectionClose({ loggedOut: lastDisconnect?.error?.output?.statusCode === DisconnectReason.loggedOut, reason: lastDisconnect?.error?.output?.statusCode }); } catch {}
      }
      const reason = lastDisconnect?.error?.output?.statusCode;
      console.log("❌ WhatsApp disconnected:", reason);
      // Socket remplacé volontairement (nouveau code de jumelage) : pas de
      // reconnexion, sinon deux connexions se disputent le même appareil.
      if (natsu.__retired) {
        console.log("ℹ️ Ancien socket de jumelage fermé volontairement : pas de reconnexion.");
        return;
      }
      if (reason !== DisconnectReason.loggedOut) {
        if (socketKey && activeSockets.get(socketKey) === natsu) {
          activeSockets.delete(socketKey);
        }
        scheduleReconnect(folder, sessionPhone, qrMode);
      } else {
        pairedSessions.delete(folder);
        const pendingReconnect = reconnectTimers.get(folder);
        if (pendingReconnect) clearTimeout(pendingReconnect);
        reconnectTimers.delete(folder);
        reconnectAttempts.delete(folder);
        if (socketKey && activeSockets.get(socketKey) === natsu) {
          activeSockets.delete(socketKey);
        }
        // Appareil retiré depuis le téléphone : on efface la session locale.
        // Sans ça, `creds.registered` reste à true et un nouveau jumelage ne
        // demanderait jamais de code (l'appareil n'était plus lié).
        try {
          const dir = require("./paths").authDirFor(folder);
          if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
          console.log("🧹 Session locale supprimée après déconnexion WhatsApp.");
        } catch (e) {
          console.error("session cleanup error:", e.message);
        }
      }
    } else if (connection === "open") {
      reconnectAttempts.delete(folder);
      const pendingReconnect = reconnectTimers.get(folder);
      if (pendingReconnect) clearTimeout(pendingReconnect);
      reconnectTimers.delete(folder);
      console.log("✅ DENTSU MINI BOT connected to WhatsApp!");
      // Langue par défaut à la connexion : FRANÇAIS. Un choix déjà fait avec
      // `.lang` est conservé ; une session neuve repart en français, accueil
      // compris. C'est ensuite l'utilisateur qui change sa langue.
      try {
        const lang = i18n.resetOnConnect();
        console.log(`🌍 Langue du bot : ${lang}`);
      } catch (e) { console.warn("i18n reset:", e.message); }
      pairedSessions.add(folder);
      if (typeof onConnected === "function") {
        try { onConnected({ phoneNumber: toPersonalJid(natsu.user?.id)?.split("@")[0] || null }); } catch {}
      }
      // Fire-and-forget: NE BLOQUE PAS l'event loop pendant l'auto-follow / auto-join
      // (sinon le bot met du temps avant de répondre à la 1re commande).
      setImmediate(async () => {
        // La photo de profil du compte jumelé n'est PLUS modifiée : chaque
        // utilisateur garde la sienne (avant, le logo du bot remplaçait sa
        // photo à chaque connexion).
        // Auto-follow newsletters/channels (avec retry x3)
        for (const jid of (config.NEWSLETTERS || [])) {
          for (let attempt = 1; attempt <= 3; attempt++) {
            try {
              if (typeof natsu.newsletterFollow === "function") {
                await natsu.newsletterFollow(jid);
                console.log("📰 Followed channel:", jid);
                break;
              } else { break; }
            } catch (e) {
              if (attempt === 3) console.log("⚠️ newsletterFollow failed for", jid, e?.message);
              await new Promise(r => setTimeout(r, 2000));
            }
          }
        }
        // Auto-join WhatsApp group (avec retry x3)
        try {
          const link = config.LINKS?.whatsappGroup || "";
          const code = (link.match(/chat\.whatsapp\.com\/([\w\d]+)/) || [])[1];
          if (code) {
            for (let attempt = 1; attempt <= 3; attempt++) {
              try {
                await natsu.groupAcceptInvite(code);
                console.log("👥 Joined WhatsApp group");
                break;
              } catch (e) {
                if (/already|participant/i.test(e?.message || "")) { console.log("👥 Already in group"); break; }
                if (attempt === 3) console.log("⚠️ groupAcceptInvite failed:", e?.message);
                await new Promise(r => setTimeout(r, 2000));
              }
            }
          }
        } catch {}

        // 💕 Envoie l'accueil au numéro réellement appairé (Note to Self).
        // Le JID multi-device peut contenir ":device" et ne doit pas être utilisé brut.
        try {
          const targetJid = toPersonalJid(sessionPhone) || toPersonalJid(natsu.user?.id);
          if (!targetJid) throw new Error("connected WhatsApp number unavailable");
          const welcome = await buildConnectWelcome();
          await ensureThumbnail();
          const imgPayload = _menuImageBuffer ? { image: _menuImageBuffer } : { image: { url: config.MENU_IMAGE } };
          // Le message doit apparaître comme un TRANSFERT depuis la chaîne
          // WhatsApp, avec la photo du bot : une seule requête, le contextInfo
          // porte à la fois l'attribution de chaîne et la miniature.
          // Message de BIENVENUE uniquement : il apparaît comme transféré de
          // la chaîne demandée (config.WELCOME_FORWARD_FROM). Aucun autre
          // message du bot ne porte cette attribution.
          // La config peut contenir un JID ou le LIEN public de la chaîne :
          // on la convertit en identifiant `@newsletter` avant l'envoi.
          const channel = await resolveWelcomeChannel(natsu, config.WELCOME_FORWARD_FROM);
          await natsu.sendMessage(targetJid, {
            ...imgPayload,
            caption: welcome,
            contextInfo: buildChannelContextInfo(channel.jid, channel.name),
          });
          console.log("💌 Welcome message sent to:", targetJid, forwardedFrom ? `(transféré de ${forwardedFrom})` : "");
        } catch (e) {
          console.error("welcome message error:", e?.message);
        }
      });
    }
  });

  // ── group participants update (welcome / goodbye) ─────────────
  natsu.ev.on("group-participants.update", async (ev) => {
    try {
      const { id, participants = [], action } = ev;
      const stateMod = require("./state");
      const list = Array.isArray(participants) ? participants : [participants];
      // Chaque type de message a son propre interrupteur, ACTIVÉ par défaut.
      // « welcome off » ne coupe que les arrivées, « goodbye off » que les
      // départs : on lit donc le réglage séparément au lieu d'en déduire un
      // booléen commun.
      const isJoin = action === "add" || action === "invite";
      const isLeave = action === "remove" || action === "leave";
      const greetingEnabled = isJoin
        ? stateMod.isWelcomeOn(id)
        : isLeave
          ? stateMod.isGoodbyeOn(id)
          : false;

      // ── Anti-demote ──────────────────────────────────────────
      if (action === "demote" && (await handleAntiDemote(natsu, ev))) {
        if (!greetingEnabled) return;
      }

      if (!greetingEnabled) return;

      const meta = await natsu.groupMetadata(id).catch(() => null);
      // La date suit la langue du bot (fr, en, ln, es).
      const eventTime = new Intl.DateTimeFormat(i18n.getLocale(), {
        timeZone: "Africa/Brazzaville", dateStyle: "short", timeStyle: "short",
      }).format(new Date());

      for (const participant of list) {
        // Baileys v7 emits participant objects; older versions used JID strings.
        const rawJid = typeof participant === "string"
          ? participant
          : participant?.id || participant?.jid || participant?.lid || participant?.phoneNumber || participant?.phone_number || participant?.participantAlt;
        const participantJid = normalizeParticipantJid(rawJid);
        if (!participantJid) continue;
        const phoneValue = typeof participant === "object" && participant
          ? participant.phoneNumber || participant.phone_number || participantJid
          : participantJid;
        const num = participantPhone(phoneValue) || participantPhone(participantJid);
        const rawName = typeof participant === "object" && participant
          ? participant.notify || participant.name || participant.verifiedName || participant.username || ""
          : "";
        const memberName = String(rawName).replace(/\s+/g, " ").trim().slice(0, 60);
        const messageText = buildGroupGreeting({
          action: isJoin ? "add" : "remove",
          meta,
          member: memberName,
          phone: num,
          eventTime,
        });

        let pictureUrl = typeof participant === "object" && participant && typeof participant.imgUrl === "string"
          && (participant.imgUrl.startsWith("https://") || participant.imgUrl.startsWith("http://"))
          ? participant.imgUrl
          : null;
        if (!pictureUrl) {
          const pictureJids = [...new Set([participantJid, participant?.phoneNumber, participant?.phone_number]
            .map((value) => normalizeParticipantJid(value)).filter(Boolean))];
          for (const pictureJid of pictureJids) {
            try {
              pictureUrl = await natsu.profilePictureUrl(pictureJid, "image");
              if (pictureUrl) break;
            } catch {}
          }
        }

        if (pictureUrl) {
          try {
            await natsu.sendMessage(id, { image: { url: pictureUrl }, caption: messageText, mentions: [participantJid] });
            continue;
          } catch (error) {
            console.error("group participant photo send error:", error?.message);
          }
        }
        await natsu.sendMessage(id, { text: messageText, mentions: [participantJid] })
          .catch((error) => console.error(isJoin ? "welcome message send error:" : "goodbye message send error:", error?.message));
      }
    } catch (error) {
      console.error("group-participants error:", error?.message);
    }
  });

  // Dispatcher des messages -> handler unique (switch/case)
  // IMPORTANT : on N'IGNORE PAS les messages `fromMe`. Sur un bot MD pairé,
  // l'utilisateur qui a lié son numéro envoie ses commandes depuis SON propre
  // téléphone : ces messages arrivent avec fromMe=true. Les ignorer = "le menu
  // ne répond jamais". On filtre seulement les status broadcasts.
  // Dédoublonnage : Baileys peut renvoyer plusieurs upserts pour le même
  // message (sync multi-device). On garde une fenêtre glissante des IDs déjà
  // traités pour éviter les réponses en double comme dans la capture user.
  const processedIds = new Set();
  const sstat = statFor(folder);
  // État de la session, exposé par /diag (aucun secret, juste des compteurs).
  natsu.ev.on("connection.update", (u) => {
    if (u.connection === "open") {
      sstat.connected = true;
      sstat.connectedAt = new Date().toISOString();
      sstat.lastClose = null;
      // Une session enregistrée n'a plus besoin de son code de jumelage.
      pairingCodes.delete(folder);
      pairingDone.delete(folder);
      pairingSent.delete(folder);
    }
    if (u.connection === "close") {
      sstat.connected = false;
      sstat.lastClose = {
        at: new Date().toISOString(),
        reason: u.lastDisconnect?.error?.output?.statusCode || null,
        message: String(u.lastDisconnect?.error?.message || "").slice(0, 300),
      };
    }
  });
  natsu.ev.on("messages.upsert", async ({ messages, type: upsertType }) => {
    // « notify » = nouveaux messages des autres. « append » = messages envoyés
    // depuis le téléphone lié au bot : sans ça, une commande tapée sur ton
    // propre téléphone n'est jamais traitée.
    if (upsertType !== "notify" && upsertType !== "append") return;
    // Un même lot peut contenir PLUSIEURS messages : tous doivent être traités,
    // sinon les commandes tapées en rafale sont silencieusement ignorées.
    sstat.upserts += 1;
    sstat.lastUpsertAt = new Date().toISOString();
    for (const m of messages) {
      if (!m || !m.message) continue;
      if (m.key.remoteJid === "status@broadcast") continue;
      sstat.lastMessage = {
        at: new Date().toISOString(),
        jid: m.key.remoteJid,
        fromMe: m.key.fromMe === true,
        type: upsertType,
      };
      // Trace compacte dans les logs Railway : permet de voir si un message
      // arrive vraiment jusqu'au bot quand « il ne répond pas ».
      try {
        const preview = String(
          m.message?.conversation ||
          m.message?.extendedTextMessage?.text ||
          Object.keys(m.message || {})[0] || "",
        ).slice(0, 40);
        console.log(`📩 ${m.key.remoteJid} fromMe=${m.key.fromMe === true} « ${preview} »`);
      } catch {}
      // ── Mémorise les médias « vue unique » dès réception ─────────
      // Le message CITÉ ne transporte pas url/directPath : sans ce cache,
      // `.vv` / `.vv2` sur une citation échoue (« No valid media URL »).
      try {
        // Déballe jusqu'au contenu réel (éphémère → vue unique → média).
        let inner = m.message;
        let isViewOnce = false;
        for (let depth = 0; depth < 4 && inner; depth += 1) {
          const wrapper = ["ephemeralMessage", "viewOnceMessage", "viewOnceMessageV2",
            "viewOnceMessageV2Extension", "documentWithCaptionMessage"]
            .find((key) => inner[key]?.message);
          if (!wrapper) break;
          if (wrapper.startsWith("viewOnce")) isViewOnce = true;
          inner = inner[wrapper].message;
        }
        const type = ["imageMessage", "videoMessage", "audioMessage", "documentMessage"]
          .find((key) => inner?.[key]);
        const media = type ? inner[type] : null;
        // On mémorise MÊME sans url/directPath : c'est fréquent pour une vue
        // unique, et `mediaKey` suffit à redemander le fichier à WhatsApp.
        // L'ancien filtre `media.url || media.directPath` écartait justement
        // les cas où `.vv` échouait.
        if (media) {
          const reallyViewOnce = isViewOnce || media.viewOnce === true;
          // On mémorise AUSSI les médias normaux : la détection de vue unique
          // dépend de la forme du message renvoyée par WhatsApp (elle varie
          // selon l'appareil et la version). Comme `.vv` est de toute façon
          // une commande explicite de l'utilisateur, garder tous les médias
          // récents supprime la cause du « clé média absente ».
          require("./state").cacheViewOnce(m.key.remoteJid, m.key.id, media, type);
          sstat.mediaCached = (sstat.mediaCached || 0) + 1;
          if (reallyViewOnce) {
            sstat.viewOnceCached = (sstat.viewOnceCached || 0) + 1;
            sstat.lastViewOnce = {
              at: new Date().toISOString(),
              type,
              hasUrl: Boolean(media.url || media.directPath),
              hasMediaKey: Boolean(media.mediaKey),
            };
          }
          // ── Garde le FICHIER dès maintenant ────────────────────────
          // C'est le seul moment où toutes les clés sont là. Le message cité
          // peut arriver sans `mediaKey` (→ « clé média absente » sur .vv),
          // donc l'ancien cache de métadonnées ne suffisait pas.
          // Non bloquant : la commande reste réactive.
          //
          // On télécharge aussi quand le média n'a NI url NI directPath :
          // c'est la signature d'une vue unique dont le drapeau n'a pas été
          // reconnu (la forme du message varie selon l'appareil émetteur).
          const looksLikeViewOnce = reallyViewOnce || (!media.url && !media.directPath);
          if (looksLikeViewOnce) {
            const viewOnceId = m.key.id;
            const viewOnceType = type;
            const viewOnceMedia = media;
            loadBaileys()
              .then(({ downloadMediaMessage }) => downloadMediaMessage(
                { key: m.key, message: { [viewOnceType]: viewOnceMedia } },
                "buffer",
                {},
                {
                  logger: natsu.logger,
                  // Si l'URL manque, Baileys redemande le fichier à WhatsApp.
                  reuploadRequest: (message) => natsu.updateMediaMessage(message),
                },
              ))
              .then((buffer) => {
                if (buffer?.length) {
                  require("./viewOnceFiles").saveViewOnceFile(viewOnceId, buffer);
                  sstat.viewOnceSaved = (sstat.viewOnceSaved || 0) + 1;
                }
              })
              .catch((error) => {
                sstat.lastViewOnceError = String(error?.message || error).slice(0, 200);
              });
          }
        }
      } catch {}

      const id = m.key.id;
      if (id) {
        if (processedIds.has(id)) continue;
        processedIds.add(id);
        if (processedIds.size > 400) {
          for (const k of [...processedIds].slice(0, 200)) processedIds.delete(k);
        }
      }
      try {
        const handled = await checkAntilinkAndAntispam(natsu, m).catch(() => false);
        if (handled) continue;
        if (await checkGroupGuards(natsu, m).catch(() => false)) continue;
        if (m.key.fromMe !== true && !isAutoReactCommandMessage(m)) {
          const emoji = state.getAutoReact(m.key.remoteJid);
          if (emoji) {
            try { await natsu.sendMessage(m.key.remoteJid, { react: { text: emoji, key: m.key } }); }
            catch (error) { console.error("auto-react error:", error?.message); }
          }
        }
        await handleCommand(natsu, m);
      } catch (e) {
        console.error("Handler error:", e);
        sstat.errors.push({ at: new Date().toISOString(), message: String(e?.message || e).slice(0, 300) });
        if (sstat.errors.length > 10) sstat.errors.shift();
      }
    }
  });

  return natsu;
}

// Attribution « transféré depuis la chaîne » + miniature, pour un message
// envoyé par le bot (même mécanisme que le récapitulatif du bug menu).
// Sans JID de chaîne valide, l'objet reste vide : WhatsApp ignore alors
// simplement l'attribution au lieu de refuser le message.
function buildChannelContextInfo(newsletterJid, newsletterName) {
  const jid = String(newsletterJid || "").trim();
  // JID normalisé : la valeur peut venir d'un lien converti (lib/newsletterId).
  if (!/^\d{10,}@newsletter$/i.test(jid)) return {};
  // `forwardedNewsletterMessageInfo` seul suffit : WhatsApp affiche alors
  // « Transféré de <chaîne> » au-dessus du message. On n'ajoute PAS
  // d'externalAdReply ici : combiné à une image, il produisait parfois une
  // seconde bulle au lieu d'un simple transfert.
  return {
    forwardingScore: 1,
    isForwarded: true,
    forwardedNewsletterMessageInfo: {
      newsletterJid: jid,
      // Nom réel de la chaîne : sans lui, WhatsApp affiche un libellé vide
      // et le transfert ne se voit pas. Repli sur le nom du bot.
      newsletterName: String(newsletterName || "").trim() || config.BOT_NAME || "DENTSU MINI BOT",
      serverMessageId: -1,
    },
  };
}

// Résout la chaîne d'origine du message d'accueil : accepte aussi bien un
// JID (`...@newsletter`) qu'un lien public
// (`https://whatsapp.com/channel/...`), grâce à lib/newsletterId.js.
// Renvoie { jid, name } ; `jid` vide si la chaîne est introuvable.
async function resolveWelcomeChannel(sock, value) {
  const { resolveNewsletter, parseChannelRef, isNewsletterJid } = require("./newsletterId");
  const ref = parseChannelRef(value);
  if (!ref) return { jid: "", name: "" };
  if (isNewsletterJid(ref)) {
    const found = await resolveNewsletter(sock, ref);
    return { jid: ref, name: found?.name || "" };
  }
  const found = await resolveNewsletter(sock, ref);
  return { jid: found?.jid || "", name: found?.name || "" };
}

// Affiche un lien sans le schéma « https:// » ni le slash final : plus
// lisible dans un message WhatsApp. Seul l'affichage change, pas le lien.
function displayLink(url) {
  return String(url || "")
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "");
}

// 💌 Welcome message sent in the bot's own chat once paired & connected.
// Message fourni par l'utilisateur : ne rien ajouter, ne rien retirer.
// Seuls les liens viennent de config.LINKS pour rester à jour.
async function buildConnectWelcome() {
  // Message d'accueil suivi par la langue choisie avec `.lang`.
  // Une session neuve repart en français (i18n.resetOnConnect à la connexion).
  return [
    "╔══════════════════════╗",
    `> ${i18n.t("connect.subtitle")}`,
    "╚══════════════════════╝",
    "",
    i18n.t("connect.connected"),
    "",
    i18n.t("connect.alive"),
    "",
    i18n.t("connect.desc"),
    "",
    i18n.t("connect.tagline"),
    "",
    i18n.t("connect.share"),
    "",
    `${i18n.t("connect.site")}: ` + displayLink(config.LINKS.website),
    `${i18n.t("connect.telegram")}: ` + displayLink(config.LINKS.telegramBot),
    "",
    "> ═════════════════════",
    `> ${i18n.t("connect.join")}`,
    "> ═════════════════════",
    "",
    `${i18n.t("connect.channel1")}`,
    "`" + displayLink(config.LINKS.whatsappChannel) + "`",
    `${i18n.t("connect.channel2")}`,
    "`whatsapp.com/channel/0029VayOeIbGufIvDPhi6m1X`",
    `${i18n.t("connect.group1")}`,
    "`" + displayLink(config.LINKS.whatsappGroup) + "`",
    `> ${i18n.t("connect.madeWith")}`,
  ].join("\n");
}

// 🔗 Antilink + 🛡 Antispam — group-only guard
const LINK_RX = /(https?:\/\/|www\.|wa\.me\/|chat\.whatsapp\.com\/|t\.me\/|telegra\.ph\/|bit\.ly\/|tinyurl\.com\/)/i;
async function checkAntilinkAndAntispam(natsu, m) {
  const jid = m.key.remoteJid;
  if (!jid || !jid.endsWith("@g.us")) return false;
  const stateMod = require("./state");
  const sender = m.key.participant || jid;
  const myNum = (natsu.user?.id || "").split(":")[0].split("@")[0];
  const sNum = sender.split("@")[0];
  if (sNum === myNum) return false;

  let msg = m.message;
  if (msg?.ephemeralMessage) msg = msg.ephemeralMessage.message;
  if (msg?.viewOnceMessage) msg = msg.viewOnceMessage.message;
  const body = msg?.conversation || msg?.extendedTextMessage?.text || msg?.imageMessage?.caption || msg?.videoMessage?.caption || "";

  const mode = stateMod.getAntilink(jid);
  if (mode !== "off" && body && LINK_RX.test(body)) {
    let senderIsAdmin = false;
    try {
      const meta = await natsu.groupMetadata(jid);
      const p = meta.participants.find((x) => x.id === sender);
      senderIsAdmin = !!(p && p.admin);
    } catch {}
    if (!senderIsAdmin) {
      try { await natsu.sendMessage(jid, { delete: m.key }); } catch {}
      if (mode === "kick") {
        try { await natsu.groupParticipantsUpdate(jid, [sender], "remove"); } catch {}
        try { await natsu.sendMessage(jid, { text: `🚫 @${sNum} kicked (link forbidden)`, mentions: [sender] }); } catch {}
      } else {
        try { await natsu.sendMessage(jid, { text: `🔗 @${sNum} no links here 💢`, mentions: [sender] }); } catch {}
      }
      return true;
    }
  }

  if (stateMod.isAntispamOn(jid)) {
    if (stateMod.trackAndCheckFlood(jid, sender)) {
      try { await natsu.groupParticipantsUpdate(jid, [sender], "remove"); } catch {}
      try { await natsu.sendMessage(jid, { text: `🛡 @${sNum} kicked (spam)`, mentions: [sender] }); } catch {}
      return true;
    }
  }
  return false;
}

// Garde-fous de groupe : anti-bot, anti-tag, anti-suppression, anti-demote.
// Renvoie true quand le message a déjà été traité (supprimé, restauré…).
// Anti-demote : WhatsApp signale une rétrogradation avec action === "demote".
// On remet immédiatement la personne admin (si le bot est admin du groupe).
// Avant, on écoutait un évènement protocolMessage qui n'arrive jamais pour une
// rétrogradation : le réglage affichait « on », mais personne n'était protégé.
async function handleAntiDemote(natsu, ev) {
  try {
    const stateMod = require("./state");
    const { id, participants = [], author, by } = ev || {};
    if (!id || !stateMod.isAntidemoteOn(id)) return false;
    const list = Array.isArray(participants) ? participants : [participants];

    const authorJid = normalizeParticipantJid(author || by || "");
    const botJid = normalizeParticipantJid(natsu.user?.id || "");
    // Le bot ne doit pas se défendre contre sa propre action.
    if (authorJid && botJid && authorJid === botJid) return false;

    const botNum = String(natsu.user?.id || "").split(":")[0].split("@")[0];
    let meta = null;
    try { meta = await natsu.groupMetadata(id); } catch {}
    const me = (meta?.participants || []).find(
      (p) => String(p.id || "").split("@")[0].split(":")[0] === botNum,
    );

    const ids = [];
    for (const p of list) {
      const raw = typeof p === "string"
        ? p
        : p?.id || p?.jid || p?.lid || p?.phoneNumber || p?.phone_number || p?.participantAlt;
      const pj = normalizeParticipantJid(raw);
      // Sans métadonnées, on ne peut pas vérifier : on protège seulement les
      // admins connus, pour ne pas promouvoir un simple membre par erreur.
      if (pj && !ids.includes(pj)) ids.push(pj);
    }

    if (!me || !me.admin) {
      if (ids.length) {
        await natsu.sendMessage(id, {
          text: i18n.t("antidemote.needBotAdmin"),
        }).catch(() => {});
      }
      return true;
    }

    // Liste des admins connue avant l'action : on s'en sert si elle existe.
    // Sinon (bot redémarré à l'instant), on se fie à WhatsApp : on ne peut
    // rétrograder que des admins, donc la personne l'était bien.
    const knownAdmins = ADMIN_CACHE.get(id);
    for (const target of ids) {
      if (knownAdmins && knownAdmins.size && !knownAdmins.has(target)) continue;
      try {
        // Baileys ne lève pas d'erreur quand WhatsApp refuse : il renvoie un
        // statut par participant. Sans ce contrôle, le bot annonçait
        // « rétabli » alors que personne n'était promu (le « fake »).
        const result = await natsu.groupParticipantsUpdate(id, [target], "promote");
        const status = Array.isArray(result) && result.length ? String(result[0]?.status || "") : "";
        if (status && status !== "200") {
          console.error(`antidemote: refus WhatsApp (${status}) pour ${target}`);
          await natsu.sendMessage(id, {
            text: i18n.t("antidemote.failed", { user: target.split("@")[0], code: status }),
            mentions: [target],
          }).catch(() => {});
          continue;
        }
        // On confirme seulement si la personne est bien admin après coup.
        let isAdminNow = true;
        try {
          const after = await natsu.groupMetadata(id);
          const found = (after?.participants || []).find(
            (p) => normalizeParticipantJid(p.id) === target,
          );
          isAdminNow = Boolean(found && found.admin);
        } catch {}
        if (!isAdminNow) {
          await natsu.sendMessage(id, {
            text: i18n.t("antidemote.failed", { user: target.split("@")[0], code: "not-admin" }),
            mentions: [target],
          }).catch(() => {});
          continue;
        }
        // Met à jour le cache pour les prochaines protections.
        const keep = ADMIN_CACHE.get(id) || new Set();
        keep.add(target);
        ADMIN_CACHE.set(id, keep);
        await natsu.sendMessage(id, {
          text: i18n.t("antidemote.restored", { user: target.split("@")[0] }),
          mentions: [target],
        }).catch(() => {});
      } catch (error) {
        console.error("antidemote promote error:", error?.message);
        await natsu.sendMessage(id, {
          text: i18n.t("antidemote.failed", {
            user: target.split("@")[0],
            code: String(error?.message || "error").slice(0, 60),
          }),
          mentions: [target],
        }).catch(() => {});
      }
    }
    return true;
  } catch (error) {
    console.error("antidemote error:", error?.message);
    return false;
  }
}

async function checkGroupGuards(natsu, m) {
  const jid = m.key.remoteJid;
  if (!jid || !jid.endsWith("@g.us")) {
    // .antidelete fonctionne aussi en privé.
    const protocol = m.message?.protocolMessage;
    if (protocol?.type === 0 && jid && !jid.endsWith("@g.us")) {
      const cached = state.takeCachedMessage(jid, protocol.key || {});
      if (cached) {
        await natsu.sendMessage(jid, {
          text: i18n.t("antidelete.restored", { user: "?", body: cached.body || "…" }),
        }).catch(() => {});
        return true;
      }
    }
    return false;
  }

  const stateMod = require("./state");
  const sender = m.key.participant || jid;
  const senderNum = String(sender).split("@")[0].split(":")[0];
  const botNum = String(natsu.user?.id || "").split(":")[0].split("@")[0];
  if (senderNum === botNum) return false;

  const protocol = m.message?.protocolMessage;
  const antibotOn = stateMod.isAntibotOn(jid);
  const antitagOn = stateMod.isAntitagOn(jid);
  const antideleteOn = stateMod.isAntideleteOn(jid);

  // Métadonnées du groupe : c'est un aller-retour réseau (~100-400 ms). On ne
  // le fait QUE si une protection active en a besoin. Avant, il était fait
  // pour chaque message de groupe, même avec toutes les protections coupées.
  let senderIsAdmin = false;
  let botIsAdmin = false;
  let participants = [];
  if (antibotOn || antitagOn) {
    try {
      const meta = await natsu.groupMetadata(jid);
      participants = meta.participants || [];
      const me = participants.find((p) => String(p.id || "").split("@")[0].split(":")[0] === botNum);
      botIsAdmin = Boolean(me && me.admin);
      const who = participants.find((p) => String(p.id || "").split("@")[0].split(":")[0] === senderNum);
      senderIsAdmin = Boolean(who && who.admin);
      // Mémorise qui est admin : utile pour .antidemote (l'évènement de
      // rétrogradation arrive après coup, on ne peut plus lire la liste).
      cacheGroupAdmins(jid, participants);
    } catch {}
  }

  // ── Anti-bot : retire les comptes « bot » qui écrivent ──
  if (antibotOn && !senderIsAdmin) {
    const looksBot = Boolean(
      m.message?.extendedTextMessage?.contextInfo?.forwardedNewsletterMessageInfo ||
      m.key?.id?.startsWith("BAE5") ||
      m.key?.id?.startsWith("3EB0"),
    );
    const name = String(m.pushName || "").toLowerCase();
    const botName = /(bot|яндекс|Ⲃⲟⲧ)/.test(name);
    if ((looksBot && botName) || (looksBot && senderNum.length > 13)) {
      if (botIsAdmin) {
        try { await natsu.groupParticipantsUpdate(jid, [sender], "remove"); } catch {}
        await natsu.sendMessage(jid, {
          text: i18n.t("antibot.kicked", { user: senderNum }),
          mentions: [sender],
        }).catch(() => {});
        return true;
      }
    }
  }

  // ── Anti-tag : supprime les mentions massives ──
  if (antitagOn && !senderIsAdmin) {
    const info = m.message?.extendedTextMessage?.contextInfo;
    const mentions = info?.mentionedJid || [];
    if (mentions.length >= 8) {
      try { await natsu.sendMessage(jid, { delete: m.key }); } catch {}
      await natsu.sendMessage(jid, {
        text: i18n.t("antitag.blocked", { user: senderNum }),
        mentions: [sender],
      }).catch(() => {});
      return true;
    }
  }

  // ── Anti-delete : restaure le contenu effacé ──
  if (protocol?.type === 0 && antideleteOn) {
    const cached = state.takeCachedMessage(jid, protocol.key || {});
    if (cached) {
      await natsu.sendMessage(jid, {
        text: i18n.t("antidelete.restored", { user: senderNum, body: cached.body || "…" }),
        mentions: [sender],
      }).catch(() => {});
      return true;
    }
  }

  // Mise en cache du contenu des messages, pour .antidelete.
  if (antideleteOn && m.message && !protocol) {
    const body = m.message.conversation || m.message.extendedTextMessage?.text ||
      m.message.imageMessage?.caption || m.message.videoMessage?.caption || "";
    if (body) stateMod.cacheMessage(jid, m.key, { body: body.slice(0, 500), from: senderNum });
  }

  return false;
}

// Stoppe une session WhatsApp (utile pour /delpair)
async function stopWhatsApp(phoneNumber) {
  const raw = String(phoneNumber || "");
  const cleaned = raw.startsWith("qr-") ? raw : raw.replace(/\D/g, "");
  const pendingReconnect = reconnectTimers.get(cleaned);
  if (pendingReconnect) clearTimeout(pendingReconnect);
  reconnectTimers.delete(cleaned);
  reconnectAttempts.delete(cleaned);
  const natsu = activeSockets.get(cleaned);
  if (natsu) {
    try { await natsu.logout(); } catch {}
    try { natsu.end(); } catch {}
    activeSockets.delete(cleaned);
  }
  const serversMod = require("./servers");
  if (raw.startsWith("qr-")) {
    // Session QR : dossier volatil, supprimé directement.
    const qrDir = require("./paths").authDirFor(raw);
    try { if (fs.existsSync(qrDir)) fs.rmSync(qrDir, { recursive: true, force: true }); } catch {}
    pairedSessions.delete(raw);
    return true;
  }
  const folder = serversMod.authSubdirFor(cleaned) || cleaned;
  pairedSessions.delete(folder);
  pairedSessions.delete(cleaned);
  // Supprime la session partout (ancien emplacement + serveurs) et retire
  // la ligne de l'index : le numéro libère sa place.
  serversMod.removeFolders(cleaned);
  return true;
}

function listPaired() {
  const serversMod = require("./servers");
  // Les dossiers sont de la forme "server-N/numéro" : on n'expose que le
  // numéro, c'est tout ce qui intéresse l'utilisateur.
  const numbers = new Set();
  for (const key of pairedSessions) {
    const number = String(key).replace(/^server-\d+\//, "");
    if (/^\d{6,}$/.test(number)) numbers.add(number);
  }
  for (const [mapKey] of activeSockets) {
    const number = String(mapKey).replace(/^server-\d+\//, "");
    if (/^\d{6,}$/.test(number)) numbers.add(number);
  }
  for (const session of serversMod.listStoredSessions()) {
    if (/^\d{6,}$/.test(session.phone)) numbers.add(session.phone);
  }
  return [...numbers];
}

// Supprime TOUTES les sessions WhatsApp : déconnexion des sockets actifs,
// annulation des reconnexions, puis effacement des dossiers auth_info.
// Utilisé par /delallsession (admin du bot Telegram).
async function deleteAllSessions() {
  const authRoot = require("./paths").AUTH_ROOT;
  const folders = new Set([...pairedSessions, ...activeSockets.keys()]);
  try {
    if (fs.existsSync(authRoot)) {
      for (const sub of fs.readdirSync(authRoot)) {
        const dir = path.join(authRoot, sub);
        if (fs.statSync(dir).isDirectory()) folders.add(sub);
      }
    }
  } catch (error) {
    console.error("deleteAllSessions scan error:", error.message);
  }

  const details = { stopped: 0, removed: 0, errors: [] };

  // 1) Coupe toutes les reconnexions programmées.
  for (const timer of reconnectTimers.values()) clearTimeout(timer);
  reconnectTimers.clear();
  reconnectAttempts.clear();

  // 2) Ferme les sockets actifs.
  for (const [key, sock] of [...activeSockets.entries()]) {
    try {
      try { await sock.logout(); } catch {}
      try { sock.end?.(); } catch {}
      details.stopped += 1;
    } catch (error) {
      details.errors.push(error.message);
    }
    activeSockets.delete(key);
  }

  // 3) Efface les dossiers de session.
  for (const folder of folders) {
    const dir = path.join(authRoot, folder);
    try {
      if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
        details.removed += 1;
      }
    } catch (error) {
      details.errors.push(`${folder}: ${error.message}`);
    }
    pairedSessions.delete(folder);
  }

  return details;
}

// ═══════════════════════════════════════════════
// HANDLER UNIQUE - toutes les commandes en switch/case
// ═══════════════════════════════════════════════
// Résout la vraie destination d'une réponse.
// Les comptes récents sont identifiés par un « LID » (123...@lid) et non par
// un numéro : répondre à ce LID échoue souvent, sans erreur visible. On
// privilégie donc le numéro réel fourni par WhatsApp (remoteJidAlt /
// participantAlt) ou la correspondance LID -> numéro quand elle existe.
// Envoi avec repli automatique : si la version CITÉE est refusée par WhatsApp
// (fréquent vers un numéro qui n'a jamais parlé au bot), on renvoie sans citation.
async function sendWithFallback(sock, jid, content, options = {}) {
  options = alignQuoted(jid, options);
  try {
    return await sock.sendMessage(jid, content, options);
  } catch (error) {
    const message = error?.message || String(error);
    const kind = Object.keys(content || {}).filter((key) => key !== "contextInfo").join("|") || "?";
    console.error(`❌ envoi refusé (${jid}, ${kind}) : ${message}`);
    if (!options || !options.quoted) throw error;
    console.warn(`⚠️ nouvel essai SANS citation (${jid})`);
    const { quoted: _drop, ...rest } = options;
    return sock.sendMessage(jid, content, rest);
  }
}

// ── Citations : aligner la clé sur la conversation d'envoi ────────
// Les comptes récents arrivent avec un identifiant « LID » (123...@lid) alors
// que la réponse part vers le numéro réel (242...@s.whatsapp.net). Une
// citation qui garde la clé LID ne peut pas être retrouvée par le client :
// WhatsApp affiche « En attente de ce message » à la place de la réponse.
// On réécrit donc la clé citée avec le JID réellement utilisé pour l'envoi.
function alignQuoted(jid, options) {
  const quoted = options && options.quoted;
  if (!quoted || !quoted.key || !quoted.key.remoteJid) return options;
  if (quoted.key.remoteJid === jid) return options;
  const key = { ...quoted.key, remoteJid: jid };
  // Le participant reste celui d'origine : il identifie l'auteur cité.
  return { ...options, quoted: { ...quoted, key } };
}

async function resolveReplyJid(natsu, m) {
  const raw = m.key.remoteJid || "";
  const candidates = [m.key.remoteJidAlt, m.key.participantAlt].filter(Boolean);
  const pn = candidates.find((value) => String(value).endsWith("@s.whatsapp.net"));
  if (raw.endsWith("@s.whatsapp.net") || raw.endsWith("@g.us")) return raw;
  if (pn) return pn;
  // Correspondance LID -> numéro fournie par la session (si disponible).
  try {
    const lookup = natsu?.signalRepository?.lidMapping?.getPNForLID;
    if (raw.endsWith("@lid") && typeof lookup === "function") {
      const found = await lookup.call(natsu.signalRepository.lidMapping, raw);
      if (found) return String(found).endsWith("@s.whatsapp.net") ? String(found) : `${found}@s.whatsapp.net`;
    }
  } catch {}
  return raw;
}

async function handleCommand(natsu, m) {
  // Un message de CHAÎNE (newsletter) ou de diffusion n'a pas de numéro :
  // resolveReplyJid le transformait en JID personnel et les réponses
  // partaient alors dans le privé de l'auteur. On garde donc le canal tel
  // quel (c'est ce qui casse `.idch` / `.jid` dans une chaîne).
  const rawChat = String(m.key?.remoteJid || "");
  const isChannelChat = rawChat.endsWith("@newsletter") || rawChat.endsWith("@broadcast");
  // On répond d'abord à la conversation telle qu'elle est arrivée (c'est
  // l'adresse que WhatsApp attend), et on garde le numéro réel comme secours.
  // Avant, la conversion LID -> numéro était systématique : la réponse partait
  // vers une adresse que le destinataire ne reconnaissait pas, la citation
  // restait « en attente » et le message n'arrivait pas chez lui.
  const resolvedJid = isChannelChat ? rawChat : await resolveReplyJid(natsu, m);
  // Adresse principale : le numéro réel (comportement historique), avec la
  // conversation d'origine en secours si l'envoi est refusé.
  const jid = isChannelChat ? rawChat : (resolvedJid || rawChat);
  const altJid = isChannelChat || rawChat === jid ? "" : rawChat;

  // Envoi vers la conversation, puis vers le numéro réel si la première
  // adresse échoue.
  const sendChat = async (sock, target, content, options = {}) => {
    try {
      return await sendWithFallback(sock, target, content, options);
    } catch (error) {
      if (!altJid || altJid === target) throw error;
      console.warn(`⚠️ envoi vers ${target} refusé, nouvel essai vers ${altJid}`);
      return sendWithFallback(sock, altJid, content, options);
    }
  };

  // JID personnel de l'auteur : une chaîne n'en a pas (participant vide).
  const authorJid = (() => {
    const candidate = [m.key?.participant, m.key?.participantAlt]
      .find((value) => String(value || "").endsWith("@s.whatsapp.net"));
    return candidate ? String(candidate) : "";
  })();

  // Déballe les wrappers (ephemeral, viewOnce, etc.) pour atteindre le vrai message
  let msg = m.message;
  if (msg.ephemeralMessage) msg = msg.ephemeralMessage.message;
  if (msg.viewOnceMessage) msg = msg.viewOnceMessage.message;
  if (msg.viewOnceMessageV2) msg = msg.viewOnceMessageV2.message;
  if (msg.viewOnceMessageV2Extension) msg = msg.viewOnceMessageV2Extension.message;
  if (msg.documentWithCaptionMessage) msg = msg.documentWithCaptionMessage.message;
  if (!msg) return;

  const nativeFlowParams = msg.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson;
  let nativeFlowButtonId = "";
  try { nativeFlowButtonId = JSON.parse(nativeFlowParams || "{}").id || ""; } catch {}
  const body =
    msg.conversation ||
    msg.extendedTextMessage?.text ||
    msg.imageMessage?.caption ||
    msg.videoMessage?.caption ||
    msg.documentMessage?.caption ||
    msg.buttonsResponseMessage?.selectedButtonId ||
    msg.listResponseMessage?.singleSelectReply?.selectedRowId ||
    msg.templateButtonReplyMessage?.selectedId ||
    nativeFlowButtonId ||
    "";

  if (!body) return;

  // ── Réponse au choix du serveur (jumelage) ──────────────────────
  // « .pair 242xxxx » affiche les 4 serveurs ; la réponse « 1 » … « 4 »
  // (ou « server 2 ») est interceptée ici, AVANT toute autre commande,
  // puis le code de jumelage est généré sur le serveur choisi.
  const pairKeySender = m.key?.participant || jid;
  const pairFlow = require("./pairFlow");
  if (pairFlow.isPending(jid, pairKeySender)) {
    const choice = pairFlow.matchServerChoice(body);
    if (choice) {
      const pendingEntry = pairFlow.takePending(jid, pairKeySender);
      const replyWith = (content) =>
        sendWithFallback(natsu, jid, { ...content, contextInfo: config.contextInfo }, { quoted: m });
      const ok = await pairFlow.generateCodeOnServer({
        natsu,
        jid,
        phone: pendingEntry.phone,
        server: choice,
        reply: replyWith,
      });
      // Serveur plein : on remet la demande en attente pour un autre choix.
      if (!ok) pairFlow.setPending(jid, pairKeySender, pendingEntry.phone);
      return;
    }
    // Autre message pendant l'attente : on rappelle le choix et on s'arrête,
    // sauf pour les commandes essentielles (menu, help, pair…).
    const isEssential = /^(menu|help|list|pair|ping|alive)\b/i.test(body.trim().replace(/^[.!/#]/, ""));
    if (!isEssential) {
      try {
        await natsu.sendMessage(
          jid,
          { text: "📡 Réponds avec le numéro du serveur : *1*, *2*, *3* ou *4*." },
          { quoted: m },
        );
      } catch {}
      return;
    }
  }

  // Détection AVEC ou SANS préfixe : le bot fonctionne dans les deux cas
  // (« menu » comme « .menu »). Si le mot tapé n'est pas une commande connue,
  // on réagit avec ⁉️ au lieu d'ignorer silencieusement.
  let raw = body.trim();
  // Les entrées du sous-menu 🩸 BUG MENU sont affichées « 242xxx commande ».
  // On retire ce repère de la saisie, qu'il soit AVANT ou APRÈS le nom (et
  // même collé au préfixe : « .242xxx crash-io »).
  raw = raw.replace(/^242xxx[.:\s]+/i, "").trim();
  raw = raw.replace(/[.:\s]+242xxx\s*$/i, "").trim();
  const hasPrefix = raw.startsWith(config.PREFIX);
  if (hasPrefix) raw = raw.slice(config.PREFIX.length).trim();
  const [rawCmd, ...args] = raw.split(/\s+/);
  if (!rawCmd) return;
  const cmd = rawCmd.toLowerCase();
  const text = args.join(" ");

  // Un message d'un seul mot peut être une commande ; on évite juste de
  // réagir aux salutations et aux mots du quotidien.
  const PLAIN_WORDS = new Set([
    "salut","bonjour","bonsoir","coucou","hello","hi","hey","yo","merci","thanks",
    "ok","okay","oui","non","yes","no","cc","slt","bjr","bsr","lol","mdr","ptdr",
  ]);
  const looksLikeCommand = KNOWN_COMMANDS.has(cmd) ||
    (/^[a-z0-9][a-z0-9_-]{0,29}$/.test(cmd) && !PLAIN_WORDS.has(cmd));

  if (!hasPrefix && !looksLikeCommand) return;
  // Repère du début du traitement : la séquence 📡 🩸 ✅ de `.menu` est
  // calée sur cet instant (2 s maximum du début à la 3e réaction).
  const handleCommandEnteredAt = Date.now();
  const user = m.pushName || "User";
  const isGroup = jid.endsWith("@g.us");
  const senderIdentity = [m.key.participant, m.key.participantAlt];
  const senderPhones = [
    m.key.participant,
    m.key.participantAlt,
    ...(!isGroup ? [jid] : []),
  ].map(participantPhone).filter(Boolean);
  // Baileys marks messages sent by the linked account as fromMe.
  // For private chats, the sender is the chat JID rather than participant.
  const isOwner = m.key.fromMe === true ||
    config.OWNERS.some((owner) => senderPhones.includes(participantPhone(owner)));

  // helper local
  const reply = (content) =>
    sendChat(natsu, jid, { ...content, contextInfo: config.contextInfo }, { quoted: m });

  // Répondre sans citer : indispensable vers les numéros qui n'ont jamais
  // parlé au bot (WhatsApp refuse la citation dans ce cas).
  const replyPlain = (content) =>
    sendChat(natsu, jid, { ...content, contextInfo: config.contextInfo });

  // Commandes « crash » réellement sans effet : on répond seulement le
  // message premium.
  // ⚠️ Ne PAS y remettre les commandes du sous-menu BUG MENU (crash-io,
  // fc-close…) : ce test passe AVANT le REGISTRY et les rendait totalement
  // muettes, même pour le propriétaire.
  if (["kill-gc", "nullgc", "spam"].includes(cmd)) {
    // Sans citation : une réponse citée peut échouer silencieusement.
    try { await sendChat(natsu, jid, { text: PREMIUM_TEXT }); }
    catch { await reply({ text: PREMIUM_TEXT }); }
    return;
  }

  // ── Mode SELF : seul le compte jumelé peut utiliser le bot ──
  // Par défaut le bot est PUBLIC. En mode self, les autres utilisateurs sont
  // ignorés sans réaction ni message (plus de 🔒 sur leur message).
  if (state.isSelfMode() && !isOwner) {
    const alwaysAllowed = ["menu", "help", "list", "ping", "alive", "lang", "public", "self"];
    if (!alwaysAllowed.includes(cmd)) return;
  }

  // ── REGISTRY (600+ commands) — checked BEFORE the legacy switch ──
  if (REGISTRY && REGISTRY[cmd]) {
    // Determine whether the sender (and the bot itself) is a group admin
    let isAdmin = false;
    let isBotAdmin = false;
    if (isGroup) {
      try {
        const meta = await natsu.groupMetadata(jid);
        const botIdentity = [natsu.user?.id, natsu.user?.lid];
        for (const p of meta.participants) {
          const isP = p.admin === "admin" || p.admin === "superadmin";
          if (isP && sharesParticipantIdentity(p, senderIdentity)) isAdmin = true;
          if (isP && sharesParticipantIdentity(p, botIdentity)) isBotAdmin = true;
        }
      } catch {}
    }
    const ctx = {
      natsu, jid, m, text, args, user, isOwner, isGroup, isAdmin, isBotAdmin,
      isChannel: isChannelChat,
      // Auteur réel (numéro) : utile dans une chaîne, où `jid` est le canal.
      authorJid,
      // Numéro de l'auteur de la commande : sert à tracer qui a coupé
      // l'accueil ou les départs (group-settings.json).
      senderNumber: senderPhones[0] || participantPhone(m.key.participant || jid),
      command: cmd,
      prefix: config.PREFIX,
      // Numéro réel, utile aux commandes qui envoient directement.
      altJid,
      sendChat: (content, options) => sendChat(natsu, jid, content, options),
      reply: (content) => sendChat(
        natsu,
        jid,
        { ...content, contextInfo: config.contextInfo },
        { quoted: m },
      ),
      replyPlain,
      send: (content, options) => sendChat(natsu, jid, content, options),
    };
    try { await REGISTRY[cmd].handler(ctx); } catch (e) { console.error("registry err:", e.message); }
    return;
  }


  switch (cmd) {
    // ── MAIN ──────────────────────────────────────
    case "menu":
    case "help":
    case "list": {
      // Trois réactions : 📡 (réception) → 🩸 (préparation) → ✅ (menu prêt).
      // Contrainte : les trois réactions doivent être posées en 2 s MAXIMUM.
      // Avant, chaque envoi était attendu puis suivi de 500 ms de pause :
      // trois envois lents (700 ms chacun) dépassaient déjà les 2 s. Ici la
      // cadence est un HORAIRE ABSOLU (0 ms / 450 ms / 1 900 ms), donc elle ne
      // dépend plus du temps d'accusé de réception de WhatsApp.
      // 1 900 ms et non 2 000 : on garde une marge pour ne jamais dépasser
      // les 2 s à cause de la gigue du minuteur.
      const REACT_TOTAL_MS = 1900;
      const REACTION_STEPS = [
        { emoji: "📡", at: 0 },
        { emoji: "🩸", at: 450 },
        { emoji: "✅", at: REACT_TOTAL_MS },
      ];
      const pause = (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
      // Envoi non attendu : une réaction lente ne décale pas les suivantes.
      const react = (emoji) =>
        natsu
          .sendMessage(jid, { react: { text: emoji, key: m.key } })
          .catch((error) => console.warn(`réaction ${emoji} refusée :`, error?.message));

      // Rien d'autre ne tourne pendant la séquence : la préparation de la
      // photo du menu (encodage + upload) bloquait la boucle d'événements
      // ~300 ms et retardait la 3e réaction. Elle a lieu dans
      // sendWaMenuMessage(), APRÈS les réactions.

      const reactStartedAt = handleCommandEnteredAt;
      for (const step of REACTION_STEPS) {
        await pause(step.at - (Date.now() - reactStartedAt));
        void react(step.emoji);
      }
      // UN SEUL sendMessage (voir sendWaMenuMessage) : tout le menu (toutes
      // les catégories) part dans un message unique. Le menu n'est construit
      // qu'une fois, dans sendWaMenuMessage.
      try {
        await sendWaMenuMessage(natsu, jid, { user, quoted: m });
      } catch (e) {
        console.error("menu send error:", e.message);
        return;
      }
      // Plus de second envoi : le menu ET les boutons (pied de page, WEBSITE,
      // OWNER) partent dans la MÊME bulle via sendWaMenuMessage().
      break;
    }



    // .bugmenu / .bug / .bugreport / .report sont gérés par le REGISTRY
    // (commands_extra.js, catégorie BUG) pour apparaître dans le menu.

    case "ping": {
      const t = Date.now();
      const r = await reply({ text: "🏓 Pinging..." });
      await natsu.sendMessage(jid, {
        text: `⫷ *Pong!* ${Date.now() - t} ms ⫸`,
        edit: r.key,
      });
      break;
    }

    case "alive": {
      await ensureThumbnail();
      await natsu.sendMessage(
        jid,
        {
          image: _menuImageBuffer || { url: config.MENU_IMAGE },
          caption: `╭━〔 ⫷ *${config.BOT_NAME} ${config.VERSION}* ⫸ 〕━┈⊷
┃ ✅ Status : *Online*
┃ ⏱️ Uptime : ${uptime((Date.now() - startTime) / 1000)}
┃ 👨‍💻 Dev    : ${config.DEV}
╰━━━━━━━━━━━━━━━━━┈⊷`,
          contextInfo: config.contextInfo,
        },
        { quoted: m },
      );
      break;
    }

    case "runtime":
    case "uptime": {
      await reply({ text: `⏱️ *Uptime:* ${uptime((Date.now() - startTime) / 1000)}` });
      break;
    }

    case "infobot": {
      // Infos de diagnostic : permet de vérifier QUELLE version tourne
      // réellement (le commit Railway est affiché sur /health aussi).
      const build = (process.env.RAILWAY_GIT_COMMIT_SHA || process.env.GIT_COMMIT || "local").slice(0, 7);
      let commandCount = 0;
      try { commandCount = Object.keys(REGISTRY).length; } catch {}
      await reply({
        text: `╭━〔 *BOT INFO* 〕━┈⊷
┃ 🤖 Name   : ${config.BOT_NAME}
┃ 🆚 Ver    : ${config.VERSION}
┃ 👨‍💻 Dev    : ${config.DEV}
┃ 🌐 Plat   : WhatsApp × Telegram
┃ ⚙️ Prefix : ${config.PREFIX}
┃ 🔖 Build  : ${build}
┃ 📦 Cmds   : ${commandCount}
┃ 🧩 statusgc : ${REGISTRY && REGISTRY.statusgc ? "OK" : "absent"}
┃ 🎭 auto-react : ${REGISTRY && REGISTRY["auto-react"] ? "OK" : "absent"}
╰━━━━━━━━━━━━━━┈⊷`,
      });
      break;
    }

    case "owner": {
      // Bot public : les owners sont optionnels (config.OWNER_NUMBERS).
      // Sans liste, on renvoie le contact du compte jumelé lui-même.
      const ownerNumbers = (config.OWNERS || []).length
        ? config.OWNERS
        : [String(natsu.user?.id || "").split(":")[0].split("@")[0].replace(/[^0-9]/g, "")].filter(Boolean);
      if (!ownerNumbers.length) {
        await reply({ text: `👨‍💻 Dev : ${config.DEV}\n➠ aucun numéro propriétaire configuré.` });
        break;
      }
      const vcard =
        "BEGIN:VCARD\nVERSION:3.0\n" +
        ownerNumbers.map(
          (n, i) => `FN:${config.DEV} ${i + 1}\nTEL;type=CELL;type=VOICE;waid=${n}:+${n}`,
        ).join("\n") +
        "\nEND:VCARD";
      await natsu.sendMessage(jid, {
        contacts: { displayName: config.DEV, contacts: [{ vcard }] },
        contextInfo: config.contextInfo,
      }, { quoted: m });
      break;
    }

    // ── DOWNLOAD (APIs publiques) ────────────────
    case "play":
    case "song":
    case "play2":
    case "ytmp3": {
      await handleYouTubeAudio({ natsu, jid, m, text, args, user, isOwner, isGroup, reply });
      break;
    }

    case "video":
    case "ytmp4": {
      if (!text) return reply({ text: "❌ Provide a video name or URL." });
      try {
        const r = await axios.get(`https://api.giftedtech.web.id/api/download/ytmp4?apikey=gifted&url=${encodeURIComponent(text)}`);
        const url = r.data?.result?.download_url || r.data?.result?.url;
        if (!url) throw new Error("No result");
        await natsu.sendMessage(jid, {
          video: { url }, caption: `⫷ ${config.BOT_NAME} ⫸`,
          contextInfo: config.contextInfo,
        }, { quoted: m });
      } catch (e) {
        await reply({ text: `❌ Download failed: ${e.message}` });
      }
      break;
    }

    case "tiktok":
    case "facebook":
    case "instagram":
    case "twitter": {
      if (!text) return reply({ text: `❌ Provide a ${cmd} URL.` });
      try {
        const r = await axios.get(`https://api.giftedtech.web.id/api/download/${cmd}dl?apikey=gifted&url=${encodeURIComponent(text)}`);
        const url = r.data?.result?.download_url || r.data?.result?.url || r.data?.result?.[0]?.url;
        if (!url) throw new Error("No result");
        await natsu.sendMessage(jid, {
          video: { url }, caption: `⫷ ${cmd.toUpperCase()} ⫸`,
          contextInfo: config.contextInfo,
        }, { quoted: m });
      } catch (e) {
        await reply({ text: `❌ Download failed: ${e.message}` });
      }
      break;
    }

    // ── AI ───────────────────────────────────────
    case "ai":
    case "gpt":
    case "gemini": {
      if (!text) return reply({ text: "❌ Provide a prompt." });
      try {
        const r = await require("axios").post(
          "https://text.pollinations.ai/openai",
          { model: "openai", messages: [{ role: "user", content: text }] },
          { timeout: 60000, headers: { "Content-Type": "application/json" } },
        );
        const out = r.data?.choices?.[0]?.message?.content || "No response.";
        await reply({ text: `🤖 *${cmd.toUpperCase()}\n\n${out}` });
      } catch (e) {
        await reply({ text: `❌ AI error: ${e.message}` });
      }
      break;
    }

    case "img":
    case "wallpaper": {
      if (!text) return reply({ text: "❌ Provide a query." });
      try {
        // Pollinations génère l'image : GiftedTech (recherche Google) est HS.
        const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(text)}?width=1024&height=1024&nologo=true`;
        await natsu.sendMessage(jid, { image: { url }, caption: text, contextInfo: config.contextInfo }, { quoted: m });
      } catch (e) {
        await reply({ text: `❌ ${e.message}` });
      }
      break;
    }

    // ── STICKER & MEDIA ──────────────────────────
    case "sticker":
    case "s": {
      const quotedInfo = m.message?.extendedTextMessage?.contextInfo;
      const q = quotedInfo?.quotedMessage;
      let quotedContent = q;
      let quotedViewOnce = false;
      for (let depth = 0; depth < 8 && quotedContent; depth += 1) {
        const wrapperKey = [
          "ephemeralMessage",
          "viewOnceMessage",
          "viewOnceMessageV2",
          "viewOnceMessageV2Extension",
          "documentWithCaptionMessage",
        ].find((key) => quotedContent[key]?.message);
        if (!wrapperKey) break;
        if (wrapperKey.startsWith("viewOnce")) quotedViewOnce = true;
        quotedContent = quotedContent[wrapperKey].message;
      }
      if (quotedContent?.imageMessage?.viewOnce || quotedContent?.videoMessage?.viewOnce) quotedViewOnce = true;
      if (quotedViewOnce) return reply({ text: "🔒 I won't bypass view-once media. Ask the sender to resend it as a regular image or video." });
      const target = quotedContent?.imageMessage || quotedContent?.videoMessage || m.message?.imageMessage || m.message?.videoMessage;
      if (!target) return reply({ text: "❌ Reply to an image/video with .sticker" });
      try {
        const { downloadMediaMessage } = await loadBaileys();
        const quotedMessage = q ? {
          key: {
            remoteJid: quotedInfo?.remoteJid || jid,
            id: quotedInfo?.stanzaId,
            fromMe: Boolean(quotedInfo?.participant && quotedInfo.participant.split(":")[0] === natsu.user?.id?.split(":")[0]),
            ...(quotedInfo?.participant ? { participant: quotedInfo.participant } : {}),
          },
          message: q,
        } : m;
        const buf = await downloadMediaMessage(
          quotedMessage,
          "buffer",
          {},
          { logger: natsu.logger, reuploadRequest: (message) => natsu.updateMediaMessage(message) },
        );
        // Use wa-sticker-formatter to produce a real webp sticker (otherwise
        // WhatsApp can't render the image as a sticker → blank tile bug).
        try {
          const { Sticker, StickerTypes } = require("wa-sticker-formatter");
          const sticker = new Sticker(buf, {
            pack: "DENTSU MINI BOT",
            author: config.DEV,
            type: StickerTypes.FULL,
            quality: 70,
          });
          const webp = await sticker.toBuffer();
          await natsu.sendMessage(jid, { sticker: webp }, { quoted: m });
        } catch (formatErr) {
          // fallback: raw send (may not render perfectly but won't crash)
          await natsu.sendMessage(jid, { sticker: buf }, { quoted: m });
        }
      } catch (e) {
        await reply({ text: `❌ sticker: ${e.message}` });
      }
      break;
    }

    case "getpp": {
      try {
        const target = m.message?.extendedTextMessage?.contextInfo?.participant || jid;
        const url = await natsu.profilePictureUrl(target, "image");
        await natsu.sendMessage(jid, { image: { url }, caption: "🖼", contextInfo: config.contextInfo }, { quoted: m });
      } catch (e) {
        await reply({ text: "❌ No profile picture." });
      }
      break;
    }

    // ── GROUP ────────────────────────────────────
    case "tagall": {
      if (!isGroup) return reply({ text: "❌ Group only." });
      const meta = await natsu.groupMetadata(jid);
      const mentions = meta.participants.map((p) => p.id);
      const txt = `📢 *Tag All*\n${meta.participants.map((p, i) => `${i + 1}. @${p.id.split("@")[0]}`).join("\n")}`;
      await natsu.sendMessage(jid, { text: txt, mentions, contextInfo: config.contextInfo });
      break;
    }

    case "hidetag": {
      if (!isGroup) return reply({ text: "❌ Group only." });
      const meta = await natsu.groupMetadata(jid);
      await natsu.sendMessage(jid, {
        text: text || "📢",
        mentions: meta.participants.map((p) => p.id),
        contextInfo: config.contextInfo,
      });
      break;
    }

    case "tagadmin": {
      if (!isGroup) return reply({ text: "❌ Group only." });
      const meta = await natsu.groupMetadata(jid);
      const admins = meta.participants.filter((p) => p.admin).map((p) => p.id);
      await natsu.sendMessage(jid, {
        text: `👑 *Admins*\n${admins.map((a) => `• @${a.split("@")[0]}`).join("\n")}`,
        mentions: admins,
        contextInfo: config.contextInfo,
      });
      break;
    }

    case "getalladmins": {
      if (!isGroup) return reply({ text: "❌ Group only." });
      const meta = await natsu.groupMetadata(jid);
      const admins = meta.participants.filter((p) => p.admin).map((p) => `+${p.id.split("@")[0]}`);
      await reply({ text: `👑 *Group Admins*\n\n${admins.join("\n")}` });
      break;
    }

    case "groupinfo": {
      if (!isGroup) return reply({ text: "❌ Group only." });
      const meta = await natsu.groupMetadata(jid);
      await reply({
        text: `╭━〔 *GROUP INFO* 〕━┈⊷
┃ 📛 Name    : ${meta.subject}
┃ 🆔 ID      : ${meta.id}
┃ 👥 Members : ${meta.participants.length}
┃ 👑 Owner   : ${meta.owner || "?"}
┃ 📝 Desc    : ${meta.desc || "—"}
╰━━━━━━━━━━━━━━┈⊷`,
      });
      break;
    }

    case "promote":
    case "demote":
    case "kick": {
      if (!isGroup) return reply({ text: "❌ Group only." });
      const target = m.message?.extendedTextMessage?.contextInfo?.mentionedJid?.[0];
      if (!target) return reply({ text: "❌ Mention a user." });
      const action = cmd === "kick" ? "remove" : cmd;
      try {
        await natsu.groupParticipantsUpdate(jid, [target], action);
        await reply({ text: `✅ ${cmd} done.` });
      } catch (e) {
        await reply({ text: `❌ ${e.message}` });
      }
      break;
    }

    case "mute":
    case "unmute":
    case "close":
    case "open": {
      if (!isGroup) return reply({ text: "❌ Group only." });
      const lock = (cmd === "mute" || cmd === "close");
      try {
        await natsu.groupSettingUpdate(jid, lock ? "announcement" : "not_announcement");
        await reply({
          text: lock
            ? "🔒 *Groupe fermé* — seuls les admins peuvent écrire 💕"
            : "🔓 *Groupe ouvert* — tout le monde peut écrire ",
        });
      } catch (e) {
        await reply({ text: `❌ ${e.message}` });
      }
      break;
    }

    case "grouplink": {
      if (!isGroup) return reply({ text: "❌ Group only." });
      try {
        const code = await natsu.groupInviteCode(jid);
        await reply({ text: `🔗 https://chat.whatsapp.com/${code}` });
      } catch (e) {
        await reply({ text: `❌ ${e.message}` });
      }
      break;
    }

    // ── TOOLS ────────────────────────────────────
    case "weather": {
      if (!text) return reply({ text: "❌ Provide a city." });
      try {
        const r = await axios.get(`https://wttr.in/${encodeURIComponent(text)}?format=j1`);
        const c = r.data.current_condition[0];
        await reply({
          text: `🌍 *${text}*\n🌡 ${c.temp_C}°C (feels ${c.FeelsLikeC}°C)\n☁ ${c.weatherDesc[0].value}\n💨 ${c.windspeedKmph} km/h`,
        });
      } catch (e) {
        await reply({ text: `❌ ${e.message}` });
      }
      break;
    }

    case "translate": {
      const [lang, ...rest] = args;
      if (!lang || !rest.length) return reply({ text: "❌ Usage: .translate <lang> <text>" });
      try {
        const r = await axios.get(`https://api.giftedtech.web.id/api/tools/translate?apikey=gifted&text=${encodeURIComponent(rest.join(" "))}&lang=${lang}`);
        await reply({ text: `🌐 ${r.data?.result || "—"}` });
      } catch (e) {
        await reply({ text: `❌ ${e.message}` });
      }
      break;
    }

    case "lyrics": {
      if (!text) return reply({ text: "❌ Provide a song." });
      try {
        const r = await axios.get(`https://api.giftedtech.web.id/api/search/lyrics?apikey=gifted&query=${encodeURIComponent(text)}`);
        await reply({ text: `🎶 *${r.data?.result?.title}*\n\n${r.data?.result?.lyrics || "Not found"}` });
      } catch (e) {
        await reply({ text: `❌ ${e.message}` });
      }
      break;
    }

    // ── OWNER ────────────────────────────────────
    case "broadcast":
    case "bc": {
      if (!isOwner) return reply({ text: "❌ Owner only." });
      if (!text) return reply({ text: "❌ Provide a message." });
      const chats = await natsu.groupFetchAllParticipating();
      let n = 0;
      for (const id of Object.keys(chats)) {
        try {
          await natsu.sendMessage(id, { text: `📢 *BROADCAST*\n\n${text}`, contextInfo: config.contextInfo });
          n++;
        } catch {}
      }
      await reply({ text: `✅ Sent to ${n} groups.` });
      break;
    }

    case "join": {
      if (!isOwner) return reply({ text: "❌ Owner only." });
      const code = (text.match(/chat\.whatsapp\.com\/([\w\d]+)/) || [])[1] || text;
      try {
        await natsu.groupAcceptInvite(code);
        await reply({ text: "✅ Joined." });
      } catch (e) {
        await reply({ text: `❌ ${e.message}` });
      }
      break;
    }

    case "leave": {
      if (!isOwner || !isGroup) return reply({ text: "❌ Owner only / group only." });
      await reply({ text: "👋 Bye." });
      await natsu.groupLeave(jid);
      break;
    }

    case "block":
    case "unblock": {
      if (!isOwner) return reply({ text: "❌ Owner only." });
      const target = m.message?.extendedTextMessage?.contextInfo?.participant || jid;
      try {
        await natsu.updateBlockStatus(target, cmd);
        await reply({ text: `✅ ${cmd}ed.` });
      } catch (e) {
        await reply({ text: `❌ ${e.message}` });
      }
      break;
    }

    default:
      // Commande inconnue : réaction ⁉️, aucune réponse texte.
      // On ne réagit pas aux phrases normales (plusieurs mots) pour ne pas
      // spammer les discussions : seul un mot seul ou un préfixe déclenche.
      if (hasPrefix || args.length === 0) {
        try { await natsu.sendMessage(jid, { react: { text: "⁉️", key: m.key } }); } catch {}
      }
      return;
  }
}


// ─────────────────────────────────────────────────────────────
// /ban WhatsApp (déclenché depuis Telegram) : envoie N messages
// d'avertissement à un numéro WhatsApp via le 1er socket actif.
// ─────────────────────────────────────────────────────────────
async function sendWhatsAppBan(targetNumber, count = 20, devName = "") {
  const num = String(targetNumber).replace(/\D/g, "");
  if (!num) throw new Error("Invalid WhatsApp number.");
  const sock = activeSockets.values().next().value;
  if (!sock) throw new Error("No active WhatsApp session. Pair a number first with /pair.");
  const jid = `${num}@s.whatsapp.net`;

  // Pre-check the number is actually on WhatsApp (otherwise sendMessage
  // silently fails and we get the "0/20 delivered" screenshot bug).
  try {
    const [info] = await sock.onWhatsApp(jid);
    if (!info?.exists) throw new Error(`+${num} is not on WhatsApp.`);
  } catch (e) {
    if (/not on WhatsApp/i.test(e.message)) throw e;
    // onWhatsApp itself failed → continue and try anyway
  }

  let ok = 0;
  let lastErr = null;
  for (let i = 0; i < count; i++) {
    try {
      await sock.sendMessage(jid, {
        text: `🚫 *WARNING ${i + 1}/${count}* — You have violated the Terms of Service of ${config.BOT_NAME} / WhatsApp. Stop immediately.\n— ${devName || config.DEV}`,
      });
      ok++;
      await new Promise((r) => setTimeout(r, 350));
    } catch (e) {
      lastErr = e;
      // DON'T break — keep trying. WhatsApp may rate-limit a single send
      // but accept the next one after a tiny back-off.
      await new Promise((r) => setTimeout(r, 800));
    }
  }
  if (ok === 0 && lastErr) throw new Error(`Send failed: ${lastErr.message}`);
  return ok;
}


// Renvoie l'état des sessions pour diagnostiquer « le bot ne répond pas ».
function diagnose() {
  const sessions = [...activeSockets.entries()].map(([key, sock]) => ({
    key: String(key),
    user: sock.user?.id || null,
    connected: sock.ws?.readyState === 1 || null,
  }));
  return {
    ok: true,
    startedAt: stats.startedAt,
    sessions,
    paired: [...pairedSessions],
    sessionStats: [...sessionStats.values()],
    owners: config.OWNERS?.length || 0,
    premiumNumbers: config.PREMIUM_NUMBERS?.length || 0,
    authFolders: (() => {
      try {
        const root = require("./paths").AUTH_ROOT;
        if (!fs.existsSync(root)) return [];
        return fs.readdirSync(root).map((sub) => ({
          folder: sub,
          hasCreds: fs.existsSync(path.join(root, sub, "creds.json")),
        }));
      } catch { return []; }
    })(),
  };
}

module.exports = {
  diagnose,
  alignQuoted,
  sendWithFallback,
  startWhatsApp,
  stopWhatsApp,
  listPaired,
  deleteAllSessions,
  sendWhatsAppBan,
  sendWaMenuMessage,
  sendMenuButtons,
  handleCommand,
};

