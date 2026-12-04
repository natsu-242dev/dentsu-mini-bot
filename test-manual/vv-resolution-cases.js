// Vérifie la résolution du média pour `.vv` / `.vv2` quand la citation est
// incomplète (cas réel : « ❌ Erreur vv: clé média absente »).
//
// Ce test n'a pas besoin de WhatsApp : il remplit le cache de l'état comme le
// ferait `messages.upsert`, puis rejoue la résolution avec différentes formes
// de message cité. Lancement : node test-manual/vv-resolution-cases.js
const path = require("path");
const os = require("os");
const fs = require("fs");

// Dossier de données isolé : ne touche jamais aux sessions réelles.
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "vv-cases-"));
process.env.DATA_DIR = DATA_DIR;

const state = require("../lib/state");

const MEDIA_KEY = "c29tZS1tZWRpYS1rZXktZm9yLXRlc3Rz"; // base64 factice
const OTHER_KEY = "b3RoZXItbWVkaWEta2V5LWZvci10ZXN0cw==";
const CHAT = "242061234567@s.whatsapp.net";

let failures = 0;
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    attendu: ${JSON.stringify(expected)}\n    obtenu:  ${JSON.stringify(actual)}`}`);
  if (!ok) failures += 1;
}

// ── Remplissage du cache (comme lib/whatsapp.js à la réception) ──────────
state.cacheViewOnce(CHAT, "MSG_A", {
  url: "https://media.example/a",
  directPath: "/v/t62/a",
  mediaKey: MEDIA_KEY,
  mimetype: "image/jpeg",
  fileLength: 1234,
  caption: "ma photo",
  viewOnce: true,
}, "imageMessage");

state.cacheViewOnce(CHAT, "MSG_B", {
  // Vue unique SANS url/directPath : signature observée sur les messages cités.
  mediaKey: OTHER_KEY,
  mimetype: "video/mp4",
  viewOnce: true,
}, "videoMessage");

// Un média normal, plus récent : il ne doit pas voler la place d'une vraie
// vue unique quand celle-ci est identifiable.
state.cacheViewOnce(CHAT, "MSG_C", {
  url: "https://media.example/c",
  directPath: "/v/t62/c",
  mediaKey: "dGhpcmQta2V5",
  mimetype: "image/jpeg",
}, "imageMessage");

// ── Recherches dans l'état ───────────────────────────────────────────────
check("getViewOnce par identifiant", state.getViewOnce("MSG_A")?.media?.caption, "ma photo");
check("findViewOnceByMediaKey (base64)", state.findViewOnceByMediaKey(MEDIA_KEY)?.id, "MSG_A");
check("findViewOnceByMediaKey (clé inconnue)", state.findViewOnceByMediaKey("aW5jb25udWU=") , null);
// MSG_C est un média normal : il ne doit PAS ressortir ici (vraies vues
// uniques uniquement), c'est pourquoi on obtient la dernière vraie vue unique.
check("latestViewOnceOfType(image)", state.latestViewOnceOfType("imageMessage")?.id, "MSG_A");
check("latestViewOnceOfType(video)", state.latestViewOnceOfType("videoMessage")?.id, "MSG_B");
check("latestMediaOfType(chat inconnu)", state.latestMediaOfType(null, "999@s.whatsapp.net"), null);
check("latestMediaOfType(même chat)", state.latestMediaOfType(null, CHAT)?.id, "MSG_C");

// ── Rejoue resolveViewOnceMedia via le registre de commandes ─────────────
// commands_extra enregistre `.vv` ; on récupère son handler et on lui donne un
// faux contexte. On ne va pas jusqu'au téléchargement : on vérifie seulement
// que le handler ne renvoie pas « fonctionne uniquement sur… ».
const main = require("../commands");
require("../commands_extra");
const vv = main.REGISTRY.vv;
if (!vv) {
  console.log("✗ commande .vv absente du registre");
  failures += 1;
} else {
  async function runCases() {
    const calls = [];
    const mkCtx = (quotedMessage, stanzaId) => ({
      jid: CHAT,
      text: "",
      m: { key: { remoteJid: CHAT, id: "CMD1", fromMe: false } },
      natsu: {
        user: { id: "242061234567:1@s.whatsapp.net" },
        // Le téléchargement est intercepté : on veut seulement savoir si la
        // résolution a trouvé un média et de quel type.
        sendMessage: async (_jid, payload) => { calls.push(payload); return {}; },
        updateMediaMessage: async () => { throw new Error("réseau indisponible (test)"); },
        logger: { info() {}, warn() {}, error() {}, debug() {} },
      },
      reply: async (payload) => { calls.push({ reply: payload?.text }); },
      __quoted: {
        key: { remoteJid: CHAT, id: stanzaId, fromMe: false },
        message: quotedMessage,
      },
    });
    // quotedWAMessage lit la citation depuis le message du contexte.
    const wrap = (inner, stanzaId) => {
      const ctx = mkCtx(null, stanzaId);
      ctx.m.message = {
        extendedTextMessage: {
          text: ".vv",
          contextInfo: { stanzaId, participant: CHAT, quotedMessage: inner },
        },
      };
      return ctx;
    };

    // Cas 1 : citation complète mais sans mediaKey (le plus fréquent).
    calls.length = 0;
    await vv.handler(wrap({ imageMessage: { viewOnce: true, mimetype: "image/jpeg" } }, "MSG_A"));
    const case1 = calls.find((c) => c.reply)?.reply || "";
    check("cas 1 — citation sans mediaKey, média en cache",
      /réseau indisponible/.test(case1), true);

    // Cas 2 : citation totalement vide (ni type ni identifiant connu).
    calls.length = 0;
    await vv.handler(wrap({}, "MSG_INCONNU"));
    const case2 = calls.find((c) => c.reply)?.reply || "";
    check("cas 2 — citation vide, filet dernier média",
      /réseau indisponible/.test(case2), true);

    // Cas 3 : citation d'une vraie vue unique sans url (type vidéo).
    calls.length = 0;
    await vv.handler(wrap({ videoMessage: { viewOnce: true, mediaKey: OTHER_KEY } }, "MSG_B"));
    const case3 = calls.find((c) => c.reply)?.reply || "";
    check("cas 3 — vidéo vue unique citée",
      /réseau indisponible/.test(case3), true);

    // Cas 4 : plus rien en cache du tout, et la citation n'a pas de mediaKey.
    // On doit afficher une explication lisible, jamais « Erreur vv: clé média
    // absente » brute.
    calls.length = 0;
    const savedLatest = state.latestMediaOfType;
    const savedViewOnce = state.latestViewOnceOfType;
    state.latestMediaOfType = () => null;
    state.latestViewOnceOfType = () => null;
    try {
      await vv.handler(wrap({ imageMessage: { viewOnce: true, mimetype: "image/jpeg" } }, "MSG_SANS_CACHE"));
    } finally {
      state.latestMediaOfType = savedLatest;
      state.latestViewOnceOfType = savedViewOnce;
    }
    const text4 = calls.map((c) => c.reply || "").join(" ");
    check("cas 4 — citation sans cache et sans clé : message lisible",
      /1 h|vue unique/i.test(text4) && !/Erreur vv: clé média absente/.test(text4), true);

    console.log(failures === 0 ? "\nTous les cas passent." : `\n${failures} cas en échec.`);
    process.exit(failures === 0 ? 0 : 1);
  }
  runCases().catch((error) => {
    console.error("✗ exception:", error.message);
    process.exit(1);
  });
}

// Empêche un arrêt prématuré si aucune commande n'est trouvée.
setTimeout(() => {}, 0);
