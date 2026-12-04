// Vérifie le bloc de réception qui remplit le cache (`messages.upsert`).
// On ne se connecte pas à WhatsApp : on rejoue la logique de déballage des
// enveloppes et l'écriture en cache, telles qu'utilisées dans lib/whatsapp.js,
// puis on contrôle que `.vv` retrouve bien le média.
//
// Lancement : node test-manual/vv-reception-cases.js
const path = require("path");
const os = require("os");
const fs = require("fs");

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "vv-recv-"));

const state = require("../lib/state");

let failures = 0;
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    attendu: ${JSON.stringify(expected)}\n    obtenu:  ${JSON.stringify(actual)}`}`);
  if (!ok) failures += 1;
}

// Reproduit exactement le déballage de lib/whatsapp.js (messages.upsert).
function unwrapForCache(message) {
  let inner = message;
  let isViewOnce = false;
  for (let depth = 0; depth < 4 && inner; depth += 1) {
    const wrapper = ["ephemeralMessage", "viewOnceMessage", "viewOnceMessageV2",
      "viewOnceMessageV2Extension", "documentWithCaptionMessage"]
      .find((key) => inner[key]?.message);
    if (!wrapper) break;
    if (wrapper.startsWith("viewOnce")) isViewOnce = true;
    inner = inner[wrapper].message;
  }
  const type = ["imageMessage", "videoMessage", "audioMessage", "documentMessage"]
    .find((key) => inner?.[key]);
  const media = type ? inner[type] : null;
  return { type, media, isViewOnce, reallyViewOnce: Boolean(media) && (isViewOnce || media.viewOnce === true) };
}

const CHAT = "242061234567@s.whatsapp.net";

// ── Cas A : vue unique classique (viewOnceMessageV2) ─────────────────────
const a = unwrapForCache({
  viewOnceMessageV2: {
    message: { imageMessage: { viewOnce: true, mimetype: "image/jpeg", caption: "v2", mediaKey: "QUFB" } },
  },
});
check("A — type détecté", a.type, "imageMessage");
check("A — vue unique reconnue", a.reallyViewOnce, true);

// ── Cas B : enveloppe éphémère + vue unique (le plus courant en groupe) ──
const b = unwrapForCache({
  ephemeralMessage: {
    message: {
      viewOnceMessageV2: {
        message: { videoMessage: { viewOnce: true, mimetype: "video/mp4", mediaKey: "QkJC" } },
      },
    },
  },
});
check("B — type détecté", b.type, "videoMessage");
check("B — vue unique reconnue", b.reallyViewOnce, true);

// ── Cas C : média SANS drapeau viewOnce (forme selon l'appareil) ────────
// C'est ce cas qui laissait le cache vide : pas de drapeau, mais pas d'URL
// non plus. On doit tout de même mémoriser le média.
const c = unwrapForCache({ imageMessage: { mimetype: "image/jpeg", mediaKey: "Q0ND" } });
check("C — type détecté", c.type, "imageMessage");
check("C — pas marqué vue unique", c.reallyViewOnce, false);
check("C — signature vue unique (ni url ni directPath)",
  !c.media.url && !c.media.directPath, true);

// ── Cas D : photo normale, avec URL ─────────────────────────────────────
const d = unwrapForCache({
  imageMessage: { url: "https://media.example/d", directPath: "/v/d", mediaKey: "RERE" },
});
check("D — signature vue unique absente", !(!d.media.url && !d.media.directPath), true);

// ── Écriture en cache puis résolution ───────────────────────────────────
state.cacheViewOnce(CHAT, "ID_A", a.media, a.type);
state.cacheViewOnce(CHAT, "ID_B", b.media, b.type);
state.cacheViewOnce(CHAT, "ID_C", c.media, c.type);

check("cache — entrée A", state.getViewOnce("ID_A")?.media?.caption, "v2");
check("cache — entrée C sans url", state.getViewOnce("ID_C")?.media?.url, undefined);
check("retrouve A par mediaKey", state.findViewOnceByMediaKey("QUFB")?.id, "ID_A");
check("dernier média du chat", state.latestMediaOfType(null, CHAT)?.id, "ID_C");

// ── Le fichier gardé est relu sous son identifiant ──────────────────────
const files = require("../lib/viewOnceFiles");
check("écriture fichier", files.saveViewOnceFile("ID_A", Buffer.from("photo")), true);
check("relecture fichier", files.readViewOnceFile("ID_A")?.toString(), "photo");
check("fichier absent", files.readViewOnceFile("ID_INCONNU"), null);

console.log(failures === 0 ? "\nTous les cas passent." : `\n${failures} cas en échec.`);
process.exit(failures === 0 ? 0 : 1);
