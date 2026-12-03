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

// Cherche une vidéo avec yt-dlp (rapide et complet : vues, durée, chaîne).
async function searchYtDlp(query) {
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
  if (/Requested format is not available|No video formats found/i.test(message)) {
    return new Error(
      "YouTube ne fournit que des formats secondaires pour cette vidéo. Réessaie, ou essaie une autre vidéo.",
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

// Deux sélections de format, de la plus précise à la plus large.
// Certains clients YouTube (tv, ios) ne servent qu'un MP4 progressif : la
// sélection précise y échoue avec « Requested format is not available »,
// d'où le repli — c'était exactement l'erreur affichée dans WhatsApp.
const AUDIO_FORMATS = [
  "bestaudio[ext=m4a]/bestaudio/best",
  "bestaudio",
  "best",
];
const VIDEO_FORMATS = [
  "bv*[height<=480]+ba/b[height<=480]/b",
  "b[height<=480]/b",
  "best",
];

// Lance yt-dlp : pour chaque client et chaque sélection de format, on essaie
// jusqu'à ce qu'un téléchargement aboutisse. Un format indisponible échoue
// en quelques dizaines de ms, donc les essais restent rapides.
// Message typique quand c'est l'ADRESSE IP qui est bloquée : tous les
// clients échouent de la même façon. Inutile d'insister 12 fois, on passe
// tout de suite à la source de secours.
const IP_BLOCK_RE = /confirm you.?re not a bot|confirm you.?re human|Sign in to confirm/i;

async function runWithFallback(bin, buildArgs, formats, { timeoutMs, label } = {}) {
  let lastError = null;
  let ipBlocks = 0;
  for (const format of formats) {
    for (const playerClient of YT_CLIENTS) {
      try {
        await run(
          bin,
          [...buildArgs(format), "--extractor-args", `youtube:player_client=${playerClient}`],
          { timeoutMs },
        );
        return;
      } catch (error) {
        lastError = error;
        const message = String(error?.message);
        // Ces cas ne se règlent ni en changeant de client ni de format.
        if (/Private video|Video unavailable|removed|délai dépassé|trop lourd/i.test(message)) {
          throw humanError(error);
        }
        if (IP_BLOCK_RE.test(message)) {
          ipBlocks += 1;
          // Deux clients bloqués de la même manière = blocage de l'IP.
          if (ipBlocks >= 2) throw humanError(error);
          continue;
        }
        console.warn(`yt-dlp ${label}: ${playerClient} / ${format} refusé —`, message.slice(0, 110));
      }
    }
  }
  throw humanError(lastError);
}

async function downloadAudioYtDlp(query, { maxMb = 64, info: known } = {}) {
  // `known` : résultat déjà obtenu pour la carte de choix. Sans lui, on
  // relancerait une recherche yt-dlp complète (~2-4 s) pour rien.
  const info = known || (await search(query));
  const bin = await ensureYtDlp();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dentsu-aud-"));
  const template = path.join(dir, "audio.%(ext)s");
  try {
    await runWithFallback(
      bin,
      (format) => [
        ...commonArgs(),
        "-f", format,
        "--max-filesize", `${maxMb}M`,
        "-o", template,
        info.url,
      ],
      AUDIO_FORMATS,
      { timeoutMs: 180000, label: "audio" },
    );
    let file = fs.readdirSync(dir).find((f) => f.startsWith("audio."));
    if (!file) throw new Error("Téléchargement audio impossible.");

    // Certains flux arrivent en webm/opus, ou en MP4 avec piste vidéo
    // (repli « best ») : on convertit en m4a audio seul pour WhatsApp.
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
async function downloadVideoYtDlp(query, { maxMb = 64, info: known } = {}) {
  const info = known || (await search(query));
  const bin = await ensureYtDlp();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dentsu-vid-"));
  const template = path.join(dir, "video.%(ext)s");
  try {
    await runWithFallback(
      bin,
      (format) => [
        ...commonArgs(),
        "-f", format,
        "--merge-output-format", "mp4",
        "--max-filesize", `${maxMb}M`,
        "-o", template,
        info.url,
      ],
      VIDEO_FORMATS,
      { timeoutMs: 240000, label: "vidéo" },
    );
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


/*
 * Source de secours : Trashcore API (https://api.drextrash.online).
 *
 * Quand YouTube bloque l'IP de Railway, yt-dlp échoue pour TOUTES les
 * vidéos. Cette API télécharge depuis ses propres serveurs : son IP n'est
 * pas bloquée. Elle est donc essayée seulement après l'échec de yt-dlp,
 * pour ne pas dépendre d'un service tiers quand tout va bien.
 */
const TRASHCORE = String(process.env.TRASHCORE_API || "https://api.drextrash.online")
  .replace(/\/+$/, "");
// Délais courts : si l'API ne répond pas vite, on bascule sur yt-dlp au lieu
// de faire attendre l'utilisateur (une panne Cloudflare prend ~20 s).
const API_SEARCH_TIMEOUT_MS = 8000;
const API_RESOLVE_TIMEOUT_MS = 12000;
// Disjoncteur : après un échec réseau/serveur, on considère l'API en panne
// pendant 3 minutes et on va directement à yt-dlp.
const API_DOWN_TTL_MS = 3 * 60 * 1000;
let apiDownUntil = 0;

function apiIsDown() {
  return Date.now() < apiDownUntil;
}

function noteApiFailure(error) {
  const status = Number(error?.response?.status) || 0;
  const unreachable = !error?.response || status >= 500;
  if (unreachable) apiDownUntil = Date.now() + API_DOWN_TTL_MS;
}
// Plusieurs moteurs par média : si l'un est en panne, on essaie le suivant.
const API_AUDIO_ENDPOINTS = ["ytmp3", "ytmp3v1", "ytmp3v6"];
const API_VIDEO_ENDPOINTS = ["ytmp4", "ytmp4v1", "ytmp4v6"];

async function apiJson(pathAndQuery, timeoutMs = API_SEARCH_TIMEOUT_MS) {
  const axios = require("axios");
  let data;
  try {
    ({ data } = await axios.get(`${TRASHCORE}${pathAndQuery}`, {
      timeout: timeoutMs,
      headers: { Accept: "application/json" },
      maxContentLength: 4 * 1024 * 1024,
    }));
  } catch (error) {
    noteApiFailure(error);
    throw error;
  }
  if (data && data.status === false) {
    throw new Error(String(data.error || "API de secours en erreur"));
  }
  // Un endpoint versionné réussi annule le disjoncteur déclenché par un autre 5xx.
  apiDownUntil = 0;
  return data;
}

// Les endpoints ne renvoient pas tous le lien au même endroit.
function pickDownloadUrl(payload) {
  const root = payload?.result ?? payload?.data ?? payload;
  if (!root || typeof root !== "object") return null;
  const values = [
    root.downloadUrl, root.download_url, root.url, root.dl_url, root.link,
    root.download?.url, root.download?.downloadUrl,
  ];
  for (const value of values) {
    if (typeof value === "string" && /^https?:\/\//i.test(value)) return value;
  }
  if (Array.isArray(root.formats)) {
    for (const format of root.formats) {
      if (format && typeof format.url === "string" && /^https?:\/\//i.test(format.url)) {
        return format.url;
      }
    }
  }
  return null;
}

function apiMeta(payload) {
  return payload?.result ?? payload?.data ?? payload ?? {};
}

// « 4:02 » ou « 1:02:03 » -> secondes.
function clockToSeconds(value) {
  if (typeof value === "number") return Math.round(value);
  const parts = String(value || "").split(":").map((n) => Number(n));
  if (!parts.length || parts.some((n) => Number.isNaN(n))) return 0;
  return parts.reduce((total, n) => total * 60 + n, 0);
}

// Recherche de secours : la même carte de choix, sans yt-dlp.
async function searchViaApi(query) {
  const text = String(query || "").trim();
  const direct = /^https?:\/\//i.test(text)
    ? text
    : (/^[\w-]{11}$/.test(text) ? `https://www.youtube.com/watch?v=${text}` : "");

  if (direct) {
    // URL ou identifiant : l'endpoint de conversion donne déjà les détails.
    const payload = await apiJson(`/downloader/ytmp3?url=${encodeURIComponent(direct)}`);
    const meta = apiMeta(payload);
    if (!meta || !meta.title) throw new Error("Aucune vidéo trouvée pour ce lien.");
    const id = meta.id || meta.videoId || direct.split("v=")[1]?.slice(0, 11) || "";
    return {
      videoId: id,
      title: meta.title,
      duration: Math.round(Number(meta.duration) || clockToSeconds(meta.durationLabel)),
      views: Number(meta.viewCount || meta.view_count) || 0,
      channel: meta.channel || meta.author || "",
      thumbnail: meta.thumbnail || (id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : ""),
      url: `https://www.youtube.com/watch?v=${id}`,
    };
  }

  const encoded = encodeURIComponent(text);
  let first = null;
  try {
    const payload = await apiJson(`/search/youtubev2?q=${encoded}&limit=1`);
    first = payload?.result?.results?.[0] || null;
  } catch {}
  // API tombée : inutile d'interroger le second moteur (même serveur).
  if (!first && !apiIsDown()) {
    const payload = await apiJson(`/search/youtube?q=${encoded}&limit=1`).catch(() => null);
    const result = payload?.result;
    first = (result?.results && result.results[0]) || (Array.isArray(result) ? result[0] : null);
  }
  if (!first) throw new Error("Aucune vidéo trouvée pour ce titre.");

  const videoId = first.videoId || first.id || "";
  if (!videoId) throw new Error("Aucune vidéo trouvée pour ce titre.");
  return {
    videoId,
    title: first.title || "YouTube",
    duration: Math.round(Number(first.duration_seconds) || clockToSeconds(first.duration)),
    views: Number(first.view_count) || 0,
    channel: first.channel || first.author || "",
    thumbnail: first.thumbnail || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    url: first.url || `https://www.youtube.com/watch?v=${videoId}`,
  };
}

// Vérifie que le fichier reçu est bien un média et pas une page d'erreur.
function looksLikeMedia(buffer, kind) {
  if (!buffer || buffer.length < 20000) return false;
  if (kind === "audio") {
    const id3 = buffer[0] === 0x49 && buffer[1] === 0x44 && buffer[2] === 0x33;
    return id3 || buffer[0] === 0xff || buffer.toString("latin1", 4, 8) === "ftyp";
  }
  return buffer.toString("latin1", 4, 8) === "ftyp";
}

// Télécharge le média depuis l'API de secours.
// Résout le lien d'un moteur puis télécharge le fichier.
async function apiTryEndpoint(axios, endpoint, params, { maxMb, kind } = {}) {
  const query = new URLSearchParams(params).toString();
  const payload = await apiJson(`/downloader/${endpoint}?${query}`, API_RESOLVE_TIMEOUT_MS);
  const link = pickDownloadUrl(payload);
  if (!link) throw new Error("lien de téléchargement absent");
  const response = await axios.get(link, {
    responseType: "arraybuffer",
    timeout: 180000,
    maxContentLength: (maxMb + 4) * 1024 * 1024,
    headers: { "User-Agent": "Mozilla/5.0", Accept: "*/*" },
  });
  const buffer = Buffer.from(response.data);
  if (!looksLikeMedia(buffer, kind)) throw new Error("fichier reçu invalide");
  if (buffer.length > maxMb * 1024 * 1024) {
    throw new Error(`fichier trop lourd (max ${maxMb} Mo)`);
  }
  return { buffer, meta: apiMeta(payload) };
}

// Les moteurs sont lancés EN PARALLÈLE et le premier fichier valide gagne :
// c'est ce qui fait passer l'audio de ~20 s (deux moteurs enchaînés, dont un
// qui échoue) à quelques secondes.
async function apiMedia(endpoints, params, { maxMb, kind, label, force = false } = {}) {
  const axios = require("axios");
  if (apiIsDown() && !force) throw new Error("API de secours indisponible");
  const attempts = endpoints.map((endpoint) =>
    apiTryEndpoint(axios, endpoint, params, { maxMb, kind }).then((result) => {
      console.log(`api ${label}: ${endpoint} OK`);
      return result;
    }).catch((error) => {
      console.warn(`api ${label}: ${endpoint} refusé —`, String(error?.message).slice(0, 90));
      throw error;
    }));
  // Promise.any : la première réussite, sans attendre les moteurs lents.
  if (typeof Promise.any === "function") return Promise.any(attempts);
  // Repli (Node ancien) : première réussie via compteur manuel.
  try {
    return await Promise.race(attempts);
  } catch (error) {
    throw error;
  }
}

async function apiDownloadAudio(info, maxMb, { force = false } = {}) {
  const { buffer, meta } = await apiMedia(
    API_AUDIO_ENDPOINTS,
    { url: info.url },
    { maxMb, kind: "audio", label: "audio", force },
  );
  return {
    buffer,
    title: meta.title || info.title,
    duration: Math.round(Number(meta.duration) || info.duration || 0),
    fileName: buffer.toString("latin1", 4, 8) === "ftyp" ? "audio.mp4" : "audio.mp3",
    source: "api",
  };
}

async function apiDownloadVideo(info, maxMb, { force = false } = {}) {
  // 360p d'abord : plus léger, donc sous la limite WhatsApp.
  let lastError = null;
  for (const quality of ["360", "480"]) {
    try {
      const { buffer, meta } = await apiMedia(
        API_VIDEO_ENDPOINTS,
        { url: info.url, quality },
        { maxMb, kind: "video", label: "vidéo", force },
      );
      return {
        buffer,
        title: meta.title || info.title,
        duration: Math.round(Number(meta.duration) || info.duration || 0),
        fileName: "video.mp4",
        source: "api",
      };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error("API de secours indisponible");
}

/**
 * Recherche : Trashcore d'abord (rapide, ~2 s, IP non bloquée), yt-dlp en
 * secours. L'API renvoie les mêmes détails (titre, durée, vues, chaîne,
 * miniature) : la carte de choix est identique.
 */
async function search(query) {
  if (apiIsDown()) return searchYtDlp(query);
  try {
    return await searchViaApi(query);
  } catch (apiError) {
    console.warn("api recherche refusée —", String(apiError?.message).slice(0, 110));
    try {
      return await searchYtDlp(query);
    } catch (error) {
      console.warn("yt-dlp recherche refusée —", String(error?.message).slice(0, 110));
      throw humanError(error);
    }
  }
}

/** Audio : Trashcore peut être imposé pour play/song. */
async function downloadAudio(query, options = {}) {
  const { info, maxMb = 64, preferTrashcore = false } = options;
  const known = info || (await search(query));
  if (preferTrashcore) return apiDownloadAudio(known, maxMb, { force: true });
  if (apiIsDown()) return downloadAudioYtDlp(query, { ...options, info: known });
  try {
    return await apiDownloadAudio(known, maxMb);
  } catch (apiError) {
    console.warn("api audio refusée —", String(apiError?.message).slice(0, 110));
  }
  return downloadAudioYtDlp(query, { ...options, info: known });
}
/** Vidéo : Trashcore peut être imposé pour play/song. */
async function downloadVideo(query, options = {}) {
  const { info, maxMb = 60, preferTrashcore = false } = options;
  const known = info || (await search(query));
  if (preferTrashcore) return apiDownloadVideo(known, maxMb, { force: true });
  if (apiIsDown()) return downloadVideoYtDlp(query, { ...options, info: known });
  try {
    return await apiDownloadVideo(known, maxMb);
  } catch (apiError) {
    console.warn("api vidéo refusée —", String(apiError?.message).slice(0, 110));
  }
  return downloadVideoYtDlp(query, { ...options, info: known });
}
module.exports = {
  ensureYtDlp, search, downloadAudio, downloadVideo, ffmpegPath,
  humanError, YT_CLIENTS, cookiesPath,
  searchViaApi, TRASHCORE,
};
