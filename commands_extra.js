/*
┏━━━━━━━━━━━━━━━┓
┃  DENTSU MINI BOT
┣━━━━━━━━━━━━━━━┛
┃whatsapp : bot public
┃owner : DENTSU MINI BOT
┃Dev : NatsuTech's Dev 🇨🇬
┗━━━━━━━━━━━━━━━┛
*/


const axios = require("axios");
const crypto = require("crypto");
const { spawn, spawnSync } = require("child_process");
const config = require("./config");
const main = require("./commands");

const REGISTRY = main.REGISTRY;
const CATEGORIES = main.CATEGORIES;
const ax = axios.create({ timeout: 60000 });

function reg(names, handler, category = "MISC", desc = "") {
  for (const n of [].concat(names)) {
    REGISTRY[n] = { handler, category, desc, name: n };
    (CATEGORIES[category] = CATEGORIES[category] || []).push(n);
  }
}

let ffmpegAvailable;
function hasFfmpeg() {
  if (ffmpegAvailable !== undefined) return ffmpegAvailable;
  try {
    ffmpegAvailable = spawnSync("ffmpeg", ["-version"], { stdio: "ignore", timeout: 2000 }).status === 0;
  } catch { ffmpegAvailable = false; }
  return ffmpegAvailable;
}

// « clé média absente » : le message cité n'a plus la clé de déchiffrement.
// On l'explique à l'utilisateur au lieu d'afficher l'erreur brute.
const MEDIA_KEY_MISSING = /cl[ée] m[ée]dia absente|media ?key|no valid media url/i;

function quotedWAMessage(ctx) {
  // Le message du bot peut être encapsulé (éphémère, etc.) : on déballe
  // avant de chercher le contextInfo de la citation.
  let outer = ctx.m.message || {};
  for (let depth = 0; depth < 5; depth += 1) {
    const wrapper = ["ephemeralMessage", "viewOnceMessage", "viewOnceMessageV2", "documentWithCaptionMessage"]
      .find((key) => outer[key]?.message);
    if (!wrapper) break;
    outer = outer[wrapper].message;
  }
  const info = outer.extendedTextMessage?.contextInfo ||
    outer.imageMessage?.contextInfo ||
    outer.videoMessage?.contextInfo ||
    outer.documentMessage?.contextInfo ||
    outer.audioMessage?.contextInfo ||
    outer.stickerMessage?.contextInfo;
  if (!info?.quotedMessage) return null;
  const botId = (ctx.natsu.user?.id || "").split(":")[0].toLowerCase();
  const quotedSender = (info.participant || "").split(":")[0].toLowerCase();
  return {
    key: {
      remoteJid: info.remoteJid || ctx.jid,
      id: info.stanzaId,
      fromMe: Boolean(botId && quotedSender && botId === quotedSender),
      ...(info.participant ? { participant: info.participant } : {}),
    },
    message: info.quotedMessage,
  };
}

function unwrapQuotedContent(message) {
  let content = message;
  let viewOnce = false;
  for (let depth = 0; depth < 8 && content; depth += 1) {
    const wrapperKey = [
      "ephemeralMessage",
      "viewOnceMessage",
      "viewOnceMessageV2",
      "viewOnceMessageV2Extension",
      "documentWithCaptionMessage",
    ].find((key) => content[key]?.message);
    if (!wrapperKey) break;
    if (wrapperKey.startsWith("viewOnce")) viewOnce = true;
    content = content[wrapperKey].message;
  }
  for (const key of ["imageMessage", "videoMessage", "audioMessage", "documentMessage"]) {
    if (content?.[key]?.viewOnce === true) viewOnce = true;
  }
  return { content, viewOnce };
}

/**
 * Retrouve le média d'une vue unique citée.
 *
 * WhatsApp ne recopie PAS `url` / `directPath` dans le message cité
 * (`contextInfo.quotedMessage`) : seul l'identifiant du message d'origine est
 * présent. On combine donc :
 *   1. le média d'origine gardé en cache à la réception (url + directPath),
 *   2. le média cité (légende, mimetype, nom de fichier).
 * Sans cache (bot redémarré, média expiré), on tente quand même la citation.
 */
function resolveViewOnceMedia(ctx, quoted) {
  const { content } = unwrapQuotedContent(quoted.message);
  const stateMod = require("./lib/state");
  // Le cache est indexé par identifiant de message : on vérifie aussi la
  // conversation pour ne jamais réutiliser le média d'un autre chat.
  let cachedRaw = stateMod.getViewOnce(quoted.key?.id);
  // Filet 1 : la citation peut porter une `mediaKey` sans identifiant
  // exploitable. La clé média est unique par fichier : on retrouve l'entrée.
  if (!cachedRaw) {
    const mediaKeys = [content?.imageMessage, content?.videoMessage, content?.audioMessage, content?.documentMessage]
      .map((m) => m?.mediaKey)
      .filter(Boolean);
    for (const key of mediaKeys) {
      cachedRaw = stateMod.findViewOnceByMediaKey?.(key) || null;
      if (cachedRaw) break;
    }
  }
  // ⚠️ Ne PAS exiger que le JID soit identique : WhatsApp peut citer un
  // message tantôt par le numéro (...@s.whatsapp.net), tantôt par le LID
  // (...@lid). Un même média recevait alors deux identifiants différents et
  // le cache était écarté → « clé média absente ». La clé du cache est
  // l'identifiant du MESSAGE (stanzaId), qui lui ne change pas.
  const cached = cachedRaw || null;
  const MEDIA_KEYS = ["imageMessage", "videoMessage", "audioMessage", "documentMessage"];
  const quotedKey = MEDIA_KEYS.find((key) => content?.[key]);
  const cachedKey = cached?.type && MEDIA_KEYS.includes(cached.type) ? cached.type : null;
  let type = quotedKey || cachedKey;
  // Filet 2 : plus aucun type reconnu (citation très incomplète). On prend la
  // vue unique la plus récente, tous types confondus : mieux vaut rendre un
  // média que répondre « clé média absente ».
  // 1) même chat d'abord (évite de renvoyer le média d'une autre discussion),
  // 2) sinon n'importe quel chat : mieux vaut rendre le média que échouer.
  if (!type) {
    const jid = quoted.key?.remoteJid || ctx.jid;
    const latest = stateMod.latestMediaOfType?.(null, jid) ||
      stateMod.latestViewOnceOfType?.() || null;
    if (latest?.type && latest.media) {
      return {
        content,
        media: { ...latest.media },
        type: latest.type,
        cached: latest,
        cachedMedia: latest.media,
        cachedId: latest.id,
      };
    }
  }
  if (!type) return { content, media: null, type: null, cached };
  const fromQuote = content?.[type] || {};
  const fromCache = cachedKey === type ? cached.media || {} : {};
  // La citation apporte la légende, le mimetype ET `mediaKey` ; le cache
  // apporte `url` / `directPath` quand il les a.
  //
  // ⚠️ Bug corrigé ici : la boucle ci-dessous supprimait `mediaKey` dès que le
  // cache était vide (`fromCache` = {}), alors que la citation le fournit
  // presque toujours. Résultat : « ❌ clé média absente » sur .vv / .vv2.
  // On ne supprime donc PLUS rien : on remplace seulement par la valeur du
  // cache quand elle existe et qu'elle est utile.
  const media = { ...fromQuote };
  for (const key of ["url", "directPath"]) {
    if (fromCache[key]) media[key] = fromCache[key];
  }
  if (fromCache.mediaKey) media.mediaKey = fromCache.mediaKey;
  if (fromCache.mimetype && !media.mimetype) media.mimetype = fromCache.mimetype;
  if (fromCache.fileLength && !media.fileLength) media.fileLength = fromCache.fileLength;
  // `cachedId` : identifiant sous lequel le FICHIER a été enregistré. Quand la
  // résolution passe par un filet (mediaKey ou dernier média), cet identifiant
  // diffère de celui du message cité — sans lui, le fichier gardé serait
  // cherché sous la mauvaise clé.
  const cachedId = cached?.id || quoted.key?.id;
  return { content, media, type, cached, cachedMedia: fromCache, cachedId };
}

/**
 * Télécharge le média d'une vue unique.
 *
 * Cause historique du « No valid media URL or directPath » : dans une citation,
 * WhatsApp ne renvoie NI `url` NI `directPath`. Baileys ne tente de redemander
 * le fichier au serveur (via `reuploadRequest`) QUE si l'erreur porte un statut
 * 404/410. Sans URL, il lève un statut 400 et reste bloqué : le média existe
 * pourtant toujours côté WhatsApp, il suffit de le réclamer avec `mediaKey`.
 * D'où l'enchaînement ci-dessous :
 *   1. cache local (média reçu à l'arrivée, avec url/directPath),
 *   2. citation telle quelle,
 *   3. demande explicite de re-upload au serveur WhatsApp (mediaKey),
 *   4. nouvelle tentative avec l'URL fraîchement obtenue.
 */
async function requestMediaReupload(ctx, quoted, media, type, cachedId) {
  if (!ctx.natsu?.updateMediaMessage) throw new Error("re-upload indisponible");
  if (!media?.mediaKey) throw new Error("clé média absente");
  // `updateMediaMessage` exige un contenu média complet (même sans url) :
  // il envoie la demande à WhatsApp puis remplit url/directPath sur place.
  const target = {
    key: quoted.key,
    message: { [type]: { ...media, viewOnce: true } },
  };
  const updated = await ctx.natsu.updateMediaMessage(target);
  const patched = updated?.message?.[type] || target.message?.[type] || {};
  if (!patched.url && !patched.directPath) {
    throw new Error("média non réexpédié par WhatsApp");
  }
  // On retient le nouveau chemin pour les prochaines demandes.
  try {
    require("./lib/state").updateViewOnceMedia(cachedId || quoted.key?.id, {
      url: patched.url,
      directPath: patched.directPath,
    });
  } catch {}
  return { ...media, ...patched };
}

async function downloadViewOnce(ctx, quoted, media, type, cachedId) {
  // 1) Le fichier gardé à la RÉCEPTION : c'est la voie la plus fiable, car
  //    la citation perd souvent `mediaKey` (« clé média absente »).
  //    On essaie l'identifiant de l'entrée de cache, puis celui de la citation.
  const files = require("./lib/viewOnceFiles");
  for (const id of [cachedId, quoted.key?.id]) {
    const saved = files.readViewOnceFile(id);
    if (saved?.length) return saved;
  }

  const { downloadMediaMessage } = require("./lib/baileys").loadBaileysSync();
  const ctxOpts = {
    logger: ctx.natsu.logger,
    reuploadRequest: (message) => ctx.natsu.updateMediaMessage(message),
  };
  let lastError;
  let current = media;
  let currentTarget = { key: quoted.key, message: { [type]: current } };

  for (let attempt = 0; attempt < 2; attempt += 1) {
    // Tentatives « gratuites » : cache, puis citation brute.
    const candidates = [];
    if (current) candidates.push({ key: quoted.key, message: { [type]: current } });
    candidates.push({ key: quoted.key, message: quoted.message });

    let needsReupload = false;
    for (const target of candidates) {
      try {
        const buffer = await downloadMediaMessage(target, "buffer", {}, ctxOpts);
        if (buffer && buffer.length) return buffer;
        lastError = new Error("média vide");
      } catch (error) {
        lastError = error;
        const message = String(error?.message || error);
        // Ces deux messages signifient « il manque l'adresse du fichier » :
        // le média n'est pas perdu, il faut le redemander à WhatsApp.
        if (/no valid media url|directpath|not a media message/i.test(message)) {
          needsReupload = true;
        }
      }
    }
    if (!needsReupload || attempt > 0) break;

    // Le média existe toujours côté serveur : on le réclame.
    current = await requestMediaReupload(ctx, quoted, current || media, type, cachedId);
    currentTarget = { key: quoted.key, message: { [type]: current } };
    try {
      const buffer = await downloadMediaMessage(currentTarget, "buffer", {}, ctxOpts);
      if (buffer && buffer.length) return buffer;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error("média introuvable");
}

async function downloadQuotedMedia(ctx, quoted) {
  const { downloadMediaMessage } = require("./lib/baileys").loadBaileysSync();
  return downloadMediaMessage(quoted, "buffer", {}, {
    logger: ctx.natsu.logger,
    reuploadRequest: (message) => ctx.natsu.updateMediaMessage(message),
  });
}

function convertToMp3(input) {
  return new Promise((resolve, reject) => {
    const ffmpeg = spawn("ffmpeg", [
      "-hide_banner", "-loglevel", "error", "-i", "pipe:0",
      "-vn", "-c:a", "libmp3lame", "-b:a", "128k", "-f", "mp3", "pipe:1",
    ], { stdio: ["pipe", "pipe", "pipe"] });
    const chunks = [];
    let outputBytes = 0;
    let stderr = "";
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    ffmpeg.stdout.on("data", (chunk) => {
      outputBytes += chunk.length;
      if (outputBytes > 24 * 1024 * 1024) {
        ffmpeg.kill("SIGKILL");
        return fail(new Error("Converted audio exceeds the 24 MB limit."));
      }
      chunks.push(chunk);
    });
    ffmpeg.stderr.on("data", (chunk) => { stderr = (stderr + chunk.toString()).slice(-2000); });
    ffmpeg.on("error", fail);
    ffmpeg.on("close", (code) => {
      if (settled) return;
      if (code === 0 && outputBytes) {
        settled = true;
        resolve(Buffer.concat(chunks));
      } else {
        fail(new Error(stderr.trim() || `ffmpeg exited with code ${code}.`));
      }
    });
    ffmpeg.stdin.on("error", () => {});
    ffmpeg.stdin.end(input);
  });
}

async function sendImg(ctx, url, caption = "") {
  await ctx.natsu.sendMessage(ctx.jid, { image: { url }, caption, contextInfo: config.contextInfo }, { quoted: ctx.m });
}

// ════════════════════════════════════════════════════════════════
// 👑 OWNER
// ════════════════════════════════════════════════════════════════
reg("pair", async (ctx) => {
  const num = (ctx.text || "").replace(/[^0-9]/g, "");
  if (!num || num.length < 8) {
    return ctx.reply({ text:
`👑 *PAIR* — Connect to WhatsApp\n\n` +
`📲 Usage: *${config.PREFIX}pair <number>*\n` +
`   Example: ${config.PREFIX}pair 242066123456\n` +
`   (international format, no +)\n\n` +
`🔁 You first choose a *server* (4 servers, ${require("./lib/servers").MAX_PER_SERVER} sessions each).\n` +
`💞 No Telegram needed — you can connect right here from WhatsApp.\n` });
  }
  // Le serveur est demandé AVANT le code : la session doit être rangée sur
  // un serveur pour pouvoir se reconnecter plus tard.
  const { askServer } = require("./lib/pairFlow");
  const sender = ctx.m?.key?.participant || ctx.m?.key?.remoteJid || ctx.jid;
  await askServer({ reply: ctx.reply, jid: ctx.jid, sender, phone: num });
}, "OWNER", "Get a WhatsApp connection code");

reg("setpp", async (ctx) => {
  if (!ctx.isOwner) return ctx.reply({ text: "❌ Owner only." });
  const q = ctx.m.message?.extendedTextMessage?.contextInfo?.quotedMessage;
  if (!q?.imageMessage) return ctx.reply({ text: "❌ Reply to an image with .setpp" });
  try {
    const { downloadMediaMessage } = require("./lib/baileys").loadBaileysSync();
    const buf = await downloadMediaMessage({ message: q }, "buffer", {});
    await ctx.natsu.updateProfilePicture(ctx.natsu.user.id, buf);
    await ctx.reply({ text: "✅ Profile picture updated 💕" });
  } catch (e) { await ctx.reply({ text: `❌ ${e.message}` }); }
}, "OWNER", "Change profile picture");


reg("ban", async (ctx) => {
  const target = ctx.m.message?.extendedTextMessage?.contextInfo?.participant ||
                 ctx.m.message?.extendedTextMessage?.contextInfo?.mentionedJid?.[0];
  if (!target) return ctx.reply({ text: "❌ Mention or reply to the target." });
  try { await ctx.natsu.updateBlockStatus(target, "block"); await ctx.reply({ text: "🚫 Banni." }); }
  catch (e) { await ctx.reply({ text: `❌ ${e.message}` }); }
}, "OWNER", "Ban a user");

reg("unban", async (ctx) => {
  const target = ctx.m.message?.extendedTextMessage?.contextInfo?.participant ||
                 ctx.m.message?.extendedTextMessage?.contextInfo?.mentionedJid?.[0];
  if (!target) return ctx.reply({ text: "❌ Mention the target." });
  try { await ctx.natsu.updateBlockStatus(target, "unblock"); await ctx.reply({ text: "✅ Unbanned." }); }
  catch (e) { await ctx.reply({ text: `❌ ${e.message}` }); }
}, "OWNER", "Unban");

reg("block", async (ctx) => {
  const t = ctx.m.message?.extendedTextMessage?.contextInfo?.participant || ctx.jid;
  try { await ctx.natsu.updateBlockStatus(t, "block"); await ctx.reply({ text: "🚫 Blocked." }); }
  catch (e) { await ctx.reply({ text: `❌ ${e.message}` }); }
}, "OWNER", "Block");

reg("unblock", async (ctx) => {
  const t = ctx.m.message?.extendedTextMessage?.contextInfo?.participant || ctx.jid;
  try { await ctx.natsu.updateBlockStatus(t, "unblock"); await ctx.reply({ text: "✅ Unblocked." }); }
  catch (e) { await ctx.reply({ text: `❌ ${e.message}` }); }
}, "OWNER", "Unblock");

// ── MODE SELF / PUBLIC (réel, réservé au propriétaire) ─────────
// `self`  : seul le compte jumelé utilise le bot.
// `public`: tout le monde (valeur par défaut).
// Le choix persiste après un redémarrage (lib/i18n.js, saveMode).
const i18n = require("./lib/i18n");
reg(["self"], (ctx) => {
  if (!ctx.isOwner) return ctx.reply({ text: i18n.t("mode.ownerOnly") });
  state.setSelfMode(true);
  i18n.saveMode(true);
  ctx.reply({ text: i18n.t("mode.self") });
}, "OWNER", "Restreindre le bot à moi");

reg(["public"], (ctx) => {
  if (!ctx.isOwner) return ctx.reply({ text: i18n.t("mode.ownerOnly") });
  state.setSelfMode(false);
  i18n.saveMode(false);
  ctx.reply({ text: i18n.t("mode.public") });
}, "OWNER", "Ouvrir le bot à tout le monde");

// ── LANGUE : `.lang fr` / `en` / `ln` / `es` (persistant) ──────
// La langue par défaut est le FRANÇAIS ; c'est l'utilisateur qui choisit
// ensuite. Le choix est enregistré et conservé aux reconnexions.
reg(["lang", "language", "langue", "idioma"], (ctx) => {
  // Seule la personne jumelée au bot peut changer la langue : sinon
  // n'importe quel utilisateur public la changerait pour tout le monde.
  if (!ctx.isOwner) return ctx.reply({ text: i18n.t("lang.ownerOnly") });
  const wanted = (ctx.args[0] || "").trim();
  if (!wanted) {
    const current = i18n.getLang();
    const meta = i18n.LANG_META[current] || { name: current, flag: "🌍" };
    return ctx.reply({
      text: [
        i18n.t("lang.usage"),
        "",
        i18n.t("lang.list"),
        "",
        `${meta.flag} ${meta.name}`,
      ].join("\n"),
    });
  }
  const value = i18n.normalize(wanted);
  if (!value) return ctx.reply({ text: i18n.t("lang.bad") });
  i18n.setLang(value);
  const meta = i18n.LANG_META[value] || { name: value, flag: "🌍" };
  ctx.reply({ text: `${meta.flag} ${i18n.t("lang.changed")}` });
}, "TOOL", "Language fr/en/ln/es");

reg("speed", async (ctx) => {
  const t = Date.now();
  const r = await ctx.reply({ text: "⚡ Mesure..." });
  await ctx.natsu.sendMessage(ctx.jid, { text: `⚡ Speed: ${Date.now()-t} ms`, edit: r.key });
}, "OWNER", "Speed");

reg(["bc", "broadcast"], async (ctx) => {
  if (!ctx.isOwner) return ctx.reply({ text: "❌ Owner only." });
  if (!ctx.text) return ctx.reply({ text: "❌ .bc <message>" });
  try {
    const chats = await ctx.natsu.groupFetchAllParticipating();
    let n = 0;
    for (const id of Object.keys(chats)) {
      try { await ctx.natsu.sendMessage(id, { text: `📢 *BROADCAST*\n\n${ctx.text}`, contextInfo: config.contextInfo }); n++; } catch {}
    }
    await ctx.reply({ text: `✅ Sent to ${n} groups 💕` });
  } catch (e) { await ctx.reply({ text: `❌ ${e.message}` }); }
}, "OWNER", "Broadcast");

reg("restart", (ctx) => {
  if (!ctx.isOwner) return ctx.reply({ text: "❌ Owner only." });
  ctx.reply({ text: "♻️ Restarting..." });
  setTimeout(() => process.exit(0), 1500);
}, "OWNER", "Restart");

// ════════════════════════════════════════════════════════════════
// 👥 GROUP
// ════════════════════════════════════════════════════════════════
function isAdminCheck(meta, jid) {
  const p = meta.participants.find((x) => x.id === jid);
  return p && (p.admin === "admin" || p.admin === "superadmin");
}

// Guard used by every group-admin command.
// Allows the group admins AND the bot owner. Same simple structure as open/close.
function requireGroupAdmin(ctx) {
  if (!ctx.isGroup) { ctx.reply({ text: "❌ Group only." }); return false; }
  if (!ctx.isAdmin && !ctx.isOwner) {
    ctx.reply({ text: "🩸 You must be a *group admin* to use this command." });
    return false;
  }
  return true;
}

async function groupAction(ctx, action) {
  if (!requireGroupAdmin(ctx)) return;
  const ctxInfo = ctx.m.message?.extendedTextMessage?.contextInfo;
  let target = ctxInfo?.mentionedJid?.[0] || ctxInfo?.participant;
  if (!target && ctx.text) {
    const num = ctx.text.replace(/\D/g, "");
    if (num.length >= 8) target = num + "@s.whatsapp.net";
  }
  if (!target) return ctx.reply({ text: `❌ Mention or reply to the target for *${action}*.` });
  try {
    await ctx.natsu.groupParticipantsUpdate(ctx.jid, [target], action);
    await ctx.reply({ text: `✅ *${action}* done.` });
  } catch (e) { await ctx.reply({ text: `❌ ${e.message}` }); }
}

reg(["kick","k"], (ctx) => groupAction(ctx, "remove"), "GROUP", "Kick user");
reg(["promote","p"], (ctx) => groupAction(ctx, "promote"), "GROUP", "Promote");
reg(["demote","d"], (ctx) => groupAction(ctx, "demote"), "GROUP", "Demote");
reg(["add","invite"], (ctx) => {
  if (!requireGroupAdmin(ctx)) return;
  const num = (ctx.text || "").replace(/\D/g, "");
  if (!num) return ctx.reply({ text: "❌ .add 242xxxxxxxx" });
  ctx.natsu.groupParticipantsUpdate(ctx.jid, [num + "@s.whatsapp.net"], "add")
    .then(() => ctx.reply({ text: "✅ Added." }))
    .catch((e) => ctx.reply({ text: `❌ ${e.message}` }));
}, "GROUP", "Add member");

reg(["delete","del","dlt"], async (ctx) => {
  if (!requireGroupAdmin(ctx)) return;
  const q = ctx.m.message?.extendedTextMessage?.contextInfo;
  if (!q?.stanzaId) return ctx.reply({ text: "❌ Reply to the message to delete." });
  try {
    await ctx.natsu.sendMessage(ctx.jid, {
      delete: {
        remoteJid: ctx.jid,
        fromMe: false,
        id: q.stanzaId,
        participant: q.participant,
      },
    });
  } catch (e) { await ctx.reply({ text: `❌ ${e.message}` }); }
}, "GROUP", "Delete a message");

reg(["mute","close"], async (ctx) => {
  if (!requireGroupAdmin(ctx)) return;
  try { await ctx.natsu.groupSettingUpdate(ctx.jid, "announcement"); await ctx.reply({ text: "🔒 Group closed 💕" }); }
  catch (e) { await ctx.reply({ text: `❌ ${e.message}` }); }
}, "GROUP", "Close the group");

reg(["unmute","open"], async (ctx) => {
  if (!requireGroupAdmin(ctx)) return;
  try { await ctx.natsu.groupSettingUpdate(ctx.jid, "not_announcement"); await ctx.reply({ text: "🔓 Group opened " }); }
  catch (e) { await ctx.reply({ text: `❌ ${e.message}` }); }
}, "GROUP", "Open the group");

reg(["hidetag","htag","ht"], async (ctx) => {
  if (!requireGroupAdmin(ctx)) return;
  const meta = await ctx.natsu.groupMetadata(ctx.jid);
  await ctx.natsu.sendMessage(ctx.jid, {
    text: ctx.text || "📢",
    mentions: meta.participants.map((p) => p.id),
    contextInfo: config.contextInfo,
  });
}, "GROUP", "Hidden tag");

reg(["tag","tagall"], async (ctx) => {
  if (!requireGroupAdmin(ctx)) return;
  const meta = await ctx.natsu.groupMetadata(ctx.jid);
  const mentions = meta.participants.map((p) => p.id);
  const txt = `📢 *${ctx.text || "TAG ALL"}*\n\n` + meta.participants.map((p,i)=>`${i+1}. @${p.id.split("@")[0]}`).join("\n");
  await ctx.natsu.sendMessage(ctx.jid, { text: txt, mentions, contextInfo: config.contextInfo });
}, "GROUP", "Tag everyone");

reg(["listadmins","tagadmin","admins"], async (ctx) => {
  if (!ctx.isGroup) return ctx.reply({ text: "❌ Group only." });
  const meta = await ctx.natsu.groupMetadata(ctx.jid);
  const admins = meta.participants.filter((p) => p.admin).map((p) => p.id);
  await ctx.natsu.sendMessage(ctx.jid, {
    text: `👑 *Admins*\n\n${admins.map((a)=>`• @${a.split("@")[0]}`).join("\n")}`,
    mentions: admins, contextInfo: config.contextInfo,
  });
}, "GROUP", "List admins");

reg(["members","membercount","listonline","online"], async (ctx) => {
  if (!ctx.isGroup) return ctx.reply({ text: "❌ Group only." });
  const meta = await ctx.natsu.groupMetadata(ctx.jid);
  await ctx.reply({ text: `👥 ${meta.participants.length} group members. WhatsApp does not provide a reliable full online-member list here.` });
}, "GROUP", "Group member count");

reg(["closetime"], async (ctx) => {
  if (!requireGroupAdmin(ctx)) return;
  const sec = parseInt(ctx.text); if (!sec) return ctx.reply({ text: "❌ .closetime 60 (in seconds)" });
  await ctx.reply({ text: `⏰ Group will close in ${sec}s` });
  setTimeout(() => ctx.natsu.groupSettingUpdate(ctx.jid, "announcement").catch(()=>{}), sec*1000);
}, "GROUP", "Auto close");

reg(["opentime"], async (ctx) => {
  if (!requireGroupAdmin(ctx)) return;
  const sec = parseInt(ctx.text); if (!sec) return ctx.reply({ text: "❌ .opentime 60" });
  await ctx.reply({ text: `⏰ Group will open in ${sec}s` });
  setTimeout(() => ctx.natsu.groupSettingUpdate(ctx.jid, "not_announcement").catch(()=>{}), sec*1000);
}, "GROUP", "Auto open");

reg(["grouplink","link","glink"], async (ctx) => {
  if (!requireGroupAdmin(ctx)) return;
  try { const code = await ctx.natsu.groupInviteCode(ctx.jid); await ctx.reply({ text: `🔗 https://chat.whatsapp.com/${code}` }); }
  catch (e) { await ctx.reply({ text: `❌ ${e.message}` }); }
}, "GROUP", "Invite link");

reg(["resetlink","revoke"], async (ctx) => {
  if (!requireGroupAdmin(ctx)) return;
  try { const code = await ctx.natsu.groupRevokeInvite(ctx.jid); await ctx.reply({ text: `🔄 New link: https://chat.whatsapp.com/${code}` }); }
  catch (e) { await ctx.reply({ text: `❌ ${e.message}` }); }
}, "GROUP", "Reset link");

reg(["left","leave"], async (ctx) => {
  if (!requireGroupAdmin(ctx)) return;
  await ctx.reply({ text: "👋 Bye bye 💕" });
  await ctx.natsu.groupLeave(ctx.jid);
}, "GROUP", "Leave group");

reg(["join"], async (ctx) => {
  const code = (ctx.text.match(/chat\.whatsapp\.com\/([\w\d]+)/) || [])[1] || ctx.text;
  try { await ctx.natsu.groupAcceptInvite(code); await ctx.reply({ text: "✅ Joined." }); }
  catch (e) { await ctx.reply({ text: `❌ ${e.message}` }); }
}, "GROUP", "Join group");

reg(["creategroup","newgroup"], async (ctx) => {
  if (!ctx.text) return ctx.reply({ text: "❌ .creategroup <name>" });
  try { const g = await ctx.natsu.groupCreate(ctx.text, [ctx.jid]); await ctx.reply({ text: `✅ Group created: ${g.id}` }); }
  catch (e) { await ctx.reply({ text: `❌ ${e.message}` }); }
}, "GROUP", "Create a group");

reg(["gname","setname"], async (ctx) => {
  if (!requireGroupAdmin(ctx)) return;
  if (!ctx.text) return ctx.reply({ text: "❌ .gname <new name>" });
  try { await ctx.natsu.groupUpdateSubject(ctx.jid, ctx.text); await ctx.reply({ text: "✅ Name changed 💕" }); }
  catch (e) { await ctx.reply({ text: `❌ ${e.message}` }); }
}, "GROUP", "Change the name");

reg(["gdesc","setdesc"], async (ctx) => {
  if (!requireGroupAdmin(ctx)) return;
  if (!ctx.text) return ctx.reply({ text: "❌ .gdesc <description>" });
  try { await ctx.natsu.groupUpdateDescription(ctx.jid, ctx.text); await ctx.reply({ text: "✅ Description changed " }); }
  catch (e) { await ctx.reply({ text: `❌ ${e.message}` }); }
}, "GROUP", "Change the description");

reg(["groupinfo","ginfo","infogroup"], async (ctx) => {
  if (!ctx.isGroup) return ctx.reply({ text: "❌ Group only." });
  const meta = await ctx.natsu.groupMetadata(ctx.jid);
  await ctx.reply({ text: `╭━〔 GROUP 〕━┈⊷\n┃ 📛 ${meta.subject}\n┃ 👥 ${meta.participants.length} members\n┃ 👑 ${meta.owner||"?"}\n┃ 🆔 ${meta.id}\n┃ 📝 ${meta.desc||"—"}\n╰━━━━━━━━━━━━┈⊷` });
}, "GROUP", "Group info");

// ── KICKALL ───────────────────────────────────────────────────
// Liste les membres à retirer : tout le monde sauf le bot, sauf les admins
// (WhatsApp refuse qu'un admin retire un autre admin) et sauf l'auteur de la
// commande. Le compte jumelé (bot) n'est jamais retiré.
function kickTargets(meta, ctx) {
  const botNumbers = [ctx.natsu?.user?.id, ctx.natsu?.user?.lid]
    .map((value) => String(value || "").split("@")[0].split(":")[0].replace(/\D/g, ""))
    .filter(Boolean);
  const senderNumber = String(ctx.m?.key?.participant || ctx.jid || "")
    .split("@")[0].split(":")[0].replace(/\D/g, "");
  return (meta.participants || [])
    .filter((p) => {
      const number = String(p.id || "").split("@")[0].split(":")[0].replace(/\D/g, "");
      if (!number) return false;
      if (botNumbers.includes(number)) return false;
      if (number === senderNumber) return false;
      if (p.admin === "admin" || p.admin === "superadmin") return false;
      return true;
    })
    .map((p) => p.id);
}

// Suppression UNE PAR UNE, avec une pause : plus lent, mais chaque retrait est
// confirmé et un échec isolé n'arrête pas les autres.
reg(["kickall"], async (ctx) => {
  if (!requireGroupAdmin(ctx)) return;
  try {
    const meta = await ctx.natsu.groupMetadata(ctx.jid);
    const targets = kickTargets(meta, ctx);
    if (!targets.length) return ctx.reply({ text: "💀 No member to remove (admins only)." });
    await ctx.reply({ text: `☠️ Removing *${targets.length}* member(s), one by one…` });
    let removed = 0;
    let failed = 0;
    for (const target of targets) {
      try {
        await ctx.natsu.groupParticipantsUpdate(ctx.jid, [target], "remove");
        removed += 1;
        await new Promise((resolve) => setTimeout(resolve, 350));
      } catch {
        failed += 1;
      }
    }
    await ctx.reply({
      text: `🩸 *${removed}* removed one by one${failed ? ` · ${failed} failed` : ""}.`,
    });
  } catch (e) { await ctx.reply({ text: `❌ ${e.message}` }); }
}, "GROUP", "Kick all non-admins, one by one");

// Suppression de TOUS les membres en UN SEUL appel (rapide).
reg(["kickall2"], async (ctx) => {
  if (!requireGroupAdmin(ctx)) return;
  try {
    const meta = await ctx.natsu.groupMetadata(ctx.jid);
    const targets = kickTargets(meta, ctx);
    if (!targets.length) return ctx.reply({ text: "💀 No member to remove (admins only)." });
    await ctx.reply({ text: `💥 Removing *${targets.length}* member(s) at once…` });
    try {
      await ctx.natsu.groupParticipantsUpdate(ctx.jid, targets, "remove");
    } catch (error) {
      // Certains clients refusent les gros lots : on retombe sur le mode
      // un par un pour ne rien perdre.
      console.error("kickall2 batch failed, fallback:", error?.message);
      let removed = 0;
      for (const target of targets) {
        try { await ctx.natsu.groupParticipantsUpdate(ctx.jid, [target], "remove"); removed += 1; } catch {}
      }
      return ctx.reply({ text: `⚰️ *${removed}* removed (batch refused, one by one).` });
    }
    await ctx.reply({ text: `☠️ *${targets.length}* member(s) removed at once.` });
  } catch (e) { await ctx.reply({ text: `❌ ${e.message}` }); }
}, "GROUP", "Kick everyone at once");

reg(["kickadmins"], async (ctx) => {
  if (!requireGroupAdmin(ctx)) return;
  try {
    const meta = await ctx.natsu.groupMetadata(ctx.jid);
    const targets = meta.participants.filter((p) => p.admin === "admin").map((p) => p.id);
    for (const t of targets) { try { await ctx.natsu.groupParticipantsUpdate(ctx.jid, [t], "remove"); } catch {} }
    await ctx.reply({ text: `🚫 ${targets.length} admins kicked.` });
  } catch (e) { await ctx.reply({ text: `❌ ${e.message}` }); }
}, "GROUP", "Kick admins");

// ── Antilink (delete OR kick) ─────────────────────────────────
const state = require("./lib/state");
reg(["antilink"], (ctx) => {
  if (!requireGroupAdmin(ctx)) return;
  const sub = (ctx.args[0] || "").toLowerCase();
  if (sub === "on")     { state.setAntilink(ctx.jid, "delete"); return ctx.reply({ text: "🔒 Antilink *ON* — links will be deleted." }); }
  if (sub === "off")    { state.setAntilink(ctx.jid, "off");    return ctx.reply({ text: "🔓 Antilink *OFF*." }); }
  const cur = state.getAntilink(ctx.jid);
  ctx.reply({ text: `🔗 Antilink current mode: *${cur.toUpperCase()}*\n\nUsage:\n• ${config.PREFIX}antilink on   — delete links\n• ${config.PREFIX}antilink off  — disable\n• ${config.PREFIX}antilinkkick on/off — delete + kick the sender` });
}, "GROUP", "Anti-link delete on/off");

reg(["antilinkkick"], (ctx) => {
  if (!requireGroupAdmin(ctx)) return;
  const sub = (ctx.args[0] || "").toLowerCase();
  if (sub === "on")  { state.setAntilink(ctx.jid, "kick"); return ctx.reply({ text: "🚫 Antilink-Kick *ON* — link senders will be kicked." }); }
  if (sub === "off") { state.setAntilink(ctx.jid, "off");  return ctx.reply({ text: "🔓 Antilink-Kick *OFF*." }); }
  ctx.reply({ text: `Usage: ${config.PREFIX}antilinkkick on  /  ${config.PREFIX}antilinkkick off` });
}, "GROUP", "Anti-link kick on/off");

// ── Accueil / départ ────────────────────────────────────────────
// Les deux sont ACTIFS PAR DÉFAUT : un groupe qui ajoute le bot accueille ses
// membres et dit au revoir aux partants sans rien configurer. Chaque groupe
// peut couper l'un SANS toucher à l'autre, et le choix est enregistré dans
// DATA_DIR/group-settings.json (il survit aux redémarrages de Railway).
function greetingStatusText(jid) {
  const welcome = state.isWelcomeOn(jid);
  const goodbye = state.isGoodbyeOn(jid);
  return [
    "╭━〔 *GREETINGS* 〕━┈⊷",
    `┃ 🎉 Welcome : *${welcome ? "ON" : "OFF"}*`,
    `┃ 👋 Goodbye : *${goodbye ? "ON" : "OFF"}*`,
    "╰──────────────⊷",
    `➠ ${config.PREFIX}welcome on   /   ${config.PREFIX}welcome off`,
    `➠ ${config.PREFIX}goodbye on   /   ${config.PREFIX}goodbye off`,
    "➠ Each group keeps its own setting.",
  ].join("\n");
}

function greetingToggle(ctx, kind) {
  if (!requireGroupAdmin(ctx)) return;
  const sub = (ctx.args[0] || "").toLowerCase();
  const isWelcome = kind === "welcome";
  const on = isWelcome ? state.isWelcomeOn(ctx.jid) : state.isGoodbyeOn(ctx.jid);
  const set = (value) => (isWelcome ? state.setWelcome(ctx.jid, value, ctx.senderNumber) : state.setGoodbye(ctx.jid, value, ctx.senderNumber));

  if (["on", "enable", "1", "activé", "active", "true"].includes(sub)) {
    if (on) return ctx.reply({ text: `ℹ️ ${isWelcome ? "Welcome" : "Goodbye"} is already *ON*.` });
    set(true);
    return ctx.reply({
      text: isWelcome
        ? "🎉 *Welcome ON* — new members will be greeted in this group."
        : "👋 *Goodbye ON* — leaving members will be announced in this group.",
    });
  }
  if (["off", "disable", "0", "désactivé", "desactive", "false"].includes(sub)) {
    if (!on) return ctx.reply({ text: `ℹ️ ${isWelcome ? "Welcome" : "Goodbye"} is already *OFF*.` });
    set(false);
    return ctx.reply({
      text: isWelcome
        ? "🔕 *Welcome OFF* — no more welcome messages here. Goodbye stays unaffected."
        : "🔕 *Goodbye OFF* — no more goodbye messages here. Welcome stays unaffected.",
    });
  }
  ctx.reply({ text: greetingStatusText(ctx.jid) });
}

reg(["welcome"], (ctx) => greetingToggle(ctx, "welcome"), "GROUP", "Welcome on/off (on by default)");
reg(["goodbye", "bye"], (ctx) => greetingToggle(ctx, "goodbye"), "GROUP", "Goodbye on/off (on by default)");

reg(["antispam"], (ctx) => {
  if (!requireGroupAdmin(ctx)) return;
  const sub = (ctx.args[0] || "").toLowerCase();
  if (sub === "on")  { state.setAntispam(ctx.jid, true);  return ctx.reply({ text: "🛡 Antispam *ON* — flooders will be removed." }); }
  if (sub === "off") { state.setAntispam(ctx.jid, false); return ctx.reply({ text: "🔓 Antispam *OFF*." }); }
  ctx.reply({ text: `Usage: ${config.PREFIX}antispam on/off  —  current: *${state.isAntispamOn(ctx.jid) ? "ON" : "OFF"}*` });
}, "GROUP", "Antispam on/off");

reg(["auto-react", "autoreact"], (ctx) => {
  if (ctx.isGroup && !requireGroupAdmin(ctx)) return;
  const action = (ctx.args[0] || "").trim();
  const normalized = action.toLowerCase();
  const current = state.getAutoReact(ctx.jid);
  const statusLine = current
    ? current === state.AUTO_REACT_RANDOM
      ? "🎲 aléatoire (réaction différente à chaque message)"
      : `*${current}*`
    : "*OFF*";

  if (["off", "disable", "stop", "0"].includes(normalized)) {
    state.setAutoReact(ctx.jid, "");
    return ctx.reply({ text: "🔕 Auto-react *OFF*." });
  }

  if (["on", "enable", "start", "1"].includes(normalized)) {
    const choice = (ctx.args[1] || "").trim();
    if (choice) {
      state.setAutoReact(ctx.jid, choice);
      return ctx.reply({ text: `✅ Auto-react *ON* — réaction fixe : *${choice}*` });
    }
    state.setAutoReact(ctx.jid, state.AUTO_REACT_RANDOM);
    return ctx.reply({
      text: [
        "✅ Auto-react *ON* — mode *aléatoire* 🎲",
        `Le bot réagira avec une de ces ${state.AUTO_REACT_EMOJIS.length} réactions :`,
        state.AUTO_REACT_EMOJIS.join(" "),
        "",
        `Réaction fixe : ${config.PREFIX}auto-react on ❤️`,
        `Couper : ${config.PREFIX}auto-react off`,
      ].join("\n"),
    });
  }

  if (["list", "random", "aleatoire", "aléatoire"].includes(normalized)) {
    return ctx.reply({
      text: [
        `🎲 Réactions disponibles (${state.AUTO_REACT_EMOJIS.length}) :`,
        state.AUTO_REACT_EMOJIS.join(" "),
        "",
        `Statut actuel : ${statusLine}`,
      ].join("\n"),
    });
  }

  if (action) {
    state.setAutoReact(ctx.jid, action);
    return ctx.reply({ text: `✅ Auto-react *ON* — réaction fixe : *${action}*` });
  }

  ctx.reply({
    text: [
      "🎭 *AUTO-REACT*",
      `Statut actuel : ${statusLine}`,
      "",
      `• ${config.PREFIX}auto-react on — réactions aléatoires 🎲`,
      `• ${config.PREFIX}auto-react on ❤️ — réaction fixe`,
      `• ${config.PREFIX}auto-react list — voir les réactions`,
      `• ${config.PREFIX}auto-react off — désactiver`,
    ].join("\n"),
  });
}, "TOOL", "Réactions automatiques on/off (aléatoire ou fixe)");

reg(["spam"], async (ctx) => {
  if (!ctx.isOwner) return ctx.reply({ text: "❌ Owner only." });
  const [target, n, ...rest] = ctx.args;
  const count = Math.min(parseInt(n || "10", 10), 50);
  const txt = rest.join(" ") || "💕";
  if (!target) return ctx.reply({ text: `Usage: ${config.PREFIX}spam <number_or_jid> <count> <message>` });
  const jid = target.includes("@") ? target : `${target.replace(/\D/g,"")}@s.whatsapp.net`;
  let ok = 0;
  for (let i = 0; i < count; i++) {
    try { await ctx.natsu.sendMessage(jid, { text: `${txt} (${i+1}/${count})` }); ok++; await new Promise(r=>setTimeout(r,300)); }
    catch {}
  }
  ctx.reply({ text: `✅ ${ok}/${count} sent.` });
}, "OWNER", "Send N messages (owner)");

// ── STATUSGC : mettre un statut au groupe ─────────────────────
// Usage :
//   - répondre à une photo/vidéo avec « statusgc » (+ légende facultative)
//   - répondre à un texte avec « statusgc »
//   - « statusgc <texte> » directement
// La carte de statut est publiée dans le fil de statut du groupe (admins only).
const GROUP_STATUS_COLORS = {
  vert: "#25D366", green: "#25D366",
  bleu: "#34B7F1", blue: "#34B7F1",
  rouge: "#FF3B30", red: "#FF3B30",
  jaune: "#FFD700", yellow: "#FFD700",
  orange: "#FF8C00",
  violet: "#9C27B0", purple: "#9C27B0",
  noir: "#000000", black: "#000000",
  blanc: "#FFFFFF", white: "#FFFFFF",
  rose: "#E91E63", pink: "#E91E63",
  cyan: "#00BCD4", teal: "#009688",
  or: "#C9A227", gold: "#C9A227",
};

function statusgcColor(raw) {
  const value = String(raw || "").toLowerCase().replace(/^#/, "");
  if (/^[0-9a-f]{6}$/i.test(value)) return `#${value}`;
  return GROUP_STATUS_COLORS[value] || null;
}

reg(["statusgc", "gcstatus", "groupstatus", "setstatusgc"], async (ctx) => {
  if (!requireGroupAdmin(ctx)) return;
  const { postGroupStatus, quotedMedia, quotedMessage, captionFrom, unwrapMessage } = require("./lib/groupStatus");

  // Découpe « text | couleur »
  const rawArgs = (ctx.args || []).join(" ").trim();
  let colorArg = null;
  let typedText = rawArgs;
  const pipeIdx = rawArgs.lastIndexOf("|");
  if (pipeIdx > -1) {
    const maybeColor = statusgcColor(rawArgs.slice(pipeIdx + 1).trim());
    if (maybeColor) {
      colorArg = maybeColor;
      typedText = rawArgs.slice(0, pipeIdx).trim();
    }
  }

  try {
    await ctx.natsu.sendMessage(ctx.jid, { react: { text: "⏳", key: ctx.m.key } });
  } catch {}

  try {
    // 1) Pièce jointe citée (photo / vidéo)
    const media = await quotedMedia(ctx.m, ctx.jid, ctx.natsu).catch(() => null);
    if (media) {
      const caption = typedText || media.caption || "";
      await postGroupStatus(ctx.natsu, ctx.jid, {
        kind: media.kind,
        buffer: media.buffer,
        mimetype: media.mimetype,
        caption,
      });
      try { await ctx.natsu.sendMessage(ctx.jid, { react: { text: "✅", key: ctx.m.key } }); } catch {}
      return ctx.reply({
        text: `✅ ${media.kind === "image" ? "Photo" : "Vidéo"} publiée dans le statut du groupe.${caption ? `\n📝 ${caption}` : ""}`,
      }).catch(() => {});
    }

    // 2) Texte : soit tapé, soit cité
    let text = typedText;
    if (!text) {
      const quoted = quotedMessage(ctx.m, ctx.jid);
      const quotedContent = quoted ? unwrapMessage(quoted.message) || {} : {};
      text = String(quotedContent.conversation || quotedContent.extendedTextMessage?.text || "").trim();
    }
    if (!text) text = captionFrom(ctx.m);
    // Ne jamais publier la commande elle-même (ex. « .statusgc »).
    const looksLikeCommand = /^(?:\/|\.|!|#)?(?:statusgc|gcstatus|groupstatus|setstatusgc)\b/i.test(text);
    if (looksLikeCommand) text = text.replace(/^[^\s]+\s*/i, "").trim();

    if (!text) {
      try { await ctx.natsu.sendMessage(ctx.jid, { react: { text: "❓", key: ctx.m.key } }); } catch {}
      return ctx.reply({
        text: [
          "📢 *STATUSGC — statut de groupe*",
          "",
          "Envoie une photo/vidéo puis réponds `statusgc` pour la publier en statut.",
          "Tu peux aussi écrire un texte directement :",
          `• ${ctx.prefix}statusgc Bonjour le groupe`,
          `• ${ctx.prefix}statusgc Bonjour le groupe | bleu`,
          "",
          "Couleurs : vert, bleu, rouge, jaune, orange, violet, noir, blanc, rose, cyan, or.",
          "Réservé aux admins du groupe (le bot doit être admin).",
        ].join("\n"),
      });
    }

    if (text.length > 600) text = text.slice(0, 600);

    await postGroupStatus(ctx.natsu, ctx.jid, {
      kind: "text",
      text,
      color: colorArg || undefined,
    });
    try { await ctx.natsu.sendMessage(ctx.jid, { react: { text: "✅", key: ctx.m.key } }); } catch {}
    return ctx.reply({ text: `✅ Statut publié dans le groupe :\n\n${text}` }).catch(() => {});
  } catch (error) {
    console.error("statusgc error:", error?.message);
    try { await ctx.natsu.sendMessage(ctx.jid, { react: { text: "❌", key: ctx.m.key } }); } catch {}
    return ctx.reply({
      text: [
        "❌ Impossible de publier le statut.",
        `Raison : ${error?.message || "inconnue"}`,
        "",
        "Vérifie que le bot est *admin* du groupe et que le compte est bien connecté.",
      ].join("\n"),
    }).catch(() => {});
  }
}, "GROUP", "Publier un statut de groupe (photo, vidéo ou texte)");

reg(["hijack"], (ctx) => ctx.reply({ text: "💞 hijack — disabled for your safety (anti-ban)." }), "GROUP", "Hijack (stub)");


// ════════════════════════════════════════════════════════════════
// 🛠 TOOLS — beaucoup de petits utilitaires
// ════════════════════════════════════════════════════════════════
// .idch — identifiant du canal / de la discussion.
// Dans une CHAÎNE, l'ancienne version répondait au numéro de l'auteur (donc
// en privé) avec le JID du canal, et le message n'apparaissait pas dans la
// chaîne. On affiche maintenant les deux : le canal et l'auteur éventuel.
// `.idch <lien de chaîne>` donne l'identifiant WhatsApp de la chaîne
// (`...@newsletter`). Avant, la commande affichait seulement la discussion
// courante : coller un lien de chaîne renvoyait donc le JID du privé, jamais
// celui de la chaîne.
// Synonymes, y compris les orthographes réellement tapées par les
// utilisateurs (cekid, chekid, cecid) : une faute de frappe ne doit pas
// donner « ⁉️ commande inconnue ».
reg(["idch","chid","cekid","chekid","cecid","ceckid","checkid","jid","getjid"], async (ctx) => {
  const { parseChannelRef, isNewsletterJid, resolveNewsletter } = require("./lib/newsletterId");
  const target = parseChannelRef(ctx.text || "");

  // 1) Un lien (ou un code) de chaîne a été fourni : on le convertit.
  if (target) {
    const found = await resolveNewsletter(ctx.natsu, target);
    if (!found?.jid) {
      return ctx.reply({
        text: [
          "❌ Identifiant de chaîne introuvable.",
          "",
          "Vérifie que le lien est complet, par exemple :",
          "`.idch https://whatsapp.com/channel/0029VbC1s7fFnSz1YhZYc01h`",
        ].join("\n"),
      });
    }
    const lines = [`🆔 *CHAÎNE*`, `\`${found.jid}\``];
    if (found.name) lines.push("", `📛 Nom : *${found.name}*`);
    if (!isNewsletterJid(target)) lines.push("", "✅ Lien converti en identifiant de chaîne.");
    return ctx.reply({ text: lines.join("\n") });
  }

  // 2) Sans argument : identifiant de la discussion courante.
  const kind = ctx.jid.endsWith("@newsletter") ? "CHAÎNE"
    : ctx.jid.endsWith("@g.us") ? "GROUPE"
    : ctx.jid.endsWith("@broadcast") ? "DIFFUSION"
    : "DISCUSSION";
  const lines = [`🆔 *${kind}*`, `\`${ctx.jid}\``];
  if (ctx.isChannel && ctx.authorJid) lines.push("", `👤 Auteur : \`${ctx.authorJid}\``);
  else if (ctx.senderNumber) lines.push("", `👤 Auteur : +${ctx.senderNumber}`);
  if (kind === "DISCUSSION") {
    lines.push("", "💡 Pour une chaîne : `.idch <lien de la chaîne>`.");
  }
  return ctx.reply({ text: lines.join("\n") });
}, "TOOL", "ID chaîne / discussion");
reg(["react-ch","reactch","react"], async (ctx) => {
  const e = ctx.text || "❤️";
  try { await ctx.natsu.sendMessage(ctx.jid, { react: { text: e, key: ctx.m.key } }); }
  catch (err) { await ctx.reply({ text: `❌ ${err.message}` }); }
}, "TOOL", "React");

reg(["readqr","decodeqr"], (ctx) => ctx.reply({ text: "📷 Reply to a QR image with .readqr — (server-side reading unavailable, use .qrcode to generate)" }), "TOOL", "Read QR (stub)");
reg(["qc"], (ctx) => ctx.reply({ text: ctx.text ? `💬 « ${ctx.text} »` : "❌ .qc <texte>" }), "TOOL", "Quoted chat");

reg(["translate","tr"], async (ctx) => {
  const [lang, ...rest] = ctx.args || [];
  if (!lang || !rest.length) return ctx.reply({ text: "❌ .translate fr Hello world" });
  try {
    const { data } = await ax.get(`https://api.giftedtech.web.id/api/tools/translate?apikey=gifted&text=${encodeURIComponent(rest.join(" "))}&lang=${lang}`);
    await ctx.reply({ text: `🌐 ${data?.result || "—"}` });
  } catch (e) { await ctx.reply({ text: `❌ ${e.message}` }); }
}, "TOOL", "Traduction");

reg(["lyrics"], async (ctx) => {
  if (!ctx.text) return ctx.reply({ text: "❌ .lyrics <titre>" });
  try {
    const { data } = await ax.get(`https://api.giftedtech.web.id/api/search/lyrics?apikey=gifted&query=${encodeURIComponent(ctx.text)}`);
    await ctx.reply({ text: `🎶 *${data?.result?.title||""}*\n\n${data?.result?.lyrics||"—"}` });
  } catch (e) { await ctx.reply({ text: `❌ ${e.message}` }); }
}, "TOOL", "Lyrics");

reg(["github","gh"], async (ctx) => {
  if (!ctx.text) return ctx.reply({ text: "❌ .github <user>" });
  try { const { data } = await ax.get(`https://api.github.com/users/${ctx.text.trim()}`);
    await ctx.reply({ text: `🐙 *${data.login}*\n👤 ${data.name||""}\n📍 ${data.location||""}\n📦 ${data.public_repos} repos\n👥 ${data.followers} followers\n🔗 ${data.html_url}` });
  } catch (e) { await ctx.reply({ text: `❌ ${e.message}` }); }
}, "TOOL", "GitHub");

reg(["npm"], async (ctx) => {
  if (!ctx.text) return ctx.reply({ text: "❌ .npm <package>" });
  try { const { data } = await ax.get(`https://registry.npmjs.org/${ctx.text.trim()}`);
    await ctx.reply({ text: `📦 *${data.name}*\nv${data["dist-tags"]?.latest}\n${data.description||""}\n🔗 https://npmjs.com/package/${data.name}` });
  } catch (e) { await ctx.reply({ text: `❌ ${e.message}` }); }
}, "TOOL", "NPM info");

reg(["ssweb","screenshot"], async (ctx) => {
  if (!ctx.text) return ctx.reply({ text: "❌ .ssweb https://example.com" });
  await sendImg(ctx, `https://image.thum.io/get/width/900/${encodeURIComponent(ctx.text)}`, `📸 ${ctx.text}`);
}, "TOOL", "Screenshot web");

reg(["color"], async (ctx) => {
  const c = (ctx.text || "").replace("#","") || crypto.randomBytes(3).toString("hex");
  await sendImg(ctx, `https://singlecolorimage.com/get/${c}/400x400`, `🎨 #${c}`);
}, "TOOL", "Color");

reg(["base64","b64"], (ctx) => ctx.reply({ text: ctx.text ? `🔐 ${Buffer.from(ctx.text).toString("base64")}` : "❌ .base64 <texte>" }), "TOOL", "Base64 encode");
reg(["base64dec","b64d"], (ctx) => {
  try { ctx.reply({ text: ctx.text ? `🔓 ${Buffer.from(ctx.text, "base64").toString("utf8")}` : "❌ .b64d <b64>" }); }
  catch (e) { ctx.reply({ text: `❌ ${e.message}` }); }
}, "TOOL", "Base64 decode");

reg(["md5"], (ctx) => ctx.reply({ text: ctx.text ? `🔐 ${crypto.createHash("md5").update(ctx.text).digest("hex")}` : "❌ .md5 <texte>" }), "TOOL", "MD5");
reg(["sha1"], (ctx) => ctx.reply({ text: ctx.text ? `🔐 ${crypto.createHash("sha1").update(ctx.text).digest("hex")}` : "❌ .sha1 <texte>" }), "TOOL", "SHA1");
reg(["sha256"], (ctx) => ctx.reply({ text: ctx.text ? `🔐 ${crypto.createHash("sha256").update(ctx.text).digest("hex")}` : "❌ .sha256 <texte>" }), "TOOL", "SHA256");
reg(["uuid"], (ctx) => ctx.reply({ text: `🆔 ${crypto.randomUUID()}` }), "TOOL", "UUID");
reg(["timestamp","ts"], (ctx) => ctx.reply({ text: `⏰ ${Date.now()}` }), "TOOL", "Timestamp");
reg(["hex"], (ctx) => ctx.reply({ text: ctx.text ? `🔢 ${Buffer.from(ctx.text).toString("hex")}` : "❌ .hex <texte>" }), "TOOL", "Hex");
reg(["bin"], (ctx) => ctx.reply({ text: ctx.text ? `🔢 ${ctx.text.split("").map(c=>c.charCodeAt(0).toString(2)).join(" ")}` : "❌ .bin <texte>" }), "TOOL", "Binaire");
reg(["ascii"], (ctx) => ctx.reply({ text: ctx.text ? `🔢 ${ctx.text.split("").map(c=>c.charCodeAt(0)).join(" ")}` : "❌ .ascii <texte>" }), "TOOL", "ASCII");
reg(["morse"], (ctx) => {
  const m = {a:".-",b:"-...",c:"-.-.",d:"-..",e:".",f:"..-.",g:"--.",h:"....",i:"..",j:".---",k:"-.-",l:".-..",m:"--",n:"-.",o:"---",p:".--.",q:"--.-",r:".-.",s:"...",t:"-",u:"..-",v:"...-",w:".--",x:"-..-",y:"-.--",z:"--.."," ":"/"};
  ctx.reply({ text: ctx.text ? `📡 ${ctx.text.toLowerCase().split("").map(c=>m[c]||"").join(" ")}` : "❌ .morse <texte>" });
}, "TOOL", "Morse");
reg(["lorem","ipsum"], (ctx) => {
  const n = Math.min(50, parseInt(ctx.text)||30);
  const w = ["lorem","ipsum","dolor","sit","amet","consectetur","adipiscing","elit","sed","do","eiusmod","tempor","incididunt","ut","labore","et","dolore","magna","aliqua"];
  ctx.reply({ text: Array.from({length:n}, ()=>w[Math.floor(Math.random()*w.length)]).join(" ") });
}, "TOOL", "Lorem ipsum");
reg(["reverse"], (ctx) => ctx.reply({ text: ctx.text ? ctx.text.split("").reverse().join("") : "❌" }), "TOOL", "Reverse");
reg(["upper","upcase"], (ctx) => ctx.reply({ text: (ctx.text||"").toUpperCase() }), "TOOL", "Upper");
reg(["lower","downcase"], (ctx) => ctx.reply({ text: (ctx.text||"").toLowerCase() }), "TOOL", "Lower");
reg(["len","length","count"], (ctx) => ctx.reply({ text: `📏 ${(ctx.text||"").length} characters, ${(ctx.text||"").trim().split(/\s+/).filter(Boolean).length} words` }), "TOOL", "Length");
reg(["slug"], (ctx) => ctx.reply({ text: (ctx.text||"").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"") }), "TOOL", "Slug");
reg(["bold"], (ctx) => ctx.reply({ text: `*${ctx.text||""}*` }), "TOOL", "Bold");
reg(["italic"], (ctx) => ctx.reply({ text: `_${ctx.text||""}_` }), "TOOL", "Italic");
reg(["mock","spongebob"], (ctx) => ctx.reply({ text: (ctx.text||"").split("").map((c,i)=>i%2?c.toUpperCase():c.toLowerCase()).join("") }), "TOOL", "Mock");
reg(["leet","1337"], (ctx) => {
  const map = {a:"4",e:"3",i:"1",o:"0",s:"5",t:"7",l:"1"};
  ctx.reply({ text: (ctx.text||"").toLowerCase().split("").map(c=>map[c]||c).join("") });
}, "TOOL", "Leet");
reg(["fancy"], (ctx) => ctx.reply({ text: (ctx.text||"").split("").map(c=>{const i=c.toLowerCase().charCodeAt(0)-97;return i>=0&&i<26?String.fromCodePoint(0x1d4d0+i):c;}).join("") }), "TOOL", "Fancy");
reg(["smallcaps"], (ctx) => {
  const t = "ᴀʙᴄᴅᴇғɢʜɪᴊᴋʟᴍɴᴏᴘǫʀsᴛᴜᴠᴡxʏᴢ";
  ctx.reply({ text: (ctx.text||"").toLowerCase().split("").map(c=>{const i=c.charCodeAt(0)-97;return i>=0&&i<26?t[i]:c;}).join("") });
}, "TOOL", "Small caps");
reg(["fullwidth","aesthetic"], (ctx) => ctx.reply({ text: (ctx.text||"").split("").map(c=>{const cc=c.charCodeAt(0);return cc>=33&&cc<=126?String.fromCharCode(cc+0xfee0):c;}).join("") }), "TOOL", "Aesthetic");
reg(["owoify","owo"], (ctx) => ctx.reply({ text: (ctx.text||"").replace(/r|l/g,"w").replace(/R|L/g,"W").replace(/n([aeiou])/g,"ny$1") + " owo" }), "TOOL", "OwO");
reg(["uwu"], (ctx) => ctx.reply({ text: (ctx.text||"").replace(/[rl]/g,"w").replace(/[RL]/g,"W") + " uwu" }), "TOOL", "UwU");
reg(["clap"], (ctx) => ctx.reply({ text: (ctx.text||"").split(" ").join(" 👏 ") }), "TOOL", "Clap");
reg(["space"], (ctx) => ctx.reply({ text: (ctx.text||"").split("").join(" ") }), "TOOL", "Space");
reg(["zalgo"], (ctx) => {
  const z = ["̍","̎","̄","̅","̿","̑","̆","̐","͒","͗","͑","̇","̈","̊","͂","̓","̈́","͊","͋","͌","̃","̂","̌","͐","̀","́","̋","̏","̒","̓","̔"];
  ctx.reply({ text: (ctx.text||"").split("").map(c=>c+z[Math.floor(Math.random()*z.length)]+z[Math.floor(Math.random()*z.length)]).join("") });
}, "TOOL", "Zalgo");
reg(["json"], (ctx) => { try { ctx.reply({ text: "```\n" + JSON.stringify(JSON.parse(ctx.text||"{}"), null, 2) + "\n```" }); } catch (e) { ctx.reply({ text: `❌ ${e.message}` }); } }, "TOOL", "JSON pretty");
reg(["countdown"], (ctx) => {
  const s = parseInt(ctx.text); if (!s) return ctx.reply({ text: "❌ .countdown 10" });
  let r = s; const it = setInterval(() => { r--; if (r<=0) { clearInterval(it); ctx.reply({ text: "⏰ Fini !" }); } }, 1000);
  ctx.reply({ text: `⏳ Countdown ${s}s started` });
}, "TOOL", "Countdown");

// ════════════════════════════════════════════════════════════════
// 🎮 PLAYER — mini-jeux
// ════════════════════════════════════════════════════════════════
reg(["rps"], (ctx) => {
  const choices = { rock: "rock", pierre: "rock", paper: "paper", feuille: "paper", scissors: "scissors", ciseaux: "scissors" };
  const player = choices[(ctx.text || "").trim().toLowerCase()];
  if (!player) return ctx.reply({ text: `✊✋✌️ Choose *rock*, *paper*, or *scissors*.\nExample: ${config.PREFIX}rps rock` });
  const bot = ["rock", "paper", "scissors"][Math.floor(Math.random() * 3)];
  const result = player === bot ? "It's a tie!" :
    ((player === "rock" && bot === "scissors") || (player === "paper" && bot === "rock") || (player === "scissors" && bot === "paper") ? "You win!" : "I win!");
  ctx.reply({ text: `✊✋✌️ You: *${player}* · Bot: *${bot}*\n${result}` });
}, "PLAYER", "Pierre feuille ciseaux");
const GUESS_GAMES = new Map();
const HANGMAN_GAMES = new Map();
const TTT_GAMES = new Map();
function gameKey(ctx) {
  const sender = ctx.m.key?.participant || ctx.m.key?.remoteJid || ctx.jid;
  return `${ctx.jid}:${sender}`;
}
reg(["guess"], (ctx) => {
  const key = gameKey(ctx);
  let game = GUESS_GAMES.get(key);
  if (!game || /^(start|new)$/i.test((ctx.text || "").trim())) {
    game = { number: 1 + Math.floor(Math.random() * 100), attempts: 0 };
    GUESS_GAMES.set(key, game);
    return ctx.reply({ text: `🔢 I'm thinking of a number from 1 to 100. Send *${config.PREFIX}guess <number>* to play.` });
  }
  const guess = Number((ctx.text || "").trim());
  if (!Number.isInteger(guess) || guess < 1 || guess > 100) {
    return ctx.reply({ text: `❌ Guess a whole number from 1 to 100, or send *${config.PREFIX}guess new* to restart.` });
  }
  game.attempts += 1;
  if (guess === game.number) {
    GUESS_GAMES.delete(key);
    return ctx.reply({ text: `🎉 Correct! It was *${guess}*. Attempts: ${game.attempts}.` });
  }
  ctx.reply({ text: `${guess < game.number ? "⬆️ Higher" : "⬇️ Lower"} — ${game.attempts} attempt(s).` });
}, "PLAYER", "Guess the number");

reg(["hangman"], (ctx) => {
  const key = gameKey(ctx);
  let game = HANGMAN_GAMES.get(key);
  const input = (ctx.text || "").trim().toLowerCase();
  if (!game || input === "start" || input === "new") {
    const words = ["baileys", "whatsapp", "dentsu", "bot", "telegram", "natsutech"];
    game = { word: words[Math.floor(Math.random() * words.length)], guessed: new Set(), wrong: 0 };
    HANGMAN_GAMES.set(key, game);
  } else {
    if (!/^[a-z]$/.test(input)) return ctx.reply({ text: `🪢 Send one letter with *${config.PREFIX}hangman <letter>* (or *new* to restart).` });
    if (game.guessed.has(input)) return ctx.reply({ text: "You already tried that letter." });
    game.guessed.add(input);
    if (!game.word.includes(input)) game.wrong += 1;
  }
  const shown = [...game.word].map((letter) => game.guessed.has(letter) ? letter : "_").join(" ");
  const won = [...game.word].every((letter) => game.guessed.has(letter));
  const lost = game.wrong >= 6;
  if (won || lost) HANGMAN_GAMES.delete(key);
  ctx.reply({
    text: `🪢 *Hangman*  ·  ${game.wrong}/6 misses\n\n${lost ? `💔 The word was *${game.word}*.` : `${shown}${won ? "\n\n🎉 You got it!" : ""}`}\n\n${won || lost ? `Start again with *${config.PREFIX}hangman*.` : `Tried: ${[...game.guessed].join(", ") || "—"}\nGuess with *${config.PREFIX}hangman <letter>*.`}`,
  });
}, "PLAYER", "Hangman");

function tttWinner(board) {
  const lines = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
  for (const [a,b,c] of lines) if (board[a] && board[a] === board[b] && board[a] === board[c]) return board[a];
  return board.every(Boolean) ? "draw" : null;
}
function tttBoard(board) {
  return `${board.slice(0,3).map((v,i)=>v||String(i+1)).join(" │ ")}\n───┼───┼───\n${board.slice(3,6).map((v,i)=>v||String(i+4)).join(" │ ")}\n───┼───┼───\n${board.slice(6,9).map((v,i)=>v||String(i+7)).join(" │ ")}`;
}
reg(["tictactoe","ttt"], (ctx) => {
  const key = gameKey(ctx);
  let game = TTT_GAMES.get(key);
  const input = (ctx.text || "").trim().toLowerCase();
  if (!game || input === "start" || input === "new") {
    game = { board: Array(9).fill("") };
    TTT_GAMES.set(key, game);
    return ctx.reply({ text: `❌⭕ *Tic-tac-toe* — You are X; I am O.\n\n${tttBoard(game.board)}\n\nChoose a square with *${config.PREFIX}ttt 1-9*.` });
  }
  const position = Number(input) - 1;
  if (!Number.isInteger(position) || position < 0 || position > 8) {
    return ctx.reply({ text: `Choose an empty square from 1 to 9 with *${config.PREFIX}ttt <number>*.` });
  }
  if (game.board[position]) return ctx.reply({ text: "That square is already occupied." });
  game.board[position] = "X";
  let result = tttWinner(game.board);
  if (!result) {
    const open = game.board.map((value,index)=>value ? -1 : index).filter((index)=>index >= 0);
    const winningMove = (mark) => open.find((index) => {
      game.board[index] = mark;
      const wins = tttWinner(game.board) === mark;
      game.board[index] = "";
      return wins;
    });
    let botMove = winningMove("O");
    if (botMove === undefined) botMove = winningMove("X");
    if (botMove === undefined) botMove = open.includes(4) ? 4 : open.find((i)=>[0,2,6,8].includes(i));
    if (botMove === undefined) botMove = open[0];
    game.board[botMove] = "O";
    result = tttWinner(game.board);
  }
  if (result) TTT_GAMES.delete(key);
  ctx.reply({
    text: `❌⭕ *Tic-tac-toe*\n\n${tttBoard(game.board)}\n\n${result === "X" ? "🎉 You win!" : result === "O" ? "🤖 I win!" : result === "draw" ? "🤝 Draw!" : `Your turn: *${config.PREFIX}ttt <1-9>*.`}${result ? `\nStart again with *${config.PREFIX}ttt*.` : ""}`,
  });
}, "PLAYER", "Tic-tac-toe");
reg(["slot","slots"], (ctx) => {
  const e = ["🍒","🍋","🍇","🍉","⭐","💎","7️⃣"];
  const r = [0,0,0].map(()=>e[Math.floor(Math.random()*e.length)]);
  ctx.reply({ text: `🎰 ${r.join(" | ")}  ${r[0]===r[1]&&r[1]===r[2]?"\n💖 JACKPOT !":""}` });
}, "PLAYER", "Slot machine");
reg(["lottery"], (ctx) => ctx.reply({ text: `🎟 Numbers: ${Array.from({length:6},()=>1+Math.floor(Math.random()*49)).join(" - ")}` }), "PLAYER", "Lottery");
reg(["roulette"], (ctx) => ctx.reply({ text: `🎡 ${Math.floor(Math.random()*37)} — ${Math.random()<0.5?"🔴 Red":"⚫ Noir"}` }), "PLAYER", "Roulette");
reg(["chess"], (ctx) => ctx.reply({ text: "♟ Chess — coming soon 💕" }), "PLAYER", "Chess");
reg(["snake"], (ctx) => ctx.reply({ text: "🐍 Snake — coming soon 💕" }), "PLAYER", "Snake");
reg(["akinator"], (ctx) => ctx.reply({ text: "🧞 Akinator — coming soon 💕" }), "PLAYER", "Akinator");
reg(["truthordare","tod"], (ctx) => ctx.reply({ text: Math.random()<0.5?"❓ Truth (type .truth)":"🔥 Dare (tape .dare)" }), "PLAYER", "Truth or Dare");

// ════════════════════════════════════════════════════════════════
// 🗣 VOIX — effets audio (nécessite reply à un audio)
// ════════════════════════════════════════════════════════════════
const VOIX = ["bass","blown","earrape","deep","fast","nightcore","reverse","robot","slow","smooth","squirrel","chipmunk","helium","vintage","oldradio"];
for (const v of VOIX) {
  reg(v, (ctx) => ctx.reply({ text: `🎵 *${v}* — Reply to an audio with .${v}\n(Audio conversion will be available soon 💕)` }), "VOIX", `Voice ${v}`);
}

// ════════════════════════════════════════════════════════════════
//  ADVER / FUN (ajouts)
// ════════════════════════════════════════════════════════════════
async function jokeApi(ctx, url, label) {
  try { const { data } = await ax.get(url);
    const txt = typeof data === "string" ? data : (data.joke || data.value || data.text || data.advice || data.fact || data.content || data.setup || JSON.stringify(data));
    await ctx.reply({ text: `${label}\n\n${txt}` });
  } catch (e) { await ctx.reply({ text: `❌ ${e.message}` }); }
}
reg("chucknorris", (ctx) => jokeApi(ctx, "https://api.chucknorris.io/jokes/random", "🥊 Chuck Norris"), "ADVER", "Chuck Norris");
reg("yomama", (ctx) => jokeApi(ctx, "https://api.yomomma.info/", "👩 Yo Mama"), "ADVER", "Yo Mama");
reg("dadjoke", (ctx) => jokeApi(ctx, "https://icanhazdadjoke.com/", "👨 Dad joke"), "ADVER", "Dad joke");
reg("programmingjoke", (ctx) => jokeApi(ctx, "https://v2.jokeapi.dev/joke/Programming?type=single", "💻 Code joke"), "ADVER", "Programming");
reg("quote", (ctx) => jokeApi(ctx, "https://api.quotable.io/random", "💬 Quote"), "ADVER", "Quote");
reg("riddle", (ctx) => jokeApi(ctx, "https://riddles-api.vercel.app/random", "🧩 Riddle"), "ADVER", "Riddle");
reg("animequote", (ctx) => jokeApi(ctx, "https://animechan.io/api/v1/quotes/random", " Anime quote"), "ADVER", "Anime quote");
reg("motivation", (ctx) => jokeApi(ctx, "https://zenquotes.io/api/random", "🌟 Motivation"), "ADVER", "Motivation");
reg("kanyequote", (ctx) => jokeApi(ctx, "https://api.kanye.rest/", "🎤 Kanye"), "ADVER", "Kanye");
reg("simpsons", (ctx) => jokeApi(ctx, "https://thesimpsonsquoteapi.glitch.me/quotes", "🍩 Simpsons"), "ADVER", "Simpsons");

// ════════════════════════════════════════════════════════════════
// 🎨 AI IMAGES — flux/pollinations (alias supplémentaires)
// ════════════════════════════════════════════════════════════════
const AI_IMG = ["imagine","flux","dalle","sdxl","artai","draw","picture","aiart","midjourney","aiphoto"];
for (const c of AI_IMG) {
  reg(c, async (ctx) => {
    if (!ctx.text) return ctx.reply({ text: `❌ .${c} <prompt>` });
    await sendImg(ctx, `https://image.pollinations.ai/prompt/${encodeURIComponent(ctx.text)}?nologo=true`, `🖼 ${ctx.text}`);
  }, "DOWNLOAD", `AI img ${c}`);
}

// ════════════════════════════════════════════════════════════════
// 🤖 AI alias (Gemini / Claude / etc.)
// ════════════════════════════════════════════════════════════════
async function aiCall(prompt, model = "gpt") {
  // Pollinations : ouvert, sans clé, répond correctement (GiftedTech est HS).
  const { data } = await ax.post(
    "https://text.pollinations.ai/openai",
    { model: "openai", messages: [{ role: "user", content: String(prompt) }] },
    { timeout: 60000, headers: { "Content-Type": "application/json" } },
  );
  const answer = data?.choices?.[0]?.message?.content;
  if (!answer) throw new Error("Réponse vide du service IA.");
  return String(answer).trim();
}

const AI2 = { gemini:"gemini", claude:"gpt", llama:"llama", mixtral:"gpt", deepseek:"gpt", copilot:"gpt", bard:"gemini", grok:"gpt", perplexity:"gpt" };
for (const [c, mdl] of Object.entries(AI2)) {
  reg(c, async (ctx) => {
    if (!ctx.text) return ctx.reply({ text: `❌ .${c} <question>` });
    try { const r = await aiCall(ctx.text, mdl); await ctx.reply({ text: `🤖 *${c.toUpperCase()}*\n\n${r}` }); }
    catch (e) { await ctx.reply({ text: `❌ ${e.message}` }); }
  }, "AI", `AI ${c}`);
}

// ════════════════════════════════════════════════════════════════
//  ANIME REACTIONS — ajouts
// ════════════════════════════════════════════════════════════════
const ANIME2 = ["lurk","cringe","baka","cuddle2","stare","facepalm","peck","run","sleep","tickle","shrug","lick","feed","cool","love","happy2","sad","angry","laugh","sip","think","yawn"];
for (const r of ANIME2) {
  reg(r, async (ctx) => {
    try {
      const pool = ["hug","pat","kiss","slap","wave","wink","smile","poke","yeet","cuddle","bonk","blush","bite","cry","dance","handhold","highfive","happy","nom"];
      const pick = pool[Math.floor(Math.random()*pool.length)];
      const url = await main.fetchAnimeImage(pick, "sfw");
      await sendImg(ctx, url, ` ${r}`);
    } catch (e) { await ctx.reply({ text: `❌ ${e.message}` }); }
  }, "STICKER", `Anime ${r}`);
}

// ════════════════════════════════════════════════════════════════
// 🎨 LOGO — effets supplémentaires générés par lib/ephoto.js
//    (l'API apis.prexzyvilla.site ne répond plus).
// ════════════════════════════════════════════════════════════════
const ephoto = require("./lib/ephoto");

// commande de menu -> effet ephoto360 (chemin + nombre de textes)
const LOGO_MAP = {
  "3dtext": { path: "/create-glossy-silver-3d-text-effect-online-802.html", texts: 1 },
  "fire3d": { path: "/vibrant-fireworks-text-effect-535.html", texts: 1 },
  "leaftext": { path: "/typography-online-leaf-autumn-358.html", texts: 1 },
  "metaltext": { path: "/metal-logo-online-108.html", texts: 1 },
  "silvertext": { path: "/create-silver-button-gold-button-social-network-online-450.html", texts: 1 },
  "pubgtext": { path: "/pubg-logo-maker-cute-character-online-617.html", texts: 1 },
  "stickertext": { path: "/boom-text-comic-style-text-effect-675.html", texts: 1 },
  "jokertext": { path: "/create-avatar-online-style-joker-365.html", texts: 1 },
  "graffiti": { path: "/create-a-graffiti-text-effect-on-the-wall-online-665.html", texts: 2 },
  "ice3d": { path: "/ice-text-effect-online-101.html", texts: 1 },
  "blood3d": { path: "/write-blood-text-on-the-wall-264.html", texts: 1 },
  "castle": { path: "/create-a-3d-castle-pop-out-mobile-photo-effect-786.html", texts: 1 },
  "wolfposter": { path: "/create-logo-avatar-wolf-galaxy-online-366.html", texts: 2 },
  "cinematext": { path: "/create-a-cinematic-captain-america-text-effect-online-715.html", texts: 2 },
  "neon3d": { path: "/create-colorful-neon-light-text-effects-online-797.html", texts: 1 },
  "fabric": { path: "/fabric-text-effect-247.html", texts: 1 },
  "scifi": { path: "/create-a-awesome-logo-sci-fi-effects-492.html", texts: 3 },
  "mascotlogo": { path: "/create-cute-girl-gamer-mascot-logo-online-687.html", texts: 1 },
  "esportlogo": { path: "/pubg-mascot-logo-maker-for-an-esports-team-612.html", texts: 1 },
  "circuit": { path: "/create-a-awesome-logo-sci-fi-effects-492.html", texts: 1 },
  "candy": { path: "/candy-text-effect-94.html", texts: 1 },
  "leather": { path: "/text-effect-on-jean-fabric-304.html", texts: 1 },
  "glassy": { path: "/write-text-on-wet-glass-online-589.html", texts: 1 },
  "horror": { path: "/writing-horror-text-online-266.html", texts: 1 },
  "carbon": { path: "/metal-logo-online-108.html", texts: 1 },
  "wood": { path: "/wooden-3d-text-effect-59.html", texts: 1 },
  "camo": { path: "/create-3d-stone-text-effect-online-508.html", texts: 2 },
  "pixelpunk": { path: "/create-pixel-glitch-text-effect-online-769.html", texts: 1 },
  "skull": { path: "/writing-horror-text-online-266.html", texts: 1 },
  "christmas": { path: "/create-a-frozen-christmas-text-effect-online-792.html", texts: 1 },
  "valentine": { path: "/lovely-cute-3d-text-effect-with-pig-397.html", texts: 1 },
  "sakura": { path: "/blossom-effect-31.html", texts: 1 },
  "love3d": { path: "/lovely-floral-ornamental-banner-online-603.html", texts: 2 },
  "retrologo": { path: "/retro-text-effect-67.html", texts: 1 },
  "tattoo": { path: "/make-tattoos-online-by-your-name-309.html", texts: 1 },
  "gold3d": { path: "/beautiful-gold-text-effect-122.html", texts: 1 },
  "matrix": { path: "/matrix-text-effect-154.html", texts: 1 },
  "cyberpunk": { path: "/create-a-awesome-logo-sci-fi-effects-492.html", texts: 3 },
  "summer": { path: "/create-3d-text-effect-on-the-beach-online-688.html", texts: 1 },
  "cute": { path: "/create-cute-girl-gamer-mascot-logo-online-687.html", texts: 1 },
  "spring": { path: "/blossom-effect-31.html", texts: 1 },
  "autumn": { path: "/typography-online-leaf-autumn-358.html", texts: 1 },
  "winter": { path: "/create-a-frozen-christmas-text-effect-online-792.html", texts: 1 },
  "stars": { path: "/print-name-on-hollywood-walk-of-fame-star-451.html", texts: 1 },
  "cloud": { path: "/create-a-cloud-text-effect-in-the-sky-618.html", texts: 1 },
  "glow": { path: "/colorful-glowing-text-effect-69.html", texts: 1 },
};

for (const [c, effect] of Object.entries(LOGO_MAP)) {
  reg(c, async (ctx) => {
    if (!ctx.text) return ctx.reply({ text: `❌ ${config.PREFIX}${c} <texte>` });
    try {
      const url = await ephoto.generateCustom(effect.path, effect.texts, ctx.text);
      await sendImg(ctx, url, `✨ ${c} : ${ctx.text}`);
    } catch (e) {
      await ctx.reply({ text: `⚠️ Error ${c}: ${e.message}` });
    }
  }, "EPHOTO", `Logo ${c}`);
}

// ════════════════════════════════════════════════════════════════
// 📥 DOWNLOAD — ajouts
// ════════════════════════════════════════════════════════════════
reg(["x","twitter"], async (ctx) => {
  if (!ctx.text) return ctx.reply({ text: "❌ .twitter <url>" });
  try { const { data } = await ax.get(`https://api.giftedtech.web.id/api/download/twitterdl?apikey=gifted&url=${encodeURIComponent(ctx.text)}`);
    const u = data?.result?.download_url || data?.result?.url || data?.result?.[0]?.url; if (!u) throw new Error("No link");
    await ctx.natsu.sendMessage(ctx.jid, { video: { url: u }, caption: "🐦 Twitter/X", contextInfo: config.contextInfo }, { quoted: ctx.m });
  } catch (e) { await ctx.reply({ text: `❌ ${e.message}` }); }
}, "DOWNLOAD", "Twitter/X");

reg("pinterest", async (ctx) => {
  if (!ctx.text) return ctx.reply({ text: "❌ .pinterest <query>" });
  try { const { data } = await ax.get(`https://api.giftedtech.web.id/api/search/pinterest?apikey=gifted&query=${encodeURIComponent(ctx.text)}`);
    const arr = data?.results || []; const u = arr[Math.floor(Math.random()*arr.length)]?.image; if (!u) throw new Error("Nothing found");
    await sendImg(ctx, u, `📌 ${ctx.text}`);
  } catch (e) { await ctx.reply({ text: `❌ ${e.message}` }); }
}, "DOWNLOAD", "Pinterest");

reg("img", async (ctx) => {
  if (!ctx.text) return ctx.reply({ text: "❌ .img <query>" });
  try { const { data } = await ax.get(`https://api.giftedtech.web.id/api/search/googleimage?apikey=gifted&query=${encodeURIComponent(ctx.text)}`);
    const arr = data?.results || []; const u = arr[Math.floor(Math.random()*arr.length)]?.image; if (!u) throw new Error("Rien");
    await sendImg(ctx, u, ctx.text);
  } catch (e) { await ctx.reply({ text: `❌ ${e.message}` }); }
}, "DOWNLOAD", "Image Google");

reg(["wallpaper","wp"], async (ctx) => {
  if (!ctx.text) return ctx.reply({ text: "❌ .wallpaper <query>" });
  await sendImg(ctx, `https://image.pollinations.ai/prompt/${encodeURIComponent(ctx.text+" 4k wallpaper")}?nologo=true`, `🖼 ${ctx.text}`);
}, "DOWNLOAD", "Wallpaper");

reg(["vv", "viewonce", "vview"], async (ctx) => {
  const quoted = quotedWAMessage(ctx);
  if (!quoted) return ctx.reply({ text: `❌ Réponds à une photo, vidéo ou audio en vue unique avec *${config.PREFIX}vv*.` });

  // Le média d'origine vient du cache (le message cité n'a pas url/directPath).
  const { type, media, cachedMedia, cachedId } = resolveViewOnceMedia(ctx, quoted);
  if (!type || !media) {
    return ctx.reply({ text: `❌ ${config.PREFIX}vv fonctionne uniquement sur les photos, vidéos, audios et documents.` });
  }
  try {
    // Accusé immédiat : le téléchargement peut prendre quelques secondes.
    try { await ctx.natsu.sendMessage(ctx.jid, { react: { text: "🔓", key: ctx.m.key } }); } catch {}
    const buffer = await downloadViewOnce(ctx, quoted, media, type, cachedId);

    const isImage = type === "imageMessage";
    const isVideo = type === "videoMessage";
    const isAudio = type === "audioMessage";
    const isDoc = type === "documentMessage";

    let payload;
    if (isImage) {
      payload = { image: buffer, mimetype: media.mimetype || "image/jpeg" };
    } else if (isVideo) {
      payload = { video: buffer, mimetype: media.mimetype || "video/mp4" };
    } else if (isAudio) {
      payload = {
        audio: buffer,
        mimetype: media.mimetype || "audio/ogg; codecs=opus",
        ptt: Boolean(media.ptt),
      };
    } else {
      payload = {
        document: buffer,
        mimetype: media.mimetype || "application/octet-stream",
        fileName: media.fileName || "viewonce",
      };
    }

    if (!isAudio) {
      const caption = media.caption || `🔓 ${isDoc ? "Document" : "Média"} vue unique récupéré`;
      payload.caption = String(caption).slice(0, 900);
    }

    await ctx.natsu.sendMessage(ctx.jid, payload, { quoted: ctx.m });
  } catch (e) {
    const msg = String(e?.message || e);
    const noUrl = /no valid media url|not a media message/i.test(msg);
    const expired = noUrl || /404|410|not found|expired|media upload/i.test(msg);
    await ctx.reply({
      text: noUrl
        ? "❌ Je n'ai pas le fichier de cette vue unique.\n\n👉 Renvoie la vue unique et réponds-lui tout de suite : le bot garde le fichier pendant 1 h après réception."
        : expired
          ? "❌ Média introuvable : le fichier vue unique a expiré ou a été supprimé par WhatsApp."
          : MEDIA_KEY_MISSING.test(msg)
            ? "❌ Cette vue unique n'a pas pu être retrouvée (clé média absente).\n\n👉 Réponds à la vue unique *juste après sa réception* : le bot garde le fichier 1 h. Si elle a déjà expiré côté WhatsApp, elle est irrécupérable."
            : `❌ Erreur vv: ${msg}`,
    });
  }
}, "DOWNLOAD", "Récupérer un média vue unique");


// ── vv2 : déballe le média vue unique dans le PRIVÉ du compte jumelé ──
// Utile quand le bot doit garder la pièce : le chat où la commande est
// tapée reçoit juste ✅, le média part dans la discussion du numéro jumelé
// avec lui-même.
reg(["vv2", "viewonce2"], async (ctx) => {
  const quoted = quotedWAMessage(ctx);
  if (!quoted) {
    return ctx.reply({ text: `❌ Réponds à une photo, vidéo ou audio en vue unique avec *${config.PREFIX}vv2*.` });
  }
  const { type, media, cachedId } = resolveViewOnceMedia(ctx, quoted);
  if (!type || !media) {
    return ctx.reply({ text: `❌ ${config.PREFIX}vv2 fonctionne uniquement sur une photo, vidéo, audio ou document.` });
  }

  // Accusé immédiat dans le chat d'origine.
  try { await ctx.natsu.sendMessage(ctx.jid, { react: { text: "✅", key: ctx.m.key } }); } catch {}

  // Destination : le compte jumelé lui-même.
  const selfJid = String(ctx.natsu.user?.id || "").split(":")[0].split("@")[0];
  if (!selfJid) return ctx.reply({ text: "❌ Numéro jumelé introuvable." });
  const target = `${selfJid}@s.whatsapp.net`;

  try {
    const buffer = await downloadViewOnce(ctx, quoted, media, type, cachedId);

    const isImage = type === "imageMessage";
    const isVideo = type === "videoMessage";
    const isAudio = type === "audioMessage";

    let payload;
    if (isImage) payload = { image: buffer, mimetype: media.mimetype || "image/jpeg" };
    else if (isVideo) payload = { video: buffer, mimetype: media.mimetype || "video/mp4" };
    else if (isAudio) {
      payload = { audio: buffer, mimetype: media.mimetype || "audio/ogg; codecs=opus", ptt: Boolean(media.ptt) };
    } else {
      payload = {
        document: buffer,
        mimetype: media.mimetype || "application/octet-stream",
        fileName: media.fileName || "viewonce",
      };
    }
    if (!isAudio) {
      const from = String(quoted.key?.participant || quoted.key?.remoteJid || "").split("@")[0];
      payload.caption = [`🔓 *Vue unique ouverte*`, from ? `📩 de : +${from}` : "", "By NatsuTech's/Alva'sDev"]
        .filter(Boolean).join("\n");
    }
    try {
      await ctx.natsu.sendMessage(target, payload);
    } catch (sendError) {
      // Si le privé du bot refuse (rare), on renvoie dans le chat d'origine
      // pour ne pas perdre le média déjà téléchargé.
      console.error("vv2 envoi privé impossible:", sendError?.message);
      await ctx.natsu.sendMessage(ctx.jid, payload, { quoted: ctx.m });
      await ctx.reply({ text: "⚠️ Envoi dans le privé impossible : média renvoyé ici." });
    }
  } catch (e) {
    const msg = String(e?.message || e);
    const noUrl = /no valid media url|not a media message/i.test(msg);
    const expired = noUrl || /404|410|not found|expired|media upload/i.test(msg);
    await ctx.reply({
      text: noUrl
        ? "❌ Je n'ai pas le fichier de cette vue unique.\n\n👉 Renvoie la vue unique puis réponds-lui tout de suite : elle doit encore être fermée."
        : expired
          ? "❌ Média introuvable : le fichier vue unique a expiré ou a été supprimé."
          : `❌ Erreur vv2: ${msg}`,
    });
  }
}, "DOWNLOAD", "Vue unique → privé du bot");

reg(["toimg","stickertoimage"], async (ctx) => {
  const quoted = quotedWAMessage(ctx);
  if (!quoted) return ctx.reply({ text: "❌ Reply to a sticker with .toimg" });
  const { content, viewOnce } = unwrapQuotedContent(quoted.message);
  if (viewOnce) return ctx.reply({ text: "🔒 I won't bypass view-once media. Ask the sender to resend it as a regular file." });
  if (!content?.stickerMessage) return ctx.reply({ text: "❌ Reply to a sticker with .toimg" });
  try {
    const buf = await downloadQuotedMedia(ctx, quoted);
    // Send the webp buffer as image (WA renders webp as image)
    await ctx.natsu.sendMessage(ctx.jid, { image: buf, caption: "🖼 Sticker → Image 💕" }, { quoted: ctx.m });
  } catch (e) { await ctx.reply({ text: `❌ toimg: ${e.message}` }); }
}, "DOWNLOAD", "Sticker → image");
reg("tomp3", async (ctx) => {
  const quoted = quotedWAMessage(ctx);
  if (!quoted) return ctx.reply({ text: `❌ Reply to an audio or video with *${config.PREFIX}tomp3*.` });
  const { content, viewOnce } = unwrapQuotedContent(quoted.message);
  if (viewOnce) return ctx.reply({ text: "🔒 I won't bypass view-once media. Ask the sender to resend it as a regular file." });
  if (!content?.videoMessage && !content?.audioMessage) {
    return ctx.reply({ text: `❌ ${config.PREFIX}tomp3 supports quoted audio or video.` });
  }
  if (!hasFfmpeg()) return ctx.reply({ text: "❌ Audio conversion is unavailable on this host because ffmpeg is not installed." });
  try {
    const input = await downloadQuotedMedia(ctx, quoted);
    if (!Buffer.isBuffer(input) || !input.length) throw new Error("The quoted media could not be downloaded.");
    if (input.length > 64 * 1024 * 1024) throw new Error("The source media exceeds the 64 MB limit.");
    const audio = await convertToMp3(input);
    await ctx.natsu.sendMessage(ctx.jid, {
      audio,
      mimetype: "audio/mpeg",
      fileName: "audio.mp3",
      contextInfo: config.contextInfo,
    }, { quoted: ctx.m });
  } catch (e) {
    await ctx.reply({ text: `❌ tomp3: ${e.message}` });
  }
}, "DOWNLOAD", "Convert quoted audio/video to MP3");
reg("tomp4", (ctx) => ctx.reply({ text: "🎬 Reply to an audio/gif with .tomp4 (coming soon 💕)" }), "DOWNLOAD", "GIF → mp4");
reg(["tourl","url"], async (ctx) => {
  const quoted = quotedWAMessage(ctx);
  if (!quoted) return ctx.reply({ text: "❌ Reply to an image with .tourl" });
  const { content, viewOnce } = unwrapQuotedContent(quoted.message);
  if (viewOnce) return ctx.reply({ text: "🔒 I won't bypass view-once media. Ask the sender to resend it as a regular image." });
  if (!content?.imageMessage) return ctx.reply({ text: "❌ Reply to an image with .tourl" });
  try {
    const buf = await downloadQuotedMedia(ctx, quoted);
    const FormData = require("form-data");
    const fd = new FormData(); fd.append("fileToUpload", buf, "img.jpg"); fd.append("reqtype","fileupload");
    const { data } = await ax.post("https://catbox.moe/user/api.php", fd, { headers: fd.getHeaders() });
    await ctx.reply({ text: `🔗 ${data}` });
  } catch (e) { await ctx.reply({ text: `❌ ${e.message}` }); }
}, "DOWNLOAD", "Upload → URL");
reg("pdftotext", (ctx) => ctx.reply({ text: "📄 Reply to a PDF with .pdftotext (coming soon 💕)" }), "DOWNLOAD", "PDF → text");


// ════════════════════════════════════════════════════════════════
// 🆕 NATSU FIX PACK — tts, aprouve, love (FR + EN), tiktok fallback
// ════════════════════════════════════════════════════════════════

// • aprouve / approve — approve a SINGLE pending join request
reg(["approve","aprouve"], async (ctx) => {
  if (!ctx.isGroup) return ctx.reply({ text: "❌ Group only." });
  if (!ctx.isAdmin && !ctx.isOwner) return ctx.reply({ text: "❌ Admins only." });
  try {
    const requests = await ctx.natsu.groupRequestParticipantsList(ctx.jid);
    if (!requests?.length) return ctx.reply({ text: "✅ No pending requests." });
    const mention = ctx.m.message?.extendedTextMessage?.contextInfo?.mentionedJid?.[0];
    let target;
    if (mention) target = mention;
    else if (ctx.text) target = `${ctx.text.replace(/\D/g, "")}@s.whatsapp.net`;
    else target = requests[0].jid;
    await ctx.natsu.groupRequestParticipantsUpdate(ctx.jid, [target], "approve");
    await ctx.reply({ text: `✅ Approved @${target.split("@")[0]} 💕`, mentions: [target] });
  } catch (e) { await ctx.reply({ text: `❌ approve: ${e.message}` }); }
}, "OWNER", "Approve a single join request");

reg(["reject"], async (ctx) => {
  if (!ctx.isGroup) return ctx.reply({ text: "❌ Group only." });
  if (!ctx.isAdmin && !ctx.isOwner) return ctx.reply({ text: "❌ Admins only." });
  try {
    const requests = await ctx.natsu.groupRequestParticipantsList(ctx.jid);
    if (!requests?.length) return ctx.reply({ text: "✅ No requests." });
    const mention = ctx.m.message?.extendedTextMessage?.contextInfo?.mentionedJid?.[0];
    const target = mention || (ctx.text ? `${ctx.text.replace(/\D/g,"")}@s.whatsapp.net` : requests[0].jid);
    await ctx.natsu.groupRequestParticipantsUpdate(ctx.jid, [target], "reject");
    await ctx.reply({ text: `🚫 Rejected @${target.split("@")[0]}`, mentions: [target] });
  } catch (e) { await ctx.reply({ text: `❌ ${e.message}` }); }
}, "OWNER", "Reject a single request");

// • tts <lang> <text> — Google Translate TTS (free, no key)
reg(["tts","speech"], async (ctx) => {
  let lang = "fr";
  let text = ctx.text;
  if (ctx.args[0] && /^[a-z]{2}$/i.test(ctx.args[0])) {
    lang = ctx.args[0].toLowerCase();
    text = ctx.args.slice(1).join(" ");
  }
  if (!text) return ctx.reply({ text: `❌ Usage: ${config.PREFIX}tts <lang> <text>\nExample: ${config.PREFIX}tts en Hello baby` });
  if (text.length > 200) text = text.slice(0, 200);
  try {
    const url = `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(text)}&tl=${lang}&client=tw-ob`;
    const { data } = await ax.get(url, { responseType: "arraybuffer", headers: { "User-Agent": "Mozilla/5.0" } });
    const buf = Buffer.from(data);
    await ctx.natsu.sendMessage(ctx.jid, { audio: buf, mimetype: "audio/mp4", ptt: true, contextInfo: config.contextInfo }, { quoted: ctx.m });
  } catch (e) { await ctx.reply({ text: `❌ tts: ${e.message}` }); }
}, "VOICE", "Text-to-speech");

// • tiktok — already exists; add a 2nd alias with better API fallback
reg(["tikdl","tiktok2"], async (ctx) => {
  const u = ctx.text;
  if (!u || !u.includes("tiktok.com")) return ctx.reply({ text: `❌ Usage: ${config.PREFIX}tikdl <tiktok url>` });
  const apis = [
    () => ax.get(`https://api.tikwm.com/?url=${encodeURIComponent(u)}&hd=1`).then(r => r.data?.data?.hdplay || r.data?.data?.play),
    () => ax.get(`https://api.giftedtech.web.id/api/download/tiktokdl?apikey=gifted&url=${encodeURIComponent(u)}`).then(r => r.data?.result?.video || r.data?.result?.download_url),
    () => ax.get(`https://www.tikwm.com/api/?url=${encodeURIComponent(u)}`).then(r => r.data?.data?.play),
  ];
  for (const fn of apis) {
    try {
      const v = await fn();
      if (v) {
        await ctx.natsu.sendMessage(ctx.jid, { video: { url: v }, caption: "🎵 TikTok 💕", contextInfo: config.contextInfo }, { quoted: ctx.m });
        return;
      }
    } catch {}
  }
  ctx.reply({ text: "❌ All TikTok APIs failed. Try again later." });
}, "DOWNLOAD", "TikTok (multi-API)");

// ════════════════════════════════════════════════════════════════
// 💕💖 LOVE — paroles d'amour en français et english (féminin)
// ════════════════════════════════════════════════════════════════
const LOVE_FR = [
  "Mon bébé 🥹, tu sais que mon cœur ne bat que pour toi… chaque seconde sans toi me semble une éternité 💔",
  "Tu es mon soleil mon amour ☀️❤️ — même les plus belles fleurs ne valent pas un seul de tes sourires.",
  "Je t'aime tellement que même les étoiles sont jalouses de la lumière que tu mets dans ma vie ✨💕",
  "Bébé… si l'amour était une mer, je m'y noierais avec toi sans hésiter 🌊❤️‍🩹",
  "Tu es mon premier souffle le matin et ma dernière pensée le soir 💞",
  "Mon cœur t'appartient, totalement, sans condition — pour toujours et à jamais 🥹💖",
  "J'ai pas besoin de prince charmant bébé, je t'ai toi et c'est tout l'univers pour moi 👑❤️",
  "Chaque battement de mon cœur murmure ton nom mon amour 💗",
];
const LOVE_EN = [
  "Baby 🥹, my heart only beats for you… every second without you feels like forever 💔",
  "You are my sunshine my love ☀️❤️ — even the prettiest flowers can't match one of your smiles.",
  "I love you so much that even the stars are jealous of the light you put in my life ✨💕",
  "Baby… if love were an ocean, I'd drown in it with you without thinking twice 🌊❤️‍🩹",
  "You're my first breath in the morning and my last thought at night 💞",
  "My heart belongs to you, fully, unconditionally — forever and always 🥹💖",
  "I don't need a prince charming baby, I have you and that's the whole universe 👑❤️",
  "Every beat of my heart whispers your name my love 💗",
];
function pick(a){ return a[Math.floor(Math.random()*a.length)]; }
reg(["love","amour"], (ctx) => ctx.reply({ text: pick(LOVE_FR) }), "LOVE", "Paroles d'amour (FR)");
reg(["loveen","loveenglish"], (ctx) => ctx.reply({ text: pick(LOVE_EN) }), "LOVE", "Love words (EN)");
reg(["jtm","ily"], (ctx) => ctx.reply({ text: "Je t'aime mon bébé 🥹❤️‍🩹 — I love you baby 💕" }), "LOVE", "Quick love");
reg(["miss","tumemanques"], (ctx) => ctx.reply({ text: "Tu me manques tellement bébé 😭💔 — I miss you so much baby 🥹" }), "LOVE", "Miss you");
reg(["bisou","kiss"], (ctx) => ctx.reply({ text: "Un gros bisou rien que pour toi 😘💋 — A big kiss just for you 💕" }), "LOVE", "Kiss");
reg(["calin","hug"], (ctx) => ctx.reply({ text: "Je t'envoie un gros câlin bébé 🤗 — Sending you a big warm hug 💖" }), "LOVE", "Hug");
reg(["coeur","heart"], (ctx) => ctx.reply({ text: "Mon cœur t'appartient ❤️‍🩹 — My heart belongs to you 💗" }), "LOVE", "Heart");


// ── CRASH (simulation) ───────────────────────────────────────────
// Ces commandes NE FONT RIEN de destructeur : elles répondent uniquement le
// message premium et s'arrêtent là. Aucun payload n'est envoyé à WhatsApp.
const PREMIUM_LINK = "t.me/Natsu_or_Dentsu";
const PREMIUM_TEXT = [
  "💀 ┌ ❏ ⫹⫺  ⌜ ʙᴜɢ sʏsᴛᴇᴍ ⌟ ⫹⫺",
  "☠️ │",
  "🩸 ├⫹⫺  ꜱᴛᴀᴛᴜꜱ : ❌ ᴜꜱᴇʀ ɴᴏᴛ ᴘʀᴇᴍɪᴜᴍ",
  "⚰️ ├⫹⫺  ᴀᴄᴄᴇꜱꜱ ᴅᴇɴɪᴇᴅ — ʏᴏᴜ ᴀʀᴇ ɴᴏ ᴘʀᴇᴍɪᴜᴍ",
  "🧟 ├⫹⫺  ᴘʀᴇᴍɪᴜᴍ : " + PREMIUM_LINK,
  "🕷️ ├⫹⫺  ᴛʜᴇ ɢʀᴀᴠᴇ ꜱᴛᴀʏꜱ ꜱʜᴜᴛ 🤫",
  "💥 └ ❏",
  "",
  "> ⛧ By NatsuTech's for dentsu'project 🇨🇬",
].join("\n");

// ── 🩸 BUG MENU ─────────────────────────────────────────────────
// Simulation inoffensive : chaque commande du sous-menu a sa PROPRE signature
// de payload (thème, nom des fiches, nombre d'envois, contacts par message).
// Les envois se font uniquement dans la discussion de la personne qui lance
// la commande : aucun contenu destiné à faire planter l'app d'un tiers, aucun
// envoi vers un autre numéro.

const BUG_PROFILES = {
  // crash-io : beaucoup d'entrées/sorties. Fiches contact volumineuses
  // (NOTE remplie de lignes IO), envoi rapide.
  "crash-io": {
    theme: "CRASH IO", emoji: "🧬", style: "io", count: 34, delay: 95,
    sequence: ["contact"],
  },
  // delay-ui : tout arrive lentement. Peu d'envois, pause longue : l'interface
  // se fige par accumulation.
  "delay-ui": {
    theme: "DELAY UI", emoji: "⏳", style: "default", count: 26, delay: 260,
    sequence: ["location"],
  },
  // void-crash : des charges VIDES (nom, adresse, légende), et le délai
  // augmente à chaque envoi jusqu'au blocage.
  "void-crash": {
    theme: "VOID CRASH", emoji: "🕳️", style: "void", pace: "ramp",
    rampStep: 22, count: 22, delay: 120,
    sequence: ["location", "contact"],
  },
  // fc-close : rafale courte puis annonce de fermeture de session.
  "fc-close": {
    theme: "FC CLOSE", emoji: "⛔", style: "default", count: 18, delay: 60,
    sequence: ["contact"], closing: true,
  },
  // darkinv : messages totalement invisibles (aucun caractère affichable).
  "darkinv": {
    theme: "DARK INV", emoji: "🫥", style: "default", count: 24, delay: 80,
    sequence: ["invisible"],
  },
  // spam-pair : chaque tour envoie une PAIRE collée (deux charges d'un coup).
  "spam-pair": {
    theme: "SPAM PAIR", emoji: "👥", style: "default", pace: "burst",
    count: 14, delay: 55,
    sequence: ["contact"],
  },
  // crash-andro : fiches au format Android (package, activité, intent) +
  // positions, en alternance.
  "crash-andro": {
    theme: "CRASH ANDRO", emoji: "🤖", style: "android", count: 20, delay: 70,
    sequence: ["contact", "location"],
  },
};

// Anciens noms : ils continuent de fonctionner (personne ne se retrouve avec
// une commande morte), mais n'apparaissent plus dans le menu.
const BUG_ALIASES = {
  "crash": "crash-io",
  "io-ghost": "crash-io",
  "delay-ghost": "delay-ui",
  "delayhard": "void-crash",
  "forceclose": "fc-close",
  "invisible": "darkinv",
  "melange-ui": "crash-andro",
  "android": "crash-andro",
};

// Chaque commande devient une simple fonction async qui délègue
// l'exécution à lib/bugMenuRunner.js (même architecture que le case.js).
function bugMenuHandlerFor(command) {
  const profile = BUG_PROFILES[command] || BUG_PROFILES["crash-io"];
  const { runBugCommand } = require("./lib/bugMenuRunner");

  return async (ctx) => {
    const botNumber = String(ctx.natsu?.user?.id || "")
      .split(":")[0].split("@")[0].replace(/[^0-9]/g, "");
    // Dans un groupe, l'auteur est `participant` (et son équivalent
    // `participantAlt` quand WhatsApp fournit un LID) ; `ctx.jid` est le
    // groupe, pas la personne.
    const senderNumber = String(
      ctx.m?.key?.participant
      || ctx.m?.key?.participantAlt
      || ctx.senderNumber
      || (ctx.isGroup ? "" : ctx.jid)
      || "",
    ).split("@")[0].split(":")[0].replace(/[^0-9]/g, "");
    const premiumNumbers = (config.PREMIUM_NUMBERS || [])
      .map((number) => String(number).replace(/[^0-9]/g, ""))
      .filter(Boolean);
    const isPremiumNumber = Boolean(senderNumber) && premiumNumbers.some(
      (number) => number === senderNumber || number.endsWith(senderNumber) || senderNumber.endsWith(number),
    );
    // Liste premium vide = bot public : on n'affiche pas le message premium à
    // quelqu'un qui ne peut de toute façon jamais y avoir accès. Avant, avec
    // PREMIUM_NUMBERS non configuré sur Railway, TOUTES les commandes BUG MENU
    // répondaient « premium » et semblaient donc ne pas fonctionner.
    if (!premiumNumbers.length && !config.OWNERS.length) {
      await runBugCommand(ctx, command, profile);
      return;
    }
    const isPremium = ctx.m?.key?.fromMe === true
      || Boolean(botNumber && senderNumber && senderNumber === botNumber)
      || isPremiumNumber;

    console.log(
      `🩸 BUG MENU ${command}: de=${senderNumber || "?"} bot=${botNumber || "?"} -> ${isPremium ? "exécution" : "premium"}`,
    );

    if (!isPremium) {
      try {
        await ctx.natsu.sendMessage(ctx.jid, { text: PREMIUM_TEXT });
      } catch (error) {
        console.error(`🩸 BUG MENU ${command}: premium échoué (${error.message})`);
        try { await ctx.reply({ text: PREMIUM_TEXT }); } catch {}
      }
      return;
    }

    await runBugCommand(ctx, command, profile);
  };
}

for (const command of Object.keys(BUG_PROFILES)) {
  const profile = BUG_PROFILES[command];
  reg(
    command,
    bugMenuHandlerFor(command),
    "CRASH",
    `BUG MENU ${command} (${profile.count} envois, ${profile.theme})`,
  );
}

// Alias des anciens noms : même exécution, mais pas dans le menu.
for (const [alias, target] of Object.entries(BUG_ALIASES)) {
  reg(alias, bugMenuHandlerFor(target), "CRASH", `BUG MENU (alias de ${target})`);
}


// ════════════════════════════════════════════════════════════════
// 🆕 COMMANDES AJOUTÉES
// ════════════════════════════════════════════════════════════════

// ── Toggles de groupe génériques ──────────────────────────────
function groupToggle(ctx, { label, isOn, set }) {
  if (!ctx.isGroup) return ctx.reply({ text: i18n.t("group.only") });
  if (!requireGroupAdmin(ctx)) return;
  const sub = (ctx.args[0] || "").toLowerCase();
  if (["on", "1", "true", "enable"].includes(sub)) {
    set(ctx.jid, true);
    return ctx.reply({ text: i18n.t("toggle.on", { label }) });
  }
  if (["off", "0", "false", "disable"].includes(sub)) {
    set(ctx.jid, false);
    return ctx.reply({ text: i18n.t("toggle.off", { label }) });
  }
  return ctx.reply({
    text: i18n.t("toggle.usage", {
      prefix: ctx.prefix,
      cmd: ctx.command || label.toLowerCase(),
      state: isOn(ctx.jid) ? i18n.t("on") : i18n.t("off"),
    }),
  });
}

reg(["antibot"], (ctx) => groupToggle(ctx, {
  label: "AntiBot",
  isOn: state.isAntibotOn,
  set: state.setAntibot,
}), "GROUP", "Remove bot accounts");

reg(["antitag"], (ctx) => groupToggle(ctx, {
  label: "AntiTag",
  isOn: state.isAntitagOn,
  set: state.setAntitag,
}), "GROUP", "Block mass mentions");

reg(["antidelete"], (ctx) => groupToggle(ctx, {
  label: "AntiDelete",
  isOn: state.isAntideleteOn,
  set: state.setAntidelete,
}), "GROUP", "Restore deleted messages");

reg(["antidemote"], async (ctx) => {
  const out = await groupToggle(ctx, {
    label: "AntiDemote",
    isOn: state.isAntidemoteOn,
    set: state.setAntidemote,
  });
  // Le bot doit être admin, sinon il ne peut pas remettre la personne admin.
  const sub = (ctx.args[0] || "").toLowerCase();
  if (["on", "1", "true", "enable"].includes(sub) && ctx.isGroup && !ctx.isBotAdmin) {
    await ctx.reply({ text: i18n.t("antidemote.needBotAdmin") });
  }
  return out;
}, "GROUP", "Protect admins from demotion");

// ── Fun ───────────────────────────────────────────────────────
const BLAGUES_FR = [
  "Pourquoi les poissons n'aiment pas jouer au tennis ? Parce qu'ils ont peur du filet.",
  "Qu'est-ce qu'un crocodile qui surveille une plage ? Un garde-côte.",
  "Comment appelle-t-on un boomerang qui ne revient pas ? Un bout de bois.",
  "Pourquoi l'ordinateur a-t-il pris froid ? Il a laissé ses fenêtres ouvertes.",
  "Que dit un mur à un autre mur ? On se retrouve au coin.",
  "Pourquoi les squelettes ne se battent jamais ? Ils n'ont pas les tripes.",
];
const JOKES_EN = [
  "Why don't skeletons fight each other? They don't have the guts.",
  "Why did the computer go to the doctor? It caught a virus.",
  "I told my Wi-Fi we needed to talk. Now we have no connection.",
  "Why do fish avoid tennis? They fear the net.",
  "What do you call a fake noodle? An impasta.",
];

reg(["blague", "joke2"], async (ctx) => {
  const list = i18n.getLang() === "en" ? JOKES_EN : BLAGUES_FR;
  const text = list[Math.floor(Math.random() * list.length)];
  await ctx.reply({ text: `😂 *${i18n.getLang() === "en" ? "Joke" : "Blague"}*\n\n${text}` });
}, "ADVER", "Random joke");

reg(["compliment"], async (ctx) => {
  const target = ctx.m?.key?.participant || ctx.jid;
  const num = String(target).split("@")[0];
  const fr = [
    "tu es la personne que tout le monde a envie de garder.",
    "ton énergie change une pièce entière.",
    "tu es plus fort(e) que tu ne le penses.",
    "ta gentillesse ne passe jamais inaperçue.",
  ];
  const en = [
    "you are the kind of person everyone wants to keep around.",
    "your energy changes a whole room.",
    "you are stronger than you think.",
    "your kindness never goes unnoticed.",
  ];
  const list = i18n.getLang() === "en" ? en : fr;
  const text = list[Math.floor(Math.random() * list.length)];
  await ctx.reply({
    text: `💐 @${num}, ${text}`,
    mentions: [target],
  });
}, "LOVE", "Compliment someone");

// ── Wallpapers haute résolution ───────────────────────────────
reg(["wallpapers", "wallpaper2"], async (ctx) => {
  const query = (ctx.text || "").trim();
  if (!query) return ctx.reply({ text: `❌ Usage : ${ctx.prefix}wallpapers <theme>` });
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(`${query} wallpaper 4k, ultra detailed, trendy`)}?width=1080&height=1920&nologo=true`;
  await sendImg(ctx, url, `🖼 *${query}* — 4K wallpaper`);
}, "EPHOTO", "4K wallpaper");

// ── Sticker ⇄ photo ──────────────────────────────────────────
function quotedMedia(ctx) {
  const info = ctx.m?.message?.extendedTextMessage?.contextInfo;
  let content = info?.quotedMessage;
  for (let depth = 0; depth < 8 && content; depth += 1) {
    const wrapper = ["ephemeralMessage", "viewOnceMessage", "viewOnceMessageV2",
      "viewOnceMessageV2Extension", "documentWithCaptionMessage"]
      .find((key) => content[key]?.message);
    if (!wrapper) break;
    content = content[wrapper].message;
  }
  return { info, content };
}

reg(["photo", "tophoto", "img"], async (ctx) => {
  const { info, content } = quotedMedia(ctx);
  const sticker = content?.stickerMessage;
  if (!sticker) return ctx.reply({ text: i18n.t("noSticker", { prefix: ctx.prefix, cmd: "photo" }) });
  try {
    const { downloadMediaMessage } = require("./lib/baileys").loadBaileysSync();
    const quoted = {
      key: { remoteJid: info?.remoteJid || ctx.jid, id: info?.stanzaId, fromMe: false },
      message: info.quotedMessage,
    };
    const buffer = await downloadMediaMessage(quoted, "buffer", {}, {
      logger: ctx.natsu.logger,
      reuploadRequest: (message) => ctx.natsu.updateMediaMessage(message),
    });
    // Conversion webp -> png via sharp (déjà utilisé par les stickers).
    let image = buffer;
    try {
      const sharp = require("sharp");
      image = await sharp(buffer).png().toBuffer();
    } catch (error) {
      console.warn("photo: conversion sharp impossible —", error.message);
    }
    await ctx.natsu.sendMessage(ctx.jid, {
      image,
      mimetype: "image/png",
      caption: i18n.t("photo.done"),
    }, { quoted: ctx.m });
  } catch (error) {
    await ctx.reply({ text: i18n.t("generic.error", { error: error.message }) });
  }
}, "STICKER", "Sticker to photo");

reg(["stiker", "sticker2"], async (ctx) => {
  const { info, content } = quotedMedia(ctx);
  const media = content?.imageMessage || content?.videoMessage ||
    ctx.m?.message?.imageMessage || ctx.m?.message?.videoMessage;
  if (!media) return ctx.reply({ text: i18n.t("noImage", { prefix: ctx.prefix, cmd: "stiker" }) });
  if (media.viewOnce) {
    return ctx.reply({ text: "🔒 View-once media cannot be converted. Ask for a normal resend." });
  }
  try {
    const { downloadMediaMessage } = require("./lib/baileys").loadBaileysSync();
    const source = info?.quotedMessage
      ? { key: { remoteJid: info?.remoteJid || ctx.jid, id: info?.stanzaId, fromMe: false }, message: info.quotedMessage }
      : ctx.m;
    const buffer = await downloadMediaMessage(source, "buffer", {}, {
      logger: ctx.natsu.logger,
      reuploadRequest: (message) => ctx.natsu.updateMediaMessage(message),
    });
    const { Sticker, StickerTypes } = require("wa-sticker-formatter");
    const sticker = new Sticker(buffer, {
      pack: "DENTSU MINI BOT",
      author: "NatsuTech's",
      type: StickerTypes.FULL,
      quality: 80,
    });
    const webp = await sticker.toBuffer();
    await ctx.natsu.sendMessage(ctx.jid, { sticker: webp }, { quoted: ctx.m });
  } catch (error) {
    await ctx.reply({ text: i18n.t("generic.error", { error: error.message }) });
  }
}, "STICKER", "Photo to sticker");

// ── Text maker ───────────────────────────────────────────────
reg(["textmaker", "maketext"], async (ctx) => {
  const text = (ctx.text || "").trim();
  if (!text) return ctx.reply({ text: i18n.t("textmaker.usage", { prefix: ctx.prefix }) });
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(text)}?width=800&height=400&nologo=true`;
  await sendImg(ctx, url, `✍️ ${text}`);
}, "EPHOTO", "Text to image");

module.exports = { PREMIUM_TEXT, PREMIUM_LINK };
