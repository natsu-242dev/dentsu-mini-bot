/*
┏━━━━━━━━━━━━━━━┓
┃  DENTSU MINI BOT
┣━━━━━━━━━━━━━━━┛
┃ Langue du bot — 4 langues : français (fr), anglais (en), lingala (ln)
┃ et espagnol (es).
┃
┃ La langue est choisie par la personne jumelée avec `.lang fr`, `.lang en`,
┃ `.lang ln` ou `.lang es`, puis RESTE enregistrée : elle survit aux
┃ redémarrages (fichier dans le dossier de données persistantes) et
┃ s'applique au menu, à l'écran de chargement, aux messages d'accueil de
┃ groupe et aux réponses du bot.
┗━━━━━━━━━━━━━━━┛
*/

const fs = require("fs");
const path = require("path");

const LANGS = ["fr", "en", "ln", "es"];
const DEFAULT_LANG = "fr";

// Nom affiché et drapeau de chaque langue (utilisés par `.lang`).
// Locale utilisée pour les dates (accueil de groupe, etc.).
const LANG_LOCALE = {
  fr: "fr-FR",
  en: "en-GB",
  ln: "fr-CD",
  es: "es-ES",
};

const LANG_META = {
  fr: { name: "français", flag: "🇫🇷" },
  en: { name: "English", flag: "🇬🇧" },
  ln: { name: "lingála", flag: "🇨🇬" },
  es: { name: "español", flag: "🇪🇸" },
};

const FILE = path.join(require("./paths").DATA_ROOT, "bot-language.json");

let current = DEFAULT_LANG;

function load() {
  try {
    if (fs.existsSync(FILE)) {
      const data = JSON.parse(fs.readFileSync(FILE, "utf8"));
      const value = String(data.lang || "").toLowerCase();
      if (LANGS.includes(value)) current = value;
    }
  } catch (error) {
    console.warn("i18n: langue non relue —", error.message);
  }
  return current;
}

function save() {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    let data = {};
    try { data = JSON.parse(fs.readFileSync(FILE, "utf8")); } catch {}
    data.lang = current;
    data.updatedAt = new Date().toISOString();
    fs.writeFileSync(FILE, JSON.stringify(data, null, 2));
  } catch (error) {
    console.warn("i18n: langue non enregistrée —", error.message);
  }
}

function getLang() { return current; }

// Accepte le code (fr/en/ln/es), le nom de la langue, ou un code régional
// (fr-CG, en-US, es-ES…). Renvoie "" si la langue est inconnue.
function normalize(value) {
  const raw = String(value || "").trim().toLowerCase().replace(/[_\s]+/g, "-");
  if (!raw) return "";
  const code = raw.split("-")[0];
  if (LANGS.includes(code)) return code;
  const names = {
    fr: ["francais", "français", "french", "francophone"],
    en: ["english", "anglais", "anglophone"],
    ln: ["lingala", "lingála", "lingaala", "lingala-kg"],
    es: ["espanol", "español", "espagnol", "spanish", "castellano"],
  };
  for (const [lang, list] of Object.entries(names)) {
    if (list.includes(raw)) return lang;
  }
  return "";
}

function setLang(value) {
  const lang = normalize(value);
  if (!lang) return null;
  current = lang;
  save();
  return current;
}

/**
 * Langue par défaut à la connexion du bot : français.
 *
 * Le réglage `langChosen` retient si quelqu'un a déjà choisi une langue avec
 * `.lang`. Une session neuve (nouveau jumelage, redéploiement qui efface les
 * sessions) n'a pas ce réglage : le bot repart donc en français et l'accueil
 * est en français. Ensuite c'est l'utilisateur qui change avec `.lang en`,
 * `.lang ln` ou `.lang es`, et son choix est conservé aux reconnexions.
 */
function resetOnConnect() {
  let chosen = false;
  try {
    if (fs.existsSync(FILE)) {
      const data = JSON.parse(fs.readFileSync(FILE, "utf8"));
      chosen = data.langChosen === true;
      if (!chosen && LANGS.includes(String(data.lang || "").toLowerCase())) {
        // Ancien fichier (avant `langChosen`) : on garde la langue enregistrée.
        current = String(data.lang).toLowerCase();
        chosen = true;
        saveChosen();
      }
    }
  } catch {}
  if (!chosen) {
    current = DEFAULT_LANG;
    save();
  }
  return current;
}

function saveChosen() {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    let data = {};
    try { data = JSON.parse(fs.readFileSync(FILE, "utf8")); } catch {}
    data.lang = current;
    data.langChosen = true;
    data.updatedAt = new Date().toISOString();
    fs.writeFileSync(FILE, JSON.stringify(data, null, 2));
  } catch (error) {
    console.warn("i18n: choix de langue non enregistré —", error.message);
  }
}

// `setLang` est appelé uniquement par `.lang` : c'est donc un vrai choix.
function setLangConfirmed(value) {
  const lang = normalize(value);
  if (!lang) return null;
  current = lang;
  saveChosen();
  return current;
}

// ── Textes ────────────────────────────────────────────────────
const STRINGS = {
  fr: {
    "lang.current": "🌍 Langue actuelle : *français*",
    "lang.changed": "✅ Langue changée : *français*. Le bot répondra en français.",
    "lang.usage": "🌍 Utilisation : *.lang fr* · *.lang en* · *.lang ln* · *.lang es*\nLangue actuelle : *français*",
    "lang.ownerOnly": "🔒 Seule la personne jumelée au bot peut changer la langue.",
    "lang.bad": "❌ Langue inconnue. Quatre choix : *fr* (français), *en* (English), *ln* (lingala), *es* (español).",
    "lang.list": "🌍 Langues disponibles : *fr* français · *en* English · *ln* lingala · *es* español",
    "mode.public": "🌍 Mode *PUBLIC* : tout le monde peut utiliser le bot.",
    "mode.self": "🔒 Mode *SELF* activé : seul le compte jumelé peut utiliser le bot.",
    "mode.ownerOnly": "🔒 Seul le propriétaire peut changer le mode.",
    "on": "activé", "off": "désactivé",
    "toggle.usage": "Utilisation : {prefix}{cmd} on/off — actuel : *{state}*",
    "toggle.on": "✅ {label} *activé*.",
    "toggle.off": "🔕 {label} *désactivé*.",
    "group.only": "❌ Commande utilisable uniquement dans un groupe.",
    "reply.needed": "❌ Réponds à un message avec {prefix}{cmd}.",
    "sticker.toImage": "🖼 Conversion du sticker en image…",
    "noSticker": "❌ Réponds à un sticker avec {prefix}{cmd}.",
    "noImage": "❌ Réponds à une image avec {prefix}{cmd}.",
    "photo.done": "🖼 Voici ton image.",
    "stiker.done": "🧩 Voici ton sticker.",
    "textmaker.usage": "✍️ Utilisation : {prefix}textmaker <texte>",
    "generic.error": "❌ Erreur : {error}",
    "antidelete.restored": "🗑️ Message supprimé par @{user} :\n\n{body}",
    "antibot.kicked": "🤖 @{user} retiré (bot détecté).",
    "antitag.blocked": "🏷️ Mention massive supprimée (@{user}).",
    "antidemote.blocked": "🛡️ @{user} ne peut pas rétrograder un admin.",
    "antidemote.restored": "🛡️ *AntiDemote* — @{user} a été rétabli admin.",
    "antidemote.needBotAdmin": "⚠️ AntiDemote activé, mais le bot doit être *admin* du groupe pour pouvoir rétablir les admins.",
    "antidemote.failed": "❌ AntiDemote n'a pas pu rétablir @{user} (WhatsApp a refusé : {code}).",
    "menu.mode": "ᴍᴏᴅᴇ", "menu.creator": "ᴄʀᴇᴀᴛᴇᴜʀ", "menu.version": "ᴠᴇʀꜱɪᴏɴ",
    "menu.uptime": "ᴜᴘᴛɪᴍᴇ", "menu.user": "ᴜꜱᴇʀ", "menu.public": "Public",
    "menu.language": "ʟᴀɴɢᴜᴇ",
    "loading.status": "ʙᴏᴛ ꜱᴛᴀᴛᴜs", "loading.ready": "Prêt 🟢",
    "loading.user": "ᴜᴛɪʟɪꜱᴀᴛᴇᴜʀ", "loading.version": "ᴠᴇʀꜱɪᴏɴ",
    "loading.wait": " ᴀᴛᴛᴇɴᴛᴇ ᴅᴜ ᴍᴇɴᴜ ꜱᴠᴘ...",
    "connect.subtitle": "ᴅᴇɴᴛsᴜ ᴍɪɴɪ ʙᴏᴛ ᴡʜᴀᴛsᴀᴘᴘ sʏsᴛᴇ̀ᴍᴇ",
    "connect.connected": "*𓅂⃝Welcomed⃝.  / Successful Connected ✅*",
    "connect.alive": "`🕣⃝⃘̉̉⃝⃪Ta session est active 🟢`",
    "connect.desc": "Projet WhatsApp du futur créé par NatsuTech's/Alva'sDev 🇨🇬 · Bot Baileys avec Bug System Crash 🩸",
    "connect.tagline": "• _Sécurisé - Rapide - Fiable_ • Ton assistant WhatsApp  💫",
    "connect.share": "🇫🇷  Aide Dentsuproject à partager ce message",
    "connect.site": "Site de jumelage",
    "connect.telegram": "Jumelage par Telegram",
    "connect.join": "𝗗𝗲𝗻𝘁𝘀𝘂 𝗖𝗼𝗺𝗺𝘂𝗻𝗮𝘁𝗲𝗱 · Rejoins vite",
    "connect.channel1": "Chaîne¹ ⤵️",
    "connect.channel2": "Chaîne² ⤵️",
    "connect.group1": "Groupe¹ ⤵️",
    "connect.madeWith": "Fait avec ❤️ par NatsuTech's/Alva'sDev",
    "greeting.add": "Bienvenue parmi nous", "greeting.remove": "À bientôt",
    "greeting.intro": "dans", "greeting.goodbye": "de", "greeting.member": "membre",
    "greeting.group": "ɢʀᴏᴜᴘᴇ", "greeting.admin": "ᴀᴅᴍɪɴ", "greeting.date": "ᴅᴀᴛᴇ",
    "greeting.members": "ᴍᴇᴍʙʀᴇs", "greeting.total": "ᴛᴏᴛᴀʟ ᴍᴇᴍʙʀᴇs ɢᴄ",
    "greeting.username": "ɴᴏᴍ", "greeting.defaultGroup": "Groupe WhatsApp",
  },
  en: {
    "lang.current": "🌍 Current language: *English*",
    "lang.changed": "✅ Language changed: *English*. The bot will reply in English.",
    "lang.usage": "🌍 Usage: *.lang fr* · *.lang en* · *.lang ln* · *.lang es*\nCurrent language: *English*",
    "lang.ownerOnly": "🔒 Only the paired account can change the language.",
    "lang.bad": "❌ Unknown language. Four choices: *fr* (French), *en* (English), *ln* (Lingala), *es* (Spanish).",
    "lang.list": "🌍 Available languages: *fr* French · *en* English · *ln* Lingala · *es* Spanish",
    "mode.public": "🌍 *PUBLIC* mode: everyone can use the bot.",
    "mode.self": "🔒 *SELF* mode enabled: only the paired account can use the bot.",
    "mode.ownerOnly": "🔒 Only the owner can change the mode.",
    "on": "on", "off": "off",
    "toggle.usage": "Usage: {prefix}{cmd} on/off — current: *{state}*",
    "toggle.on": "✅ {label} *on*.",
    "toggle.off": "🔕 {label} *off*.",
    "group.only": "❌ Group only command.",
    "reply.needed": "❌ Reply to a message with {prefix}{cmd}.",
    "sticker.toImage": "🖼 Converting sticker to image…",
    "noSticker": "❌ Reply to a sticker with {prefix}{cmd}.",
    "noImage": "❌ Reply to an image with {prefix}{cmd}.",
    "photo.done": "🖼 Here is your image.",
    "stiker.done": "🧩 Here is your sticker.",
    "textmaker.usage": "✍️ Usage: {prefix}textmaker <text>",
    "generic.error": "❌ Error: {error}",
    "antidelete.restored": "🗑️ Message deleted by @{user}:\n\n{body}",
    "antibot.kicked": "🤖 @{user} removed (bot detected).",
    "antitag.blocked": "🏷️ Mass mention removed (@{user}).",
    "antidemote.blocked": "🛡️ @{user} cannot demote an admin.",
    "antidemote.restored": "🛡️ *AntiDemote* — @{user} has been restored as admin.",
    "antidemote.needBotAdmin": "⚠️ AntiDemote on, but the bot must be a *group admin* to restore admins.",
    "antidemote.failed": "❌ AntiDemote could not restore @{user} (WhatsApp refused: {code}).",
    "menu.mode": "ᴍᴏᴅᴇ", "menu.creator": "ᴄʀᴇᴀᴛᴏʀ", "menu.version": "ᴠᴇʀꜱɪᴏɴ",
    "menu.uptime": "ᴜᴘᴛɪᴍᴇ", "menu.user": "ᴜꜱᴇʀ", "menu.public": "Public",
    "menu.language": "ʟᴀɴɢᴜᴀɢᴇ",
    "loading.status": "ʙᴏᴛ ꜱᴛᴀᴛᴜꜱ", "loading.ready": "Ready 🟢",
    "loading.user": "ᴜꜱᴇʀ", "loading.version": "ᴠᴇʀꜱɪᴏɴ",
    "loading.wait": " ᴡᴀɪᴛ ғᴏʀ ᴛʜᴇ ᴍᴇɴᴜ ʟᴏᴀᴅɪɴɢ...",
    "connect.subtitle": "ᴅᴇɴᴛsᴜ ᴍɪɴɪ ʙᴏᴛ ᴡʜᴀᴛsᴀᴘᴘ ꜱʏꜱᴛᴇᴍ",
    "connect.connected": "*𓅂⃝Welcomed⃝.  / Successful Connected ✅*",
    "connect.alive": "`🕣⃝⃘̉̉⃝⃪Your session is alive 🟢`",
    "connect.desc": "Future WhatsApp project created by NatsuTech's/Alva'sDev 🇨🇬 · Baileys bot with Bug System Crash 🩸",
    "connect.tagline": "• _Secure - Fast - Reliable_ • Your WhatsApp assistant  💫",
    "connect.share": "🇬🇧  Help Dentsuproject share this message",
    "connect.site": "Pairing website",
    "connect.telegram": "Telegram pairing",
    "connect.join": "𝗗𝗲𝗻𝘁𝘀𝘂 𝗖𝗼𝗺𝗺𝘂𝗻𝗮𝘁𝗲𝗱 · Join fast",
    "connect.channel1": "Channel¹ ⤵️",
    "connect.channel2": "Channel² ⤵️",
    "connect.group1": "Group¹ ⤵️",
    "connect.madeWith": "Made with ❤️ by NatsuTech's/Alva'sDev",
    "greeting.add": "Welcome", "greeting.remove": "Goodbye",
    "greeting.intro": "", "greeting.goodbye": "", "greeting.member": "member",
    "greeting.group": "ɢʀᴏᴜᴘ", "greeting.admin": "ᴀᴅᴍɪɴ", "greeting.date": "ᴅᴀᴛᴇ",
    "greeting.members": "ᴍᴇᴍʙᴇʀꜱ", "greeting.total": "ᴛᴏᴛᴀʟ ɢᴄ ᴍᴇᴍʙᴇʀꜱ",
    "greeting.username": "ᴜꜱᴇʀɴᴀᴍᴇ", "greeting.defaultGroup": "WhatsApp group",
  },
  // Lingala : traduction simple et lisible, sans mélange de français.
  ln: {
    "lang.current": "🌍 Monɔkɔ ya sikáwa : *lingála*",
    "lang.changed": "✅ Monɔkɔ ebongisámí : *lingála*. Bot ekoyanola na lingála.",
    "lang.usage": "🌍 Ndenge ya kosalela : *.lang fr* · *.lang en* · *.lang ln* · *.lang es*\nMonɔkɔ ya sikáwa : *lingála*",
    "lang.ownerOnly": "🔒 Kaka moto oyo asangí bot akokí kobongisa monɔkɔ.",
    "lang.bad": "❌ Monɔkɔ eyebání tɛ́. Pona yango : *fr* (français), *en* (English), *ln* (lingála), *es* (español).",
    "lang.list": "🌍 Minɔkɔ ezalí : *fr* français · *en* English · *ln* lingála · *es* español",
    "mode.public": "🌍 Mode *PUBLIC* : bato nyonso bakokí kosalela bot.",
    "mode.self": "🔒 Mode *SELF* efúngámí : kaka moto oyo asangí akokí kosalela bot.",
    "mode.ownerOnly": "🔒 Kaka mokonzi akokí kobongisa mode.",
    "on": "efúngámí", "off": "ebimísámí",
    "toggle.usage": "Ndenge : {prefix}{cmd} on/off — sikáwa : *{state}*",
    "toggle.on": "✅ {label} *efúngámí*.",
    "toggle.off": "🔕 {label} *ebimísámí*.",
    "group.only": "❌ Komande oyo esalelamaka kaka na kati ya groupe.",
    "reply.needed": "❌ Yanola na message moko na {prefix}{cmd}.",
    "sticker.toImage": "🖼 Kobongisa sticker na image…",
    "noSticker": "❌ Yanola na sticker moko na {prefix}{cmd}.",
    "noImage": "❌ Yanola na image moko na {prefix}{cmd}.",
    "photo.done": "🖼 Elilingi na yo.",
    "stiker.done": "🧩 Sticker na yo.",
    "textmaker.usage": "✍️ Ndenge : {prefix}textmaker <makomi>",
    "generic.error": "❌ Libunga : {error}",
    "antidelete.restored": "🗑️ Message oyo @{user} abolákí :\n\n{body}",
    "antibot.kicked": "🤖 @{user} abimísámí (bot eyebání).",
    "antitag.blocked": "🏷️ Bato mingi babéngámí : ebimísámí (@{user}).",
    "antidemote.blocked": "🛡️ @{user} akokí kokitisa admin tɛ́.",
    "antidemote.restored": "🛡️ *AntiDemote* — @{user} azóngísámí lokola admin.",
    "antidemote.needBotAdmin": "⚠️ AntiDemote efúngámí, kasi bot esengeli kozala *admin* ya groupe mpo na kozongisa ba admin.",
    "antidemote.failed": "❌ AntiDemote ekokí kozongisa @{user} tɛ́ (WhatsApp eboyí : {code}).",
    "menu.mode": "ᴍᴏᴅᴇ", "menu.creator": "ᴍᴏꜱᴀʟɪ", "menu.version": "ᴠᴇʀꜱɪᴏɴ",
    "menu.uptime": "ɴᴛᴀɴɢᴏ", "menu.user": "ᴍᴏᴛᴏ", "menu.public": "Bǎna nyonso",
    "menu.language": "ᴍᴏɴᴏᴋᴏ",
    "loading.status": "ʙᴏᴛ ꜱᴛᴀᴛᴜꜱ", "loading.ready": "Ezali pona 🟢",
    "loading.user": "ᴍᴏᴛᴏ", "loading.version": "ᴠᴇʀꜱɪᴏɴ",
    "loading.wait": " ᴢᴇʟᴀ ᴍᴇɴᴜ...",
    "connect.subtitle": "ᴅᴇɴᴛꜱᴜ ᴍɪɴɪ ʙᴏᴛ ꜱʏꜱᴛᴇᴍ ᴡʜᴀᴛꜱᴀᴘᴘ",
    "connect.connected": "*𓅂⃝Boyei malamu⃝.  / Connexion esalámí ✅*",
    "connect.alive": "`🕣⃝⃘̉̉⃝⃪Session na yo ezalí na bomɔi 🟢`",
    "connect.desc": "Projet WhatsApp ya mikɔlɔ mwa liboso, esálámí na NatsuTech's/Alva'sDev 🇨🇬 · Bot Baileys na Bug System Crash 🩸",
    "connect.tagline": "• _Ekebisámí - Mbangá - Elongóbí_ • Mosalisi na yo ya WhatsApp  💫",
    "connect.share": "🇨🇬  Sasola Dentsuproject mpo na kopanza message oyo",
    "connect.site": "Site ya bokangami",
    "connect.telegram": "Bokangami na Telegram",
    "connect.join": "𝗗𝗲𝗻𝘁𝘀𝘂 𝗖𝗼𝗺𝗺𝘂𝗻𝗮𝘁𝗲𝗱 · Kóta noki",
    "connect.channel1": "Chaîne¹ ⤵️",
    "connect.channel2": "Chaîne² ⤵️",
    "connect.group1": "Groupe¹ ⤵️",
    "connect.madeWith": "Esálámí na ❤️ na NatsuTech's/Alva'sDev",
    "greeting.add": "Boyei malamu", "greeting.remove": "Tíkálá malamu",
    "greeting.intro": "na kati ya", "greeting.goodbye": "na", "greeting.member": "moto",
    "greeting.group": "ɢʀᴏᴜᴘᴇ", "greeting.admin": "ᴀᴅᴍɪɴ", "greeting.date": "ᴍᴏᴋᴏʟᴏ",
    "greeting.members": "ʙᴀᴛᴏ", "greeting.total": "ᴛᴏᴛᴀʟ ᴢᴀ ɢᴄ",
    "greeting.username": "ɴᴏᴍʙʀᴇ", "greeting.defaultGroup": "Groupe ya WhatsApp",
  },
  es: {
    "lang.current": "🌍 Idioma actual : *español*",
    "lang.changed": "✅ Idioma cambiado: *español*. El bot responderá en español.",
    "lang.usage": "🌍 Uso: *.lang fr* · *.lang en* · *.lang ln* · *.lang es*\nIdioma actual: *español*",
    "lang.ownerOnly": "🔒 Solo la cuenta vinculada puede cambiar el idioma.",
    "lang.bad": "❌ Idioma desconocido. Cuatro opciones: *fr* (francés), *en* (inglés), *ln* (lingala), *es* (español).",
    "lang.list": "🌍 Idiomas disponibles: *fr* francés · *en* inglés · *ln* lingala · *es* español",
    "mode.public": "🌍 Modo *PÚBLICO*: todos pueden usar el bot.",
    "mode.self": "🔒 Modo *SELF* activado: solo la cuenta vinculada puede usar el bot.",
    "mode.ownerOnly": "🔒 Solo el propietario puede cambiar el modo.",
    "on": "activado", "off": "desactivado",
    "toggle.usage": "Uso: {prefix}{cmd} on/off — actual: *{state}*",
    "toggle.on": "✅ {label} *activado*.",
    "toggle.off": "🔕 {label} *desactivado*.",
    "group.only": "❌ Comando solo para grupos.",
    "reply.needed": "❌ Responde a un mensaje con {prefix}{cmd}.",
    "sticker.toImage": "🖼 Convirtiendo el sticker en imagen…",
    "noSticker": "❌ Responde a un sticker con {prefix}{cmd}.",
    "noImage": "❌ Responde a una imagen con {prefix}{cmd}.",
    "photo.done": "🖼 Aquí tienes tu imagen.",
    "stiker.done": "🧩 Aquí tienes tu sticker.",
    "textmaker.usage": "✍️ Uso: {prefix}textmaker <texto>",
    "generic.error": "❌ Error: {error}",
    "antidelete.restored": "🗑️ Mensaje eliminado por @{user}:\n\n{body}",
    "antibot.kicked": "🤖 @{user} eliminado (bot detectado).",
    "antitag.blocked": "🏷️ Mención masiva eliminada (@{user}).",
    "antidemote.blocked": "🛡️ @{user} no puede degradar a un admin.",
    "antidemote.restored": "🛡️ *AntiDemote* — @{user} ha sido restaurado como admin.",
    "antidemote.needBotAdmin": "⚠️ AntiDemote activado, pero el bot debe ser *admin* del grupo para restaurar admins.",
    "antidemote.failed": "❌ AntiDemote no pudo restaurar a @{user} (WhatsApp rechazó: {code}).",
    "menu.mode": "ᴍᴏᴅᴏ", "menu.creator": "ᴄʀᴇᴀᴅᴏʀ", "menu.version": "ᴠᴇʀꜱɪᴏɴ",
    "menu.uptime": "ᴛɪᴇᴍᴘᴏ", "menu.user": "ᴜꜱᴜᴀʀɪᴏ", "menu.public": "Público",
    "menu.language": "ɪᴅɪᴏᴍᴀ",
    "loading.status": "ʙᴏᴛ ꜱᴛᴀᴛᴜꜱ", "loading.ready": "Listo 🟢",
    "loading.user": "ᴜꜱᴜᴀʀɪᴏ", "loading.version": "ᴠᴇʀꜱɪᴏ́ɴ",
    "loading.wait": " ᴇꜱᴘᴇʀᴀ ᴇʟ ᴍᴇɴᴜ...",
    "connect.subtitle": "ᴅᴇɴᴛꜱᴜ ᴍɪɴɪ ʙᴏᴛ ꜱɪꜱᴛᴇᴍᴀ ᴅᴇ ᴡʜᴀᴛꜱᴀᴘᴘ",
    "connect.connected": "*𓅂⃝Bienvenido⃝.  / Conexión exitosa ✅*",
    "connect.alive": "`🕣⃝⃘̉̉⃝⃪Tu sesión está activa 🟢`",
    "connect.desc": "Proyecto de WhatsApp del futuro creado por NatsuTech's/Alva'sDev 🇨🇬 · Bot Baileys con Bug System Crash 🩸",
    "connect.tagline": "• _Seguro - Rápido - Fiable_ • Tu asistente de WhatsApp  💫",
    "connect.share": "🇪🇸  Ayuda a Dentsuproject a compartir este mensaje",
    "connect.site": "Sitio de vinculación",
    "connect.telegram": "Vinculación por Telegram",
    "connect.join": "𝗗𝗲𝗻𝘁𝘀𝘂 𝗖𝗼𝗺𝗺𝘂𝗻𝗮𝘁𝗲𝗱 · Únete rápido",
    "connect.channel1": "Canal¹ ⤵️",
    "connect.channel2": "Canal² ⤵️",
    "connect.group1": "Grupo¹ ⤵️",
    "connect.madeWith": "Hecho con ❤️ por NatsuTech's/Alva'sDev",
    "greeting.add": "Bienvenido", "greeting.remove": "Hasta pronto",
    "greeting.intro": "", "greeting.goodbye": "", "greeting.member": "miembro",
    "greeting.group": "ɢʀᴜᴘᴏ", "greeting.admin": "ᴀᴅᴍɪɴ", "greeting.date": "ꜰᴇᴄʜᴀ",
    "greeting.members": "ᴍɪᴇᴍʙʀᴏꜱ", "greeting.total": "ᴛᴏᴛᴀʟ ᴅᴇʟ ɢʀᴜᴘᴏ",
    "greeting.username": "ɴᴏᴍʙʀᴇ", "greeting.defaultGroup": "Grupo de WhatsApp",
  },
};

/**
 * Traduit une clé dans la langue courante.
 * Les variables {nom} sont remplacées par les valeurs de `vars`.
 */
function t(key, vars = {}) {
  const table = STRINGS[current] || STRINGS[DEFAULT_LANG];
  const fallback = STRINGS[DEFAULT_LANG];
  let text = table[key] ?? fallback[key] ?? key;
  for (const [name, value] of Object.entries(vars)) {
    text = text.split(`{${name}}`).join(String(value));
  }
  return text;
}

// ── Mode self/public (réglage persistant, indépendant de la langue) ──
function loadMode() {
  try {
    if (!fs.existsSync(FILE)) return;
    const data = JSON.parse(fs.readFileSync(FILE, "utf8"));
    if (typeof data.self === "boolean") require("./state").setSelfMode(data.self);
  } catch {}
}

function saveMode(on) {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    let data = {};
    try { data = JSON.parse(fs.readFileSync(FILE, "utf8")); } catch {}
    data.self = Boolean(on);
    data.updatedAt = new Date().toISOString();
    fs.writeFileSync(FILE, JSON.stringify(data, null, 2));
  } catch (error) {
    console.warn("i18n: mode non enregistré —", error.message);
  }
}

load();
loadMode();

function getLocale() { return LANG_LOCALE[current] || LANG_LOCALE[DEFAULT_LANG]; }

module.exports = {
  LANGS, DEFAULT_LANG, LANG_META, LANG_LOCALE, getLocale,
  getLang, setLang: setLangConfirmed, setLanguageOnly: setLang, normalize, t, STRINGS,
  resetOnConnect,
  saveMode, loadMode,
};
