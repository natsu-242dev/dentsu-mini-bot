/*
┏━━━━━━━━━━━━━━━┓
┃  DENTSU MINI BOT
┣━━━━━━━━━━━━━━━┛
┃ Carte « Choose the format: » (Audio / Vidéo) pour play, song, play2.
┃
┃ Avant, `play <titre>` envoyait directement l'audio. Maintenant le bot
┃ affiche d'abord les détails de la vidéo trouvée (titre, durée, vues,
┃ chaîne) puis deux boutons : 🎵 Audio et 🎬 Vidéo. Le choix est mémorisé
┃ dans une Map (durée de vie courte) pour ne pas refaire la recherche.
┗━━━━━━━━━━━━━━━┛
*/

const config = require("../config");

// Durée de validité d'un choix (le bot peut aussi redémarrer entre-temps).
const CHOICE_TTL_MS = 15 * 60 * 1000;
// Nombre maximum de choix en attente : évite d'accumuler des métadonnées
// quand personne ne répond.
const MAX_PENDING = 200;

// token -> { info, query, jid, at }
const PENDING = new Map();

function newToken() {
  return Math.random().toString(36).slice(2, 10);
}

function rememberChoice({ info, query, jid }) {
  const token = newToken();
  PENDING.set(token, { info, query, jid, at: Date.now() });
  const now = Date.now();
  for (const [key, value] of PENDING) {
    if (now - value.at > CHOICE_TTL_MS) PENDING.delete(key);
  }
  while (PENDING.size > MAX_PENDING) {
    const oldest = PENDING.keys().next().value;
    if (oldest === undefined) break;
    PENDING.delete(oldest);
  }
  return token;
}

// Le jeton n'est PAS consommé : on peut cliquer 🎵 Audio puis 🎬 Vidéo sur la
// même carte, ou recliquer si le premier essai a échoué. Il expire seulement
// au bout de CHOICE_TTL_MS.
function getChoice(token, jid) {
  const entry = PENDING.get(token);
  if (!entry) return null;
  // Le choix n'appartient qu'à la conversation qui l'a demandé.
  if (jid && entry.jid && entry.jid !== jid) return null;
  if (Date.now() - entry.at > CHOICE_TTL_MS) {
    PENDING.delete(token);
    return null;
  }
  return entry;
}

// ── Mise en forme des détails ───────────────────────────────────
function formatDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

function formatViews(count) {
  const n = Number(count) || 0;
  if (n >= 1e9) return `${(n / 1e9).toFixed(1).replace(/\.0$/, "")}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1).replace(/\.0$/, "")}K`;
  return String(n);
}

function buildChoiceBody(info) {
  const lines = [`🎬 *${info.title}*`];
  if (info.duration) lines.push(`⏱ Duration: ${formatDuration(info.duration)}`);
  if (info.views) lines.push(`👁 Views: ${formatViews(info.views)}`);
  if (info.channel) lines.push(`👤 Channel: ${info.channel}`);
  lines.push("", "Choose the format:");
  return lines.join("\n");
}

// ── Envoi de la carte ───────────────────────────────────────────
async function sendChoiceCard(sock, jid, { info, token, quoted } = {}) {
  const { generateWAMessageFromContent, prepareWAMessageMedia } = await require("./baileys").loadBaileys();

  // En-tête : la miniature YouTube quand elle est disponible. Un échec
  // d'upload ne doit jamais empêcher l'envoi des boutons.
  let header = { title: "", hasMediaAttachment: false };
  if (info?.thumbnail && typeof sock?.waUploadToServer === "function") {
    try {
      const media = await prepareWAMessageMedia(
        { image: { url: info.thumbnail } },
        { upload: (stream, opts) => sock.waUploadToServer(stream, opts) },
      );
      if (media?.imageMessage) {
        header = { title: "", hasMediaAttachment: true, imageMessage: media.imageMessage };
      }
    } catch (error) {
      console.warn("carte play : miniature indisponible —", error?.message);
    }
  }

  const site = config.LINKS?.website || "https://dentsu-mini-bot.pages.dev";
  const interactiveMessage = {
    header,
    body: { text: buildChoiceBody(info || {}) },
    footer: { text: "Made with ❤️ By NatsuTech's" },
    nativeFlowMessage: {
      buttons: [
        {
          name: "quick_reply",
          // L'identifiant revient tel quel dans la réponse : il devient donc
          // une commande normale (`play-audio <token>`).
          buttonParamsJson: JSON.stringify({ display_text: "🎵 Audio", id: `play-audio ${token}` }),
        },
        {
          name: "quick_reply",
          buttonParamsJson: JSON.stringify({ display_text: "🎬 Vidéo", id: `play-video ${token}` }),
        },
        {
          name: "cta_url",
          buttonParamsJson: JSON.stringify({
            display_text: "🌐 FREE BOT WEBSITE",
            url: site,
            merchant_url: site,
          }),
        },
      ],
    },
  };

  const build = (quotedMessage) => generateWAMessageFromContent(
    jid,
    {
      viewOnceMessage: {
        message: {
          messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 },
          interactiveMessage,
        },
      },
    },
    { userJid: sock.user?.id, quoted: quotedMessage },
  );

  const send = async (quotedMessage) => {
    const msg = build(quotedMessage);
    await sock.relayMessage(jid, msg.message, { messageId: msg.key.id });
    return msg.key.id;
  };

  try {
    return await send(quoted);
  } catch (error) {
    // Même repli que le menu : un client peut refuser la citation.
    if (!quoted) throw error;
    return send(undefined);
  }
}

module.exports = {
  rememberChoice,
  getChoice,
  // Ancien nom conservé : plus rien n'est supprimé, il lit seulement.
  takeChoice: getChoice,
  buildChoiceBody,
  sendChoiceCard,
  formatDuration,
  formatViews,
  CHOICE_TTL_MS,
};
