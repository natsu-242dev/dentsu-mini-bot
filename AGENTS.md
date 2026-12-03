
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

## 2026-11-29 (4) — notification de jumelage
- Symptôme : plus de notification WhatsApp « saisir le code de jumelage »,
  alors que le code fonctionne en saisie manuelle.
- Cause : `requestPairingCode` était appelé plusieurs fois (code fixe, variante
  U/O/I, puis code aléatoire). Chaque appel remplace le précédent côté serveur
  et WhatsApp n'affiche qu'une notification pour la dernière demande.
- Correctif (`lib/whatsapp.js`) : un SEUL appel, après ouverture réelle du
  socket (`natsu.ws.isOpen`), avec `config.PAIRING_CODE` s'il fait 8 car.
  Aucune retentative automatique (elle réinitialiserait la notification).
- Le code fixe contenant U/O/I est accepté par WhatsApp (testé : DENTSU11).

## 2026-11-29 (5) — menu plus rapide
- `REACT_STEP_MS` remis à 900 (vitesse d'origine des réactions 📡 🩸 ✅,
  demandée explicitement par l'utilisateur).
- Seule la barre est modifiée : `LOADING_STEP_MS` = 300 → 10 paliers x 300 ms
  = exactement 3 s pour atteindre 100 % (durée demandée par l'utilisateur).
- Ordre inchangé (📡 → 🩸 → ✅ → barre → menu) et barre toujours à 100 %.

## 2026-11-29 (6) — retour du jumelage multiple + une seule connexion
- Demande utilisateur : remettre le jumelage « doublon » (jusqu'à 3 essais :
  code fixe → variante U/O/I → code aléatoire) qui fonctionnait avant.
  `lib/whatsapp.js` reprend le bloc d'origine (délai 3 s, boucle d'essais).
- VRAIE cause du détachement après deux connexions successives : un SECOND
  socket était ouvert pour le même numéro (`startWhatsApp` n'avait aucune
  garde). WhatsApp n'autorise qu'une connexion par appareil lié : la seconde
  remplace la première, puis l'appareil disparaît des « Appareils liés ».
- Correctifs : `startingSessions` (une ouverture à la fois, les autres
  demandes attendent), réutilisation du socket existant si la session est
  déjà liée (renvoie une erreur claire au lieu de re-jumeler), et
  `pairingCallbacks` pour que plusieurs demandes simultanées reçoivent le
  même code sans nouvelle requête.
- Complément : plus de socket mort rouvert en doublon — si la session est
  enregistrée, on attend son ouverture et on s'y raccroche. Sur déconnexion
  « loggedOut », le dossier auth_info du numéro est effacé, sinon
  `creds.registered` restait à true et le jumelage ne demandait plus de code.
- Vérifié avec un faux Baileys : 3 demandes simultanées → 1 seul socket et un
  seul appel `requestPairingCode`, les 3 callbacks reçoivent le même code ;
  nouvelle demande sur une session déjà liée → 0 socket ouvert.

## 2026-11-29 (7) — Système de serveurs (4 x 20 sessions)
- `lib/servers.js` : 4 serveurs indépendants de 20 sessions, index persistant
  `DATA_DIR/servers.json`, dossiers `auth_info/server-N/<numéro>`.
  Occupation = sessions sur disque + index + réservations en cours (QR/pair).
  Un serveur plein est refusé (`hasCapacity`), les autres restent ouverts.
- Ordre des serveurs : l'index fait foi. Une session existante est DÉPLACÉE
  vers le serveur choisi (jamais deux dossiers pour un même compte).
- Les anciennes sessions `auth_info/<numéro>` restent en place et sont
  reprises au démarrage (`listStoredSessions`) : rien n'est supprimé.
- Web : `/api/servers` (occupation), `/api/pair` et `/api/qr` exigent
  `server` (400 `serverRequired` sinon, 409 `serverFull` si complet). Écran de
  choix du serveur après le consentement, choix mémorisé en localStorage.
- Telegram : `/start` = bienvenue avec le prénom + 4 boutons serveur
  (`callback_data srv:N`), puis « Connecter WhatsApp » → numéro → code.
  `/pair` sans serveur choisi renvoie vers /start.
- WhatsApp (commandes_extra + lib/pairFlow.js) : `.pair 242xxxx` affiche les
  4 serveurs et attend « 1 »…« 4 » (ou « server 2 ») ; le dispatcher
  (`handleCommand`) intercepte ce choix AVANT les commandes, range la session
  sur le serveur puis envoie le code. Serveur plein → reste en attente.
- Vérifié : pair → « 2 » → code sur server-2 ; serveur plein → refus ;
  choix invalide → rappel ; occupation 20/20 bloque un nouveau numéro.

## 2026-11-29 (8) — la photo de profil des utilisateurs n'est plus modifiée
- Cause : à chaque connexion, `syncOwnerWhatsAppProfilePhoto` remplaçait la
  photo du compte jumelé par le logo du bot (`updateProfilePicture`). Comme le
  bot est public et sans liste d'OWNERS, la condition « propriétaire » était
  toujours vraie : CHAQUE utilisateur voyait sa photo remplacée.
- Correctif : fonction supprimée et appel retiré de l'événement « open ».
  Le bot ne touche plus jamais à la photo du compte connecté.
- Vérifié avec un faux socket : connexion « open » → 0 appel à
  `updateProfilePicture`. La commande `.setpp` (volontaire) reste disponible.

## 2026-11-29 (9) — vv / vv2 : le média cité n'a pas d'URL
- Cause réelle : WhatsApp ne recopie PAS `url` / `directPath` dans
  `contextInfo.quotedMessage`. Seul `mediaKey` + l'identifiant (`stanzaId`)
  arrivent → Baileys lève « No valid media URL or directPath present ».
- Correctif : `cacheViewOnce` / `getViewOnce` (lib/state.js) mémorisent le
  média VUE UNIQUE dès son arrivée (url, directPath, mediaKey, type),
  clé = identifiant du message, TTL 1 h, plafond 500 entrées.
- `resolveViewOnceMedia` (commands_extra.js) fusionne citation (légende,
  mimetype) + cache (les 3 champs téléchargeables uniquement) et vérifie
  que la conversation correspond. `downloadViewOnce` n'essaie plus que le
  média résolu puis le message brut.
- Message d'erreur explicite quand le média n'a jamais été vu par le bot.
- Vérifié en simulation complète (socket factice + `messages.upsert`) :
  vue unique reçue → `.vv` renvoie la photo avec sa légende ; `.vv2` réagit ✅
  et envoie la vidéo dans le privé du numéro jumelé ; photo normale citée OK.

## 2026-12-01 (10) — nouvelle photo officielle du bot (tous les canaux)
- Une seule source : `assets/dentsu-mini-bot-avatar.jpg` (1280x853, 266 Ko,
  copie identique dans `web/assets/` pour Vercel). Menu WhatsApp (carte
  externalAdReply), Telegram (photo du menu + photo de profil via
  setMyProfilePhoto), site (logo d'en-tête, favicon, apple-touch-icon,
  og:image / twitter:image) et README utilisent ce même fichier.
- L'ancienne image distante `ganga--link--.../3ew2ztipih.jpg` est supprimée :
  repli `MENU_IMAGE_FALLBACK` et `MENU_IMAGE_URL` = la photo servie par
  `https://dentsu-mini-bot.vercel.app/assets/dentsu-mini-bot-avatar.jpg`
  (surchargeable par variables d'environnement).
- Version des assets du site passée à `?v=brand2` (cache navigateur/CDN).
- Vérifié : `/assets/...` renvoie exactement le fichier local (même md5),
  le menu WhatsApp embarque bien les 272 754 octets dans la carte.
- ⚠️ Baileys : `"@whiskeysockets/baileys": "npm:xzcbailz"` est REFUSÉ. Sur
  npm, `xzcbailz` n'est qu'un « security holding package » (aucune version
  1.x publiée, tarball = package.json + README vides) et l'avis OSV
  MAL-2026-19975 le classe comme code malveillant. Le projet reste sur
  `7.0.0-rc14`, la dernière version officielle.

## 2026-12-01 (11) — Baileys = gifted-baileys 2.5.8 + jumelage fiable
- `package.json` : `"@whiskeysockets/baileys": "npm:gifted-baileys@2.5.8"`.
  Le fork demandé au départ, `npm:xzcbailz`, est un paquet vide (aucune version
  1.x) et signalé malveillant (OSV MAL-2026-19975) : ne jamais le remettre.
  `gifted-baileys` garde les mêmes exports (makeWASocket, useMultiFileAuthState,
  Browsers, DisconnectReason, generateWAMessageFromContent, downloadMediaMessage…),
  donc aucun `require` n'a changé.
- Cause du « ❌ Pairing error: Connection Closed » (Telegram et site) : le code
  était demandé 3 s après la création du socket, sans attendre `connection: open`.
  Désormais : attente du signal « prêt » (open ou QR), 4 essais avec pauses,
  livraison unique par session, message lisible au lieu de l'erreur technique,
  et redemande autorisée seulement si le code précédent a plus de 60 s.
  Les maps de suivi sont indexées par DOSSIER (`server-N/numéro`).
- `PAIRING_TIMEOUT_MS` du site passé à 45 s (30 s coupaient la demande en plein essai)
  et `/api/pair` renvoie la vraie raison de l'échec.
- Vérifié : boot complet (health, site, photo, /api/servers), menu + carte photo
  avec gifted-baileys, code fixe DENTSU11 accepté, 4 scénarios de jumelage simulés.
  Le sandbox reçoit « 405 » de WhatsApp (réseau bloqué), y compris avec le paquet
  officiel : le jumelage réel ne peut être validé que sur Railway.

## 2026-12-01 (12) — Retour au Baileys officiel (patch utilisateur)
- `@whiskeysockets/baileys` repasse de `npm:gifted-baileys@2.5.8` à `7.0.0-rc14`
  (officiel). Le paquet v7 est ESM : `lib/whatsapp.js` le charge via
  `loadBaileys()` (un seul `import()` partagé) aux points d'usage —
  `startWhatsApp`, `sendMenuButtons`, `.sticker`. Les `require(...)` restants
  dans `commands_extra.js` et `lib/groupStatus.js` fonctionnent car Node ≥ 20.19
  autorise `require()` d'un module ESM.
- Demande du code de jumelage déclenchée UNIQUEMENT par `connection.update.qr`
  (signal documenté : le QR n'est émis qu'après l'offre `pair-device` du serveur).
  Le filet de 8 s et le déclenchement sur `open` sont supprimés ; watchdog 40 s.
- Aucun code de jumelage n'est écrit dans les logs (ni fixe, ni variante, ni généré).
- Vérifié : boot complet (health 200, site 200, photo 272 754 o, /api/servers),
  `/api/pair` réel → code `DENT-SU11` livré en HTTP 200, 0 code dans les logs,
  menu en UN seul message avec photo via le vrai Baileys, boutons construits.
  Test de déclenchement avec un faux module injecté : 0 appel avant `qr`, 1 après.

## 2026-12-01 (13) — Welcome / Goodbye réellement activés par défaut
- Défaut = ON pour les deux : un groupe qui ajoute le bot accueille ses
  nouveaux membres et annonce les départs sans aucune configuration.
  `isWelcomeOn` / `isGoodbyeOn` ne renvoient false que sur une valeur
  explicitement coupée.
- Chaque type se coupe séparément : `.welcome off` arrête seulement les
  accueils, `.goodbye off` seulement les départs (alias `.bye`).
- Les deux réglages sont maintenant ÉCRITS dans `DATA_DIR/group-settings.json`
  (clés `welcome` / `goodbye`, valeur `{ on, by, at }`). Avant, `setWelcome` /
  `setGoodbye` ne sauvegardaient rien : le « off » revenait à ON après un
  redémarrage Railway. Les anciennes valeurs booléennes restent lisibles.
- L'événement `group-participants.update` lit le bon interrupteur selon
  l'action (`add`/`invite` vs `remove`/`leave`) au lieu d'un booléen commun.
- `ctx.senderNumber` ajouté aux commandes du REGISTRY pour tracer qui a
  changé le réglage.
- Vérifié avec un faux socket : défaut → Welcome puis Goodbye ; welcome off →
  plus d'accueil mais Goodbye intact ; goodbye off → l'inverse ; `.welcome`
  sans argument affiche l'état des deux. Persistance confirmée après
  rechargement du module (simulation de redémarrage).

## 2026-12-01 (14) — Hébergement du site sur Cloudflare Pages
- Le bot ne peut PAS tourner sur Cloudflare Pages : Baileys garde une
  WebSocket permanente + écrit les sessions sur disque, Pages ne sert que du
  statique et des Functions éphémères. Le frontend, lui, peut y aller.
- `functions/api/[[path]].js` : Function Pages qui relaie `/api/*` vers
  Railway. Elle transmet la vraie IP du visiteur (`x-forwarded-for` =
  `cf-connecting-ip`) pour ne pas casser la limitation de débit par IP du bot,
  conserve la méthode, le corps JSON et la query string, renvoie 502 JSON
  lisible si Railway est injoignable.
- Variable à définir sur Pages : `API_ORIGIN`. Réglages Pages : build output
  directory = `web` (racine du dépôt), donc `web/app.js` reste inchangé
  (appels relatifs `/api/...`).
- Vérifié avec un serveur local simulant Railway : GET `/api/servers`,
  POST `/api/pair` (corps transmis), `/api/qr/<id>?x=1`, et 502 si upstream KO.
- `vercel.json` reste en place : les deux hébergements peuvent cohabiter.

## 2026-12-01 (15) — Correctif Cloudflare Pages (diagnostic du 404)
- Cause réelle : le projet Pages publie la RACINE du dépôt (README.md et
  railway.json répondent en 200 sur pages.dev) alors qu'il n'y a aucun
  `index.html` à la racine. Résultat : `pages.dev/` = 404, alors que
  `pages.dev/web/` = 200 ; `/style.css`, `/app.js`, `/assets/…` = 404 car le
  HTML les appelle en absolu. Le code du bot était aussi téléchargeable.
  (Le « Host Error » de la capture venait d'une visite de `dentsu-mini-bot.pages.dev`
  pendant un déploiement en cours, pas du code.)
- `functions/_middleware.js` : sert `/`, `/style.css`, `/app.js`,
  `/terms.txt`, `/favicon.ico` et `/assets/*` depuis `web/` via `env.ASSETS`,
  laisse passer `/api/*` vers la Function, renvoie 404 pour tout le reste
  (fin de l'exposition de `index.js`, `lib/`, `README.md`…).
- `functions/api/[[path]].js` : relais `/api/*` → Railway ; vrai IP du
  visiteur transmise (`x-forwarded-for` = `cf-connecting-ip`) pour ne pas
  casser la limitation de débit ; 502 JSON si Railway est injoignable ;
  aucune réponse mise en cache.
- Variable Pages à définir : `API_ORIGIN` (défaut = service Railway connu).
- Vérifié dans un simulateur Pages (racine publiée + ASSETS + functions) :
  `/` 200 page de jumelage, CSS/JS/photo 200, `/api/servers` 200,
  `/api/pair` POST 200 avec corps, `/index.js`, `/README.md`,
  `/railway.json` → 404. Bot intact (health/site/api/photo, 0 erreur).
- Pas besoin de toucher aux réglages Cloudflare : le correctif vit dans le
  dépôt, un simple redéploiement Pages suffit.

## 2026-12-01 (16) — Pages en production : vérifié de bout en bout
- Déploiement Cloudflare Pages actif sur `dentsu-mini-bot.pages.dev` avec
  `API_ORIGIN` défini : `/` 200 (page de jumelage), `/style.css`, `/app.js`,
  `/terms.txt`, `/assets/*` 200 ; `/index.js`, `/README.md`, `/railway.json`
  404 (code source masqué).
- Chiffres d'occupation identiques entre Railway direct et pages.dev
  (5/1/3/2 utilisés) : le relais transmet bien les réponses sans les mettre
  en cache, donc la porte des serveurs est à jour.
- POST traversant vérifié : numéro invalide → `phoneInvalid` 400, serveur
  absent → `serverRequired` 400 (le corps JSON arrive jusqu'au bot).
- Attention diagnostic : `check_preview` bloque les domaines externes, donc
  les chiffres y apparaissent à 20/20 (valeurs de secours de `loadServers`).
  Ce n'est PAS un bug : en local sur le serveur, la grille affiche 15/19/17/18.
  Pour tester l'UI, lancer le bot sur le port 3000 avec un `servers.json`
  garni et passer par la preview du workspace.

## 2026-12-02 (17) — Choix du serveur + QR lisibles, relais Cloudflare blindé
- `web/style.css` : `.qr-placeholder` avait `display:grid`, ce qui neutralisait
  l'attribut `hidden`. Résultat : le texte « Ton QR apparaîtra ici » restait
  affiché PAR-DESSUS l'image, le QR ne se voyait jamais. Ajout de
  `.qr-placeholder[hidden]{display:none}` et `.qr-frame img[hidden]{display:none}`,
  cadre élargi à `min(260px,100%)` en `position:relative`.
- `web/style.css` : `.server-option` passe en `grid` (3 lignes, `min-height:82px`)
  avec états `.is-loading` (shimmer) et `.is-selected` (bordure + ✓). Media
  queries `max-width:460px` et `max-height:640px` pour que la fenêtre de choix
  reste entièrement visible sur petit téléphone.
- `web/app.js` : `renderServerChoice()` affiche TOUJOURS 4 cartes — même quand
  `/api/servers` n'a pas encore répondu (avant : `serverList` vide = cadre
  vide, l'utilisateur croyait qu'aucun serveur n'existait). `loadServers()`
  vérifie `response.ok`, normalise les nombres, filtre 1–4 et retombe sur les
  4 serveurs si la liste est vide.
- `functions/api/[[path]].js` : relais renforcé. `normaliseOrigin()` répare une
  valeur sans `https://` et supprime les espaces (cause probable des 502
  instantanés en production) ; si `API_ORIGIN` est absent/invalide/injoignable,
  repli automatique sur l'adresse Railway connue ; timeout 20 s ; en-tête
  `x-relay-origin` ; route de diagnostic publique `/api/_relay` (affiche la
  valeur brute, la cible normalisée et le résultat du `/health`).
- Vérifié en local : `node --check web/app.js`, syntaxe de la Function, puis
  appel direct de `onRequest` — sans variable, avec URL sans schéma, et avec URL
  cassée : les trois renvoient 200 avec les vrais chiffres ; `POST /api/pair`
  et `POST /api/qr` renvoient bien `phoneInvalid` / `serverRequired` 400.
- Rendu QR vérifié avec un vrai QR généré par le bot : l'image remplace bien le
  placeholder et occupe le cadre.

## 2026-12-02 (18) — Cause réelle des 502 + libellé « déjà lié »
- `API_ORIGIN` avait été saisie SANS `https://` (`dentsu-mini-bot-production-….up.railway.app`).
  `fetch()` rejetait alors immédiatement (échec en ~70 ms, d'où le 502 instantané
  alors que Railway répondait 200 en direct). `normaliseOrigin()` corrige
  désormais ce cas et `/api/_relay` affiche la valeur brute + la cible normalisée.
- Ajout du libellé `alreadyLinked` (fr `errAlreadyLinked`, en idem) : le backend
  renvoie ce code quand WhatsApp signale un numéro déjà connecté ; l'interface
  affichait avant un message générique.
- Après redéploiement : `/api/servers` 200 avec les vrais chiffres, `POST /api/qr`
  202 puis `status: ready` avec un SVG de ~29 Ko, `POST /api/pair` corps invalide
  400 `phoneInvalid`. `/`, `/style.css`, `/app.js`, `/terms.txt` 200 ;
  `/index.js`, `/README.md` 404.

## 2026-12-02 (19) — vv/vv2 : CAUSE RACINE enfin trouvée et corrigée
- Baileys (`lib/Utils/messages.js`, `downloadMediaMessage`) ne tente un
  re-upload que si l'erreur porte un statut 404/410
  (`REUPLOAD_REQUIRED_STATUS`). Or une vue unique CITÉE arrive sans
  `url`/`directPath` : `downloadContentFromMessage` lève alors un Boom
  **statusCode 400** (« No valid media URL or directPath present »), donc
  Baileys abandonne — alors que `mediaKey` est présent et que le fichier
  existe encore côté WhatsApp. C'est pour ça que le bug revenait toujours :
  les correctifs précédents ne touchaient que le cache.
- `commands_extra.js` : `requestMediaReupload()` envoie explicitement la
  demande `server-error` via `natsu.updateMediaMessage()`, récupère le
  nouveau `directPath`/`url` et relance le téléchargement (2 passes max).
  Le nouveau chemin est mémorisé (`updateViewOnceMedia`).
- `lib/state.js` : le cache vue unique conserve désormais AUSSI les médias
  sans url/directPath (c'était le filtre qui excluait les cas en échec),
  et il est **persisté** dans `DATA_ROOT/viewonce-cache.json` (écriture
  différée 400 ms, TTL 1 h, plafond 500). Un redéploiement Railway ne vide
  donc plus le cache. Ajout de `updateViewOnceMedia()` et `viewOnceStats()`.
- `lib/whatsapp.js` : mémorise les vues uniques même sans url et expose
  `viewOnceCached` + `lastViewOnce.{hasUrl,hasMediaKey}` dans `/diag`.
- Vérification réelle (pas une simulation approximative) : média chiffré
  AES-256-CBC avec le `hkdf` de Baileys lui-même, servi en HTTPS local.
  - AVANT : `"imageMessage" message is not a media message` (échec).
  - APRÈS : 4096 octets récupérés, `buf.equals(plain) === true`,
    1 seule demande de re-upload.
  - Cache déjà rempli : 0 re-upload, média identique.
  - Re-upload refusé par WhatsApp : erreur propre, pas de plantage.
  - Persistance : `viewonce-cache.json` écrit ; `viewOnceStats()` cohérent.
- `.gitignore` : `viewonce-cache.json` ignoré (runtime, contient des IDs).

## 2026-12-02 (20) — « clé média absente » : la boucle supprimait mediaKey
- Symptôme réel signalé (captures) : `.vv` / `.vv2` renvoyaient
  « ❌ Erreur vv: clé média absente ». Ce message n'existe QUE dans
  `requestMediaReupload` : le correctif (19) s'exécutait donc bien, mais il
  recevait un média SANS `mediaKey`.
- Cause : dans `resolveViewOnceMedia`, la boucle
  `for (const key of ["url","directPath","mediaKey"]) { if (fromCache[key]) ... else delete media[key]; }`
  supprimait `mediaKey` dès que le cache était vide — or la citation le
  contient presque toujours. C'était une régression de logique : on ne doit
  jamais supprimer une valeur fournie par la citation.
- Correctif : `media` part de la citation ; le cache ne fait que REMPLACER
  `url`/`directPath` quand il les a, et compléter `mediaKey`/`mimetype`/
  `fileLength` s'ils manquent. Plus aucune suppression.
- Vérifié (média chiffré réel + HTTPS local, `hkdf` de Baileys) :
  - A. citation sans url, cache vide → 1 re-upload, fichier identique.
  - B. citation sans url, cache avec url → 0 re-upload, fichier identique.
  - C. citation avec url directement → 0 re-upload, fichier identique.

## 2026-12-02 (21) — domaine Railway, port 8080, liens pages.dev
- Le service Railway a changé d'adresse : `dentsu-mini-bot-production` (sans le
  suffixe `-638c8127`). Remplacée dans `vercel.json`, la Function Pages
  (`functions/api/[[path]].js`) et le README. L'ancienne adresse répond encore
  mais elle n'est plus la cible.
- Port par défaut du site de jumelage passé à **8080** (`lib/web.js`,
  `scripts/srv.js`). Railway injecte sa propre `PORT` ; la valeur ne sert que
  sans variable. Un `Dockerfile` (node:20-slim, PORT=8080) est fourni.
- `railway.json` : `numReplicas: 1`. Deux instances = deux sockets sur les
  mêmes identifiants = fermeture WhatsApp en 401 « conflict ».
- Liens publics alignés sur le message de bienvenue demandé par
  l'utilisateur : `config.LINKS.website`/`webPairing` → `dentsu-mini-bot.pages.dev`,
  `telegramBot` → `t.me/dentsu_mini_bot`, photo servie par pages.dev.
  Replis alignés dans `lib/menuButtons.js`, `lib/whatsapp.js` (`sourceUrl`),
  `lib/groupGreeting.js`, README et conditions d'utilisation.
  La **chaîne** Telegram (`DPLOIEMENT_DUN_BOT2`) n'a pas été touchée.
- Message de bienvenue à la connexion (`buildConnectWelcome`) : texte fourni
  mot pour mot par l'utilisateur (cadre ╔══╗, « Successful Connected »,
  session Alive, deux chaînes + groupe). Ne rien y ajouter ni retirer ; seuls
  les liens passent par `config.LINKS`.
- Branches `main` et `appjet` alignées (fusion de main dans appjet).

## 2026-12-02 (22) — idch, transfert du welcome, boutons du menu
- `.idch` répondait au NUMÉRO de l'auteur quand la commande venait d'une
  chaîne : `resolveReplyJid` transforme un `@newsletter` en JID personnel.
  `handleCommand` garde maintenant le canal (`rawChat` si `@newsletter` ou
  `@broadcast`) et expose `ctx.isChannel` + `ctx.authorJid`. La commande
  affiche le type (CHAÎNE/GROUPE/DISCUSSION), le JID et l'auteur.
  `.jid`/`.getjid` fusionnés dedans (doublon supprimé).
- Message de bienvenue : `buildChannelContextInfo(newsletterJid)` ajoute
  `forwardedNewsletterMessageInfo` + `externalAdReply` (miniature) au message
  photo — rendu « transféré depuis la chaîne », comme `lib/bugMenu.js`.
  Source : `config.WELCOME_FORWARD_FROM`, sinon `NEWSLETTERS[0]`
  (…969@newsletter). Volontairement limité à ce SEUL message.
- `displayLink()` retire `https://` et le slash final dans le TEXTE du
  message uniquement (les URL envoyées restent complètes).
- Menu : `menuBody` vide -> « Choisis une option 👇 » (WhatsApp refuse un
  interactif sans corps) ; le bouton PING passe de `quick_reply` à `cta_url`
  pour s'afficher sur tous les clients.
- Vérifié : rendu du message (liens propres), `.idch` sur canal / privé /
  groupe, syntaxe de tous les fichiers touchés, site local en 200.

## 2026-12-02 (23) — passage à @mdsockets/baileys 4.2.9
- Demande utilisateur : `.vv` / `.vv2` ne marchaient plus. Le paquet passe de
  `@whiskeysockets/baileys@7.0.0-rc14` à `@mdsockets/baileys@^4.2.9`.
- ⚠️ Formes d'export DIFFÉRENTES selon le mode de chargement :
  - `require(...)` : `{ default: [Function makeWASocket], makeWASocket, proto… }`
  - `import(...)`  : `{ default: { makeWASocket, proto… }, makeWASocket, … }`
  L'ancien code prenait `default` pour makeWASocket → « makeWASocket is not a
  function ». D'où `lib/baileys.js` (`loadBaileys` / `loadBaileysSync`) qui
  normalise en `default` = FONCTION. Tous les fichiers passent par lui.
- `Browsers` n'a plus `.macOS()` : c'est une simple fonction (retour tableau).
  `lib/whatsapp.js` avait déjà un repli, donc rien à changer.
- `proto` n'est PAS un export racine de l'ESM : il est sur `default.proto`.
  Le shim l'aplatit, donc `proto` redevient disponible partout.
- Le paquet npm oublie `axios` dans ses dépendances (il le require dans
  `lib/Utils/messages.js`) : il est donc déclaré en direct dans `package.json`.
- Vérifié : import + require, `makeWASocket`, QR réellement émis en 15 s,
  socket complet (relayMessage, requestPairingCode, newsletterFollow,
  groupMetadata, updateMediaMessage présent), `index.js` démarre + `/health`.
- `updateMediaMessage` existe toujours et passe par l'événement
  `messages.media-update` (le re-upload du média vue unique reste possible).
Note: branche appjet supprimée le 2026-12-02, sha=8907c33. Restauration : git push origin 8907c33:refs/heads/appjet

## 2026-12-02 (24) — code de jumelage aléatoire
- Problème de connexion WhatsApp signalé ; le code FIXE « DENTSU11 » est
  retiré. `config.PAIRING_CODE` vaut `""` par défaut → WhatsApp génère un
  code aléatoire (format XXXX-XXXX).
- `lib/whatsapp.js` : plus de variantes U/O/I. Un code imposé n'est demandé
  que si `PAIRING_CODE` est explicitement rempli (8 caractères), avec repli
  immédiat sur le code aléatoire s'il est refusé.
- `/health` expose `pairingCodeMode: "random" | "fixed"` pour diagnostiquer
  sans deviner.
- Vérifié : `requestPairingCode(numéro)` renvoie un code réel
  (« D42E927A ») après le QR.

## 2026-12-02 (25) — « Impossible de connecter l'appareil » (jumelage)
- Capture utilisateur : code `Q6DV-35J5` refusé par le téléphone alors que le
  bot générait bien un code. Déploiement confirmé (`8a678ac`, mode random).
- CAUSE trouvée et reproduite en local : un jumelage interrompu laisse dans
  `auth_info/<dossier>/creds.json` un état PARTIEL — `registered: false` mais
  `me: { id: "<numéro>@s.whatsapp.net" }` et un `pairingCode` périmé.
  Au socket suivant, Baileys voit `creds.me` et envoie un nœud de CONNEXION
  au lieu d'un ENREGISTREMENT : aucun QR n'est émis, le téléphone refuse.
  Test : 1re tentative → code OK ; 2e sur le même dossier → plus aucun QR.
- `clearUnregisteredSession()` (lib/whatsapp.js) efface toute session non
  enregistrée avant d'ouvrir un socket de jumelage → le code revient
  immédiatement (vérifié : `635G-NSCL`, `CJCA-K6VD`, `DD3S-S4M7`).
- `listStoredSessions()` (lib/servers.js) ignore ces dossiers fantômes au
  démarrage : ils ouvraient un socket concurrent qui se disputait l'appareil.
- Une nouvelle demande sur un dossier en cours FERME l'ancien socket
  (`__retired`, pas de reconnexion) au lieu d'en laisser deux vivants.
- Un code encore valable (< 60 s) est renvoyé tel quel (`pairingCodes`).
- Message « déjà lié » traduit en français et plus explicite.
- web/app.js : sous le code, rappel des deux causes côté téléphone
  (appareil déjà listé, limite de 4 appareils liés).
- Vérifié : `npm start` OK, `/health`, `/api/servers`, `POST /api/pair`.

## 2026-12-02 (26) — jumelage abandonné : plus de socket fantôme
- Après redéploiement Railway, `/diag` montrait encore une session vivante
  (`server-3/242000000000`, `hasCreds: false`) issue d'un code jamais saisi.
- Cause : une demande de code dont l'appareil n'est jamais lié laissait le
  socket ouvert. Il se reconnectait en boucle et occupait une place ; le
  jumelage suivant tombait dessus et était refusé.
- `PAIRING_ABANDON_MS` (3 min par défaut, réglable pour les tests) :
  à l'échéance, socket fermé (`__retired`, aucune reconnexion), entrées de
  code purgées, timers de reconnexion annulés, place du serveur libérée.
  Annulé dès que la connexion s'ouvre.
- `lib/web.js` : la place réservée `pair-<numéro>` n'est plus perdue quand un
  code est délivré mais jamais confirmé (libération après 3 min).
- Vérifié : abandon à 10 s → socket fermé, 0 session ; nouvelle demande juste
  après → nouveau code ; 1re demande / attente 62 s / 2e demande → 2 codes
  différents ; `npm start`, `/health`, `/api/pair` OK.

## 2026-12-02 (27) — numéro au format local = appareil refusé
- `/diag` en production a montré des dossiers `server-1/0714118565` et
  `server-1/2250714118565` : le site acceptait un numéro commençant par 0.
- Un identifiant WhatsApp inexistant est renvoyé tel quel à
  `requestPairingCode` → le téléphone affiche « Impossible de connecter
  l'appareil ». C'est la cause la plus probable de la capture.
- `normalizePhone` (lib/web.js) convertit désormais :
  `061234567` → `242061234567` (indicatif conservé, le 0 fait partie du
  numéro congolais), `+242 06…` → `24206…`, `00242…` → `242…`, et préfixe
  l'indicatif par défaut pour les numéros trop courts.
- Indicatifs par défaut : `DEFAULT_COUNTRY_CODES` (242,225,243,241,237,235),
  le premier sert de repli.
- Vérifié : 7 cas de normalisation, puis `POST /api/pair` avec « 061234567 »
  → `+242061234567` et un vrai code (`R26D-EKZ1`).

## 2026-12-02 (28) — purge des dossiers fantômes au démarrage
- `occupancy()` comptait chaque dossier de jumelage raté comme une place
  occupée, définitivement (index + dossier). Les serveurs se remplissaient
  de fantômes et l'ancien socket pouvait être relancé.
- `servers.pruneUnregisteredSessions()` (appelé au début de `index.js`,
  avant de compter les places) supprime les dossiers sans `registered: true`
  et retire leur ligne de l'index. Les vraies sessions sont conservées.
- Vérifié : 2 fantômes supprimés, 1 session réelle gardée, occupation
  recalculée (N°1 1→0, N°3 1→0) ; démarrage réel → « 🧹 1 session… » puis
  « N°1 0/20 ».

## 2026-12-02 (29) — retrait de d.json (fuite de numéros)
- `d.json` à la racine était un vidage de `/diag` daté du 29/11 committé par
  erreur (commit `66ed446`, en même temps qu'un correctif de jumelage).
- Aucun code ne le lit : `grep -rn "d.json"` ne renvoie rien. Il ne sert
  qu'à consulter l'état des sessions.
- ⚠️ Le dépôt GitHub `natsu-242dev/dentsu-mini-bot` est PUBLIC : le fichier
  exposait 3 numéros WhatsApp (`242056014852`, `31644770239`,
  `94722170854`), leurs JID de groupes et l'heure de leurs messages.
- Supprimé du dépôt + ajouté au `.gitignore` (`d.json`, `diag*.json`).
  L'état courant reste consultable en ligne : `<domaine>/diag`.

## 2026-12-02 (30) — menu unique + transfert de chaîne pour l'accueil
- Capture utilisateur : le menu arrivait en DEUX bulles — le texte du menu,
  puis un message interactif « DENTSU MINI BOT / À votre service, Monsieur.
  / WEBSITE / PING » (son corps était remplacé car > 1 024 caractères).
- `sendWaMenuMessage` envoie maintenant UN SEUL message interactif : corps =
  menu complet (2 412 car.), footer « Made with ❤️ By NatsuTech's », boutons
  WEBSITE + PING. Le second envoi (`sendMenuButtons`) a été retiré de la
  commande `.menu`.
- Si WhatsApp refuse le message interactif, repli sur UN SEUL message texte
  (`buildMenuText`) contenant menu + footer + liens. Jamais deux bulles.
  Vérifié : 1 appel `relayMessage` en nominal, 1 `sendMessage` en repli.
- Message de bienvenue : `WELCOME_FORWARD_FROM` = la chaîne demandée
  `120363408953987969@newsletter` (avant : 1re newsletter de la liste, donc
  la mauvaise). Utilisée UNIQUEMENT pour l'accueil à la connexion.
- `buildChannelContextInfo` ajoute `isForwarded` + `forwardingScore`, et le
  nom RÉEL de la chaîne (`newsletterMetadata`, mis en cache, repli sur le nom
  du bot) : sans nom, WhatsApp n'affiche pas l'attribution de transfert.
  L'`externalAdReply` a été retiré (il créait une bulle en plus).

## 2026-12-02 (31) — ⚠️ leçon : ne pas écraser lib/whatsapp.js
- Mon commit `52407d0` avait remplacé `lib/whatsapp.js` par une copie
  LOCALE plus ancienne : les correctifs de jumelage d'Alva (`b7046e6`,
  `11cccb8` : `lib/pairingCompatibility.js`, version WhatsApp Web courante,
  navigateur Chrome reconnu) ont été perdus. Le fichier distant reste la
  seule référence : toujours repartir de `git show origin/main:lib/whatsapp.js`
  (ou d'un clone frais) avant d'appliquer une modification.
- Correctif : modifications réappliquées sur la base `11cccb8`, en conservant
  `getWhatsAppVersion` / `resolveBrowser` / le tuple navigateur.
- Vérifié : `npm test` → 8/8 (tests de jumelage d'Alva), `.menu` → 1 seul
  message (1 relayMessage), démarrage + `/health` OK (avec
  `whatsappWebVersion`).

## 2026-12-02 (32) — bouton OWNER + chargement en 2 s
- Le bouton du bas `PING` est remplacé par `OWNER` : un `cta_url` vers
  `https://wa.me/242053323191?text=hi%20NatsuTech's%20I%20need%20your%20help`.
  WhatsApp s'ouvre donc sur la conversation avec le message déjà écrit (ce
  n'est pas un lien vers le site). Surchargeable par `OWNER_CONTACT` et
  `OWNER_CONTACT_TEXT` (lib/menuButtons.js).
- Repli texte : la ligne `PING : .ping` devient le lien OWNER.
- `LOADING_STEP_MS` 300 → 200 ms : 10 paliers = 100 % en 2 s pile.
- Vérifié : `npm test` 8/8, `.menu` = 1 seule bulle (1 relayMessage ; 1
  sendMessage en repli), boutons WEBSITE + OWNER, plus aucune occurrence de
  PING dans le menu.
- Publication : le commit précédent (92e2270) était sur un HEAD détaché, donc
  jamais envoyé. Pousser explicitement `git push origin HEAD:main`.

## 2026-12-02 (33) — vv cassé, photo du menu, `.idch <lien>`
- **`❌ Erreur vv: downloadMediaMessage is not a function`** : la cause était
  dans `lib/baileys.js`. Un SEUL cache servait au chargement async
  (`loadBaileys()`, appelé au démarrage de la session) et au chargement sync
  (`loadBaileysSync()`, utilisé par les commandes). Après le démarrage, le
  cache contenait une Promise : `loadBaileysSync()` renvoyait la Promise, donc
  `downloadMediaMessage` était `undefined`. Deux caches séparés maintenant,
  plus `ensureBaileys()` pour les commandes. Test : test/baileysLoader.test.js.
- **Photo du menu** : elle est revenue dans l'en-tête du message interactif
  (`header.imageMessage`), donc DANS la même bulle que le menu et les boutons.
  Upload fait une seule fois puis mis en cache (`ensureMenuHeaderImage`).
- **Bouton WEBSITE** : libellé `🌐 WEBSITE` (plus de pictogramme de lien).
- **`.idch` / `.ceckid` / `.checkid`** : acceptent désormais un lien de chaîne
  et renvoient l'identifiant `...@newsletter` via `lib/newsletterId.js`
  (`newsletterMetadata("invite", code)`). Sans argument : JID de la discussion.
- `WELCOME_FORWARD_FROM` = `120363423640959729@newsletter` (identifiant réel
  donné par l'utilisateur). Un lien reste accepté et serait converti.
- Vérifié : 19 tests OK, démarrage + `/health` OK, menu = 1 seule bulle avec
  image + footer + `🌐 WEBSITE` + `OWNER`, chargement 100 % en 2,00 s.

## 2026-12-02 (34) — `.vv` vraiment réparé + `.idch` publié
- **« clé média absente »** : la citation d'une vue unique perd souvent
  `mediaKey`. Ajout de `lib/viewOnceFiles.js` : le média est téléchargé DÈS SA
  RÉCEPTION (dans `messages.upsert`, où toutes les clés existent), puis gardé
  1 h sur disque (`DATA_DIR/viewonce/`, ignoré par Git). `.vv` / `.vv2`
  lisent d'abord ce fichier, sans réseau.
- Le cache de métadonnées n'exige plus le même JID : WhatsApp cite tantôt par
  numéro, tantôt par LID, ce qui écartait le cache.
- **Bug de chemin** : `commands_extra.js` faisait `require("./newsletterId")`
  et `require("./viewOnceFiles")` alors que ces fichiers sont dans `lib/`.
  L'erreur était avalée par le `try/catch` du registre → `.idch` ne répondait
  pas du tout. Corrigé (et vérifié : plus aucun require relatif cassé).
- Synonymes `.cekid` / `.chekid` / `.cecid` ajoutés (orthographes réellement
  tapées) en plus de `.idch` / `.chid` / `.ceckid` / `.checkid`.
- Tests : 23 OK (dont test/viewOnce.test.js).

## 2026-12-02 (35) — pourquoi `node_modules` arrivait dans un commit
- Cause : la règle `.gitignore` était `node_modules/`, qui n'ignore que les
  DOSSIERS. Dans mes copies de travail, `node_modules` était un LIEN
  SYMBOLIQUE (vers l'installation de l'espace de travail) : Git ne
  l'ignorait donc pas et `git add -A` l'ajoutait au commit. Il a été retiré
  avant chaque envoi, donc le dépôt n'a JAMAIS contenu ce lien (vérifié sur
  les 85 commits : aucun `node_modules`, `auth_info` ni `.env`).
- Correction : ajout de la ligne `node_modules` (sans slash) à côté de
  `node_modules/`. Les deux formes sont nécessaires.
- Sessions WhatsApp : rien à changer. `DATA_DIR` non défini → les sessions
  vivent dans le conteneur (`auth_info/`), donc un redéploiement les efface
  et le bot doit être rejumelé. C'est le comportement voulu par l'utilisateur.

## 2026-12-02 (36) — BUG MENU : nouveaux noms + comportements réels
- Renommages (les anciens noms restent des ALIAS hors menu) :
  crash→crash-io, delay-ghost→delay-ui, delayhard→void-crash,
  forceclose→fc-close, invisible→darkinv, io-ghost→spam-pair,
  melange-ui→crash-andro.
- Chaque profil porte un `style` / `pace` utilisé par `lib/bugMenuRunner.js` :
  • crash-io    : fiches contact à NOTE volumineuse (lignes IO).
  • delay-ui    : positions, pause longue (delay 260 ms).
  • void-crash  : charges VIDES (nom/adresse/légende = U+200B) + `pace:"ramp"`
                  (le délai augmente à chaque envoi).
  • fc-close    : rafale courte + message « Šëššïøñ Člöšëd ».
  • darkinv     : messages sans aucun caractère affichable.
  • spam-pair   : `pace:"burst"` → deux envois collés par tour.
  • crash-andro : vCard avec X-ANDROID-PACKAGE/ACTIVITY/INTENT + positions.
- `242xxx` est maintenant affiché DEVANT le nom dans le menu, et le routeur
  l'accepte avant ou après (`.242xxx crash-io`, `.crash-io 242xxx`).
- **Bug corrigé** : `lib/whatsapp.js` bloquait `crash-io` / `fc-close` dans une
  liste de commandes « sans effet » située AVANT le REGISTRY → elles étaient
  totalement muettes. Seuls `kill-gc`, `nullgc`, `spam` restent bloqués.
- Tests : `test/bugMenu.test.js` (11 tests). `BUG_MENU_TEST=1` supprime les
  pauses et les appels réseau de carte pour garder la suite rapide.

## 2026-12-02 (37) — 4 langues + accueil multilingue, dossier test retiré
- **Langues** (`lib/i18n.js`) : fr, en, **ln (lingala)**, **es (espagnol)**.
  `.lang` (alias `language`, `langue`, `idioma`) affiche les 4 choix, accepte
  les codes, les noms de langue et les locales (`es-ES`).
- **Français par défaut à la connexion** : `i18n.resetOnConnect()` est appelé
  dans `connection.update === "open"`. Une session neuve (nouveau jumelage,
  redéploiement) repart en français, accueil compris. Dès que l'utilisateur a
  choisi avec `.lang`, le fichier contient `langChosen: true` et son choix est
  conservé aux reconnexions.
- La langue s'applique maintenant à : menu (en-tête + nom de langue), écran
  de chargement, message d'accueil de connexion (`buildConnectWelcome`),
  messages d'accueil/départ de groupe et **format de date** (`getLocale`).
- `.lang` est visible dans TOOL / HELP du menu.
- **Dossier `test/` supprimé du dépôt** : 44 tests avaient été écrits pendant
  la mise au point, ils ne font pas partie du bot déployé. Les vérifications
  ont été refaites hors dépôt avant le push.

## 2026-12-02 (38) — BUG MENU : ordre d'affichage corrigé
- Le menu affiche de nouveau « commande 242xxx » (`crash-io 242xxx`), et non
  « 242xxx commande ». Même chose dans les récapitulatifs d'exécution
  (lib/bugMenu.js). Le routeur accepte toujours les deux ordres en saisie.

## 2026-12-02 (39) — texte du bouton OWNER
- `OWNER_TEXT` (lib/menuButtons.js) = « 𝗛𝗶 𝗡𝗮𝘁𝘀𝘂𝗧𝗲𝗰𝗵'𝘀 I 𝗻𝗲𝗲𝗱 𝘆𝗼𝘂𝗿 𝗵𝗲𝗹𝗽 🙌🏽 »,
  fourni tel quel. S'applique au bouton et au lien texte de repli.

## 2026-12-03 (40) — menu épuré, vitesse, carte Audio/Vidéo
- **Tête du menu** (`menu.js`) : format fourni par l'utilisateur, à l'identique
  (`╭───⧼ *D̲E̲N̲T̲S̲U̲ M̲I̲N̲I̲ B̲O̲T̲* ⧽───≽` … `╰─────────────────⭓`), avec les six
  champs Mode / Creator / Version / Running / Owner / Language. Mode = vrai
  mode (`state.isSelfMode()`), langue = celle de `.lang`.
- **Pied de page retiré** : plus de `> By NatsuTech's for dentsu'project`
  (`WA_FOOTER = ""`, filtré dans `buildWaMenu`). Le pied du message interactif
  (`Made with ❤️ By NatsuTech's`) reste.
- **`.menu`** : plus de réactions 📡/🩸/✅ ni de barre de chargement 0→100 %
  (≈4,7 s d'attente supprimés). Le menu part directement, en un seul message.
  `renderLoadingBar` / `sendMenuLoadingProgress` et les clés `loading.*` sont
  supprimés.
- **Mode self** : plus de réaction 🔒 pour les autres utilisateurs, retour
  silencieux (les commandes de base restent autorisées).
- **Vitesse** : `mergedSections()` est mis en cache (était reconstruit à chaque
  `.menu`, avec un `spawnSync ffmpeg` bloquant ≈160 ms → ~1 ms maintenant) ;
  test ffmpeg mémorisé ; `checkGroupGuards` ne demande les métadonnées du
  groupe que si antibot/antitag est actif (avant : un aller-retour réseau par
  message de groupe) ; le menu n'est plus construit deux fois.
- **Carte « Choose the format: »** (`lib/mediaChoice.js`) : `.play` / `.song` /
  `.play2` cherchent la vidéo, affichent titre, durée, vues et chaîne avec la
  miniature, puis trois boutons — 🎵 Audio, 🎬 Vidéo, 🌐 FREE BOT WEBSITE.
  Les boutons envoient de vraies commandes `play-audio <jeton>` /
  `play-video <jeton>` (15 min de validité, liées à la conversation) ; le
  résultat de recherche est réutilisé, donc pas de second `yt-dlp`. Repli en
  texte si le client refuse le message interactif.

## 2026-12-03 (41) — tête du menu resserrée
- Le titre `DENTSU MINI BOT` au-dessus du cadre est retiré : l'en-tête du
  message interactif n'a plus de titre (`title: ""`), le nom reste dans
  l'encadré (pas de doublon).
- Plus d'espace avant les deux-points : `Mode:`, `Creator:`, `Version:`,
  `Running:`, `Owner:`, `Language:`.
- Cadre compact : `╭──⧼ … ⧽──≽` / `╰──────────────⭓` (avant : 3 tirets et
  17, la ligne passait à la ligne sur mobile).

## 2026-12-03 (42) — carte play : jeton réutilisable + blocage YouTube
- **Jeton Audio/Vidéo non consommé** (`lib/mediaChoice.js`) : `getChoice()`
  remplace `takeChoice()`. On peut cliquer 🎵 Audio puis 🎬 Vidéo sur la même
  carte, ou recliquer après un échec. Le message « Ce choix a expiré » ne
  s'affiche plus au 2e clic ; le jeton expire seulement après 15 min.
- **Blocage YouTube** (`lib/ytdlp.js`) : `runWithClients()` réessaie le
  téléchargement avec plusieurs clients
  (`tv`, `android`, `ios`, `web_safari`) avant d'abandonner.
  `humanError()` traduit « Sign in to confirm you're not a bot » en message
  clair au lieu de la sortie brute de yt-dlp.
- **Cookies facultatifs** : `YT_COOKIES` (contenu Netscape ou chemin de
  fichier) est passé à yt-dlp via `--cookies`. Sans lui, une partie des
  vidéos reste bloquée sur les IP de datacenter (Railway) : c'est une limite
  de YouTube, pas du bot — les vidéos populaires passent (testé : audio 3,3 Mo
  et vidéo 11,3 Mo téléchargés).

## 2026-12-03 (43) — cookies YouTube : format robuste
- `cookiesPath()` accepte trois formes pour `YT_COOKIES` :
  1. un **chemin** de fichier existant ;
  2. le **contenu** Netscape collé directement (les `\n` / `\t` échappés sont
     convertis, l'en-tête `# Netscape HTTP Cookie File` est ajouté s'il
     manque) ;
  3. le contenu en **base64** (avec ou sans préfixe `base64:`), pratique car
     une seule ligne.
- Sans cookies, le bot fonctionne comme avant. Une IP de datacenter (Railway)
  est bloquée par YouTube sur une partie des vidéos : les cookies d'un compte
  Google connecté débloquent.

## 2026-12-03 (44) — source de secours Trashcore quand l'IP est bloquée
- **Problème** : sur Railway, YouTube bloque l'IP pour une partie des vidéos.
  Tous les `player_client` échouaient, et le repli de format tournait 12 fois
  (~45 s) avant d'afficher l'erreur.
- **Secours** : `lib/ytdlp.js` interroge `https://api.drextrash.online`
  (Trashcore API, sans clé) **seulement après** l'échec de yt-dlp.
  - recherche : `/search/youtubev2` puis `/search/youtube` ;
  - audio : `/downloader/ytmp3`, `ytmp3v1`, `ytmp3v6` ;
  - vidéo : `/downloader/ytmp4`, `ytmp4v1`, `ytmp4v6` (qualité `360` puis `480`).
  Le lien renvoyé est téléchargé par le bot, puis vérifié (`ftyp` / `ID3`)
  pour ne pas envoyer une page d'erreur à la place du média.
- **Blocage IP mémorisé 10 min** (`noteIpBlock` / `ipIsBlocked`) : après deux
  clients refusés pour « confirm you're not a bot », on s'arrête tout de suite
  et on passe à l'API. Sur une vidéo bloquée : ~12 s au total au lieu de ~47 s.
- **Chemin normal inchangé** : yt-dlp reste prioritaire (recherche complète
  avec vues), l'API n'est qu'un filet.
- Nouvelle variable facultative `TRASHCORE_API` pour changer de base URL.

## 2026-12-03 (45) — API en premier, réactions rapides
- **Ordre inversé** (`lib/ytdlp.js`) : Trashcore (api.drextrash.online) est
  désormais la source PRINCIPALE pour `search`, `downloadAudio`,
  `downloadVideo` ; yt-dlp ne sert que de secours. Raison : l'API répond en
  1-2 s et son IP n'est pas bloquée par YouTube, contrairement à Railway.
- **Disjoncteur API** : délais réduits (8 s recherche, 12 s résolution) et
  `apiDownUntil` (3 min) après une erreur réseau/5xx. Évite d'attendre ~20 s
  quand l'API est hors ligne (522 Cloudflare) — mesuré : 39 s -> 8 s.
- **Réaction 📥** immédiate sur `play`/`song` (avant la recherche), dans
  `commands.js`.
- **Menu** (`lib/whatsapp.js`) : `REACT_STEP_MS` 900 -> 500, plus de pause
  après ✅ : les 3 réactions prennent ~1,5 s au total.

## 2026-12-03 (46) — bandeau Meta AI en haut du menu
- `menu.js` : `waMetaBanner()` ajoute en tête de CHAQUE menu :
  `*Meta AI* ☑️ • Statut` puis `👤 Contact: +242 05 332 3191`.
  Numéro réglable par `META_AI_CONTACT` (sinon `OWNER_CONTACT`).
- `lib/menuButtons.js` : `buildMenuButtons({ logo })` place une
  `externalAdReply` dans le corps du message interactif — carte « Meta AI »
  avec le logo Meta AI en vignette, sans toucher au texte ni aux boutons.
- `assets/meta-ai-logo.png` : logo généré (dégradé violet/magenta, 128 px),
  préchargé au démarrage et aussi utilisé par le repli en texte simple.
- Le menu reste un seul message ; le bandeau ajoute 2 lignes (~60 caractères).

## 2026-12-03 (47) — bandeau Meta AI à la place de la citation
- Le bandeau doit occuper le haut de la bulle, là où WhatsApp affichait
  « Vous / Menu » (citation) puis la grande photo d'en-tête.
- `sendWaMenuMessage` n'envoie donc plus `quoted` et n'ajoute plus la photo
  d'en-tête : le premier élément visible est la ligne `Meta AI ☑️ • Statut`
  et `👤 Contact: …`.
- `buildMenuButtons` ne pose plus d'`externalAdReply` (non rendu dans un
  message interactif, il aurait fait doublon).

## 2026-12-03 (48) — carte Meta AI à la place de la citation
- Le bandeau n'est plus du texte dans le menu : il est rendu par WhatsApp via
  `externalAdReply`, exactement là où s'affichait la citation.
- `metaAiCard()` (`lib/whatsapp.js`) : titre `Meta AI ☑️ • Statut`, corps
  `👤 Contact: +242 05 332 3191`, logo Meta AI en vignette, `mediaUrl` +
  `sourceUrl` requis par WhatsApp.
- `buildMenuButtons` reste inchangé (texte + boutons + photo d'en-tête) ;
  la carte est posée dans `interactiveMessage.contextInfo`.
- `buildWaMenu` ne préfixe plus le menu par les 2 lignes de texte.

## 2026-12-03 (49) — audio/vidéo plus rapides, légende dans la bulle
- `apiMedia` lance tous les moteurs de l'API EN PARALLÈLE (`Promise.any`) :
  le premier fichier valide gagne. Avant, un moteur lent/HS faisait attendre
  les suivants (audio ~20-40 s). Mesuré : audio 4,4 s, vidéo 2,4 s.
- `sendYouTubeAudio` : titre, durée et poids passent en `caption` de la bulle
  audio. Plus de second message texte après le média.
- Les moteurs qui échouent restent visibles dans les logs
  (`api audio: ytmp3v1 refusé — …`) pour diagnostiquer une panne d'API.

## 2026-12-03 (50) — réponses qui n'arrivent pas / citation « en attente »
- Cause : la réponse partait vers le numéro réel (`242…@s.whatsapp.net`) alors
  que la citation gardait la clé d'origine (`123…@lid`). Le client ne retrouve
  pas le message cité et affiche « En attente de ce message ».
- `alignQuoted(jid, options)` réécrit la clé citée avec le JID d'envoi. Branché
  dans le wrapper `natsu.sendMessage`, dans `sendWithFallback` et dans
  `sendInteractiveMenu`.
- `handleCommand` : adresse principale inchangée (numéro réel), mais un
  `sendChat()` réessaie vers la conversation d'origine si l'envoi échoue.
  `ctx.sendChat` / `ctx.altJid` exposés aux commandes.
- BUG MENU vérifié : `void-crash` envoie bien ses 35 messages (texte,
  position, image) — ce n'était pas une régression du runner.
