// Le menu WhatsApp part dans UN SEUL message : le texte complet du menu, le
// pied de page « Made with ❤️ By NatsuTech's » et les boutons WEBSITE / OWNER.
//
// Avant, le menu était un message texte puis un SECOND message interactif
// (« DENTSU MINI BOT / À votre service, Monsieur. / WEBSITE / PING ») :
// deux bulles séparées, exactement ce que l'utilisateur ne veut plus.
//
// Le texte du menu est long (~2 400 caractères), alors qu'un corps de message
// interactif est documenté autour de 1 024 caractères. On tente donc le
// message unique avec le menu entier ; si le client le refuse, l'appelant
// envoie UN SEUL message texte équivalent (avec les liens en clair).
const config = require("../config");

const { WA_MENU_FOOTER: FOOTER, META_CONTACT } = require("../menu");
// Le bouton doit pointer vers le site public, pas vers l'URL Railway
// (webPairing) ni vers l'ancienne URL Render.
const SITE_URL = () => config.LINKS?.website || "https://dentsu-mini-bot.pages.dev";

// ── Bouton OWNER ────────────────────────────────────────────────
// Ouvre la discussion WhatsApp avec le numéro du développeur, message déjà
// écrit : « hi NatsuTech's I need your help ». Un vrai lien wa.me, donc
// WhatsApp s'ouvre sur la conversation — ce n'est pas un simple lien web.
const OWNER_NUMBER = String(
  process.env.OWNER_CONTACT || "242053323191",
).replace(/\D/g, "");
// Texte pré-rempli du bouton OWNER (fourni tel quel par l'utilisateur).
const OWNER_TEXT =
  process.env.OWNER_CONTACT_TEXT ||
  "𝗛𝗶 𝗡𝗮𝘁𝘀𝘂𝗧𝗲𝗰𝗵'𝘀 I 𝗻𝗲𝗲𝗱 𝘆𝗼𝘂𝗿 𝗵𝗲𝗹𝗽 🙌🏽";
// wa.me accepte le texte pré-rempli via ?text= (encodé).
const OWNER_URL = () => `https://wa.me/${OWNER_NUMBER}?text=${encodeURIComponent(OWNER_TEXT)}`;

// Limite pratique du corps d'un message interactif WhatsApp.
const WA_INTERACTIVE_BODY_LIMIT = 1024;

function button(name, displayText, url) {
  // `cta_url` est rendu partout, contrairement à `quick_reply`. Le bouton
  // ouvre le lien : pour OWNER, c'est wa.me, donc directement la discussion
  // WhatsApp avec le message déjà écrit.
  return {
    name: "cta_url",
    buttonParamsJson: JSON.stringify({
      display_text: displayText,
      url,
      merchant_url: url,
    }),
  };
}

function buildMenuButtons({ menuBody, headerImage, logo } = {}) {
  // Un message interactif sans corps est refusé par WhatsApp : on garde
  // toujours un texte de repli, sinon les boutons ne s'affichent pas du tout.
  const body = String(menuBody || "").trim() || "Choisis une option 👇";
  // La photo du bot va dans l'en-tête du MÊME message : c'est elle qui
  // manquait (le menu n'était qu'un bloc de texte). `headerImage` est un
  // `{ imageMessage }` déjà uploadé par lib/whatsapp.js.
  const image = headerImage?.imageMessage || headerImage || null;
  // Pas de titre au-dessus du cadre : le nom du bot est déjà dans l'encadré
  // du menu, un second « DENTSU MINI BOT » faisait doublon.
  const header = image
    ? { title: "", hasMediaAttachment: true, imageMessage: image }
    : { title: "", hasMediaAttachment: false };
  // Carte du haut : « Meta AI ☑️ • Statut / 👤 Contact: +242 … », comme la
  // fiche de contact, avec le logo Meta AI à droite. C'est un contexte de
  // message (externalAdReply), donc la même bulle garde texte et boutons.
  const adReply = META_CONTACT
    ? {
      title: "Meta AI ☑️ • Statut",
      body: `👤 Contact: ${META_CONTACT}`,
      mediaType: 1,
      thumbnail: logo || undefined,
      mediaUrl: SITE_URL(),
      sourceUrl: SITE_URL(),
      renderLargerThumbnail: false,
      showAdAttribution: false,
    }
    : null;
  return {
    footer: FOOTER,
    bodyTooLong: body.length > WA_INTERACTIVE_BODY_LIMIT,
    adReply,
    interactiveMessage: {
      // `contextInfo` dans le corps : affiche la carte au-dessus du texte,
      // logo en vignette, sans changer le corps du menu.
      header,
      ...(adReply ? { contextInfo: { externalAdReply: adReply } } : {}),
      body: { text: body },
      footer: { text: FOOTER },
      nativeFlowMessage: {
        buttons: [
          // Globe demandé par l'utilisateur : le bouton n'affiche plus le
          // pictogramme « lien sortant » par défaut.
          button("WEBSITE", "🌐 WEBSITE", SITE_URL()),
          // Remplace l'ancien PING : contact direct du développeur.
          button("OWNER", "OWNER", OWNER_URL()),
        ],
      },
    },
  };
}

// Version texte du même message : menu + pied de page + les deux liens.
// Utilisée uniquement si WhatsApp refuse le message interactif, pour ne
// jamais revenir à deux bulles.
function buildMenuText(menuBody = "") {
  const body = String(menuBody || "").trim() || "Choisis une option 👇";
  return [
    body,
    "",
    FOOTER,
    "",
    `🌐 WEBSITE : ${SITE_URL()}`,
    `👤 OWNER : ${OWNER_URL()}`,
  ].join("\n");
}

module.exports = {
  buildMenuButtons,
  buildMenuText,
  FOOTER,
  SITE_URL,
  OWNER_NUMBER,
  OWNER_TEXT,
  OWNER_URL,
  WA_INTERACTIVE_BODY_LIMIT,
};
