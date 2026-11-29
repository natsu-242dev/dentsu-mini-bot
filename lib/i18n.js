/*
┏━━━━━━━━━━━━━━━┓
┃  DENTSU MINI BOT
┣━━━━━━━━━━━━━━━┛
┃ Langue du bot — 2 langues seulement : français (fr) et anglais (en)
┃
┃ La langue est choisie par la personne jumelée avec `.lang fr` ou
┃ `.lang en`, puis RESTE enregistrée : elle survit aux redémarrages
┃ (fichier dans le dossier de données persistantes) et s'applique à
┃ toutes les réponses du bot.
┗━━━━━━━━━━━━━━━┛
*/

const fs = require("fs");
const path = require("path");

const LANGS = ["fr", "en"];
const DEFAULT_LANG = "fr";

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
    fs.writeFileSync(FILE, JSON.stringify({ lang: current, updatedAt: new Date().toISOString() }, null, 2));
  } catch (error) {
    console.warn("i18n: langue non enregistrée —", error.message);
  }
}

function getLang() { return current; }

function normalize(value) {
  const raw = String(value || "").trim().toLowerCase();
  if (!raw) return "";
  if (raw.startsWith("fr") || raw === "français" || raw === "francais") return "fr";
  if (raw.startsWith("en") || raw === "english" || raw === "anglais") return "en";
  return "";
}

function setLang(value) {
  const lang = normalize(value);
  if (!lang) return null;
  current = lang;
  save();
  return current;
}

// ── Textes ────────────────────────────────────────────────────
const STRINGS = {
  fr: {
    "lang.current": "🌍 Langue actuelle : *français*",
    "lang.changed": "✅ Langue changée : *français*. Le bot répondra en français.",
    "lang.usage": "🌍 Utilisation : *.lang fr* ou *.lang en*\nLangue actuelle : *français*",
    "lang.ownerOnly": "🔒 Seule la personne jumelée au bot peut changer la langue.",
    "lang.bad": "❌ Langue inconnue. Deux choix seulement : *fr* ou *en*.",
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
  },
  en: {
    "lang.current": "🌍 Current language: *English*",
    "lang.changed": "✅ Language changed: *English*. The bot will reply in English.",
    "lang.usage": "🌍 Usage: *.lang fr* or *.lang en*\nCurrent language: *English*",
    "lang.ownerOnly": "🔒 Only the paired account can change the language.",
    "lang.bad": "❌ Unknown language. Only two choices: *fr* or *en*.",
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

// Le mode self/public est un réglage persistant, comme la langue : on le
// relit au démarrage pour qu'un redémarrage ne remette pas le bot en public
// sans que le propriétaire l'ait demandé.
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

module.exports = { LANGS, DEFAULT_LANG, getLang, setLang, normalize, t, STRINGS, saveMode, loadMode };
