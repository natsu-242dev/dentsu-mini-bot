/*
┏━━━━━━━━━━━━━━━┓
┃  DENTSU MINI BOT — Cloudflare Pages
┣━━━━━━━━━━━━━━━┛
┃ Proxy /api/* du site (pages.dev) vers le bot Node (Railway).

┃ Le site est statique : Cloudflare Pages ne peut PAS exécuter le bot
┃ (Baileys a besoin d'une connexion WebSocket permanente et du disque pour
┃ les sessions). Seul le frontend est hébergé ici ; ce fichier relaie les
┃ appels /api/* vers Railway pour que web/app.js reste inchangé.

┃ Le domaine du bot se règle dans Cloudflare → Pages → Settings →
┃ Environment variables : API_ORIGIN = https://<ton-service>.up.railway.app
┗━━━━━━━━━━━━━━━┛
*/

const DEFAULT_ORIGIN = "https://dentsu-mini-bot-production-638c8127.up.railway.app";

// En-têtes du client qu'on ne doit PAS transmettre au serveur : ils
// décriraient la connexion Cloudflare → Railway au lieu de l'utilisateur.
const STRIP = [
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
];

export async function onRequest(context) {
  const { request, env, params } = context;
  const origin = String(env?.API_ORIGIN || DEFAULT_ORIGIN).replace(/\/+$/, "");
  const url = new URL(request.url);

  const rest = Array.isArray(params?.path)
    ? params.path.join("/")
    : String(params?.path || "");
  const target = `${origin}/api/${rest}${url.search}`;

  const headers = new Headers();
  for (const [key, value] of request.headers) {
    if (!STRIP.includes(key.toLowerCase())) headers.set(key, value);
  }
  // Le bot limite le débit par IP : sans cet en-tête, tous les visiteurs
  // auraient l'IP de Cloudflare et se bloqueraient entre eux.
  headers.set("x-forwarded-for", request.headers.get("cf-connecting-ip") || "unknown");
  headers.set("x-forwarded-proto", "https");

  const method = request.method.toUpperCase();
  const hasBody = method !== "GET" && method !== "HEAD";

  try {
    const upstream = await fetch(target, {
      method,
      headers,
      body: hasBody ? await request.arrayBuffer() : undefined,
      redirect: "manual",
    });

    const responseHeaders = new Headers();
    for (const name of ["content-type", "cache-control", "pragma", "expires"]) {
      const value = upstream.headers.get(name);
      if (value) responseHeaders.set(name, value);
    }
    // Réponses d'API : jamais mises en cache par le navigateur ni par l'edge.
    responseHeaders.set("cache-control", upstream.headers.get("cache-control") || "no-store");

    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    });
  } catch (error) {
    return new Response(
      JSON.stringify({
        code: "upstreamUnreachable",
        error: "The bot server is unreachable right now. Please try again in a moment.",
      }),
      { status: 502, headers: { "content-type": "application/json", "cache-control": "no-store" } },
    );
  }
}
