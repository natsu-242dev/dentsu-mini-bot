// Cas limites de la séquence de réactions de `.menu`.
// 1) socket lent (700 ms)  -> 3 réactions < 2 s
// 2) socket qui échoue     -> la séquence ne bloque pas le menu
// 3) plusieurs `.menu`     -> chaque séquence reste < 2 s
process.env.DATA_DIR = "/tmp/dentsu-react-cases";
const wa = require("../lib/whatsapp");

function makeSock({ latency = 700, fail = false } = {}) {
  const sent = [];
  return {
    sent,
    sock: {
      events: sent, // relayMessage/ sendMessage -> même journal
      user: { id: "242000000000@s.whatsapp.net" },
      ev: { on() {} },
      sendMessage: async (jid, content) => {
        sent.push({ at: Date.now(), content });
        if (latency) await new Promise((r) => setTimeout(r, latency));
        if (fail && content?.react) throw new Error("réaction refusée");
        return { key: { id: "X" } };
      },
      relayMessage: async (jid, payload) => { sent.push({ at: Date.now(), content: { menu: true }, jid }); },
      groupMetadata: async () => ({ participants: [] }),
      waUploadToServer: async () => "https://example.invalid/img",
    },
  };
}

const message = () => ({
  key: { remoteJid: "242061111111@s.whatsapp.net", id: "M" + Math.random(), fromMe: false },
  message: { conversation: ".menu" },
  pushName: "Test",
});

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
function check(name, ok, detail) {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failed += 1;
}

(async () => {
  // 1) socket lent
  {
    const { sent, sock } = makeSock({ latency: 700 });
    const t0 = Date.now();
    await wa.handleCommand(sock, message());
    await wait(300);
    const reactions = sent.filter((s) => s.content?.react).map((s) => ({ e: s.content.react.text, ms: s.at - t0 }));
    const last = reactions.at(-1);
    check("socket lent : 3 réactions", reactions.length === 3, reactions.map((r) => `${r.e}@${r.ms}ms`).join(" "));
    check("socket lent : 3e réaction < 2 000 ms", Boolean(last) && last.ms < 2000, `${last?.ms} ms`);
    const menu = sent.find((s) => !s.content?.react);
    check("menu envoyé après les réactions", Boolean(menu) && menu.at - t0 >= (last?.ms ?? 0), menu ? `${menu.at - t0} ms` : "aucun menu");
  }

  // 2) réactions en échec : le menu doit quand même partir
  {
    const { sent, sock } = makeSock({ latency: 0, fail: true });
    await wa.handleCommand(sock, message());
    await wait(2200);
    const menu = sent.find((s) => !s.content?.react);
    check("réactions en échec : le menu part quand même", Boolean(menu));
  }

  // 3) trois `.menu` d'affilée
  {
    const { sent, sock } = makeSock({ latency: 400 });
    const t0 = Date.now();
    const runs = await Promise.all([wa.handleCommand(sock, message()), wa.handleCommand(sock, message()), wa.handleCommand(sock, message())]);
    await wait(400);
    const okAll = runs.length === 3;
    const byMessage = new Map();
    for (const s of sent.filter((x) => x.content?.react)) {
      const id = s.content.react.key.id;
      if (!byMessage.has(id)) byMessage.set(id, []);
      byMessage.get(id).push(s.at - t0);
    }
    const spans = [...byMessage.values()].map((times) => Math.max(...times));
    check("3 menus simultanés : chacun a ses 3 réactions", byMessage.size === 3 && [...byMessage.values()].every((v) => v.length === 3), `${byMessage.size} messages`);
    check("3 menus simultanés : chacun < 2 s", spans.every((ms) => ms < 2000), spans.map((ms) => `${ms}ms`).join(" "));
    check("aucune erreur pendant les 3 menus", okAll);
  }

  console.log(failed ? `\n${failed} cas en échec` : "\ntous les cas passent");
  process.exit(failed ? 1 : 0);
})();
