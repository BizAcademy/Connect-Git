# Dépôts BizConnectPay et choix de l’agrégateur

## Fonctionnement

Dans **Administration → Registre dépôts**, la section **Agrégateur des dépôts**
permet d’enregistrer AfribaPAY ou BizConnectPay. AfribaPAY reste la valeur par
défaut. La configuration est persistante dans MySQL et réservée aux administrateurs.
La sélection BizConnectPay est refusée tant que les identifiants, le secret
webhook et un catalogue de moyens disponibles ne sont pas vérifiables.

Le serveur décide de l’agrégateur, jamais le navigateur. Une ancienne page est
refusée si elle tente d’utiliser un agrégateur différent de celui actuellement
sélectionné. Les dépôts déjà enregistrés conservent leur `provider` et sont
consultés auprès du même agrégateur, même après une bascule.

Les méthodes BizConnectPay proposées proviennent de `GET /api/v1/services` :
uniquement `available: true`, `operation: COLLECTION`, et `method_type`
`MOBILE_MONEY` ou `CARD`. Les devises proposées sont celles que le portefeuille
du site sait convertir : XAF, XOF, GNF, CDF, GMD et USD. Aucun service indisponible,
crypto, payout, virement ou `OTHER` n’est ajouté manuellement.

Le parcours reste : méthode → pays ou carte → opérateur → téléphone → montant
→ OTP si requis → confirmation → suivi. Les codes pays composites internes
comme `GN:GNF` distinguent une devise du catalogue ; seul `GN` est transmis à
BizConnectPay. Les codes opérateurs sont transmis sans les renommer.

### Mobile Money et OTP

Le catalogue BizConnectPay est la référence pour `otp_required`. Le formulaire
indique le montant total avec frais et explique de se procurer un **code de
paiement OTP** selon les instructions officielles de l’opérateur. Il n’invente
ni code USSD ni endpoint d’envoi d’OTP : aucun n’est documenté par BizConnectPay.
Le PIN du compte ne doit jamais être saisi sur le site ou envoyé dans le chat.
Le code OTP est transmis dans `payer.otp_code`, uniquement pour ce paiement ;
il n’est ni enregistré en base, ni conservé dans le stockage navigateur.
Changer le numéro, le montant ou l’opérateur efface le code saisi.

### Carte

Le catalogue doit annoncer `card`, pays `XI`, devise `USD`, opération `COLLECTION`.
Le membre saisit le montant en USD et un téléphone international. Le formulaire
affiche les frais et l’équivalent indicatif en FCFA. La carte et son CVV sont
saisis **uniquement sur la page HTTPS fournie dans `redirect_url`**. Aucun champ
de carte n’est ajouté à Buzz Booster.

Les dépôts carte alimentent le **solde local**, pas le solde crypto USD :
le montant hors frais est converti en FCFA internes avec le taux USD→XAF du
site (`usdToFcfaRate`, configuration des taux USD existante). Comme pour les
autres dépôts locaux, le taux effectif est celui à la confirmation. La règle
de bonus existante s’applique au montant converti. Le journal des mouvements
conserve les montants crédités en XAF, et le paiement conserve sa devise USD.
Les frais client restent de 2 % : arrondi au centime supérieur en USD, à
l’unité supérieure pour les autres devises du parcours existant.

Les retraits et les dépôts crypto IziPay ne sont pas modifiés.

## Paramètres serveur

Configurer sur le serveur **Cybrancy/Plesk**, puis redémarrer l’application :

| Nom | Valeur attendue |
| --- | --- |
| `BIZCONNECTPAY_CLIENT_ID` | Client ID de l’application marchand |
| `BIZCONNECTPAY_CLIENT_SECRET` | Secret de cette même application |
| `BIZCONNECTPAY_WEBHOOK_SECRET` | Secret de la souscription webhook de cette application |
| `BIZCONNECTPAY_ENVIRONMENT` | `LIVE` pour la production ou `SANDBOX` pour les identifiants de test ; défaut `LIVE` |
| `PUBLIC_API_URL` | Origine HTTPS publique de Buzz Booster, par exemple `https://buzzbooster.site` |

Les noms `CLIENT_ID` et `CLIENT_SECRET` déjà saisis dans Replit sont également
acceptés comme alias, si les noms préfixés ne sont pas définis. Il faut
configurer les valeurs aussi sur Cybrancy : les secrets Replit n’y sont pas
copiés par un push GitHub. Ne jamais mettre un secret dans Git, le frontend,
une capture d’écran ou un message.

Scopes de l’application : **`services.read`, `payments.read`, `payments.write`**.
Ne pas donner de scope de retrait ou de carte virtuelle pour cette intégration.
Authentification : `https://account.bizconnectpay.com/api/v1/auth/application/token`.
API : `https://api.bizconnectpay.com/api/v1`. Le jeton est réutilisé jusqu’à
expiration, sans être exposé au navigateur.

## Webhook à renseigner chez BizConnectPay

Le domaine `buzzbooster.site` est celui documenté dans ce dépôt pour le site
externe. Si c’est toujours le domaine de cette installation, l’URL à enregistrer est :

```text
https://buzzbooster.site/api/payments/bizconnectpay/webhook
```

Chemin fixe : `/api/payments/bizconnectpay/webhook`. Si le domaine de
l’installation diffère, utiliser ce même chemin sous l’origine de `PUBLIC_API_URL`.
Il s’agit du serveur externe, **pas du lien d’aperçu Replit**.
La nouvelle route n’existe en ligne qu’après votre déploiement manuel.

Dans BizConnectPay : **Développeurs → Applications → application utilisée →
souscription webhook**. S’abonner à **`payment.completed`** et **`payment.failed`**.
Copier le secret de cette souscription dans `BIZCONNECTPAY_WEBHOOK_SECRET`.
Ne pas utiliser le `client_secret` comme secret de signature.

Le serveur :

- vérifie HMAC-SHA256 `v1=<hex>` sur `<timestamp>.<corps HTTP brut>`,
  en comparaison à temps constant et avec une fenêtre de cinq minutes ;
- vérifie les en-têtes d’événement et son identifiant ;
- recharge `GET /payments/{payment_intent_id}` avec ses identifiants ;
- compare référence locale, identifiant, pays, méthode, devise, montant total,
  opération et environnement avant de créditer ;
- ne crédite que `COMPLETED`, jamais une redirection, un OTP accepté, `201`,
  `PROCESSING`, `PENDING`, `REQUIRES_ACTION` ou `UNKNOWN` ;
- enregistre les événements traités et réutilise le crédit transactionnel avec
  verrou du paiement et mouvement de portefeuille unique ;
- répond avec une erreur réessayable si la vérification ou le crédit échoue.

Une initiation dont la réponse est perdue conserve sa référence et reste
en attente. La même tentative navigateur utilise une clé d’idempotence stable.
Le webhook peut retrouver ce dépôt via `metadata.client_reference`.
Si aucun identifiant distant n’a pu être reçu et qu’aucun webhook n’arrive,
le rapprochement doit se faire avec le support marchand ; ne pas recréer
automatiquement un débit. Un scanner vérifie les dépôts en attente possédant
un identifiant d’intention, indépendamment de l’agrégateur actuellement actif.

## Migration SQL et mise en ligne

Le backend courant utilise **MySQL** (`MYSQL_HOST`, `MYSQL_DATABASE`, etc.).
Il n’y a **aucune requête Supabase/PostgreSQL à exécuter** pour cette évolution.
Ne pas exécuter la migration MySQL dans l’éditeur SQL Supabase.

Migration fournie : `migrations/mysql/015_bizconnectpay.sql`.
Elle initialise le choix par défaut sans remplacer une configuration existante
et crée la table de déduplication des webhooks. Aucun solde ni dépôt historique
n’est réécrit.

```sql
INSERT IGNORE INTO settings (`key`,`value`) VALUES ('deposit_gateway','afribapay');
CREATE TABLE IF NOT EXISTS bizconnectpay_webhook_events (
  event_id VARCHAR(100) NOT NULL PRIMARY KEY,
  payment_id CHAR(36) NOT NULL,
  processed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY bizconnectpay_event_payment (payment_id),
  CONSTRAINT bizconnectpay_event_payment_fk FOREIGN KEY (payment_id) REFERENCES payments(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```

Le script existant de livraison inclut automatiquement les migrations dans
`dist-deploy/api-server/migrations/mysql`. Après le push manuel, dans Cybrancy,
faire **Pull Now → Deploy Now**, puis depuis le répertoire backend déployé
contenant son `package.json`, lancer :

```bash
npm run migrate:mysql -- --from=015 --to=015
```

Puis **Restart Now**. Configurer le webhook et les variables serveur avant
de sélectionner BizConnectPay. AfribaPAY peut rester actif pendant la préparation.
La migration est rejouable sans effacement. Aucune migration n’a été exécutée
sur votre serveur par l’agent.

### Commande de push manuel

Depuis le Shell Replit, après fusion de cette tâche :

```bash
bash push-to-github.sh "feat: ajouter BizConnectPay aux depots avec choix administrateur"
```

Ce script construit la livraison puis pousse lui-même les fichiers sur GitHub.
L’agent n’a fait ni push ni déploiement.

## Vérifications sans paiement réel

```bash
node --test artifacts/api-server/tests/bizconnectpay-contract.test.mjs \
  artifacts/api-server/tests/afribapay-contract.test.mjs \
  artifacts/api-server/tests/afribapay-fees.test.mjs \
  artifacts/api-server/tests/payment-notification-hooks.test.mjs \
  artifacts/api-server/tests/deposit-invoice.test.mjs
```

Ces tests utilisent des réponses et une base simulées. Ils couvrent notamment
le filtrage des moyens, les champs carte, l’OTP, le choix administrateur,
les références et montants incohérents, les signatures invalides, le rejeu des
webhooks, les réponses incertaines et la protection du crédit transactionnel.
Ils ne prouvent pas l’activation des services sur votre compte marchand.
Ne pas utiliser un vrai PAYIN, même dit sandbox, pour valider techniquement le code.

La compilation backend et le build Vite de production ont réussi. La
vérification TypeScript complète du frontend reste bloquée par des composants
de notification préexistants (`sonner`, `@radix-ui/react-toast` manquants et le
paramètre `open` sans type dans `use-toast.ts`), hors des fichiers de ce parcours.
La base MySQL n’est pas configurée dans cette copie Replit : aucune connexion
au compte marchand ou à la base de production n’a été utilisée pour les tests.

Le parcours navigateur a également été vérifié avec interception complète du
réseau : Mobile Money GNF avec OTP, carte USD avec redirection HTTPS simulée,
absence de téléphone/OTP dans le stockage de reprise, et sélection administrateur
persistante après rechargement. Aucun paiement réel n’a été lancé.

Sources officielles consultées : `https://docs.bizconnectpay.com/authentication.md`,
`api-reference/services/list.md`, `api-reference/payments/create.md`,
`api-reference/payments/show.md`, `webhooks.md` et `statuses.md`.
