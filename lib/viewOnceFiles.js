// Fichiers des médias « vue unique » gardés côté bot.
//
// Pourquoi ce module : WhatsApp ne recopie pas toujours `mediaKey` / `url` dans
// le message CITÉ. Sans clé, impossible de redemander le fichier — d'où
// « ❌ Erreur vv: clé média absente ». La seule méthode fiable est de
// télécharger le média À SA RÉCEPTION, pendant que le message est complet, et
// de le garder quelque temps sur disque.
//
// On ne garde que les vues uniques (les photos normales restent téléchargeables
// par leur URL), et seulement en dessous d'une taille raisonnable.
const fs = require("fs");
const path = require("path");
const { DATA_ROOT, ensureDir } = require("./paths");

const DIR = path.join(DATA_ROOT, "viewonce");
const TTL_MS = 60 * 60 * 1000; // 1 h, comme le cache de métadonnées
const MAX_BYTES = 24 * 1024 * 1024; // au-delà : on laisse tomber (appel vidéo…)

function fileFor(id) {
  const safe = String(id || "").replace(/[^\w.-]/g, "_");
  if (!safe) return "";
  return path.join(DIR, `${safe}.bin`);
}

function saveViewOnceFile(id, buffer) {
  const file = fileFor(id);
  if (!file || !Buffer.isBuffer(buffer) || !buffer.length) return false;
  if (buffer.length > MAX_BYTES) return false;
  try {
    ensureDir(DIR);
    fs.writeFileSync(file, buffer);
    return true;
  } catch (error) {
    console.warn("viewonce: fichier non enregistré —", error.message);
    return false;
  }
}

function readViewOnceFile(id) {
  const file = fileFor(id);
  if (!file) return null;
  try {
    const stat = fs.statSync(file);
    if (Date.now() - stat.mtimeMs > TTL_MS) {
      try { fs.unlinkSync(file); } catch {}
      return null;
    }
    return fs.readFileSync(file);
  } catch {
    return null;
  }
}

// Supprime les fichiers trop vieux (appelé au démarrage et après chaque ajout).
function cleanViewOnceFiles() {
  try {
    if (!fs.existsSync(DIR)) return 0;
    const now = Date.now();
    let removed = 0;
    for (const name of fs.readdirSync(DIR)) {
      const full = path.join(DIR, name);
      try {
        if (now - fs.statSync(full).mtimeMs > TTL_MS) {
          fs.unlinkSync(full);
          removed += 1;
        }
      } catch {}
    }
    return removed;
  } catch {
    return 0;
  }
}

module.exports = { saveViewOnceFile, readViewOnceFile, cleanViewOnceFiles, DIR, TTL_MS };
