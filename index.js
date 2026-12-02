/*
┏━━━━━━━━━━━━━━━┓
┃  DENTSU MINI BOT
┣━━━━━━━━━━━━━━━┛
┃whatsapp : bot public
┃owner : DENTSU MINI BOT
┃Dev : NatsuTech's Dev 🇨🇬
┗━━━━━━━━━━━━━━━┛
*/

// Point d'entrée principal.
// - Démarre le bot Telegram (qui sert à connecter WhatsApp)
// - Reprend automatiquement les sessions WhatsApp déjà appairées
require("dotenv").config();

const fs = require("fs");
const path = require("path");

// Charge le registre principal puis les commandes additionnelles (~410 cmds)
require("./commands");
require("./commands_extra");

// Page web publique pour le pairing WhatsApp (Telegram reste disponible).
const runtime = require("./lib/runtime");
const webServer = require("./lib/web").startWebServer();
require("./lib/telegram").startTelegram();

// Railway envoie SIGTERM à chaque redéploiement/redémarrage. Sans arrêt propre,
// l'ancienne instance garde le port quelques secondes et la nouvelle échoue à
// démarrer — d'où la page « Application failed to respond ».
runtime.setShutdownHandler(async () => {
  await new Promise((resolve) => {
    if (!webServer || typeof webServer.close !== "function") return resolve();
    const guard = setTimeout(resolve, 4000);
    if (typeof guard.unref === "function") guard.unref();
    webServer.close(() => {
      clearTimeout(guard);
      resolve();
    });
  });
});

// Reprise auto des sessions existantes
const { DATA_ROOT, isCustomDataDir } = require("./lib/paths");
const servers = require("./lib/servers");
console.log(`📂 Données persistantes : ${DATA_ROOT}${isCustomDataDir ? " (DATA_DIR)" : " (dossier du projet — ajoute un volume Railway + DATA_DIR pour survivre aux redéploiements)"}`);
let resumed = 0;
// Les sessions sont réparties sur 4 serveurs (auth_info/server-N/numéro) et
// les plus anciennes sont restées à la racine (auth_info/numéro). On reprend
// les deux sans rien déplacer : aucune session n'est perdue.
const stored = servers.listStoredSessions();
// Reprise ÉTALÉE : ouvrir toutes les sessions d'un coup faisait grimper la RAM
// et le CPU au démarrage ; sur Railway (1 Go) le conteneur était tué (OOM)
// avant d'être prêt. 750 ms entre deux sessions, réglable par RESUME_STEP_MS.
const RESUME_STEP_MS = Number(process.env.RESUME_STEP_MS || 750);
stored.forEach((session, index) => {
  resumed += 1;
  setTimeout(() => {
    console.log(`🔁 Resuming WhatsApp session: ${session.folder}${session.server ? ` (server ${session.server})` : ""}`);
    Promise.resolve(
      require("./lib/whatsapp").startWhatsApp({
        authSubdir: session.folder,
        phoneNumber: session.phone,
      }),
    ).catch((error) => console.error(`❌ Reprise ${session.folder} impossible:`, error.message));
  }, index * RESUME_STEP_MS);
});

// Aperçu de l'occupation des serveurs dans les logs.
const occupancy = servers.occupancy();
console.log(
  "🗄  Serveurs : " +
    occupancy.map((e) => `N°${e.server} ${e.used}/${e.max}`).join(" · "),
);

// Aucune session = le bot ne peut répondre à PERSONNE, même en privé.
// C'est le cas après un redéploiement Railway sans volume : le disque est
// effacé et auth_info/ disparaît. On le dit clairement dans les logs.
if (resumed === 0) {
  console.warn(
    "\n⚠️  AUCUNE SESSION WHATSAPP TROUVÉE — le bot ne répondra à personne.\n" +
    "   → Ouvre le site de jumelage et reconnecte ton numéro, ou lance /pair sur Telegram.\n" +
    "   → Pour éviter que ça se reproduise à chaque redéploiement : monte un volume Railway\n" +
    "     et définis DATA_DIR (ex. DATA_DIR=/data).\n",
  );
}

// Un processus qui « survit » à une exception fatale peut rester bloqué sans
// plus répondre : c'est ce qui donnait « Application failed to respond ».
// On enregistre l'erreur, et au bout de 3 exceptions fatales en 60 s on rend
// la main à Railway (restartPolicy ALWAYS) pour un redémarrage propre.
process.on("uncaughtException", (e) => {
  console.error("uncaughtException:", e);
  runtime.recordFatal(e);
});
// Les rejets non gérés (réseau WhatsApp/Telegram) sont fréquents : on les
// journalise sans tuer le bot.
process.on("unhandledRejection", (e) => console.error("unhandledRejection:", e));
process.on("SIGTERM", () => runtime.shutdown("SIGTERM (Railway)"));
process.on("SIGINT", () => runtime.shutdown("SIGINT"));

console.log(`
╔════════════════════════════════╗
║   DENTSU MINI BOT - NatsuTech's Dev ║
║   WhatsApp × Telegram          ║
╚════════════════════════════════╝
`);
