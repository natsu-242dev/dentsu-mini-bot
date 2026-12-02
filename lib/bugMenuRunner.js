/*
┏━━━━━━━━━━━━━━━┓
┃  DENTSU MINI BOT
┣━━━━━━━━━━━━━━━┛
┃ Exécution du sous-menu 🩸 BUG MENU
┃
┃ Architecture reprise du case.js d'origine : une fonction async par type
┃ de charge utile, puis un enchaînement séquencé avec un petit délai.
┃   • sendContact()  -> fiche contact (vCard)
┃   • sendLocation() -> position Maps inventée
┃
┃ Aucune charge utile n'est destinée à faire planter l'application d'un
┃ tiers : ce sont des contenus ordinaires, envoyés dans la discussion de
┃ la personne qui lance la commande.
┗━━━━━━━━━━━━━━━┛
*/

const config = require("../config");
const { buildBugStartText, sendBugDoneMessage, buildBugCloseText } = require("./bugMenu");

// Pause utilitaire (même approche que le case.js d'origine).
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Pendant les tests, les pauses sont supprimées : on vérifie la FORME et
// l'ORDRE des envois, pas la durée.
const NO_PAUSE = process.env.BUG_MENU_TEST === "1";
const pause = (ms) => (NO_PAUSE || !ms ? Promise.resolve() : sleep(ms));

/**
 * Rythme d'envoi propre à chaque commande :
 *   • « ramp »  (void-crash) : le délai AUGMENTE à chaque envoi, l'écran se
 *                              remplit de plus en plus lentement.
 *   • « burst » (spam-pair)  : deux envois collés, puis une pause courte.
 *   • sinon                  : délai fixe du profil.
 */
function delayFor(profile, index) {
  const base = Number(profile.delay) || 0;
  if (profile.pace === "ramp") return base + index * (Number(profile.rampStep) || 18);
  return base;
}

// ── Générateurs de charges utiles ────────────────────────────────

// Chaque profil porte un thème : les mots des fiches contact suivent le
// comportement réel de la commande (I/O, délai, vide, rafale, sombre,
// paires, Android).
const BUG_WORDS = {
  "CRASH IO": ["Input", "Output", "Stream", "Buffer", "Packet", "Socket"],
  "DELAY UI": ["Delay", "Slow", "Late", "Wait", "Hold", "Stuck"],
  "VOID CRASH": ["Void", "Null", "Blank", "Empty", "Hole", "Zero"],
  "FC CLOSE": ["Stop", "Kill", "Freeze", "Close", "Hang", "Abort"],
  "DARK INV": ["Shadow", "Hidden", "Silent", "Dark", "Ghost", "Null"],
  "SPAM PAIR": ["Pair", "Twin", "Duo", "Link", "Match", "Bundle"],
  "CRASH ANDRO": ["Droid", "Android", "Apk", "System", "Shell", "Root"],
};

const BUG_PREFIXES = ["242", "DTS", "BUG", "X24", "NG-", "WA-"];

// Fausses adresses : aucun lieu réel, coordonnées fabriquées.
// Chaque fiche porte un nom, une adresse complète, un quartier, une ville,
// un pays et une URL Maps, comme une vraie carte partagée.
const BUG_PLACES = [
  { name: "Rue des Palmiers", district: "Bacongo", city: "Brazzaville", country: "Congo", region: "Pool" },
  { name: "Avenue de la Paix", district: "Poto-Poto", city: "Brazzaville", country: "Congo", region: "Brazzaville" },
  { name: "Quartier Mpila", district: "Mpila", city: "Brazzaville", country: "Congo", region: "Brazzaville" },
  { name: "Boulevard Denis Sassou", district: "Moungali", city: "Brazzaville", country: "Congo", region: "Brazzaville" },
  { name: "Marché Total", district: "Tié-Tié", city: "Pointe-Noire", country: "Congo", region: "Kouilou" },
  { name: "Rue Moe Victoria", district: "Loandjili", city: "Pointe-Noire", country: "Congo", region: "Kouilou" },
  { name: "Cité OCH", district: "Mvou-Mvou", city: "Pointe-Noire", country: "Congo", region: "Kouilou" },
  { name: "Route de l'Aéroport", district: "Aéroport", city: "Dolisie", country: "Congo", region: "Niari" },
  { name: "Place de la Gare", district: "Centre", city: "Dolisie", country: "Congo", region: "Niari" },
  { name: "Carrefour Kimbangu", district: "Ouenzé", city: "Brazzaville", country: "Congo", region: "Brazzaville" },
  { name: "Avenue Marien Ngouabi", district: "Talangaï", city: "Brazzaville", country: "Congo", region: "Brazzaville" },
  { name: "Rue des Manguiers", district: "Makélékélé", city: "Brazzaville", country: "Congo", region: "Brazzaville" },
  { name: "Corniche de Loango", district: "Loango", city: "Pointe-Noire", country: "Congo", region: "Kouilou" },
  { name: "Rond-point Koulounda", district: "Ouesso", city: "Ouésso", country: "Congo", region: "Sangha" },
  { name: "Marché Central", district: "Centre-ville", city: "Owando", country: "Congo", region: "Cuvette" },
  { name: "Boulevard de l'Indépendance", district: "Ngoyo", city: "Pointe-Noire", country: "Congo", region: "Kouilou" },
];

// Détails affichés sous chaque carte (le « Voir plus » de la capture).
const BUG_TAGS = [
  "signal fort", "zone dense", "point de relais", "accès rapide", "secteur calme",
  "zone résidentielle", "carrefour actif", "sortie de ville", "point de contrôle",
];

const BUG_TITLES = ["ᴄᴏᴏʀᴅᴏɴɴᴇ́ᴇ ɢᴘꜱ", "ɢᴇᴏ ʟᴏᴄᴋ", "ᴍᴀᴘᴋɪᴛ ɴᴏᴅᴇ", "ᴘᴏꜱɪᴛɪᴏɴ ʀᴀᴡ", "ᴄᴀʀᴛᴇ ᴘᴀʀᴛᴀɢᴇ́ᴇ"];

function buildLocationText(profile, index, place, lat, lng) {
  const number = String(index + 1).padStart(3, "0");
  const tag = BUG_TAGS[index % BUG_TAGS.length];
  const title = BUG_TITLES[index % BUG_TITLES.length];
  const street = `${place.name}, ${String(index % 90 + 10)}`;
  const address = `${street} — ${place.district}, ${place.city}, ${place.country}`;
  const maps = `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lng.toFixed(6)}`;
  return {
    street,
    address,
    maps,
    caption: [
      `╭─────────────◇`,
      `│ ${profile.emoji} *${title}* · ${number}`,
      `├─────────────◇`,
      `│ ➠ ʟɪᴇᴜ    : ${street}`,
      `│ ➠ Qᴜᴀʀᴛɪᴇʀ: ${place.district}`,
      `│ ➠ Vɪʟʟᴇ   : ${place.city} (${place.region})`,
      `│ ➠ Pᴀʏꜱ    : ${place.country}`,
      `│ ➠ Lᴀᴛ     : ${lat.toFixed(6)}`,
      `│ ➠ Lɴɢ     : ${lng.toFixed(6)}`,
      `│ ➠ Tᴀɢ     : ${tag}`,
      `│ ➠ Sᴏᴜʀᴄᴇ  : ${profile.theme} · ${profile.emoji}`,
      `╰─────────────◇`,
      `> By NatsuTech's 🇨🇬`,
    ].join("\n"),
  };
}

// Métiers/entreprises des fiches contact : rend chaque contact crédible.
const BUG_COMPANIES = [
  "Dentsu Project", "NatsuTech's Lab", "Congo Digital", "Brazza Telecom",
  "Kongo Media", "Atlantique Services", "Pool Networks", "Niari Systems",
];
const BUG_ROLES = [
  "Support réseau", "Technicien terrain", "Administrateur système",
  "Chargé de compte", "Ingénieur télécom", "Responsable logistique",
];
const BUG_STREETS = [
  "Avenue de la Paix", "Rue des Palmiers", "Boulevard Denis Sassou",
  "Rue Moe Victoria", "Avenue Marien Ngouabi", "Corniche de Loango",
];

function buildVCard(profile, index) {
  const words = BUG_WORDS[profile.theme] || BUG_WORDS["CRASH IO"];
  const word = words[index % words.length];
  const number = String(index + 1).padStart(3, "0");
  const tag = BUG_PREFIXES[index % BUG_PREFIXES.length];
  const style = profile.style || "default";

  // « void » : nom et société vides, la fiche apparaît comme un trou dans le
  // carnet d'adresses — c'est le comportement attendu de void-crash.
  const name = style === "void" ? "\u200B" : `${word} ${tag}${number}`;
  const company = style === "void" ? "" : BUG_COMPANIES[index % BUG_COMPANIES.length];
  const role = BUG_ROLES[index % BUG_ROLES.length];
  const street = BUG_STREETS[index % BUG_STREETS.length];
  const place = BUG_PLACES[index % BUG_PLACES.length];
  const waid = `2420${String(index).padStart(8, "0")}`;
  const email = `${`${word}${number}`.toLowerCase().replace(/[^a-z0-9]+/g, ".")}@${(company || "void")
    .toLowerCase().replace(/[^a-z0-9]+/g, "")}.cg`;
  const site = `https://wa.me/${waid}`;

  // La NOTE porte le style : c'est elle qui alourdit réellement la fiche.
  const notes = [];
  if (style === "void") {
    notes.push("");
  } else if (style === "io") {
    // crash-io : NOTE volumineuse -> beaucoup d'octets en entrée/sortie.
    notes.push(`${profile.emoji} ${profile.theme} — payload ${number}`);
    for (let line = 0; line < 12; line += 1) {
      notes.push(`IO:${String(line).padStart(2, "0")}:${"X".repeat(60)}`);
    }
  } else if (style === "android") {
    notes.push(`${profile.emoji} ${profile.theme} — fiche ${number}`);
    notes.push(`android_pkg : cg.dentsu.${word.toLowerCase()}`);
    notes.push(`system_bin  : /system/bin/${word.toLowerCase()}`);
  } else {
    notes.push(`${profile.emoji} ${profile.theme} — fiche ${number}`);
    notes.push(`Source : ${company}`);
    notes.push(`Zone : ${place.city} (${place.region})`);
    notes.push(`Statut : ${BUG_TAGS[index % BUG_TAGS.length]}`);
    notes.push(`Contact créé par NatsuTech's 🇨🇬`);
  }

  const lines = [
    "BEGIN:VCARD",
    "VERSION:3.0",
    `FN:${name}`,
    `N:${name};${tag}${number};;;`,
    `NICKNAME:${name === "\u200B" ? "" : `${word}·${number}`}`,
    `ORG:${company};${profile.theme}`,
    `TITLE:${role}`,
    `ROLE:${profile.theme} · payload ${number}`,
    `ADR;type=WORK:;;${street};${place.district};${place.city};${place.region};${place.country}`,
    `LABEL;type=WORK:${street}\\n${place.district}\\n${place.city}, ${place.country}`,
    `TEL;type=CELL;type=VOICE;waid=${waid}:+242 ${String(index).padStart(2, "0")} ${String((index * 7) % 100).padStart(2, "0")} ${String((index * 13) % 100).padStart(2, "0")} ${String((index * 3) % 100).padStart(2, "0")}`,
    `EMAIL;type=INTERNET;type=WORK:${email}`,
    `URL;type=WORK:${site}`,
    `BDAY:19${String(60 + (index % 40)).padStart(2, "0")}${String((index % 12) + 1).padStart(2, "0")}`,
    `NOTE:${notes.join("\\n")}`,
    `X-WA-BIZ-DESCRIPTION:${profile.emoji} ${profile.theme} · ${company || "void"}`,
    `X-WA-BIZ-CATEGORY:${role}`,
  ];
  if (style === "android") {
    // Champs propres à Android : c'est la signature de crash-andro.
    lines.push(`X-ANDROID-PACKAGE:cg.dentsu.${word.toLowerCase()}`);
    lines.push(`X-ANDROID-ACTIVITY:.${word}Activity`);
    lines.push(`X-ANDROID-INTENT:${waid}`);
  }
  lines.push("END:VCARD");
  return lines.join("\n");
}

// Nom affiché de la fiche (indépendant du contenu, qui peut être vide).
function contactDisplayName(profile, index) {
  if (profile.style === "void") return "\u200B";
  const words = BUG_WORDS[profile.theme] || BUG_WORDS["CRASH IO"];
  const word = words[index % words.length];
  const tag = BUG_PREFIXES[index % BUG_PREFIXES.length];
  return `${word} ${tag}${String(index + 1).padStart(3, "0")}`;
}

// ── Fonctions d'envoi (async, comme dans le case.js d'origine) ───

async function sendContact(natsu, target, profile, index) {
  const vcard = buildVCard(profile, index);
  await natsu.sendMessage(target, {
    contacts: { displayName: contactDisplayName(profile, index), contacts: [{ vcard }] },
  });
}

// Messages sans aucun caractère visible : le principe de darkinv.
const INVISIBLE_PAYLOADS = [
  "\u200B\u2060\u200B",
  "\u2060\u200B\uFEFF",
  "\u200B\u200B\u2060\u200B",
];

async function sendInvisible(natsu, target, profile, index) {
  const text = INVISIBLE_PAYLOADS[index % INVISIBLE_PAYLOADS.length];
  await natsu.sendMessage(target, { text });
}

// Réutilise la dernière carte téléchargée pendant quelques secondes : les
// positions d'une même rafale sont proches, inutile de re-télécharger.
let _lastMap = { at: 0, buffer: null, kind: null };

async function getMapBuffer(lat, lng) {
  const now = Date.now();
  if (_lastMap.buffer && now - _lastMap.at < 45_000) return _lastMap;
  // En test, aucune requête réseau : une image factice suffit.
  if (NO_PAUSE) return { at: now, buffer: Buffer.from("map"), kind: "image/png" };
  const { buildMapImage } = require("./bugMedia");
  const image = await buildMapImage(lat, lng);
  if (image) _lastMap = { at: now, buffer: image.buffer, kind: image.kind };
  return _lastMap;
}

async function sendLocation(natsu, target, profile, index) {
  const place = BUG_PLACES[index % BUG_PLACES.length];
  // Coordonnées inventées, dérive à chaque index.
  const lat = -4.2 - ((index % 40) * 0.0043) - (index % 3) * 0.0007;
  const lng = 15.2 + ((index % 37) * 0.0051) + (index % 5) * 0.0009;
  const roundedLat = Number(lat.toFixed(6));
  const roundedLng = Number(lng.toFixed(6));
  const details = buildLocationText(profile, index, place, roundedLat, roundedLng);
  // void-crash : la position arrive sans nom, sans adresse et sans légende.
  const blank = profile.style === "void";
  const hidden = "\u200B";

  // 1) Carte interactive : mêmes détails que dans la capture, dans la légende
  //    (c'est ce que « Voir plus » déplie).
  let sent = false;
  try {
    await natsu.sendMessage(target, {
      location: {
        degreesLatitude: roundedLat,
        degreesLongitude: roundedLng,
        name: blank ? hidden : `${profile.emoji} ${details.street} · ${String(index + 1).padStart(3, "0")}`,
        address: blank ? hidden : details.address,
        url: details.maps,
        caption: blank ? hidden : details.caption,
      },
    });
    sent = true;
  } catch (error) {
    console.warn("bugMenu location send failed:", error?.message);
  }

  // 2) Image de la carte jointe (c'est elle qui donne le poids à l'envoi).
  try {
    const map = await getMapBuffer(roundedLat, roundedLng);
    if (map?.buffer) {
      await natsu.sendMessage(target, {
        image: map.buffer,
        mimetype: map.kind || "image/png",
        caption: blank ? hidden : details.caption,
      });
      sent = true;
    }
  } catch (error) {
    console.warn("bugMenu carte image failed:", error?.message);
  }

  if (!sent) throw new Error("localisation non envoyée");
}

const PAYLOAD_SENDERS = {
  contact: sendContact,
  location: sendLocation,
  invisible: sendInvisible,
};

/**
 * Valide le numéro de destination.
 * Accepte : rien (discussion courante), ou un numéro international.
 * Renvoie { ok, number, jid } ou { ok:false, reason }.
 */
function resolveBugTarget(ctx) {
  // Le repère « 242xxx » du menu peut être recopié : on l'ignore, ce n'est
  // pas un numéro de victime.
  const raw = String(ctx.text || "")
    .replace(/^242xxx[.:]?\s*/i, "")
    .replace(/\s*242xxx\s*$/i, "")
    .trim();
  const jidNumber = String(ctx.jid || "").split("@")[0].split(":")[0].replace(/[^0-9]/g, "");

  if (!raw) {
    return { ok: true, number: jidNumber, jid: ctx.jid };
  }
  const compact = raw.replace(/\s+/g, "").replace(/^\+/, "");
  if (!/^[0-9]{8,15}$/.test(compact)) {
    return { ok: false, reason: "format", typed: raw, self: jidNumber };
  }
  return { ok: true, number: compact, jid: `${compact}@s.whatsapp.net` };
}

/**
 * Enchaînement principal, appelé par chaque commande du sous-menu.
 *   1. annonce encadrée
 *   2. N charges utiles, une par message, selon la séquence du profil
 *   3. récapitulatif vidéo encadré
 */
async function runBugCommand(ctx, command, profile) {
  const resolved = resolveBugTarget(ctx);
  if (!resolved.ok) {
    return ctx.reply({
      text: [
        "💀 ┌──────────────────┐",
        "☠️ │  *INVALID FORMAT*  │",
        "🩸 └──────────────────┘",
        "",
        `⚰️ ʏᴏᴜ ᴛʏᴘᴇᴅ : ${config.PREFIX}${command} ${resolved.typed}`.trim(),
        `🧟 ᴇxᴘᴇᴄᴛᴇᴅ : ${config.PREFIX}${command} 242000000000`,
        `🕷️ ᴏʀ       : ${config.PREFIX}${command}${resolved.self ? ` ${resolved.self}` : ""}`,
        "",
        "> ⛧ Try again, victim.",
      ].join("\n"),
    });
  }

  const target = resolved.jid;
  const sequence = (profile.sequence && profile.sequence.length)
    ? profile.sequence
    : ["contact"];

  // 1) Annonce encadrée.
  try {
    await ctx.natsu.sendMessage(ctx.jid, { text: buildBugStartText() }, { quoted: ctx.m });
  } catch (error) {
    console.error("bugMenu announce failed:", error.message);
    await ctx.reply({ text: buildBugStartText() });
  }

  // 2) Envois séquencés.
  let sent = 0;
  // « spam-pair » : chaque tour envoie DEUX charges (la paire), sans pause
  // entre les deux, puis une seule pause avant la paire suivante.
  const perStep = profile.pace === "burst" ? 2 : 1;
  for (let step = 0; step < profile.count; step += 1) {
    for (let copy = 0; copy < perStep; copy += 1) {
      const index = perStep === 1 ? step : step + copy * profile.count;
      const kind = sequence[(step + copy) % sequence.length];
      const sender = PAYLOAD_SENDERS[kind] || sendContact;
      try {
        await sender(ctx.natsu, target, profile, index);
        sent += 1;
      } catch (error) {
        await ctx.reply({
          text: [
            "💥 ┌──────────────────┐",
            "☠️ │  *PROCESS ABORTED* │",
            "🩸 └──────────────────┘",
            "",
            `⚰️ sᴛᴏᴘᴘᴇᴅ ᴀᴛ : ${sent}`,
            `🧟 ʀᴇᴀꜱᴏɴ    : ${error.message}`,
            "",
            "> ⛧ The grave stayed open.",
          ].join("\n"),
        });
        return;
      }
    }
    await pause(delayFor(profile, step));
  }

  // 2 bis) fc-close : annonce explicite de fermeture.
  if (profile.closing) {
    try {
      await ctx.natsu.sendMessage(
        ctx.jid,
        { text: buildBugCloseText({ target: resolved.number }) },
        { quoted: ctx.m },
      );
    } catch (error) {
      console.warn("bugMenu close text failed:", error?.message);
    }
  }

  // 3) Récapitulatif vidéo.
  try {
    await sendBugDoneMessage(ctx.natsu, ctx.jid, {
      command,
      target: resolved.number,
      quoted: ctx.m,
    });
  } catch (error) {
    console.error("bugMenu done failed:", error.message);
    await ctx.reply({
      text: [
        "🩸 ┌──────────────────┐",
        "💀 │  *PAYLOAD DELIVERED* │",
        "☠️ └──────────────────┘",
        "",
        `⚰️ ꜱᴇɴᴛ    : ${sent}`,
        `🧟 ᴛᴀʀɢᴇᴛ  : +${resolved.number}`,
        "",
        "> ⛧ No risk, no ban — sleep 5 min 🫂",
      ].join("\n"),
    });
  }

  return sent;
}

module.exports = {
  runBugCommand,
  sendContact,
  sendLocation,
  buildVCard,
  buildLocationText,
  resolveBugTarget,
  sleep,
  BUG_WORDS,
  BUG_PLACES,
};
