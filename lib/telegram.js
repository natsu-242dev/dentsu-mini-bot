/*
┏━━━━━━━━━━━━━━━┓
┃  DENTSU MINI BOT
┣━━━━━━━━━━━━━━━┛
┃whatsapp : bot public
┃owner : DENTSU MINI BOT
┃Dev : NatsuTech's Dev 🇨🇬
┗━━━━━━━━━━━━━━━┛
*/


// Le bot Telegram sert UNIQUEMENT à connecter le bot à WhatsApp.


const fs = require("fs");
const axios = require("axios");
const FormData = require("form-data");
const TelegramBot = require("node-telegram-bot-api");
const config = require("../config");
const { buildTelegramMenu, uptime } = require("../menu");
const { startWhatsApp, stopWhatsApp, listPaired, deleteAllSessions, sendWhatsAppBan } = require("./whatsapp");
const { addTelegramSubscriber, listTelegramSubscribers, removeTelegramSubscriber } = require("./telegramSubscribers");
const servers = require("./servers");

const startTime = Date.now();
// État pairing en attente par chat
const pairingStates = new Map();

// Vérifie qu'un user Telegram est admin du bot
const isAdmin = (id) => config.TELEGRAM_ADMINS.includes(Number(id));

function isValidLocalPhoto(filePath) {
  try {
    const header = fs.readFileSync(filePath).subarray(0, 12);
    const isJpeg = header.length >= 3 &&
      header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
    const isPng = header.subarray(0, 8).equals(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
    const isWebp = header.toString("ascii", 0, 4) === "RIFF" &&
      header.toString("ascii", 8, 12) === "WEBP";
    return isJpeg || isPng || isWebp;
  } catch {
    return false;
  }
}

function getMenuPhotoSources() {
  const sources = [];
  if (isValidLocalPhoto(config.MENU_IMAGE)) {
    sources.push(config.MENU_IMAGE);
  } else {
    console.warn("⚠️ Local menu image is missing or invalid; using fallback.");
  }
  if (config.MENU_IMAGE_FALLBACK) {
    sources.push(config.MENU_IMAGE_FALLBACK);
  }
  return sources.length ? sources : [config.MENU_IMAGE];
}

async function sendMenuPhoto(bot, chatId, options) {
  let lastError;
  for (const source of [...new Set(getMenuPhotoSources())]) {
    try {
      return await bot.sendPhoto(chatId, source, options);
    } catch (error) {
      lastError = error;
      console.warn(`⚠️ Telegram photo source failed: ${source}`, error.message);
    }
  }
  throw lastError;
}

async function syncTelegramProfilePhoto() {
  try {
    if (!config.TELEGRAM_TOKEN || !isValidLocalPhoto(config.MENU_IMAGE)) return;
    const form = new FormData();
    const attachmentName = "bot_profile_photo";
    form.append("photo", JSON.stringify({ type: "static", photo: `attach://${attachmentName}` }));
    form.append(attachmentName, fs.createReadStream(config.MENU_IMAGE));
    const response = await axios.post(`https://api.telegram.org/bot${config.TELEGRAM_TOKEN}/setMyProfilePhoto`, form, {
      headers: form.getHeaders(),
      timeout: 15000,
    });
    if (!response.data?.ok) throw new Error("Telegram API rejected the profile photo.");
    console.log("🖼 Telegram bot profile photo synchronized.");
  } catch (error) {
    const status = Number(error?.response?.status);
    console.warn(`⚠️ Telegram profile photo sync failed${status ? ` (HTTP ${status})` : ""}.`);
  }
}

// ── Système de serveurs (4 serveurs x 20 sessions) ──────────────
// Le serveur choisi est mémorisé par chat Telegram : la demande de code
// range ensuite la session dans le dossier de ce serveur.
const chosenServers = new Map(); // chatId -> server

function serverButtons() {
  const list = servers.occupancy();
  const rows = [];
  for (let i = 0; i < list.length; i += 2) {
    rows.push(
      list.slice(i, i + 2).map((entry) => ({
        text: entry.full
          ? `🚫 Server N°${entry.server} (${entry.used}/${entry.max})`
          : `▶️ Server N°${entry.server} (${entry.free} libre${entry.free > 1 ? "s" : ""})`,
        callback_data: `srv:${entry.server}`,
      })),
    );
  }
  return { inline_keyboard: rows };
}

function serverWelcome(name, server) {
  const list = servers.occupancy();
  const lines = list.map((entry) =>
    entry.server === server
      ? `✅ Server N°${entry.server} — ${entry.used}/${entry.max} (sélectionné)`
      : `${entry.full ? "🚫" : "▫️"} Server N°${entry.server} — ${entry.used}/${entry.max}`,
  );
  return `👋 *Bienvenue ${name}* !

Choisis ton serveur de connexion. Chaque serveur accueille *20 sessions* : si l'un est complet, prends-en un autre.

${lines.join("\n")}

${server ? `📡 Serveur actif : *N°${server}*. Envoie maintenant \`/pair <ton numéro>\` ou clique sur le bouton ci-dessous.` : "👇 Clique sur un serveur pour continuer."}`;
}

function startTelegram() {
  if (!config.TELEGRAM_TOKEN || config.TELEGRAM_TOKEN.includes("PUT_YOUR")) {
    console.log("⚠️  TELEGRAM_BOT_TOKEN missing. Telegram bot not started.");
    return null;
  }

  const bot = new TelegramBot(config.TELEGRAM_TOKEN, { polling: true });
  console.log("🤖 Telegram bot started.");
  void syncTelegramProfilePhoto();

  // ── /start : bienvenue + choix du serveur (4 x 20 sessions) ───
  const sendStart = async (msg) => {
    const chatId = msg.chat.id;
    const command = String(msg.text || "").trim().split(/\s+/)[0].split("@")[0].toLowerCase();
    if (msg.chat?.type === "private" && command === "/start") {
      try {
        addTelegramSubscriber(chatId);
      } catch (error) {
        console.error("❌ Telegram subscriber registration failed:", error.message);
      }
    }
    if (command === "/start") {
      const name = msg.from?.first_name || msg.from?.username || "there";
      const server = chosenServers.get(chatId) || null;
      try {
        await bot.sendMessage(chatId, serverWelcome(name, server), {
          parse_mode: "Markdown",
          reply_markup: serverButtons(),
        });
      } catch (error) {
        console.error("❌ Telegram server welcome failed:", error.message);
        await bot.sendMessage(chatId, `👋 Welcome ${name}! Choose a server below.`, {
          reply_markup: serverButtons(),
        });
      }
      // Le menu complet (avec la photo) suit le choix du serveur : voir le
      // bouton « Menu » du clavier de serveur.
      return;
    }
    const caption = buildTelegramMenu();
    const keyboard = {
      inline_keyboard: [
        [{ text: "📣 Telegram", url: config.LINKS.telegramChannel }],
        [{ text: "📣 WhatsApp", url: config.LINKS.whatsappChannel }],
        [{ text: "🫂 Groupe",   url: config.LINKS.whatsappGroup }],
      ],
    };
    try {
      // Une seule réponse : photo + menu (sans la carte d'aperçu).
      if (caption.length <= 1024) {
        await sendMenuPhoto(bot, chatId, {
          caption,
          parse_mode: undefined,
          reply_markup: keyboard,
        });
      } else {
        await sendMenuPhoto(bot, chatId, {
          caption: `⫷ ${config.BOT_NAME} ${config.VERSION} ⫸\n👨‍💻 ${config.DEV}`,
        });
        await bot.sendMessage(chatId, caption, { reply_markup: keyboard });
      }
    } catch (e) {
      console.error("❌ Telegram menu photo failed:", e.message);
      await bot.sendMessage(
        chatId,
        `⚠️ Menu image unavailable.\n\n${caption}`,
        { reply_markup: keyboard },
      );
    }
  };

  bot.onText(/^\/start(?:@\w+)?(?:\s+.*)?$/i, sendStart);
  bot.onText(/^\/help$/, sendStart);
  bot.onText(/^\/menu$/, sendStart);

  // ── Choix du serveur (boutons inline) ─────────────────────────
  bot.on("callback_query", async (query) => {
    const data = String(query.data || "");
    const chatId = query.message?.chat?.id;
    if (!chatId) return;
    try {
      if (data.startsWith("srv:")) {
        const slot = servers.isValidServer(data.split(":")[1]);
        if (!slot) return bot.answerCallbackQuery(query.id, { text: "Unknown server." });
        const entry = servers.occupancy()[slot - 1];
        if (entry.full) {
          await bot.answerCallbackQuery(query.id, {
            text: `Server N°${slot} is full (${entry.max}/${entry.max}). Choose another server.`,
            show_alert: true,
          });
          return bot.editMessageReplyMarkup(serverButtons(), { chat_id: chatId, message_id: query.message.message_id }).catch(() => {});
        }
        chosenServers.set(chatId, slot);
        await bot.answerCallbackQuery(query.id, { text: `Server N°${slot} selected ✓` });
        const name = query.from?.first_name || query.from?.username || "there";
        await bot.editMessageText(serverWelcome(name, slot), {
          chat_id: chatId,
          message_id: query.message.message_id,
          parse_mode: "Markdown",
          reply_markup: {
            inline_keyboard: [
              [{ text: "🔗 Connecter WhatsApp", callback_data: `pair:${slot}` }],
              [{ text: "📋 Voir le menu du bot", callback_data: "menu:show" }],
            ],
          },
        }).catch(() => {});
        return;
      }

      if (data.startsWith("pair:")) {
        const slot = servers.isValidServer(data.split(":")[1]) || chosenServers.get(chatId);
        if (!slot) return bot.answerCallbackQuery(query.id, { text: "Choose a server first." });
        chosenServers.set(chatId, slot);
        pairingStates.set(chatId, { awaiting: true, server: slot });
        await bot.answerCallbackQuery(query.id);
        await bot.sendMessage(chatId, `📱 Send your WhatsApp number (international format, e.g. \`24206XXXXXX\`) for *Server N°${slot}*.`, { parse_mode: "Markdown" });
        return;
      }

      if (data === "menu:show") {
        await bot.answerCallbackQuery(query.id);
        const caption = buildTelegramMenu();
        const keyboard = {
          inline_keyboard: [
            [{ text: "📣 Telegram", url: config.LINKS.telegramChannel }],
            [{ text: "📣 WhatsApp", url: config.LINKS.whatsappChannel }],
            [{ text: "🫂 Groupe", url: config.LINKS.whatsappGroup }],
          ],
        };
        try {
          await sendMenuPhoto(bot, chatId, { caption, reply_markup: keyboard });
        } catch {
          await bot.sendMessage(chatId, caption, { reply_markup: keyboard }).catch(() => {});
        }
        return;
      }

      return bot.answerCallbackQuery(query.id).catch(() => {});
    } catch (error) {
      console.error("❌ Telegram callback error:", error.message);
      bot.answerCallbackQuery(query.id).catch(() => {});
    }
  });

  // ── /ping ─────────────────────────────────────────────────────
  bot.onText(/^\/ping$/, (msg) => {
    const t = Date.now();
    bot.sendMessage(msg.chat.id, "🏓 Pong!").then((s) =>
      bot.editMessageText(`🏓 Pong! ${Date.now() - t} ms`, {
        chat_id: msg.chat.id,
        message_id: s.message_id,
      }),
    );
  });

  // ── /runtime ──────────────────────────────────────────────────
  bot.onText(/^\/runtime$/, (msg) =>
    bot.sendMessage(msg.chat.id, `⏱ *Uptime:* ${uptime((Date.now() - startTime) / 1000)}`, {
      parse_mode: "Markdown",
    }),
  );

  // ── /getmyid ──────────────────────────────────────────────────
  bot.onText(/^\/getmyid$/, (msg) =>
    bot.sendMessage(msg.chat.id, `🆔 Your Telegram ID: \`${msg.from.id}\``, {
      parse_mode: "Markdown",
    }),
  );

  // ── /howtouse ─────────────────────────────────────────────────
  bot.onText(/^\/howtouse$/, (msg) =>
    bot.sendMessage(
      msg.chat.id,
      `📖 *How to use ${config.BOT_NAME}*

1️⃣ Send \`/pair <your number>\` (international format, no +)
2️⃣ The bot will send you an 8-digit code
3️⃣ Open WhatsApp → *Linked Devices* → *Link with phone number*
4️⃣ Enter the code shown here

🔁 To unlink: \`/delpair <your number>\`
ℹ️ Check status: \`/checkdevice\``,
      { parse_mode: "Markdown" },
    ),
  );

  // ── /checkdevice ──────────────────────────────────────────────
  bot.onText(/^\/checkdevice$/, (msg) => {
    const list = listPaired();
    bot.sendMessage(
      msg.chat.id,
      list.length
        ? `✅ Active sessions: *${list.length}*\n\n${list.map((n) => {
            const slot = servers.serverOf(n) || servers.serverOf(String(n).replace(/\D/g, ""));
            const placed = servers.occupancy().find((e) => e.server === slot);
            return `• +${n}${placed ? ` — Server N°${placed.server} (${placed.used}/${placed.max})` : ""}`;
          }).join("\n")}`
        : "❌ No active WhatsApp session.",
      { parse_mode: "Markdown" },
    );
  });

  // ── /listpair (admin) ─────────────────────────────────────────
  bot.onText(/^\/listpair$/, (msg) => {
    if (!isAdmin(msg.from.id)) return bot.sendMessage(msg.chat.id, "❌ Admin only.");
    const list = listPaired();
    bot.sendMessage(
      msg.chat.id,
      list.length
        ? `📋 *Paired sessions (${list.length})*\n${list.map((n) => "• +" + n).join("\n")}`
        : "❌ No paired sessions.",
      { parse_mode: "Markdown" },
    );
  });

  // ── /pair <number> ────────────────────────────────────────────
  bot.onText(/^\/pair(?:\s+(.+))?/, async (msg, match) => {
    const chatId = msg.chat.id;
    const num = (match[1] || "").replace(/\D/g, "");
    const server = chosenServers.get(chatId);
    if (!server) {
      return bot.sendMessage(
        chatId,
        "📡 *Choose your server first.*\n\nEach server holds 20 sessions. Use /start and tap a server button.",
        { parse_mode: "Markdown", reply_markup: serverButtons() },
      );
    }
    if (!num) {
      pairingStates.set(chatId, { awaiting: true, server });
      return bot.sendMessage(chatId, `📱 Send your WhatsApp number (international format, e.g. \`24206XXXXXX\`) for *Server N°${server}*.`, { parse_mode: "Markdown" });
    }
    await launchPairing(bot, chatId, num, server);
  });

  // ── /delpair <number> ─────────────────────────────────────────
  bot.onText(/^\/delpair(?:\s+(.+))?/, async (msg, match) => {
    const num = (match[1] || "").replace(/\D/g, "");
    if (!num) return bot.sendMessage(msg.chat.id, "❌ Usage: `/delpair 242xxxxxxxx`", { parse_mode: "Markdown" });
    try {
      await stopWhatsApp(num);
      await bot.sendMessage(msg.chat.id, `✅ Session for *+${num}* deleted.`, { parse_mode: "Markdown" });
    } catch (e) {
      await bot.sendMessage(msg.chat.id, `❌ ${e.message}`);
    }
  });

  // ── /delallsession (admin) ────────────────────────────────────
  // Supprime TOUTES les sessions WhatsApp (sockets + dossiers auth_info).
  // Double confirmation obligatoire pour éviter un effacement accidentel.
  bot.onText(/^\/delallsession(?:@\w+)?(?:\s+(\S+))?$/i, async (msg, match) => {
    const chatId = msg.chat.id;
    if (!isAdmin(msg.from.id)) return bot.sendMessage(chatId, "❌ Admin only.");

    const arg = (match[1] || "").toLowerCase();
    const list = listPaired();

    if (arg !== "confirm") {
      return bot.sendMessage(
        chatId,
        [
          "⚠️ *SUPPRIMER TOUTES LES SESSIONS*",
          "",
          list.length
            ? `Sessions connectées : *${list.length}*\n${list.map((n) => "• +" + n).join("\n")}`
            : "Aucune session active, mais des dossiers peuvent rester sur le disque.",
          "",
          "Cette action déconnecte tous les WhatsApp et efface leurs fichiers de session.",
          "Elle est *irréversible* : il faudra refaire un couplage pour chaque numéro.",
          "",
          "Pour confirmer, envoie :",
          "`/delallsession confirm`",
        ].join("\n"),
        { parse_mode: "Markdown" },
      );
    }

    const progress = await bot.sendMessage(chatId, "🧹 Suppression des sessions en cours...");
    try {
      const details = await deleteAllSessions();
      const lines = [
        "✅ *Toutes les sessions ont été supprimées*",
        "",
        `• Sockets fermés : *${details.stopped}*`,
        `• Dossiers effacés : *${details.removed}*`,
      ];
      if (details.errors.length) {
        lines.push("", "⚠️ Erreurs :", ...details.errors.slice(0, 5).map((e) => `• ${e}`));
      }
      lines.push("", "Tu peux refaire un couplage avec /pair ou la page web.");
      await bot.editMessageText(lines.join("\n"), {
        chat_id: chatId,
        message_id: progress.message_id,
        parse_mode: "Markdown",
      });
    } catch (error) {
      await bot.editMessageText(`❌ Échec : ${error.message}`, {
        chat_id: chatId,
        message_id: progress.message_id,
      });
    }
  });

  // ── GROUP MANAGER commands (info pour le user) ────────────────
  const groupHelp = (cmd) => `ℹ️ \`/${cmd}\` is a *WhatsApp* group command. Use it inside a WhatsApp group where ${config.BOT_NAME} is connected, with prefix \`${config.PREFIX}\` (example: \`${config.PREFIX}${cmd}\`).`;
  ["promote", "mute", "getalladmins", "groupinfo", "tagadmin", "tagall"].forEach((c) => {
    bot.onText(new RegExp(`^/${c}$`), (msg) =>
      bot.sendMessage(msg.chat.id, groupHelp(c), { parse_mode: "Markdown" }),
    );
  });

  // ── /ban (admin) : envoie des warnings sur WhatsApp ──────────
  // Usage: /ban <numero_whatsapp> [count]
  // Le numéro est un numéro WhatsApp (format international sans +),
  // PAS un Telegram chat_id. Exemple : /ban 24206XXXXXX 20
  bot.onText(/^\/ban(?:\s+(\S+))?(?:\s+(\d+))?$/, async (msg, match) => {
    if (!isAdmin(msg.from.id)) return bot.sendMessage(msg.chat.id, "❌ Admin only.");
    const rawTarget = match[1];
    const target = (rawTarget || "").replace(/\D/g, "");
    const count = Math.min(parseInt(match[2] || "20", 10), 100);
    if (!target) {
      return bot.sendMessage(
        msg.chat.id,
        "⚖️ *BAN — anti-abuse (WhatsApp)*\nUsage: `/ban <whatsapp_number> [count]`\nExample: `/ban 24206XXXXXX 20`\n\nSends a warning spam to a WhatsApp account that breaks the terms of service.\nAdmin only.",
        { parse_mode: "Markdown" },
      );
    }
    if (target.length < 8) {
      return bot.sendMessage(msg.chat.id, "❌ Invalid WhatsApp number (international format without +).");
    }
    await bot.sendMessage(msg.chat.id, `🚨 Ban WhatsApp \`+${target}\` (${count} warnings)...`, { parse_mode: "Markdown" });
    try {
      const ok = await sendWhatsAppBan(target, count);
      await bot.sendMessage(msg.chat.id, `✅ Delivered ${ok}/${count} warnings to *+${target}* on WhatsApp.`, { parse_mode: "Markdown" });
    } catch (e) {
      await bot.sendMessage(msg.chat.id, `❌ ${e.message}`);
    }
  });

  // ── /owner ────────────────────────────────────────────────────
  bot.onText(/^\/owner$/, (msg) =>
    bot.sendMessage(msg.chat.id, `👨‍💻 *Dev:* ${config.DEV}${(config.OWNERS || []).length ? `\n📞 +${config.OWNERS.join(" , +")}` : ""}`, {
      parse_mode: "Markdown",
    }),
  );

  // ── /stop: opt out of Telegram broadcasts ─────────────────────
  bot.onText(/^\/(?:stop|unsubscribe)(?:@\w+)?$/i, async (msg) => {
    if (msg.chat?.type !== "private") {
      return bot.sendMessage(msg.chat.id, "ℹ️ Les annonces sont envoyées en privé. Utilisez /stop dans le chat privé avec le bot.");
    }
    try {
      const removed = removeTelegramSubscriber(msg.chat.id);
      await bot.sendMessage(msg.chat.id, removed ? "✅ Vous ne recevrez plus les annonces Telegram." : "ℹ️ Vous n’étiez pas inscrit aux annonces.");
    } catch (error) {
      console.error("❌ Telegram unsubscribe failed:", error.message);
      await bot.sendMessage(msg.chat.id, "❌ Impossible de modifier votre inscription pour le moment.");
    }
  });

  // ── /broadcast (admin): send only to private Telegram users who used /start ──
  bot.onText(/^\/broadcast(?:\s+([\s\S]+))?$/, async (msg, match) => {
    if (!isAdmin(msg.from.id)) return bot.sendMessage(msg.chat.id, "❌ Admin only.");
    const text = (match[1] || "").trim();
    if (!text) {
      return bot.sendMessage(
        msg.chat.id,
        "📢 BROADCAST TELEGRAM\nUsage: /broadcast <message>\n\nEnvoie le texte aux utilisateurs privés qui ont démarré le bot avec /start.\n/stop permet de se désinscrire.\nAdmin only.",
      );
    }
    const payload = `📢 ${config.BOT_NAME}\n\n${text}\n\nEnvoyez /stop pour vous désinscrire.`;
    if (payload.length > 4096) {
      return bot.sendMessage(msg.chat.id, "❌ Le message dépasse la limite Telegram de 4096 caractères.");
    }
    let subscribers;
    try {
      subscribers = listTelegramSubscribers();
    } catch (error) {
      console.error("❌ Telegram subscriber list unavailable:", error.message);
      return bot.sendMessage(msg.chat.id, "❌ Impossible de lire la liste des abonnés Telegram.");
    }
    if (!subscribers.length) {
      return bot.sendMessage(msg.chat.id, "ℹ️ Aucun abonné Telegram enregistré. Les utilisateurs doivent envoyer /start au bot pour recevoir les annonces.");
    }
    await bot.sendMessage(msg.chat.id, `📡 Envoi du broadcast Telegram à ${subscribers.length} utilisateur(s)...`);
    let sent = 0;
    let failed = 0;
    let removed = 0;
    for (let index = 0; index < subscribers.length; index++) {
      const subscriberId = subscribers[index];
      try {
        await bot.sendMessage(subscriberId, payload);
        sent++;
      } catch (error) {
        failed++;
        const errorCode = Number(error?.response?.body?.error_code || error?.response?.data?.error_code || 0);
        if (errorCode === 403) {
          try { if (removeTelegramSubscriber(subscriberId)) removed++; }
          catch (storeError) { console.error("❌ Could not remove blocked Telegram subscriber:", storeError.message); }
        }
        console.warn("⚠️ Telegram broadcast delivery failed; error code:", errorCode || "unknown");
      }
      if (index + 1 < subscribers.length) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    await bot.sendMessage(
      msg.chat.id,
      `✅ Broadcast Telegram terminé.\nEnvoyés : ${sent}\nÉchecs : ${failed}\nDésinscrits (bot bloqué) : ${removed}`,
    );
  });


  // ── Catch numéro libre après bouton "Connect WhatsApp" ────────
  bot.on("message", async (msg) => {
    if (!msg.text || msg.text.startsWith("/")) return;
    const state = pairingStates.get(msg.chat.id);
    if (!state?.awaiting) return;
    const num = msg.text.replace(/\D/g, "");
    if (num.length < 8) return bot.sendMessage(msg.chat.id, "❌ Invalid number.");
    const server = state.server || chosenServers.get(msg.chat.id) || null;
    pairingStates.delete(msg.chat.id);
    await launchPairing(bot, msg.chat.id, num, server);
  });

  return bot;
}

// Lance le pairing WhatsApp et renvoie le code à l'utilisateur Telegram
async function launchPairing(bot, chatId, phoneNumber, server) {
  const slot = servers.isValidServer(server) ? server : chosenServers.get(chatId);
  if (!slot) {
    return bot.sendMessage(
      chatId,
      "📡 *Choose your server first.*\n\nEach server holds 20 sessions. Use /start and tap a server button.",
      { parse_mode: "Markdown", reply_markup: serverButtons() },
    );
  }
  if (!servers.hasCapacity(slot, phoneNumber)) {
    return bot.sendMessage(
      chatId,
      `🚫 *Server N°${slot} is full* (${servers.MAX_PER_SERVER} sessions).\n\nChoose another server below.`,
      { parse_mode: "Markdown", reply_markup: serverButtons() },
    );
  }

  // La session est rangée dans le dossier du serveur choisi. Un numéro déjà
  // enregistré ailleurs est déplacé (jamais deux dossiers pour un compte).
  const knownFolder = servers.authSubdirFor(phoneNumber);
  const targetFolder = servers.folderFor(slot, phoneNumber);
  if (knownFolder && knownFolder !== targetFolder && !knownFolder.startsWith("qr-")) {
    try {
      const root = require("./paths").AUTH_ROOT;
      const from = require("path").join(root, knownFolder);
      const to = require("path").join(root, targetFolder);
      if (fs.existsSync(from)) {
        require("./paths").ensureDir(require("path").dirname(to));
        if (fs.existsSync(to)) fs.rmSync(to, { recursive: true, force: true });
        fs.renameSync(from, to);
      }
    } catch (error) {
      console.error("❌ Telegram session move error:", error.message);
    }
  }
  servers.assign(phoneNumber, slot, targetFolder);

  await bot.sendMessage(chatId, `⏳ Generating pairing code for *+${phoneNumber}* on *Server N°${slot}* ...`, { parse_mode: "Markdown" });
  try {
    await startWhatsApp({
      phoneNumber,
      authSubdir: targetFolder,
      onPairingCode: async (code, err) => {
        if (err || !code) {
          return bot.sendMessage(chatId, `❌ Pairing error: ${err?.message || "code not generated"}`);
        }
        await bot.sendMessage(
          chatId,
          `✅ *WhatsApp pairing code — Server N°${slot}*\n\n🔑 \`${code}\`\n\n📲 Open WhatsApp → *Linked Devices* → *Link a device* → *Link with phone number* → enter the code.\n\n⚠️ The code is valid ~60s and WhatsApp shows a *one-time* notification on the phone. If it does not appear: close WhatsApp from the recent apps, reopen it, then check **Linked devices** — the code can also be typed manually.`,
          { parse_mode: "Markdown" },
        );
      },
    });
  } catch (e) {
    await bot.sendMessage(chatId, `❌ Error: ${e.message}`);
  }
}

module.exports = { startTelegram };
