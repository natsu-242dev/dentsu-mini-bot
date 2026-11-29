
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
