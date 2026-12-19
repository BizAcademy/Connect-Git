# Guide de déploiement BUZZ BOOSTER sur Plesk

## Workflow complet (Replit → GitHub → Plesk)

### 1. Après chaque modification du code sur Replit

```bash
# Étape 1 : Build de production (frontend + API)
bash build-for-plesk.sh

# Étape 2 : Push vers GitHub
bash push-to-github.sh "description de vos changements"
```

Avant l'envoi, vérifier les fichiers supprimés avec `git diff --name-status origin/main..HEAD`. Le script n'écrase plus la branche distante : si GitHub a reçu d'autres modifications, il s'arrête au lieu de forcer le push.

### 2. Dans Plesk — Déployer la nouvelle version

1. Aller dans **Git** → cliquer **Pull** (pour récupérer les nouveaux fichiers depuis GitHub)
2. Cliquer **Deploy Now**
3. Après sauvegarde de la base, pour la mise à jour de la vérification par e-mail : dans l'application Node.js dont l'Application Root est `dist-deploy/api-server`, lancer une fois le script npm **`migrate:account-emails`**. Il applique uniquement les migrations 008 à 012 et ignore celles déjà enregistrées ; ne pas relancer toute la série d'anciennes migrations à la place.
4. Cliquer **Restart** (ou redémarrer l'app Node.js)

**Aucun build n'est nécessaire dans Plesk.** Les migrations ajoutent les tables d'e-mails et de vérification. La migration 012 retire le statut « e-mail vérifié » des anciens comptes sans historique OTP, y compris les administrateurs. Les sessions des non-administrateurs concernés ne donnent alors plus accès au tableau de bord et ils doivent confirmer leur adresse à leur prochaine connexion. Les administrateurs restent exemptés tant qu'ils conservent ce rôle ; les comptes déjà confirmés par OTP conservent leur statut. Les nouveaux comptes doivent saisir le code reçu.

---

### 3. Vérifier la version réellement servie

Après **Pull → Deploy Now → Restart**, vérifier que Plesk sert bien le build poussé. Depuis le Shell Replit :

```bash
PROD=https://buzzbooster.site
diff -u \
  <(grep -Eo '(src|href)="/assets/[^"]+\.(js|css)"' dist-deploy/api-server/public/index.html | sort -u) \
  <(curl -fsS "$PROD/" | grep -Eo '(src|href)="/assets/[^"]+\.(js|css)"' | sort -u)
curl -fsS "$PROD/api/healthz"
```

Le `diff` doit être vide et la vérification API doit répondre avec `{"status":"ok"}`. Sinon, ne pas considérer le déploiement terminé : refaire **Pull → Deploy Now → Restart** dans Plesk, puis vérifier de nouveau. Pour confirmer le rendu navigateur, ouvrir le site en navigation privée ou faire un rechargement forcé afin d'écarter le cache local.

---

## Configuration Plesk requise (une seule fois)

### Application Node.js

| Paramètre | Valeur |
|-----------|--------|
| Document Root | `dist-deploy/api-server/racine-vide` (dossier vide : tout passe par Node, qui ajoute les en-têtes de sécurité) |
| Application Root | `dist-deploy/api-server` |
| Startup file | `index.mjs` |
| Node.js version | 20+ |

### Variables d'environnement (Plesk → Node.js → Environment Variables)

```
NODE_ENV=production
PORT=<port assigné par Plesk>
MYSQL_HOST=<hôte MySQL>
MYSQL_PORT=3306
MYSQL_DATABASE=<base MySQL>
MYSQL_USER=<utilisateur MySQL>
MYSQL_PASSWORD=<mot de passe MySQL>
MAILTRAP_API_TOKEN=<jeton Mailtrap>
MAILTRAP_FROM_EMAIL=<adresse d'envoi validée>
NOTIFICATION_APP_URL=https://buzzbooster.site
SUPABASE_SERVICE_ROLE_KEY=<votre clé>
AFRIBAPAY_API_USER=<votre clé>
AFRIBAPAY_API_KEY=<votre clé>
AFRIBAPAY_MERCHANT_KEY=<votre clé>
AFRIBAPAY_API_BASE=https://api.afribapay.com
PUBLIC_API_URL=https://votre-domaine.com
SMM_PANEL_4_API_URL=<url>
SMM_PANEL_4_API_KEY=<clé>
SMM_PANEL_5_API_URL=<url>
SMM_PANEL_5_API_KEY=<clé>
SESSION_SECRET=<secret aléatoire long>
# Facultatif — double authentification admin (voir plus bas)
TOTP_ENCRYPTION_KEY=<secret aléatoire long, différent de SESSION_SECRET>
ADMIN_2FA_REQUIRED=1
# Facultatif — alertes de sécurité par email (voir plus bas)
SECURITY_ALERT_EMAIL=<adresse qui reçoit une copie de chaque alerte>
```

Pour l'inscription avec code, l'application Node.js vérifie précisément `MAILTRAP_API_TOKEN` et `MAILTRAP_FROM_EMAIL`. Les variables `BCA_NOTIFICATION_*` ne les remplacent pas. `BCA_NOTIFICATION_APP_URL` peut remplacer `NOTIFICATION_APP_URL` pour les liens des e-mails de compte.

> **Note** : Les variables `VITE_SUPABASE_URL` et `VITE_SUPABASE_ANON_KEY` sont intégrées
> dans le build frontend (statique) — elles n'ont PAS besoin d'être dans Plesk.

---

## Double authentification du compte admin

1. Appliquer la migration une fois : Plesk → Node.js → **Run script** → `run migrate:mysql -- --from=017 --to=017`.
2. Recommandé : ajouter `TOTP_ENCRYPTION_KEY` (sinon `SESSION_SECRET` sert de clé). Ne plus jamais la changer : si elle change, les applications d'authentification déjà liées ne marchent plus et seuls les codes de secours permettent d'entrer.
3. **Restart**, puis Admin → **Paramètres** → « Activer la double authentification » : scanner le QR code avec Google Authenticator ou Microsoft Authenticator, saisir le code, **noter les 10 codes de secours** hors du téléphone.
4. Une fois chaque admin équipé, ajouter `ADMIN_2FA_REQUIRED=1` puis **Restart** : un admin sans 2FA ne verra plus que la page d'activation.

Téléphone ET codes de secours perdus : **Run script** → `run admin-2fa-reset -- --email=<email admin>` (simulation), puis la même commande avec `--apply`. La 2FA du compte est retirée et ses sessions fermées ; la réactiver aussitôt.

---

## Surveillance des comptes admin

1. Appliquer la migration une fois : **Run script** → `run migrate:mysql -- --from=018 --to=018`, puis **Restart**.
2. Environ 30 secondes après le démarrage, chaque admin reçoit un email « surveillance des comptes admin activée » avec la liste des admins : vérifier qu'aucun compte n'est inconnu.
3. Ensuite, toutes les 5 minutes, le site compare la liste des admins à la précédente. Un admin ajouté ou retiré, un email d'admin modifié ou une double authentification coupée déclenche un email, même si le changement a été fait directement dans la base. L'alerte part à l'adresse connue avant le changement.
4. Chaque connexion réussie au panneau admin envoie aussi un email (date, IP, navigateur, méthode). `ADMIN_LOGIN_ALERTS=0` coupe cet email.
5. `SECURITY_ALERT_EMAIL` (facultatif) reçoit une copie de chaque alerte : de préférence une adresse hors du serveur, pour qu'un intrus sur l'hébergement ne puisse pas la lire ni la supprimer.

Vérifier à tout moment : **Run script** → `run admin-list` (les admins, leur 2FA, leur dernière connexion), ou `run admin-list -- --journal` (plus les 20 dernières actions admin).

---

## Cloudflare : verrou d'origine

L'hébergement mutualisé ne permet pas Cloudflare Tunnel (il faudrait installer `cloudflared` et fermer les ports 80/443). Le site passe donc par le proxy Cloudflare, et l'application refuse tout ce qui n'arrive pas de Cloudflare avec l'en-tête secret.

| Variable | Valeur |
| --- | --- |
| `CLOUDFLARE_ORIGIN_SECRET` | au moins 24 caractères aléatoires, identique à la règle Cloudflare |
| `CLOUDFLARE_ONLY` | `report` d'abord (journalise sans bloquer), puis `1` (bloque) |
| `CLOUDFLARE_ALLOW_INTERNAL` | facultatif : `1` accepte les requêtes sans adresse publique (venues du serveur lui-même). Refusées par défaut, car sur un hébergement mutualisé ce peut être un autre client du serveur |
| `CLOUDFLARE_IP_RANGES` | facultatif : liste de CIDR séparés par des virgules si Cloudflare publie de nouvelles adresses |

Ordre à respecter :
1. Déployer, ajouter `CLOUDFLARE_ORIGIN_SECRET` et `CLOUDFLARE_ONLY=report`, **Restart** — avant de changer les serveurs DNS. Sans ce réglage, derrière Cloudflare, tous les visiteurs partageraient l'IP de Cloudflare dans les limites d'essais.
2. Cloudflare : règle Transform « Modify Request Header » → *Set static* `X-Origin-Auth` = le secret, sur toutes les requêtes. SSL/TLS en **Full (strict)**. Bot Fight Mode **désactivé** (il bloquerait les webhooks de paiement).
3. Passer les serveurs DNS du domaine chez Cloudflare. Les enregistrements A de `buzzbooster.site` et `www` en mode proxy (nuage orange) ; mail, MX et TXT (SPF, DKIM, Mailtrap) en DNS only.
4. Ouvrir `https://buzzbooster.site/api/cloudflare-check` : `via_cloudflare`, `secret_ok` et `allowed` doivent valoir `true`.
5. Après une journée de paiements normaux, `CLOUDFLARE_ONLY=1` puis **Restart**. Test depuis un PC : `curl -k --resolve buzzbooster.site:443:<IP du serveur> https://buzzbooster.site/api/healthz` doit répondre « Accès direct refusé ».

Retour arrière : supprimer `CLOUDFLARE_ONLY` puis **Restart**.

---

## Cloudflare Turnstile (case « Vérification de sécurité »)

La case apparaît sur la connexion, l'inscription, « Mot de passe oublié » et l'écran de vérification d'email. Le serveur refuse ces formulaires sans jeton valide.

1. Cloudflare → **Turnstile** → **Add widget** : nom `Buzz Booster`, noms d'hôte `buzzbooster.site` et `www.buzzbooster.site`, mode **Managed**.
2. Copier la **Site Key** et la **Secret Key** dans les variables Node.js : `TURNSTILE_SITE_KEY` et `TURNSTILE_SECRET_KEY`, puis **Restart**.
3. La case n'est active que si les deux clés sont présentes. Pour la couper : supprimer `TURNSTILE_SECRET_KEY`, puis **Restart**.

`TURNSTILE_HOSTNAMES` (facultatif) : autres noms d'hôte acceptés, séparés par des virgules.

---

## Structure des fichiers déployés

```
dist-deploy/
└── api-server/
    ├── index.mjs          ← Point d'entrée du serveur Node.js
    ├── package.json       ← "start": "node --enable-source-maps index.mjs"
    ├── pino-*.mjs         ← Workers du logger (requis au runtime)
    └── public/            ← Frontend React buildé (servi en statique)
        ├── index.html
        └── assets/
```

---

## Résolution de problèmes

### L'app ne démarre pas
- Vérifier que le **Startup file** est bien `index.mjs` (pas `index.js`)
- Vérifier que Node.js ≥ 20 est sélectionné dans Plesk
- Vérifier les variables d'environnement manquantes dans les logs Plesk

### Page blanche après déploiement
- Vérifier que le **Document Root** pointe vers `dist-deploy/api-server/racine-vide`
- Vérifier que `public/index.html` existe dans le repo GitHub

### Erreur 502 / Cannot connect
- Vérifier que `PORT` est bien défini (Plesk l'assigne automatiquement si laissé vide)
- Cliquer **Restart** dans Plesk après chaque modification des variables d'env
