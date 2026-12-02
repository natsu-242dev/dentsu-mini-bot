/*
┏━━━━━━━━━━━━━━━┓
┃  DENTSU MINI BOT
┣━━━━━━━━━━━━━━━┛
┃ Surveillance du processus (Railway).
┃
┃ Pourquoi ce fichier existe : sur Railway, le service s'arrêtait tout seul
┃ après quelques heures et affichait « Application failed to respond ».
┃ Trois causes réelles, toutes traitées ici :
┃  1. le conteneur dépassait sa limite de RAM (sessions WhatsApp + médias)
┃     et était tué (OOM) sans que rien ne le signale ;
┃  2. la boucle d'événements pouvait se bloquer : /health répondait quand
┃     même 200, donc Railway ne redémarrait jamais l'instance bloquée ;
┃  3. aucun arrêt propre sur SIGTERM : au redéploiement, l'ancienne instance
┃     gardait le port quelques secondes et la nouvelle échouait à démarrer.
┗━━━━━━━━━━━━━━━┛
*/

const TICK_MS = 5_000;
const LAG_WARN_MS = 5_000;
const LAG_FATAL_MS = 60_000;
const MEMORY_WARN_RATIO = 0.85;
const MEMORY_CRITICAL_RATIO = 0.96;
const MEMORY_WARN_INTERVAL_MS = 5 * 60 * 1000;
const FATAL_WINDOW_MS = 60_000;
const FATAL_LIMIT = 3;

const startedAt = Date.now();

let lastTick = Date.now();
let lastLagMs = 0;
let maxLagMs = 0;
let memoryLimitBytes = 0;
let lastMemoryWarnAt = 0;
let lastMemoryCriticalAt = 0;
let fatalCount = 0;
let fatalWindowStart = Date.now();
let shuttingDown = false;
let shutdownHandler = null;

function memoryLimit() {
  if (memoryLimitBytes) return memoryLimitBytes;
  // process.constrainedMemory() renvoie la limite cgroup du conteneur
  // (1 Go sur Railway par défaut) : bien plus fiable qu'une valeur devinée.
  try {
    if (typeof process.constrainedMemory === "function") {
      const constrained = process.constrainedMemory();
      if (constrained && constrained > 0) memoryLimitBytes = constrained;
    }
  } catch {
    // pas de cgroup lisible : on utilisera la variable d'environnement
  }
  if (!memoryLimitBytes) {
    const fromEnv = Number(process.env.MEMORY_LIMIT_MB || 0);
    memoryLimitBytes = (fromEnv > 0 ? fromEnv : 1024) * 1024 * 1024;
  }
  return memoryLimitBytes;
}

function memorySnapshot() {
  const usage = process.memoryUsage();
  const limit = memoryLimit();
  return {
    rssMb: Math.round(usage.rss / 1024 / 1024),
    heapUsedMb: Math.round(usage.heapUsed / 1024 / 1024),
    limitMb: Math.round(limit / 1024 / 1024),
    memoryRatio: Number((usage.rss / limit).toFixed(3)),
  };
}

function trimCaches() {
  try {
    const state = require("./state");
    if (typeof state.trimCaches === "function") state.trimCaches();
  } catch {
    // module pas encore chargé : rien à vider
  }
}

function checkMemory() {
  const info = memorySnapshot();
  const now = Date.now();

  if (info.memoryRatio >= MEMORY_WARN_RATIO && now - lastMemoryWarnAt > MEMORY_WARN_INTERVAL_MS) {
    lastMemoryWarnAt = now;
    console.warn(
      `⚠️ Mémoire élevée : ${info.rssMb} Mo / ${info.limitMb} Mo (${Math.round(info.memoryRatio * 100)} %).`,
    );
    trimCaches();
    return;
  }

  // Au-delà de 96 %, le noyau va tuer le processus sans prévenir (OOM) :
  // mieux vaut redémarrer proprement nous-mêmes, une fois par minute maximum.
  if (info.memoryRatio >= MEMORY_CRITICAL_RATIO && now - lastMemoryCriticalAt > 60_000) {
    lastMemoryCriticalAt = now;
    console.error(
      `❌ Mémoire critique : ${info.rssMb} Mo / ${info.limitMb} Mo — redémarrage propre pour éviter un arrêt brutal.`,
    );
    trimCaches();
    if (typeof global.gc === "function") {
      try { global.gc(); } catch { /* pas de --expose-gc */ }
    }
    shutdown("mémoire critique", { exitCode: 1 });
  }
}

const ticker = setInterval(() => {
  const now = Date.now();
  const lag = Math.max(0, now - lastTick - TICK_MS);
  lastTick = now;
  lastLagMs = lag;
  if (lag > maxLagMs) maxLagMs = lag;
  if (lag > LAG_WARN_MS) {
    console.warn(`⚠️ Boucle d'événements bloquée ${Math.round(lag / 1000)} s.`);
  }
  checkMemory();
}, TICK_MS);
if (typeof ticker.unref === "function") ticker.unref();

// La boucle est considérée bloquée si elle n'a pas rendu la main depuis
// plus d'une minute : /health renvoie alors 503 et Railway redémarre.
function isResponsive() {
  return Date.now() - lastTick < LAG_FATAL_MS;
}

function snapshot() {
  return {
    uptimeSec: Math.round((Date.now() - startedAt) / 1000),
    lagMs: lastLagMs,
    maxLagMs,
    ...memorySnapshot(),
  };
}

function setShutdownHandler(handler) {
  shutdownHandler = handler;
}

// Une exception fatale laisse le processus dans un état inconnu : au bout de
// 3 en 60 s on préfère rendre la main à Railway (restartPolicy ALWAYS) plutôt
// que de laisser un service qui ne répond plus.
function recordFatal(error) {
  const now = Date.now();
  if (now - fatalWindowStart > FATAL_WINDOW_MS) {
    fatalWindowStart = now;
    fatalCount = 0;
  }
  fatalCount += 1;
  console.error(`❌ Exception fatale ${fatalCount}/${FATAL_LIMIT} dans la fenêtre courante.`);
  if (fatalCount >= FATAL_LIMIT) {
    console.error("❌ Trop d'exceptions fatales : arrêt propre pour laisser Railway redémarrer.", error?.stack || "");
    shutdown("exceptions répétées", { exitCode: 1 });
  }
}

async function shutdown(reason = "arrêt", { exitCode = 0, timeoutMs = 8000 } = {}) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`🛑 Arrêt (${reason}) — fermeture propre en cours…`);

  const force = setTimeout(() => process.exit(exitCode), timeoutMs);
  if (typeof force.unref === "function") force.unref();

  try {
    if (typeof shutdownHandler === "function") await shutdownHandler();
  } catch (error) {
    console.error("❌ Erreur pendant l'arrêt :", error.message);
  }

  clearInterval(ticker);
  process.exit(exitCode);
}

function isShuttingDown() {
  return shuttingDown;
}

module.exports = {
  snapshot,
  isResponsive,
  isShuttingDown,
  setShutdownHandler,
  recordFatal,
  shutdown,
  trimCaches,
};
