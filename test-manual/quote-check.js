// Vérifie que la citation est réécrite avec l'adresse réellement utilisée
// pour l'envoi (sinon WhatsApp affiche « En attente de ce message »).
const { alignQuoted } = require("../lib/whatsapp");

const cases = [
  { name: "LID -> numéro réel", jid: "242064699213@s.whatsapp.net", remoteJid: "99887766554433@lid", expect: "242064699213@s.whatsapp.net" },
  { name: "déjà alignée", jid: "242064699213@s.whatsapp.net", remoteJid: "242064699213@s.whatsapp.net", expect: "242064699213@s.whatsapp.net" },
  { name: "groupe inchangé", jid: "120363426757929966@g.us", remoteJid: "120363426757929966@g.us", expect: "120363426757929966@g.us" },
  { name: "sans citation", jid: "242064699213@s.whatsapp.net", remoteJid: null, expect: null },
];

let failed = 0;
for (const c of cases) {
  const input = c.remoteJid ? { quoted: { key: { remoteJid: c.remoteJid, id: "X" } } } : {};
  const out = alignQuoted(c.jid, input);
  const got = out?.quoted?.key?.remoteJid ?? null;
  const ok = got === c.expect;
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${c.name}: ${String(got)}`);
}
console.log(failed ? `${failed} échec(s)` : "alignQuoted: tout est bon");
process.exit(failed ? 1 : 0);
