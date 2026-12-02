// Le menu WhatsApp part dans UN SEUL message : le texte complet du menu, le
// pied de page « Made with ❤️ By NatsuTech's » et les boutons WEBSITE / PING.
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

const FOOTER = require("../menu").WA_MENU_FOOTER;
// Le bouton doit pointer vers le site public, pas vers l'URL Railway
// (webPairing) ni vers l'ancienne URL Render.
const SITE_URL = () => config.LINKS?.website || "https://dentsu-mini-bot.pages.dev";

// Limite pratique du corps d'un message interactif WhatsApp.
const WA_INTERACTIVE_BODY_LIMIT = 1024;

function buildMenuButtons({ menuBody } = {}) {
  // Un message interactif sans corps est refusé par WhatsApp : on garde
  // toujours un texte de repli, sinon les boutons ne s'affichent pas du tout.
  const body = String(menuBody || "").trim() || "Choisis une option 👇";
  return {
    footer: FOOTER,
    bodyTooLong: body.length > WA_INTERACTIVE_BODY_LIMIT,
    interactiveMessage: {
      header: { title: config.BOT_NAME || "DENTSU MINI BOT", hasMediaAttachment: false },
      body: { text: body },
      footer: { text: FOOTER },
      nativeFlowMessage: {
        buttons: [
          {
            name: "cta_url",
            buttonParamsJson: JSON.stringify({
              display_text: "WEBSITE",
              url: SITE_URL(),
              merchant_url: SITE_URL(),
            }),
          },
          // « quick_reply » n'est pas rendu par tous les clients WhatsApp
          // (et jamais avec le même visuel) : un second « cta_url » est
          // affiché partout, y compris sur les téléphones qui ignoraient la
          // seconde puce. Le ping reste disponible en tapant .ping.
          {
            name: "cta_url",
            buttonParamsJson: JSON.stringify({
              display_text: "PING",
              url: `${SITE_URL()}/?ping=1`,
              merchant_url: `${SITE_URL()}`,
            }),
          },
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
    `↶ 🔴 PING : ${config.PREFIX}ping`,
  ].join("\n");
}

module.exports = {
  buildMenuButtons,
  buildMenuText,
  FOOTER,
  SITE_URL,
  WA_INTERACTIVE_BODY_LIMIT,
};
