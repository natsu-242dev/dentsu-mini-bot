/*
┏━━━━━━━━━━━━━━━┓
┃  DENTSU MINI BOT
┣━━━━━━━━━━━━━━━┛
┃ Téléchargement YouTube sans API tierce.
┃
┃ Les APIs publiques utilisées avant (NexRay, GiftedTech, BK9, siputzx…)
┃ tombent régulièrement : le bot renvoyait « 500 », « 404 » ou
┃ « Received null ». On télécharge donc directement avec yt-dlp, qui
┃ marche même quand toutes ces APIs sont hors service.
┃
┃ yt-dlp est téléchargé au premier usage et gardé en cache dans le
┃ dossier de données. ffmpeg vient de ffmpeg-static (déjà dans
┃ package.json), donc pas besoin d'installation système.
┗━━━━━━━━━━━━━━━┛
*/

const fs = require("fs");
const path = require("path");
const os = require("os");
const { spawn } = require("child_process");
const { DATA_ROOT } = require("./paths");

const BIN_DIR = path.join(DATA_ROOT, "bin");
const YTDLP = path.join(BIN_DIR, "yt-dlp");
// Binaire AUTONOME (PyInstaller) : il embarque son propre interpréteur.
// Le script universel « yt-dlp » a besoin d'un python3 sur la machine, et
// Railway n'en fournit pas : d'où l'erreur « env: 'python3': No such file or
// directory ». On choisit donc le binaire correspondant à l'architecture.
const YTDLP_URLS = [
  "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux",
  "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux_aarch64",
];
// Cookies YouTube facultatifs : quand une IP est bloquée pour certaines
// vidéos, un cookie de session débloque tout. On accepte soit un chemin de
// fichier, soit le contenu Netscape des cookies dans la variable.
const COOKIES = path.join(BIN_DIR, "youtube-cookies.txt");
const MAX_AGE_DAYS = 7;

function cookiesPath() {
  // Deux formes acceptées : un CHEMIN de fichier, ou le CONTENU Netscape
  // collé dans la variable. Dans le second cas, les « \n » et « \t »
  // échappés (copiés depuis un éditeur) sont convertis en vrais caractères.
  let raw = String(process.env.YT_COOKIES || process.env.YOUTUBE_COOKIES || "").trim();
  if (!raw) return fs.existsSync(COOKIES) ? COOKIES : null;
  // Forme base64 (une seule ligne, pratique dans un champ de variable) :
  // préfixe « base64: » ou contenu reconnu comme tel.
  const b64 = raw.replace(/^base64:/i, "");
  if (/^base64:/i.test(raw) || (/^[A-Za-z0-9+/=\s]+$/.test(raw) && raw.length > 40 && !raw.includes("#"))) {
    try {
      const decoded = Buffer.from(b64, "base64").toString("utf8");
      if (decoded.includes("\t") || decoded.startsWith("# ")) raw = decoded.trim();
    } catch {}
  }
  const content = raw.replace(/\\n/g, "\n").replace(/\\t/g, "\t").replace(/\r/g, "");
  const isContent = content.includes("\n") || raw.startsWith("# Netscape") || raw.startsWith("#HttpOnly");
  if (!isContent) {
    // C'est un chemin : on l'utilise seulement s'il existe vraiment.
    try { if (fs.existsSync(raw)) return raw; } catch {}
    return null;
  }
  try {
    fs.mkdirSync(BIN_DIR, { recursive: true });
    const body = content.split("\n").filter((line) => line.trim()).join("\n");
    // L'en-tête Netscape est exigé par certains formats de lecture.
    const file = /^# (Netscape|HttpOnly)/i.test(body)
      ? body
      : `# Netscape HTTP Cookie File\n${body}`;
    fs.writeFileSync(COOKIES, file.endsWith("\n") ? file : `${file}\n`, { mode: 0o600 });
    return COOKIES;
  } catch {
    return null;
  }
}

const MARKER = path.join(BIN_DIR, "yt-dlp.standalone");

function ffmpegPath() {
  try {
    const p = require("ffmpeg-static");
    if (p && fs.existsSync(p)) return p;
  } catch {}
  return null;
}

async function downloadYtDlp() {
  fs.mkdirSync(BIN_DIR, { recursive: true });
  const axios = require("axios");
  const arch = os.arch() === "arm64" ? 1 : 0;
  const order = arch === 1 ? [1, 0] : [0, 1];
  let lastError;
  for (const index of order) {
    try {
      const { data } = await axios.get(YTDLP_URLS[index], {
        responseType: "arraybuffer",
        timeout: 180000,
        maxContentLength: 100 * 1024 * 1024,
      });
      fs.writeFileSync(YTDLP, Buffer.from(data), { mode: 0o755 });
      fs.chmodSync(YTDLP, 0o755);
      fs.writeFileSync(MARKER, new Date().toISOString());
      return YTDLP;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error("téléchargement impossible");
}

// Récupère (ou met à jour) le binaire yt-dlp. Un cache de 7 jours évite de
// le retélécharger à chaque redémarrage tout en gardant YouTube fonctionnel.
async function ensureYtDlp() {
  // Un fichier présent mais sans marqueur est l'ancien script Python :
  // on le remplace pour ne plus dépendre de python3.
  const exists = fs.existsSync(YTDLP) && fs.existsSync(MARKER);
  if (exists) {
    const ageDays = (Date.now() - fs.statSync(YTDLP).mtimeMs) / 86400000;
    if (ageDays < MAX_AGE_DAYS) return YTDLP;
  }
  try {
    return await downloadYtDlp();
  } catch (error) {
    if (exists) {
      console.warn("yt-dlp: mise à jour impossible, version en cache utilisée —", error.message);
      return YTDLP;
    }
    throw new Error(`yt-dlp introuvable (${error.message})`);
  }
}

function run(bin, args, { timeoutMs = 180000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      try { child.kill("SIGKILL"); } catch {}
      reject(new Error("délai dépassé"));
    }, timeoutMs);
    child.stdout.on("data", (d) => { stdout += d.toString(); });
    child.stderr.on("data", (d) => {
      stderr += d.toString();
      if (stderr.length > 20000) stderr = stderr.slice(-10000);
    });
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr });
      else {
        const clean = stderr.split("\n").filter((l) => /ERROR/i.test(l)).slice(-2).join(" ")
          || stderr.trim().split("\n").slice(-2).join(" ");
        reject(new Error(clean.replace(/^ERROR:\s*/i, "").slice(0, 160) || `yt-dlp code ${code}`));
      }
    });
  });
}

function commonArgs() {
  const args = [
    "--no-playlist",
    "--no-warnings",
    "--no-progress",
    "--socket-timeout", "20",
    "--retries", "2",
  ];
  const ff = ffmpegPath();
  if (ff) args.push("--ffmpeg-location", path.dirname(ff));
  // YouTube réclame de plus en plus un moteur JS pour déchiffrer les flux.
  // Node est toujours présent (le bot tourne dessus) : on le déclare.
  const nodeBin = process.execPath;
  if (nodeBin && fs.existsSync(nodeBin)) args.push("--js-runtimes", `node:${nodeBin}`);
  const cookies = cookiesPath();
  if (cookies) args.push("--cookies", cookies);
  return args;
}

// Cherche une vidéo et renvoie { videoId, title, duration, url }.
async function search(query) {
  const bin = await ensureYtDlp();
  const target = /^https?:\/\//i.test(query) || /^[\w-]{11}$/.test(query)
    ? (/^[\w-]{11}$/.test(query) ? `https://www.youtube.com/watch?v=${query}` : query)
    : `ytsearch1:${query}`;
  const { stdout } = await run(bin, [...commonArgs(), "--dump-single-json", target], { timeoutMs: 90000 });
  const data = JSON.parse(stdout);
  const entry = (data.entries && data.entries[0]) || data;
  if (!entry) throw new Error("Aucune vidéo trouvée pour ce titre.");
  const videoId = entry.id;
  if (!videoId) throw new Error("Aucune vidéo trouvée pour ce titre.");
  // Détails affichés sur la carte de choix Audio / Vidéo.
  const thumbnails = Array.isArray(entry.thumbnails) ? entry.thumbnails : [];
  const thumbnail =
    entry.thumbnail ||
    (thumbnails.length ? thumbnails[thumbnails.length - 1].url : "") ||
    (videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : "");
  return {
    videoId,
    title: entry.title || "YouTube",
    duration: Math.round(Number(entry.duration) || 0),
    views: Number(entry.view_count) || 0,
    channel: entry.channel || entry.uploader || "",
    thumbnail,
    url: entry.webpage_url || `https://www.youtube.com/watch?v=${videoId}`,
  };
}

/**
 * Télécharge l'audio. Renvoie { buffer, title, duration, fileName }.
 * Priorité au m4a (WhatsApp lit nativement), repli mp3 via ffmpeg.
 */
/**
 * YouTube bloque une partie des téléchargements avec « Sign in to confirm
 * you're not a bot ». yt-dlp sait contourner ça en présentant la requête
 * comme un autre client (tv / android / ios) : on essaie donc plusieurs
 * clients avant d'abandonner. Sans cookies, ce n'est pas garanti à 100 %,
 * mais ça débloque la grande majorité des vidéos.
 */
const YT_CLIENTS = ["tv", "android", "ios", "web_safari"];

// Message lisible : la sortie brute de yt-dlp parle de « cookies », ce qui
// n'aide pas l'utilisateur de WhatsApp.
function humanError(error) {
  const message = String(error?.message || error || "");
  if (/confirm you.?re not a bot|Sign in to confirm|--cookies/i.test(message)) {
    return new Error(
      "YouTube demande une vérification pour cette vidéo (blocage anti-robot). "
      + "Réessaie avec une autre vidéo, ou réessaie dans quelques minutes.",
    );
  }
  if (/Private video|Video unavailable|removed/i.test(message)) {
    return new Error("Cette vidéo n'est pas disponible sur YouTube.");
  }
  if (/délai dépassé/i.test(message)) {
    return new Error("Le téléchargement a pris trop de temps. Réessaie.");
  }
  return error;
}

// Lance yt-dlp en essayant les clients YouTube un par un.
async function runWithClients(bin, args, { timeoutMs, label } = {}) {
  let lastError = null;
  for (const playerClient of YT_CLIENTS) {
    try {
      await run(bin, [...args, "--extractor-args", `youtube:player_client=${playerClient}`], { timeoutMs });
      return;
    } catch (error) {
      lastError = error;
      // Une vidéo privée ou un dépassement de délai ne se règle pas en
      // changeant de client : on arrête tout de suite.
      if (/Private video|Video unavailable|removed|délai dépassé/i.test(String(error?.message))) break;
      console.warn(`yt-dlp ${label}: client ${playerClient} refusé —`, String(error?.message).slice(0, 120));
    }
  }
  throw humanError(lastError);
}

async function downloadAudio(query, { maxMb = 64, info: known } = {}) {
  // `known` : résultat déjà obtenu pour la carte de choix. Sans lui, on
  // relancerait une recherche yt-dlp complète (~2-4 s) pour rien.
  const info = known || (await search(query));
  const bin = await ensureYtDlp();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dentsu-aud-"));
  const template = path.join(dir, "audio.%(ext)s");
  try {
    await runWithClients(bin, [
      ...commonArgs(),
      "-f", "bestaudio[ext=m4a]/bestaudio/best",
      "--max-filesize", `${maxMb}M`,
      "-o", template,
      info.url,
    ], { timeoutMs: 180000, label: "audio" });
    let file = fs.readdirSync(dir).find((f) => f.startsWith("audio."));
    if (!file) throw new Error("Téléchargement audio impossible.");

    // Certains flux arrivent en webm/opus : on convertit en m4a pour WhatsApp.
    if (!/\.(m4a|mp3|aac)$/i.test(file)) {
      const ff = ffmpegPath();
      if (ff) {
        const source = path.join(dir, file);
        const target = path.join(dir, "audio.m4a");
        await run(ff, ["-y", "-i", source, "-vn", "-c:a", "aac", "-b:a", "128k", target], { timeoutMs: 120000 });
        if (fs.existsSync(target)) file = "audio.m4a";
      }
    }
    const buffer = fs.readFileSync(path.join(dir, file));
    if (buffer.length > maxMb * 1024 * 1024) throw new Error(`audio trop lourd (max ${maxMb} Mo)`);
    return {
      buffer,
      title: info.title,
      duration: info.duration,
      fileName: `audio.${file.split(".").pop()}`,
    };
  } catch (error) {
    throw humanError(error);
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}

/** Télécharge la vidéo (480p max pour rester sous la limite WhatsApp). */
async function downloadVideo(query, { maxMb = 64, info: known } = {}) {
  const info = known || (await search(query));
  const bin = await ensureYtDlp();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dentsu-vid-"));
  const template = path.join(dir, "video.%(ext)s");
  try {
    await runWithClients(bin, [
      ...commonArgs(),
      "-f", "bv*[height<=480]+ba/b[height<=480]/b",
      "--merge-output-format", "mp4",
      "--max-filesize", `${maxMb}M`,
      "-o", template,
      info.url,
    ], { timeoutMs: 240000, label: "vidéo" });
    const file = fs.readdirSync(dir).find((f) => f.startsWith("video."));
    if (!file) throw new Error("Téléchargement vidéo impossible.");
    const buffer = fs.readFileSync(path.join(dir, file));
    if (buffer.length > maxMb * 1024 * 1024) throw new Error(`vidéo trop lourde (max ${maxMb} Mo)`);
    return { buffer, title: info.title, duration: info.duration, fileName: file };
  } catch (error) {
    throw humanError(error);
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}

module.exports = {
  ensureYtDlp, search, downloadAudio, downloadVideo, ffmpegPath,
  humanError, YT_CLIENTS, cookiesPath,
};
