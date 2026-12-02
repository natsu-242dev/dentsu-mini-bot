/*
┏━━━━━━━━━━━━━━━┓
┃  DENTSU MINI BOT
┣━━━━━━━━━━━━━━━┛
┃whatsapp : bot public
┃owner : DENTSU MINI BOT
┃Dev : NatsuTech's Dev 🇨🇬
┗━━━━━━━━━━━━━━━┛
*/

const path = require("path");

module.exports = {
  BOT_NAME: "DENTSU MINI BOT",
  VERSION: "V7.6.0",
  DEV: "NatsuTech's Dev 🇨🇬",
  PREFIX: ".",

  TELEGRAM_TOKEN: process.env.TELEGRAM_BOT_TOKEN || "",
  NEXORACLE_API_KEY: process.env.NEXORACLE_API_KEY || "",
  OMDB_API_KEY: process.env.OMDB_API_KEY || "",

  // Photo officielle du bot (menu WhatsApp, Telegram, site de jumelage, README).
  // Un seul fichier : assets/dentsu-mini-bot-avatar.jpg
  MENU_IMAGE: path.join(__dirname, "assets", "dentsu-mini-bot-avatar.jpg"),
  // Repli si le fichier local manque : la même photo, servie par le site public.
  MENU_IMAGE_FALLBACK: process.env.MENU_IMAGE_FALLBACK ||
    "https://dentsu-mini-bot.pages.dev/assets/dentsu-mini-bot-avatar.jpg",
  // URL publique de la photo (aperçus de liens : og:image, Telegram…).
  MENU_IMAGE_URL: process.env.MENU_IMAGE_URL ||
    "https://dentsu-mini-bot.pages.dev/assets/dentsu-mini-bot-avatar.jpg",

  // Code de jumelage FIXE — DÉSACTIVÉ.
  // Un code imposé (ex. « DENTSU11 ») est souvent refusé par WhatsApp et
  // bloquait le jumelage. On laisse donc WhatsApp générer un code aléatoire
  // (format XXXX-XXXX) à chaque demande. Laisser la variable vide.
  // Pour l'activer malgré tout : PAIRING_CODE=XXXXXXXX (8 caractères).
  PAIRING_CODE: (process.env.PAIRING_CODE || "").toUpperCase(),

  // Poids de l'image de carte jointe à chaque localisation du 🩸 BUG MENU,
  // en Mo (0 = image d'origine, ~70 Ko). WhatsApp refuse au-delà de 16 Mo :
  // la valeur est plafonnée à 15. Modifiable sans toucher au code via la
  // variable d'environnement BUG_MEDIA_TARGET_MB.
  BUG_MEDIA_TARGET_MB: Number(process.env.BUG_MEDIA_TARGET_MB || 2),

  // Accès premium (🩸 BUG MENU). Liste de numéros autorisés, séparés par
  // des virgules dans la variable d'environnement PREMIUM_NUMBERS.
  // Le compte jumelé au bot est toujours considéré comme premium.
  PREMIUM_NUMBERS: (process.env.PREMIUM_NUMBERS || "")
    .split(",")
    .map((number) => number.replace(/[^0-9]/g, ""))
    .filter(Boolean),

  // Aucun numéro en dur : le bot est PUBLIC, tout le monde peut l'utiliser.
  // Les commandes owner restent accessibles depuis le téléphone jumelé
  // (fromMe) et depuis les numéros listés ici si besoin, via OWNER_NUMBERS.
  OWNERS: (process.env.OWNER_NUMBERS || "")
    .split(",")
    .map((number) => number.replace(/[^0-9]/g, ""))
    .filter(Boolean),
  TELEGRAM_ADMINS: [6405611529, 8316170511],

  // Chaîne affichée comme SOURCE du message de bienvenue (transfert), et
  // UNIQUEMENT pour lui : les autres menus n'ont aucune attribution.
  // Identifiant réel de la chaîne (fourni par `.idch <lien>`), pas le lien :
  // plus aucune conversion à faire, le transfert est immédiat. Un lien reste
  // accepté et serait converti au moment de l'envoi (lib/newsletterId.js).
  WELCOME_FORWARD_FROM:
    process.env.WELCOME_FORWARD_FROM ||
    "120363423640959729@newsletter",

  // Quatre newsletters suivies automatiquement à chaque connexion WhatsApp.
  NEWSLETTERS: [
    "120363423640959729@newsletter",
    "120363373387302754@newsletter",
    "120363425458450099@newsletter",
    "120363408953987969@newsletter",
  ],

  LINKS: {
    whatsappGroup: "https://chat.whatsapp.com/BhwZ0mop8cC0eAKXz6hIpd?s=cl&p=a&iam=2",
    whatsappChannel: "https://whatsapp.com/channel/0029VbC1s7fFnSz1YhZYc01h",
    telegramChannel: "https://t.me/DPLOIEMENT_DUN_BOT2",
    telegramBot: process.env.TELEGRAM_BOT_URL || "https://t.me/dentsu_mini_bot",
    // Site public du bot (bouton WEBSITE du menu WhatsApp).
    website: process.env.WEBSITE_URL || "https://dentsu-mini-bot.pages.dev",
    webPairing: process.env.WEB_PAIRING_URL || process.env.RENDER_EXTERNAL_URL || (process.env.RAILWAY_PUBLIC_DOMAIN && "https://" + process.env.RAILWAY_PUBLIC_DOMAIN) || "https://dentsu-mini-bot.pages.dev",
  },

  // ✨ Réponses simples (pas de "Message via la publicité").
  // On laisse contextInfo VIDE — pas d'externalAdReply ni de forwardedNewsletter.
  contextInfo: {},
};
