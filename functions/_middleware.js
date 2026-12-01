/*
┏━━━━━━━━━━━━━━━┓
┃  DENTSU MINI BOT — Cloudflare Pages
┣━━━━━━━━━━━━━━━┛
┃ Le projet Pages publie la RACINE du dépôt (réglage actuel). Constats :
┃   • https://…pages.dev/ renvoyait 404 (pas d'index.html à la racine) ;
┃   • /style.css, /app.js et /assets/… renvoyaient 404 alors que le HTML les
┃     demande en absolu ;
┃   • le code du bot (index.js, lib/…) était téléchargeable publiquement.

┃ Ce middleware corrige les trois sans rien changer côté Cloudflare :
┃   • /, /style.css, /app.js, /terms.txt, /assets/*  -> servis depuis web/ ;
┃   • /api/*                                         -> laisse passer vers
┃     functions/api/[[path]].js (relais vers Railway) ;
┃   • tout le reste                                  -> 404.

┃ Variable à définir sur Pages : API_ORIGIN = https://<service>.up.railway.app
┗━━━━━━━━━━━━━━━┛
*/

// Fichiers du site autorisés, et leur emplacement réel dans le dépôt.
const SITE_FILES = new Map([
  ["/", "/web/index.html"],
  ["/index.html", "/web/index.html"],
  ["/style.css", "/web/style.css"],
  ["/app.js", "/web/app.js"],
  ["/terms.txt", "/web/terms.txt"],
  ["/favicon.ico", "/web/assets/dentsu-mini-bot-avatar.jpg"],
]);

function notFound() {
  return new Response("Not found.", {
    status: 404,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}

function assetRequest(request, pathname) {
  const url = new URL(request.url);
  url.pathname = pathname;
  const method = request.method === "HEAD" ? "HEAD" : "GET";
  return new Request(url.toString(), { method, headers: request.headers });
}

export async function onRequest(context) {
  const { request, env, next } = context;
  const pathname = new URL(request.url).pathname;

  // API du bot : laissée à functions/api/[[path]].js.
  if (pathname === "/api" || pathname.startsWith("/api/")) {
    return next();
  }

  // Sans liaison ASSETS, on ne sait pas servir les fichiers de web/.
  if (!env?.ASSETS || typeof env.ASSETS.fetch !== "function") {
    return next();
  }

  const mapped = SITE_FILES.get(pathname);
  if (mapped) {
    const response = await env.ASSETS.fetch(assetRequest(request, mapped));
    return response.status === 404 ? notFound() : response;
  }

  if (pathname.startsWith("/assets/")) {
    const response = await env.ASSETS.fetch(assetRequest(request, `/web${pathname}`));
    return response.status === 404 ? notFound() : response;
  }

  // Le dossier web/ est le même site sous une autre URL : on évite le doublon
  // (deux adresses pour une page) en le fermant, comme le code source du bot
  // (README, index.js, lib/…).
  return notFound();
}
