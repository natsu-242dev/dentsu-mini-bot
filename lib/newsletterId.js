// Conversion « lien de chaîne WhatsApp » → identifiant `...@newsletter`.
//
// Un lien public (https://whatsapp.com/channel/0029VbC1s7fFnSz1YhZYc01h)
// ne contient PAS l'identifiant numérique utilisé par Baileys. Il faut le
// demander à WhatsApp avec le code d'invitation (la partie après /channel/).
//
// Utilisé par `.idch` / `.ceckid` (commands_extra.js) et par le message
// d'accueil transféré (lib/whatsapp.js), pour qu'une seule règle décide
// comment on retrouve une chaîne.

// Extrait un JID de chaîne, un code d'invitation ou un lien depuis un texte.
function parseChannelRef(input) {
  const raw = String(input || "").trim();
  if (!raw) return "";
  // JID déjà complet.
  const jid = raw.match(/(\d{10,})@newsletter/i);
  if (jid) return `${jid[1]}@newsletter`;
  // Lien https://whatsapp.com/channel/<code> (avec ou sans www, slash final).
  const link = raw.match(/channel\/([A-Za-z0-9_-]{8,})/i);
  if (link) return link[1];
  // Code d'invitation seul.
  if (/^[A-Za-z0-9_-]{8,}$/.test(raw)) return raw;
  return "";
}

// Vrai si la valeur est déjà un JID de chaîne.
function isNewsletterJid(value) {
  return /^\d{10,}@newsletter$/i.test(String(value || "").trim());
}

// Cache : un lien ne change pas d'identifiant, inutile de redemander.
const resolved = new Map();

// Renvoie { jid, name } ou null. Accepte un JID, un lien ou un code.
async function resolveNewsletter(sock, value) {
  const ref = parseChannelRef(value);
  if (!ref) return null;

  // Déjà un JID : on garde, on cherche juste le nom.
  if (isNewsletterJid(ref)) {
    const name = await newsletterName(sock, ref);
    return { jid: ref, name };
  }

  if (resolved.has(ref)) return resolved.get(ref);

  let result = null;
  try {
    if (typeof sock?.newsletterMetadata === "function") {
      // type "invite" : la clé est le code du lien, pas un JID.
      const meta = await sock.newsletterMetadata("invite", ref);
      const id = String(meta?.id || "").trim();
      if (id) {
        result = {
          jid: id.endsWith("@newsletter") ? id : `${id}@newsletter`,
          name: String(meta?.name || "").trim(),
        };
      }
    }
  } catch (error) {
    console.warn("⚠️ résolution de chaîne impossible :", error?.message);
  }

  if (result) resolved.set(ref, result);
  return result;
}

// Nom d'une chaîne à partir de son JID (cache interne de WhatsApp non utilisé
// ici : on veut aussi le nom des chaînes qu'on ne suit pas).
const names = new Map();
async function newsletterName(sock, jid) {
  const key = String(jid || "").trim();
  if (!key.endsWith("@newsletter")) return "";
  if (names.has(key)) return names.get(key);
  let name = "";
  try {
    if (typeof sock?.newsletterMetadata === "function") {
      const meta = await sock.newsletterMetadata("jid", key);
      name = String(meta?.name || "").trim();
    }
  } catch {}
  names.set(key, name);
  return name;
}

module.exports = { parseChannelRef, isNewsletterJid, resolveNewsletter, newsletterName };
