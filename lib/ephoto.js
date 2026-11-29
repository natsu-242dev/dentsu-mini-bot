/*
┏━━━━━━━━━━━━━━━┓
┃  DENTSU MINI BOT
┣━━━━━━━━━━━━━━━┛
┃ Effets de texte (menu Ephoto).
┃
┃ Avant, les commandes passaient par apis.prexzyvilla.site, qui ne répond
┃ plus (fetch failed). On génère donc l'image directement sur
┃ en.ephoto360.com, le site d'origine :
┃   1. GET la page de l'effet  -> token + serveur de génération
┃   2. POST la même page       -> identifiant de session
┃   3. POST /effect/create-image -> lien de l'image
┃ Aucune clé d'API, aucun compte.
┗━━━━━━━━━━━━━━━┛
*/

const axios = require("axios");

const BASE = "https://en.ephoto360.com";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

// Effets du site réellement utilisables, choisis pour correspondre aux
// commandes du menu. Chaque entrée : chemin de la page + nombre de textes.
const EFFECTS = {
  advancedglow: { path: "/advanced-glow-effects-74.html", texts: 1 },
  glitchtext: { path: "/create-digital-glitch-text-effects-online-767.html", texts: 1 },
  writetext: { path: "/create-a-cartoon-style-graffiti-text-effect-online-668.html", texts: 1 },
  typographytext: { path: "/create-typography-text-effect-on-pavement-online-774.html", texts: 1 },
  pixelglitch: { path: "/create-pixel-glitch-text-effect-online-769.html", texts: 1 },
  neonglitch: { path: "/create-impressive-neon-glitch-text-effects-online-768.html", texts: 1 },
  flagtext: { path: "/national-flag-text-effect-according-to-your-country-752.html", texts: 1 },
  flag3dtext: { path: "/free-online-american-flag-3d-text-effect-generator-725.html", texts: 1 },
  deletingtext: { path: "/create-eraser-deleting-text-effect-online-717.html", texts: 1 },
  blackpinkstyle: { path: "/online-blackpink-style-logo-maker-effect-711.html", texts: 1 },
  glowingtext: { path: "/create-glowing-text-effects-online-706.html", texts: 1 },
  underwatertext: { path: "/3d-underwater-text-effect-online-682.html", texts: 1 },
  logomaker: { path: "/create-elegant-rotation-logo-online-586.html", texts: 1 },
  cartoonstyle: { path: "/create-a-cartoon-style-graffiti-text-effect-online-668.html", texts: 1 },
  papercutstyle: { path: "/multicolor-3d-paper-cut-style-text-effect-658.html", texts: 1 },
  watercolortext: { path: "/create-a-watercolor-text-effect-online-655.html", texts: 1 },
  effectclouds: { path: "/write-text-effect-clouds-in-the-sky-online-619.html", texts: 1 },
  blackpinklogo: { path: "/create-blackpink-logo-online-free-607.html", texts: 1 },
  gradienttext: { path: "/create-3d-gradient-text-effect-online-600.html", texts: 1 },
  summerbeach: { path: "/write-in-sand-summer-beach-online-free-595.html", texts: 1 },
  luxurygold: { path: "/create-a-luxury-gold-text-effect-online-594.html", texts: 1 },
  multicoloredneon: { path: "/create-multicolored-neon-light-signatures-591.html", texts: 1 },
  sandsummer: { path: "/write-in-sand-summer-beach-online-576.html", texts: 1 },
  galaxywallpaper: { path: "/create-galaxy-wallpaper-mobile-online-528.html", texts: 1 },
  style1917: { path: "/1917-style-text-effect-523.html", texts: 1 },
  makingneon: { path: "/making-neon-light-text-effect-with-galaxy-style-521.html", texts: 1 },
  royaltext: { path: "/royal-text-effect-online-free-471.html", texts: 1 },
  freecreate: { path: "/create-galaxy-style-free-name-logo-438.html", texts: 1 },
  galaxystyle: { path: "/galaxy-text-effect-new-258.html", texts: 1 },
  createlogo: { path: "/create-blue-neon-logo-online-507.html", texts: 1 },
  lighteffects: { path: "/create-light-effects-green-neon-online-429.html", texts: 1 },
};

const client = axios.create({
  timeout: 45000,
  maxRedirects: 5,
  headers: {
    "User-Agent": UA,
    "Accept-Language": "en-US,en;q=0.9",
    Accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
  },
});

function unescapeHtml(value) {
  return String(value)
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function inputValue(html, name) {
  const first = new RegExp(`name="${name}"[^>]*value="([^"]*)"`, "i");
  const second = new RegExp(`value="([^"]*)"[^>]*name="${name}"`, "i");
  const match = html.match(first) || html.match(second);
  return match ? unescapeHtml(match[1]) : "";
}

/**
 * Génère l'image d'un effet. Renvoie son URL.
 * @param {string} key      clé du menu (ex. "advancedglow")
 * @param {string|string[]} text  un ou plusieurs textes
 */
async function generate(key, text) {
  const effect = EFFECTS[key];
  if (!effect) throw new Error(`effet inconnu (${key})`);
  return generateCustom(effect.path, effect.texts, text);
}

/** Variante libre : chemin d'effet + nombre de champs texte. */
async function generateCustom(path, texts, text) {
  const effect = { path, texts: Math.max(1, Number(texts) || 1) };

  const values = (Array.isArray(text) ? text : [text])
    .map((v) => String(v || "").trim())
    .filter(Boolean);
  if (!values.length) throw new Error("texte manquant");

  // Le site demande un certain nombre de champs : on complète avec le 1er.
  while (values.length < effect.texts) values.push(values[0]);
  const used = values.slice(0, effect.texts);

  const pageUrl = BASE + effect.path;
  const jar = {};

  const remember = (res) => {
    const raw = res?.headers?.["set-cookie"] || [];
    for (const cookie of raw) {
      const [pair] = cookie.split(";");
      const index = pair.indexOf("=");
      if (index > 0) jar[pair.slice(0, index)] = pair.slice(index + 1);
    }
  };
  const cookieHeader = () => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ");

  const get = (url, referer) =>
    client.get(url, {
      headers: { ...(referer ? { Referer: referer } : {}), ...(cookieHeader() ? { Cookie: cookieHeader() } : {}) },
      responseType: "text",
      transformResponse: [(d) => d],
    }).then((res) => { remember(res); return res; });

  const post = (url, body, referer) =>
    client.post(url, new URLSearchParams(body).toString(), {
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Referer: referer || pageUrl,
        ...(cookieHeader() ? { Cookie: cookieHeader() } : {}),
      },
      responseType: "text",
      transformResponse: [(d) => d],
    }).then((res) => { remember(res); return res; });

  // 1) Page de l'effet : jetons de génération.
  const page = await get(pageUrl);
  const token = inputValue(page.data, "token");
  const buildServer = inputValue(page.data, "build_server");
  const buildServerId = inputValue(page.data, "build_server_id") || "1";
  if (!token || !buildServer) throw new Error("page de l'effet indisponible");

  // 2) Envoi du formulaire : le site renvoie une session de création.
  const form = {
    submit: "GO",
    token,
    build_server: buildServer,
    build_server_id: buildServerId,
  };
  used.forEach((value, index) => { form[`text[${index}]`] = value; });
  // Certains effets demandent un choix (drapeau, style) : on envoie la
  // première option de la liste, sinon le site refuse la requête.
  const radioName = (String(page.data).match(/name="(radio\d+\[radio\])"/i) || [])[1];
  if (radioName) {
    const escaped = radioName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const checked = new RegExp(`name="${escaped}"[^>]*checked[^>]*value="([^"]*)"`, "i").exec(page.data);
    const anywhere = new RegExp(`value="([^"]*)"`, "g");
    let fallback = "";
    const tagPattern = new RegExp(`name="${escaped}"[^>]*value="([^"]*)"`, "i");
    const first = tagPattern.exec(page.data);
    if (first) fallback = first[1];
    if (!fallback) {
      // Attribut dans un autre ordre : value avant name.
      const reversed = new RegExp(`value="([^"]*)"[^>]*name="${escaped}"`, "i").exec(page.data);
      if (reversed) fallback = reversed[1];
    }
    const chosen = checked?.[1] || fallback;
    if (chosen) form[radioName] = unescapeHtml(chosen);
  }
  const posted = await post(pageUrl, form);

  const stateMatch = String(posted.data).match(/name="form_value_input"[^>]*value="([^"]*)"/i);
  if (!stateMatch) throw new Error("session de création refusée");
  let state;
  try {
    state = JSON.parse(unescapeHtml(stateMatch[1]));
  } catch {
    throw new Error("session de création illisible");
  }

  // 3) Génération proprement dite.
  const body = {
    id: state.id,
    token: state.token,
    build_server: state.build_server,
    build_server_id: state.build_server_id || buildServerId,
  };
  used.forEach((value, index) => { body[`text[${index}]`] = value; });
  // Le site exige aussi les choix (drapeau, style) à cette étape : ils sont
  // renvoyés dans la session sous la forme { radio0: { radio: "..." } }.
  for (const [group, value] of Object.entries(state || {})) {
    if (!/^radio\d+$/.test(group)) continue;
    const choice = value?.radio;
    if (choice) body[`${group}[radio]`] = choice;
  }
  const created = await post(`${BASE}/effect/create-image`, body);

  let data;
  try {
    data = typeof created.data === "string" ? JSON.parse(created.data) : created.data;
  } catch {
    throw new Error("réponse de génération illisible");
  }
  if (!data?.success || !data?.image) {
    throw new Error(data?.info || "génération refusée par le service");
  }
  return `${state.build_server}${data.image}`;
}

module.exports = { generate, generateCustom, EFFECTS };
