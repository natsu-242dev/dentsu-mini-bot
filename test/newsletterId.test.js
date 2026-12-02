// Tests de la conversion lien de chaîne → identifiant `@newsletter`.
// Ils couvrent le bug rapporté : `.idch <lien>` renvoyait la discussion
// courante au lieu de l'identifiant de la chaîne.
const { test } = require("node:test");
const assert = require("node:assert");
const {
  parseChannelRef,
  isNewsletterJid,
  resolveNewsletter,
} = require("../lib/newsletterId");

test("extrait le code d'un lien de chaîne complet", () => {
  assert.strictEqual(
    parseChannelRef("https://whatsapp.com/channel/0029VbC1s7fFnSz1YhZYc01h"),
    "0029VbC1s7fFnSz1YhZYc01h",
  );
});

test("accepte le lien avec www et slash final", () => {
  assert.strictEqual(
    parseChannelRef("https://www.whatsapp.com/channel/0029VbC1s7fFnSz1YhZYc01h/"),
    "0029VbC1s7fFnSz1YhZYc01h",
  );
});

test("accepte un lien sans schéma et un code seul", () => {
  assert.strictEqual(
    parseChannelRef("whatsapp.com/channel/0029VbC1s7fFnSz1YhZYc01h"),
    "0029VbC1s7fFnSz1YhZYc01h",
  );
  assert.strictEqual(parseChannelRef("0029VbC1s7fFnSz1YhZYc01h"), "0029VbC1s7fFnSz1YhZYc01h");
});

test("garde un JID de chaîne déjà formé", () => {
  assert.strictEqual(
    parseChannelRef("120363423640959729@newsletter"),
    "120363423640959729@newsletter",
  );
  assert.ok(isNewsletterJid("120363423640959729@newsletter"));
  assert.ok(!isNewsletterJid("https://whatsapp.com/channel/abc"));
});

test("ignore un texte qui n'est pas une chaîne", () => {
  assert.strictEqual(parseChannelRef("bonjour"), "");
  assert.strictEqual(parseChannelRef(""), "");
});

test("convertit un lien via WhatsApp et garde le nom", async () => {
  const sock = {
    newsletterMetadata: async (type, key) => {
      assert.strictEqual(type, "invite");
      assert.strictEqual(key, "0029VbC1s7fFnSz1YhZYc01h");
      return { id: "120363423640959729@newsletter", name: "ɢɪᴛ ᴀᴜᴛᴏᴍᴀᴛɪᴏɴ" };
    },
  };
  const found = await resolveNewsletter(sock, "https://whatsapp.com/channel/0029VbC1s7fFnSz1YhZYc01h");
  assert.deepStrictEqual(found, {
    jid: "120363423640959729@newsletter",
    name: "ɢɪᴛ ᴀᴜᴛᴏᴍᴀᴛɪᴏɴ",
  });
});

test("renvoie null si WhatsApp refuse la chaîne", async () => {
  // Code distinct : les résolutions réussies sont mises en cache.
  const sock = { newsletterMetadata: async () => { throw new Error("not found"); } };
  assert.strictEqual(await resolveNewsletter(sock, "0029Inconnu9999"), null);
});

test("un JID valide n'a pas besoin de conversion", async () => {
  const sock = {
    newsletterMetadata: async (type, key) => {
      assert.strictEqual(type, "jid");
      assert.strictEqual(key, "120363423640959729@newsletter");
      return { id: "120363423640959729@newsletter", name: "ɢɪᴛ ᴀᴜᴛᴏᴍᴀᴛɪᴏɴ" };
    },
  };
  const found = await resolveNewsletter(sock, "120363423640959729@newsletter");
  assert.strictEqual(found.jid, "120363423640959729@newsletter");
  assert.strictEqual(found.name, "ɢɪᴛ ᴀᴜᴛᴏᴍᴀᴛɪᴏɴ");
});
