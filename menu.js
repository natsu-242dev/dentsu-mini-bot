/*
┏━━━━━━━━━━━━━━━┓
┃  DENTSU MINI BOT
┣━━━━━━━━━━━━━━━┛
┃whatsapp : bot public
┃owner : DENTSU MINI BOT
┃Dev : NatsuTech's Dev 🇨🇬
┗━━━━━━━━━━━━━━━┛
*/

const config = require("./config");
const { spawnSync } = require("child_process");
const i18n = require("./lib/i18n");
const state = require("./lib/state");

const SMALL_CAPS = { a: "ᴀ", b: "ʙ", c: "ᴄ", d: "ᴅ", e: "ᴇ", f: "ꜰ", g: "ɢ", h: "ʜ", i: "ɪ", j: "ᴊ", k: "ᴋ", l: "ʟ", m: "ᴍ", n: "ɴ", o: "ᴏ", p: "ᴘ", q: "ǫ", r: "ʀ", s: "ꜱ", t: "ᴛ", u: "ᴜ", v: "ᴠ", w: "ᴡ", x: "x", y: "ʏ", z: "ᴢ" };
function smallCaps(value) { return String(value ?? "").replace(/[A-Za-z]/g, (letter) => SMALL_CAPS[letter.toLowerCase()] || letter); }
const CURATED_COMMANDS = new Set(["menu","help","ping","alive","runtime","uptime","infobot","owner","pair","setpp","ban","unban","block","unblock","self","public","approuveall","play","song","tiktok","fb","ytmp4","ytmp3","apk","instagram","gitclone","mediafire","spotify","movie","yts","ytsearch","shorturl","qrcode","say","bible","tourl","vv","vv2","toimg","tomp3","sticker","s","photo","stiker","getpp","hidetag","tagall","tagadmin","getalladmins","groupinfo","promote","demote","kick","kickall","kickall2","mute","unmute","open","close","join","left","add","creategroup","resetlink","grouplink","listadmins","members","antilink","welcome","tag","glitchtext","writetext","advancedglow","typographytext","pixelglitch","neonglitch","flagtext","flag3dtext","logomaker","cartoonstyle","watercolortext","blackpinklogo","gradienttext","gfx","gfx2","gfx3","ai","gpt","bot","ask","natsu","rps","guess","coin","dice","hangman","tictactoe","joke","truth","dare","advice","funfact","dog","cat","meme","trivia","weather","translate","lyrics","auto-react","idch","fancy","genpass","calculate","wiki","dictionary","time","recipe","book","remind","myip","iplookup","currency","sciencefact","rejecteall","approve","reject","antispam","antibot","antitag","antidelete","antidemote","statusgc","bugmenu","bug","bugreport","report","menuhelp","lang","idch","fancy","blague","compliment","wallpapers","textmaker","crash-io","delay-ui","void-crash","fc-close","darkinv","spam-pair","crash-andro"]);


function uptime(sec) {
  sec = Math.floor(sec);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return `${h}h ${m}m ${s}s`;
}

// ── Sections du menu WhatsApp ──────────────────────────────────
const SECTIONS = [
  { icon: "👑", name: "OWNER", items: [
    "setpp","owner","ban","unban","block","unblock","alive","pair",
    "ping","speed","runtime","self","public",
  ]},
  { icon: "📥", name: "DOWNLOAD", items: [
    "play","play2","song","vv","vv2","tiktok","tt","toimg","ytsearch","yts",
    "spotify","movie","tomp3","tomp4","tourl","url","apk","mediafire",
    "pdftotext","qrcode","shorturl","say","bible","fb","facebook",
    "ytmp4","ytmp3","video","instagram","ig","gitclone","aiimg",
  ]},
  { icon: "👥", name: "GROUP", items: [
    "hidetag","htag","tagall","demote","promote","mute","unmute","open","close",
    "join","kick","left","add","creategroup","resetlink","pair","tag",
    "listadmins","members","closetime","opentime","antilink","grouplink",
    "kickadmins","kickall","kickall2","welcome","approveall","approuveall","rejectall","statusgc",
    "antibot","antitag","antidelete","antidemote",
  ]},
  { icon: "🖼️", name: "EPHOTO", items: [
    "glitchtext","writetext","advancedglow","typographytext","pixelglitch",
    "neonglitch","flagtext","flag3dtext","deletingtext","blackpinkstyle",
    "glowingtext","underwatertext","logomaker","cartoonstyle","papercutstyle",
    "watercolortext","effectclouds","blackpinklogo","gradienttext","summerbeach",
    "luxurygold","multicoloredneon","sandsummer","galaxywallpaper","style1917",
    "makingneon","royaltext","freecreate","galaxystyle","createlogo","lighteffects",
  ]},
  { icon: "🧩", name: "STICKER", items: [
    "sticker","cry","kill","hug","happy","dance","handhold","highfive","slap",
    "kiss","blush","bite","cuddle","furbrat","shinobu","bonk","pat","nom",
    "photo","stiker",
  ]},
  { icon: "🎨", name: "LOGO", items: [
    "gfx","gfx2","gfx3","gfx4","gfx5","gfx6","gfx7","gfx8","gfx9","gfx10","gfx11","gfx12",
  ]},
  { icon: "🤖", name: "AI", items: [
    "ai","gpt","gpt4","openai","xxai","chatgpt","bot","ask","natsu",
  ]},
  { icon: "🎮", name: "PLAYER", items: [
    "rps","guess","coin","dice","hangman","tictactoe",
  ]},
  { icon: "🗣️", name: "VOICE", items: [
    "bass","blown","earrape","deep","fast","nightcore","reverse","robot","slow","smooth","squirrel",
  ]},
  { icon: "🎲", name: "ADVER", items: [
    "8ball","trivia","joke","truth","dare","meme","advice","urban","moviequote",
    "funfact","dog","cat","fact","coffee",
  ]},
  { icon: "🔞", name: "+18", items: [
    "hentai","waifu","neko","trap","blowjob","paptt",
  ]},
  { icon: "🩸", name: "BUG MENU", items: [
    "crash-io","delay-ui","void-crash","fc-close","darkinv","spam-pair","crash-andro",
  ]},
  { icon: "🩸", name: "BUG", items: [
    "bugmenu","bug","bugreport","report",
  ]},
  { icon: "ℹ️", name: "TOOL / HELP", items: [
    "lang","idch","react-ch","auto-react","jid","dictionary","getpp","wiki","aiimg","qc","readqr",
    "genpass","myip","iplookup","currency","time","recipe","horoscope","book",
    "remind","mathfact","sciencefact","calculate","weather",
  ]},
];

// ── Sections du menu TELEGRAM (ordonnées proprement) ───────────
const TG_SECTIONS = [
  { icon: "🔗", name: "ᴡʜᴀᴛsᴀᴘᴘ ᴄᴏɴɴᴇᴄᴛɪᴏɴ", items: [
    "/pair 242xxxxxx",
    "/delpair 242xxxxxx",
    "/howtouse",
    "/checkdevice",
  ]},
  { icon: "ℹ️", name: "INFO", items: [
    "/ping",
    "/runtime",
    "/getmyid",
    "/owner",
  ]},
  { icon: "👑", name: "ADMIN", items: [
    "/ban 242xxxx [n]",
    "/broadcast <msg> (users who /start)",
    "/stop — unsubscribe from broadcasts",
    "/listpair",
    "/delpair 242xxxx",
    "/delallsession confirm",
  ]},

];

// ── Fusionne les commandes autorisées et réellement disponibles ─
// Seules les commandes enregistrées et capables de fonctionner dans
// l'environnement courant sont affichées.
const CATEGORY_TO_SECTION = {
  OWNER: "OWNER", DOWNLOAD: "DOWNLOAD", GROUP: "GROUP",
  EPHOTO: "EPHOTO", STICKER: "STICKER", LOGO: "LOGO",
  AI: "AI", PLAYER: "PLAYER", VOIX: "VOICE", VOICE: "VOICE",
  ADVER: "ADVER", "+18": "+18", TOOL: "TOOL / HELP",
  LOVE: "LOVE", BUG: "BUG", CRASH: "BUG MENU",
};
// Sections du menu : elles ne changent pas en cours d'exécution, mais elles
// étaient reconstruites (avec un `spawnSync ffmpeg`) à CHAQUE `.menu`, ce qui
// coûtait ~160 ms avant même le premier octet envoyé. On garde le résultat en
// cache et on le recalcule seulement si le nombre de commandes enregistrées
// change (nouveau module chargé).
let _sectionsCache = null;
let _sectionsKey = "";
let ffmpegCache = null;

function mergedSections() {
  const cacheKey = (() => {
    try {
      const cmds = require("./commands");
      return `${Object.keys(cmds.CATEGORIES || {}).length}:${Object.keys(cmds.REGISTRY || {}).length}`;
    } catch { return ""; }
  })();
  if (_sectionsCache && cacheKey === _sectionsKey) return _sectionsCache;
  _sectionsKey = cacheKey;
  _sectionsCache = buildMergedSections();
  return _sectionsCache;
}

function buildMergedSections() {
  let CATS = {};
  let REG = {};
  try { CATS = require("./commands").CATEGORIES || {}; REG = require("./commands").REGISTRY || {}; } catch {}
  // Si commands_extra ne se charge pas (dépendance manquante, erreur de
  // syntaxe…), le menu perdrait silencieusement des centaines de commandes :
  // on log l'erreur pour la voir dans les logs Railway.
  try {
    require("./commands_extra");
    CATS = require("./commands").CATEGORIES || CATS;
    REG = require("./commands").REGISTRY || REG;
  } catch (error) {
    console.error("menu: commands_extra failed to load —", error.message);
  }
  const BUILTIN = new Set(["menu","help","list","bugmenu","bug","bugreport","report","ping","alive","runtime","uptime","infobot","owner","weather","translate","lyrics"]);
  const ffmpegReady = () => {
    // `spawnSync` bloque l'event loop ~160 ms : un seul test, puis on réutilise
    // le résultat (ffmpeg ne s'installe pas pendant que le bot tourne).
    if (ffmpegCache === null) {
      try { ffmpegCache = spawnSync("ffmpeg", ["-version"], { stdio: "ignore", timeout: 2000 }).status === 0; }
      catch { ffmpegCache = false; }
    }
    return ffmpegCache;
  };
  const REAL = (name) => {
    if (!BUILTIN.has(name) && !REG[name]) return false;
    if (name === "movie" && !config.OMDB_API_KEY) return false;
    if (/^gfx(?:[2-9]|1[0-2])?$/.test(name) && !config.NEXORACLE_API_KEY) return false;
    if (name === "tomp3" && !ffmpegReady()) return false;
    return true;
  };
  const out = SECTIONS.map((section) => ({ ...section, items: section.items.filter((command) => CURATED_COMMANDS.has(command) && REAL(command)) }));
  for (const [category, commands] of Object.entries(CATS)) {
    const sectionName = CATEGORY_TO_SECTION[category] || category;
    const section = out.find((item) => item.name === sectionName);
    if (!section) { const items = commands.filter((command) => CURATED_COMMANDS.has(command) && REAL(command)); if (items.length) out.push({ icon: "🧰", name: sectionName, items }); continue; }
    const seen = new Set(section.items);
    for (const command of commands) if (CURATED_COMMANDS.has(command) && REAL(command) && !seen.has(command)) { section.items.push(command); seen.add(command); }
  }
  const listed = new Set(out.flatMap((section) => section.items));
  const missing = [...CURATED_COMMANDS].filter((command) => REAL(command) && !listed.has(command));
  if (missing.length) out.push({ icon: "🧰", name: "TOOLS", items: missing });
  const seenGlobal = new Set();
  for (const section of out) { const unique = []; for (const command of section.items) { if (seenGlobal.has(command)) continue; seenGlobal.add(command); unique.push(command); } section.items = unique.sort((a, b) => a.localeCompare(b)); }
  return out.filter((section) => section.items.length > 0);
}

function totalCommands() {
  const set = new Set();
  for (const s of mergedSections()) for (const c of s.items) set.add(c);
  return set.size;
}

function menuBox(title, lines) {
  const heading = `╭──⧼ ス ${smallCaps(title)} ⧽──≽`;
  const body = lines.map((line) => `│• ${line}`).join("\n");
  return `${heading}\n${body}\n╰───────────`;
}

function buildTelegramMenu() {
  const head = menuBox("DENTSU MINI BOT", [
    `👨‍💻 Dev : ${config.DEV}`,
    "💖 Mode : Public",
  ]);
  const body = TG_SECTIONS.map((section) =>
    menuBox(`${section.name} MENU`, section.items),
  ).join("\n\n");
  return `${head}\n\n${body}`;
}

// Limite d'un message texte WhatsApp (large, ~65 535 caractères).
// Le menu complet doit tenir dans UN SEUL message : on ne découpe plus.
const WA_TEXT_LIMIT = 65535;

// Ligne de pied de page du menu (remplace « Powered by Sanezo X Ultra »).
const WA_MENU_FOOTER = "Made with ❤️ By NatsuTech's";

// WhatsApp menu — vertical layout (1 command per line, "debout pas couché").
// Retourne UNE seule chaîne contenant TOUTES les catégories.
// ── Style du menu WhatsApp (uniquement WhatsApp, Telegram garde le sien) ──
// Format demandé :
//   ╔─────────────────╗
//         *DENTSU MINI BOT*
//   ➠ ᴍᴏᴅᴇ : …
//   ╚─────────────────╝
//   ╭───⧼  🙎🏽‍♂️*OWNER* ⧽──≽
//   > ⫹⫺ ᴛᴀɢᴀʟ
//   ╰───────────
//   > By Dentsu'project Bot
// Cadre de la tête : resserré (moins de tirets, pas de double espace après
// ⧼ ni avant ⧽), pour éviter que la ligne ne passe à la ligne sur mobile.
const WA_HEADER_TOP = "╭──⧼ *D̲E̲N̲T̲S̲U̲ M̲I̲N̲I̲ B̲O̲T̲* ⧽──≽";
const WA_HEADER_BOTTOM = "╰──────────────⭓";
const WA_SECTION_HEAD = (icon, name) => `╭───⧼  ${icon}*${name}* ⧽──≽`;
const WA_SECTION_FOOT = "╰───────────";
const WA_ITEM = (command) => `> ⫹⫺ ${command}`;
// Sous-menu BUG MENU : la commande est affichée en premier, suivie du repère
// 242xxx — exemple « crash-io 242xxx ».
const WA_BUG_SUFFIX = "242xxx";
const WA_BUG_ITEM = (command) => `> ⫹⫺ ${command} ${WA_BUG_SUFFIX}`;
// Plus de ligne « > By NatsuTech's for dentsu'project » : le pied de page du
// message (boutons) porte déjà la signature.
const WA_FOOTER = "";

// ── Bandeau « Meta AI • Statut » ──────────────────────────────
// Affiché tout en haut de chaque menu, avant le cadre. Reprend la carte du
// contact : nom vérifié, statut, et le numéro de contact du bot.
const META_CONTACT = (() => {
  const raw = String(process.env.META_AI_CONTACT || process.env.OWNER_CONTACT || "242053323191")
    .replace(/\D/g, "");
  if (!raw) return "";
  // Format lisible : +242 05 332 3191 (indicatif + 2 + 3 + 4 chiffres).
  const cc = raw.slice(0, 3);
  const rest = raw.slice(3);
  let groups;
  if (rest.length === 9) groups = [rest.slice(0, 2), rest.slice(2, 5), rest.slice(5)];
  else if (rest.length === 8) groups = [rest.slice(0, 2), rest.slice(2, 5), rest.slice(5)];
  else groups = [rest];
  return `+${cc} ${groups.join(" ")}`.trim();
})();

function waMetaBanner() {
  return [
    `*Meta AI* ☑️ • Statut`,
    `👤 Contact: ${META_CONTACT}`,
  ];
}

// Tête du menu : format demandé par l'utilisateur, sans rien ajouter ni
// retirer (`> .` fait partie du modèle affiché).
function waHeaderLines({ user }) {
  // Le mode affiché est le vrai mode du bot (self / public), et la langue est
  // celle choisie avec `.lang`.
  const mode = state.isSelfMode() ? "Self" : "Public";
  const language = (i18n.LANG_META[i18n.getLang()] || {}).name || i18n.getLang();
  // Pas d'espace entre le libellé et les deux-points : « Mode: », pas
  // « Mode : ». Le cadre reste aligné et plus compact sur mobile.
  return [
    "> .",
    `> *【🌐】Mode:* ${mode}`,
    `> *【👨🏾‍💻】Creator:* ${config.DEV || "NatsuTech's"}`,
    `> *【〽️】Version:* ${config.VERSION || "Lasted"}`,
    `> *【🏓】Running:* ${uptime(process.uptime())}`,
    `> *【👤】Owner:* ${user}`,
    `> *【🗣️】Language:* ${language}`,
  ];
}

// Retire ce qui n'a pas à être exposé aux utilisateurs.
const WA_HIDDEN_COMMANDS = new Set(["bugmenu", "bug", "bugreport", "report", "menuhelp", "howtomenu"]);

// Ordre d'affichage : OWNER d'abord, puis 🩸 BUG MENU en 2e position,
// le reste ensuite.
function orderSections(sections) {
  const rest = sections.filter((section) => section.name !== "BUG MENU");
  const bug = sections.find((section) => section.name === "BUG MENU");
  if (!bug) return rest;
  const ownerIndex = rest.findIndex((section) => section.name === "OWNER");
  const at = ownerIndex === -1 ? 0 : ownerIndex + 1;
  return [...rest.slice(0, at), bug, ...rest.slice(at)];
}

function waSectionBlocks() {
  return orderSections(mergedSections())
    .filter((section) => section.name !== "BUG")
    .map((section) => {
      const isBugMenu = section.name === "BUG MENU";
      const items = section.items
        .filter((command) => !WA_HIDDEN_COMMANDS.has(command))
        .map((command) => (isBugMenu ? WA_BUG_ITEM(smallCaps(command)) : WA_ITEM(smallCaps(command))));
      return [WA_SECTION_HEAD(section.icon, section.name), ...items, WA_SECTION_FOOT].join("\n");
    })
    .filter((block) => block.includes("\n> "));
}

function buildWaMenu({ user = "User" } = {}) {
  const header = [WA_HEADER_TOP, ...waHeaderLines({ user }), WA_HEADER_BOTTOM].join("\n");
  // Plus de bandeau en texte : la carte « Meta AI » est posée par WhatsApp
  // au-dessus de la bulle (externalAdReply), à la place de la citation.
  return [header, ...waSectionBlocks(), WA_FOOTER]
    .filter(Boolean)
    .join("\n\n")
    .replace(/\n\n\n+/g, "\n\n");
}

function splitWaMenu(text, maxLength = 3500) {
  const value = String(text ?? "");
  if (!Number.isInteger(maxLength) || maxLength < 1) throw new RangeError("maxLength must be a positive integer");
  const chunks = [];
  let start = 0;
  while (start < value.length) {
    let end = Math.min(start + maxLength, value.length);
    if (end < value.length) {
      const paragraphBreak = value.lastIndexOf("\n\n", end - 2);
      const lineBreak = value.lastIndexOf("\n", end - 1);
      if (paragraphBreak > start + Math.floor(maxLength / 2)) end = paragraphBreak + 2;
      else if (lineBreak > start + Math.floor(maxLength / 2)) end = lineBreak + 1;
    }
    chunks.push(value.slice(start, end));
    start = end;
  }
  return chunks;
}

module.exports = { buildTelegramMenu, buildWaMenu, splitWaMenu, uptime, WA_TEXT_LIMIT, WA_MENU_FOOTER, waMetaBanner, META_CONTACT, SECTIONS: mergedSections() };
