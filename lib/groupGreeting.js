// Messages d'accueil / départ des groupes WhatsApp.
// Source unique : utilisé par lib/whatsapp.js (événement group-participants.update).
//
// Les textes suivent la langue choisie avec `.lang` (fr / en / ln / es) :
// seuls les libellés changent, la mise en forme reste identique.

const i18n = require("./i18n");

function smallCaps(value) {
  const MAP = { a: "ᴀ", b: "ʙ", c: "ᴄ", d: "ᴅ", e: "ᴇ", f: "ꜰ", g: "ɢ", h: "ʜ", i: "ɪ", j: "ᴊ", k: "ᴋ", l: "ʟ", m: "ᴍ", n: "ɴ", o: "ᴏ", p: "ᴘ", q: "ǫ", r: "ʀ", s: "ꜱ", t: "ᴛ", u: "ᴜ", v: "ᴠ", w: "ᴡ", x: "x", y: "ʏ", z: "ᴢ" };
  return String(value ?? "").replace(/[A-Za-z]/g, (letter) => MAP[letter.toLowerCase()] || letter);
}

const SITE = "dentsu-mini-bot.pages.dev";
const SIGNATURE = "ʙʏ ᴅᴇɴᴛsᴜ'sᴘʀᴏᴊᴇᴄᴛ ⃝⃘̉̉⃝⃪";

// Icône de chaque événement (le libellé vient de i18n).
const EVENT_ICON = { add: "🎉", remove: "👋" };

// meta      : objet groupMetadata de Baileys (subject, participants...)
// member    : nom affiché du membre (peut être vide)
// phone     : numéro (sans @s.whatsapp.net) pour la mention
// eventTime : date formatée (Africa/Brazzaville)
// action    : "add" | "remove"
function buildGroupGreeting({ action = "add", meta, member = "", phone = "", eventTime = "" } = {}) {
  const participants = Array.isArray(meta?.participants) ? meta.participants : [];
  const admins = participants.filter((p) => p?.admin === "admin" || p?.admin === "superadmin").length;
  const total = participants.length;
  // ᴍᴇᴍʙᴇʀs = simples membres (hors admins) ; ᴛᴏᴛᴀʟ = tous les participants.
  const members = Math.max(total - admins, 0);
  const isJoin = action !== "remove";
  const groupName = String(meta?.subject || i18n.t("greeting.defaultGroup"))
    .replace(/\s+/g, " ").trim().slice(0, 100);
  const display = String(member || "").replace(/\s+/g, " ").trim().slice(0, 60);
  const icon = EVENT_ICON[isJoin ? "add" : "remove"];
  const title = i18n.t(isJoin ? "greeting.add" : "greeting.remove");
  const who = display || (phone ? `@${phone}` : i18n.t("greeting.member"));

  return [
    `┌ ❏ ⫹⫺  ${icon} ${title} · ${who}`,
    "",
    "⫹⫺ ▰▰▰▰▰▰ ⫹⫺",
    `➠ ${i18n.t("greeting.group")} : ${groupName}`,
    `➠ ${i18n.t("greeting.admin")} : ${admins}`,
    `➠ ${i18n.t("greeting.date")} : ${eventTime}`,
    `➠ ${i18n.t("greeting.members")} : ${members}`,
    `➠ ${i18n.t("greeting.total")} : ${total}`,
    "╭──⧼▰▰▰▰◈",
    `┆❏ ${i18n.t("greeting.username")} : ${phone ? `@${phone}` : "—"}${display ? ` · ${smallCaps(display)}` : ""}`,
    "╰──⧼▰▰▰▰◈",
    `вoт : ${SITE}`,
    "",
    `> ${SIGNATURE}`,
  ].join("\n");
}

module.exports = { buildGroupGreeting, smallCaps, SITE };
