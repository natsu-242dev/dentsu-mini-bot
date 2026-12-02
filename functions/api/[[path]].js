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
┃ automatiquement sur l'adresse Railway connue (DEFAULT_ORIGIN). Le site
┃ continue donc de fonctionner même après un changement de réglage.
┗━━━━━━━━━━━━━━━┛
*/

// Adresse Railway de secours (celle du service dentsu-mini-bot).
const DEFAULT_ORIGIN = "https://dentsu-mini-bot-production-638c8127.up.railway.app";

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

function jsonError(status, code, error, extra = {}) {
  return new Response(JSON.stringify({ code, error, ...extra }), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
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
    const candidates = [configured, DEFAULT_ORIGIN].filter(Boolean);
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
  const preferred = configured || DEFAULT_ORIGIN;
  const candidates = preferred === DEFAULT_ORIGIN ? [preferred] : [preferred, DEFAULT_ORIGIN];

  const failures = [];
  for (const origin of candidates) {
    try {
      return await relay(origin, request, url, hasBody, body);
    } catch (error) {
      const message = String(error && error.message ? error.message : error);
      failures.push({ origin, message });
      // Un 4xx/5xx du bot est une vraie réponse : on la renvoie telle quelle.
      // Seul un échec réseau justifie d'essayer l'adresse suivante.
    }
  }

  // Les deux adresses ont échoué : on explique quoi corriger.
  const detail = failures.map((item) => `${item.origin} → ${item.message}`).join(" | ");
  return jsonError(
    502,
    "upstreamUnreachable",
    "The bot server is unreachable right now. Please try again in a moment.",
    { detail, apiOriginSet: Boolean(env?.API_ORIGIN) },
  );
}
