
## 2026-11-29 — antidemote + apk
- `antidemote` écoutait `protocolMessage.type === 3`, qui ne se produit pas pour une
  rétrogradation : rien n'était restauré. Il écoute maintenant
  `group-participants.update` avec `action === "demote"` et remet l'admin
  (`promote`) via `handleAntiDemote` dans `lib/whatsapp.js`. Tests: 4 cas OK.
- Réglages de groupe (antibot/antitag/antidelete/antidemote/antispam) persistés
  dans `DATA_ROOT/group-settings.json` (avant: mémoire seule, perdu au restart).
- `apk` utilise l'API Aptoide `ws75.aptoide.com/api/7/apps/search` (bk9 522).
  Vérifié: « whatsapp » → WhatsApp Messenger 2.26.46.71, .apk 154 Mo.
- `mediafire` et `instagram` restent sur bk9 (aucune API publique fiable trouvée).

## 2026-11-29 (2) — yt-dlp sans Python
- Erreur « env: 'python3': No such file or directory » : le script universel
  `yt-dlp` exige python3, absent de l'image Railway.
- `lib/ytdlp.js` télécharge maintenant le binaire autonome `yt-dlp_linux`
  (ou `yt-dlp_linux_aarch64`), 7j de cache + marqueur `bin/yt-dlp.standalone`
  pour remplacer automatiquement un ancien script Python déjà en cache.
- Ajout de `--js-runtimes node:<process.execPath>` (YouTube exige un moteur JS).
- Vérifié : play → 8.98 Mo (11,5 s), video → 12.08 Mo (13,3 s),
  remplacement d'un ancien cache Python OK.

## 2026-11-29 (3) — Ephoto sans API + antidemote honnête
- Toutes les commandes Ephoto/LOGO passaient par `apis.prexzyvilla.site`
  (« fetch failed »). Nouveau `lib/ephoto.js` : parcours direct de
  en.ephoto360.com (GET page -> token, POST page -> session, POST
  /effect/create-image -> image). 31 effets menu + 46 logos mappés.
  Vérifié : images générées. Seul `sakura` échoue (page à champ `text[]`).
- `antidemote` : Baileys ne lève pas d'erreur quand WhatsApp refuse une
  promotion — il renvoie `[{status}]`. Le bot annonçait donc « rétabli »
  sans effet (le « fake »). On vérifie maintenant le statut ET l'état admin
  après coup, et on signale les échecs (clé i18n `antidemote.failed`).
- Rappel : le bot doit être ADMIN du groupe, sinon rien n'est possible.
