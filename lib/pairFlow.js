/*
┏━━━━━━━━━━━━━━━┓
┃  DENTSU MINI BOT
┣━━━━━━━━━━━━━━━┛
┃ Jumelage depuis WhatsApp : le bot demande d'abord le serveur.
┃
┃ Flux : « .pair 242xxxxxx » → le bot affiche les 4 serveurs et leurs
┃ places libres → l'utilisateur répond « 1 » (ou « server 1 », « s1 »)
┃ → le bot range la session sur ce serveur et envoie le code de jumelage.
┃
┃ Un serveur plein est refusé : l'utilisateur doit en choisir un autre.
┗━━━━━━━━━━━━━━━┛
*/

const servers = require("./servers");
const config = require("../config");

// Jumelages en attente de choix : clé = "jid|sender", expiration 5 min.
const pending = new Map();
const PENDING_TTL_MS = 5 * 60 * 1000;

function keyFor(jid, sender) {
  return `${jid}|${String(sender || "").replace(/[^0-9]/g, "")}`;
}

function setPending(jid, sender, phone) {
  prunePending();
  pending.set(keyFor(jid, sender), { phone, at: Date.now() });
}

function takePending(jid, sender) {
  prunePending();
  const key = keyFor(jid, sender);
  const entry = pending.get(key);
  if (!entry) return null;
  pending.delete(key);
  return entry;
}

function isPending(jid, sender) {
  prunePending();
  return pending.has(keyFor(jid, sender));
}

function prunePending() {
  const now = Date.now();
  for (const [key, entry] of pending) {
    if (now - entry.at > PENDING_TTL_MS) pending.delete(key);
  }
}

// Reconnaît une réponse de choix de serveur : "1", "2", "s3", "server 4",
// "serveur n°2", "serveur 2"…
function matchServerChoice(body) {
  const text = String(body || "").trim().toLowerCase();
  if (!text) return null;
  const patterns = [
    /^(?:server|serveur|srv|s)\s*(?:n\s*[°ºo]?\s*)?([1-4])$/i,
    /^(?:n\s*[°ºo]?\s*)?([1-4])$/i,
    /^(?:server|serveur|srv|s)\s*(?:n\s*[°ºo]?\s*)?([1-4])\b/i,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) return Number(match[1]);
  }
  return null;
}

function serverLines() {
  return servers
    .occupancy()
    .map((entry) => {
      const mark = entry.full ? "🚫" : "✅";
      const state = entry.full ? "complet" : `${entry.free} place(s) libre(s)`;
      return `${mark} *${entry.server}* — Server N°${entry.server} · ${entry.used}/${entry.max} · ${state}`;
    })
    .join("\n");
}

function promptText(phone) {
  return (
    `📡 *Choisis ton serveur de connexion*\n\n` +
    `Numéro : *+${phone}*\n\n` +
    `${serverLines()}\n\n` +
    `👉 Réponds avec le numéro du serveur : *1*, *2*, *3* ou *4*.\n` +
    `Chaque serveur accueille ${servers.MAX_PER_SERVER} sessions. Si l'un est complet, prends-en un autre.`
  );
}

// Envoie la demande de choix. `reply` est la fonction d'envoi de l'appelant
// (avec ou sans citation selon l'endroit).
async function askServer({ reply, jid, sender, phone }) {
  setPending(jid, sender, phone);
  await reply({ text: promptText(phone) });
}

// Génère le code une fois le serveur connu : range la session sur ce serveur
// (sans jamais laisser le même compte dans deux dossiers) puis demande le code.
async function generateCodeOnServer({ natsu, jid, phone, server, reply }) {
  const slot = servers.isValidServer(server);
  if (!slot) {
    await reply({ text: "❌ Unknown server. Choose 1, 2, 3 or 4." });
    return false;
  }
  if (!servers.hasCapacity(slot, phone)) {
    const entry = servers.occupancy()[slot - 1];
    await reply({
      text:
        `🚫 *Server N°${slot} est complet* (${entry.max}/${entry.max}).\n\n` +
        `${serverLines()}\n\n👉 Réponds avec un autre numéro de serveur : *1*, *2*, *3* ou *4*.`,
    });
    return false;
  }

  const { startWhatsApp } = require("./whatsapp");
  const knownFolder = servers.authSubdirFor(phone);
  const targetFolder = servers.folderFor(slot, phone);
  if (knownFolder && knownFolder !== targetFolder && !knownFolder.startsWith("qr-")) {
    try {
      const fs = require("fs");
      const path = require("path");
      const root = require("./paths").AUTH_ROOT;
      const from = path.join(root, knownFolder);
      const to = path.join(root, targetFolder);
      if (fs.existsSync(from)) {
        require("./paths").ensureDir(path.dirname(to));
        if (fs.existsSync(to)) fs.rmSync(to, { recursive: true, force: true });
        fs.renameSync(from, to);
      }
    } catch (error) {
      console.error("❌ session move error:", error.message);
    }
  }
  servers.assign(phone, slot, targetFolder);

  await reply({ text: `⏳ Server N°${slot} — génération du code pour *+${phone}* ...` });
  try {
    await startWhatsApp({
      phoneNumber: phone,
      authSubdir: targetFolder,
      onPairingCode: async (code, err) => {
        if (err || !code) {
          return reply({
            text: `❌ Code non généré : ${err?.message || "erreur inconnue"}`,
          });
        }
        await reply({
          text:
            `✅ *Code de jumelage — Server N°${slot}*\n\n` +
            `🔑 *${code}*\n\n` +
            `📲 WhatsApp → *Appareils connectés* → *Connecter un appareil* → *Associer avec un numéro* → saisir le code.\n\n` +
            `⚠️ Le code est valable ~60 s.`,
        });
      },
    });
  } catch (error) {
    await reply({ text: `❌ ${error.message}` });
    return false;
  }
  return true;
}

module.exports = {
  isPending,
  takePending,
  setPending,
  matchServerChoice,
  askServer,
  generateCodeOnServer,
  promptText,
  MAX_PER_SERVER: servers.MAX_PER_SERVER,
  PREFIX: config.PREFIX,
};
