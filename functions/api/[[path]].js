/*
┏━━━━━━━━━━━━━━━┓
┃  DENTSU MINI BOT — Cloudflare Pages
┣━━━━━━━━━━━━━━━┛
┃ Relais /api/* du site (pages.dev) vers le bot Node (Railway).

┃ Le site est statique : Pages ne peut PAS exécuter le bot (Baileys a besoin
┃ d'une connexion WebSocket permanente et du disque pour les sessions). Seul
┃ le frontend est hébergé ici ; cette Function relaie les appels /api/* pour
┃ que web/app.js reste inchangé (il appelait déjà /api/… en relatif).

┃ Domaine du bot : Cloudflare → Pages → Settings → Environment variables
┃   API_ORIGIN = https://<ton-service>.up.railway.app

┃ Si API_ORIGIN est absent, mal saisi ou injoignable, le relais réessaie
┃ automatiquement sur les adresses Railway connues (RAILWAY_ORIGINS). Le site
┃ continue donc de fonctionner même si le service Railway change de domaine.
┗━━━━━━━━━━━━━━━┛
*/

// Adresse Railway de secours, la plus récente d'abord.
// Railway change de domaine quand un service est recréé : l'ancien
// « dentsu-mini-bot-production » renvoie 404 « Application not found ».
const DEFAULT_ORIGIN =
  "https://dentsu-mini-bot-production-b982cc51.up.railway.app";
const FALLBACK_ORIGINS = ["https://dentsu-mini-bot-production.up.railway.app"];

// En-têtes du client qu'on ne doit PAS transmettre au serveur : ils
// décriraient la connexion Cloudflare → Railway au lieu de l'utilisateur.
const STRIP = new Set([
  "host",
  "connection",
  "content-length",
  "cf-connecting-ip",
  "cf-ipcountry",
  "cf-ray",
  "cf-visitor",
  "x-forwarded-for",
  "x-forwarded-proto",
  "x-real-ip",
]);

const TIMEOUT_MS = 20_000;

function normaliseOrigin(value) {
  const raw = String(value || "").trim();
  if (!raw) return null;
  // Une valeur sans schéma ("xxx.up.railway.app") est une erreur fréquente :
  // on la répare au lieu de renvoyer une erreur 502 incompréhensible.
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    const parsed = new URL(withScheme);
    if (!parsed.hostname) return null;
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return null;
  }
}

// Origines à essayer, sans doublon, la cible configurée en premier.
function candidateOrigins(configured) {
  return [...new Set([configured, DEFAULT_ORIGIN, ...FALLBACK_ORIGINS].filter(Boolean))];
}

function jsonError(status, code, error, extra = {}) {
  return new Response(JSON.stringify({ code, error, ...extra }), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

// Un service Railway supprimé (ou renommé) répond 404 avec l'en-tête
// x-railway-fallback. C'est un domaine mort, pas une erreur de l'API du bot :
// on doit donc essayer l'adresse suivante au lieu de renvoyer ce 404.
function isDeadRailwayOrigin(upstream) {
  return upstream.status === 404 && upstream.headers.get("x-railway-fallback") !== null;
}

async function relay(origin, request, url, hasBody, body) {
  const headers = new Headers();
  for (const [key, value] of request.headers) {
    if (!STRIP.has(key.toLowerCase())) headers.set(key, value);
  }
  // Le bot limite le débit par IP : sans cet en-tête, tous les visiteurs
  // auraient l'IP de Cloudflare et se bloqueraient entre eux.
  headers.set("x-forwarded-for", request.headers.get("cf-connecting-ip") || "unknown");
  headers.set("x-forwarded-proto", "https");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const upstream = await fetch(`${origin}${url.pathname}${url.search}`, {
      method: request.method.toUpperCase(),
      headers,
      body: hasBody ? body : undefined,
      redirect: "manual",
      signal: controller.signal,
    });

    // Domaine Railway supprimé : on le signale AVANT de recopier la réponse,
    // car les en-têtes d'erreur Railway ne sont pas transmis au client.
    if (isDeadRailwayOrigin(upstream)) return null;

    const responseHeaders = new Headers();
    for (const name of ["content-type", "content-length", "pragma", "expires"]) {
      const value = upstream.headers.get(name);
      if (value) responseHeaders.set(name, value);
    }
    // Réponse d'API : jamais mise en cache (ni navigateur, ni edge).
    responseHeaders.set("cache-control", "no-store");
    // Permet de savoir quel serveur a répondu, sans exposer de secret.
    responseHeaders.set("x-relay-origin", origin);

    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);

  // Diagnostic public : indique la cible réellement utilisée et si elle répond.
  if (url.pathname === "/api/_relay") {
    const configured = normaliseOrigin(env?.API_ORIGIN);
    const candidates = candidateOrigins(configured);
    // Valeur brute (URL publique, aucun secret) : aide à repérer une faute
    // de saisie du type « oubli de https:// » ou un espace en trop.
    const raw = String(env?.API_ORIGIN ?? "");
    const results = [];
    for (const origin of candidates) {
      const started = Date.now();
      try {
        const response = await fetch(`${origin}/health`, {
          signal: AbortSignal.timeout(8000),
          headers: { "cache-control": "no-store" },
        });
        results.push({ origin, status: response.status, ms: Date.now() - started });
      } catch (error) {
        results.push({ origin, error: String(error && error.message ? error.message : error), ms: Date.now() - started });
      }
    }
    return new Response(
      JSON.stringify({
        apiOriginSet: Boolean(env?.API_ORIGIN),
        apiOriginRaw: raw,
        configured,
        rawLooksValid: !raw || Boolean(normaliseOrigin(raw)),
        defaultOrigin: DEFAULT_ORIGIN,
        preferred: candidates[0] || null,
        results,
      }),
      { headers: { "content-type": "application/json", "cache-control": "no-store" } },
    );
  }

  const method = request.method.toUpperCase();
  const hasBody = method !== "GET" && method !== "HEAD";
  const body = hasBody ? await request.arrayBuffer().catch(() => null) : undefined;

  const configured = normaliseOrigin(env?.API_ORIGIN);
  const candidates = candidateOrigins(configured);

  const failures = [];
  for (const origin of candidates) {
    try {
      const response = await relay(origin, request, url, hasBody, body);
      if (!response) {
        // Domaine Railway mort : on passe au suivant.
        failures.push({ origin, message: "domaine Railway introuvable (404 fallback)" });
        continue;
      }
      return response;
    } catch (error) {
      const message = String(error && error.message ? error.message : error);
      failures.push({ origin, message });
      // Un 4xx/5xx du bot est une vraie réponse : on la renvoie telle quelle.
      // Seul un échec réseau justifie d'essayer l'adresse suivante.
    }
  }

  // Toutes les adresses ont échoué : on explique quoi corriger.
  const detail = failures.map((item) => `${item.origin} → ${item.message}`).join(" | ");
  return jsonError(
    502,
    "upstreamUnreachable",
    "The bot server is unreachable right now. Please try again in a moment.",
    { detail, apiOriginSet: Boolean(env?.API_ORIGIN) },
  );
}
