#!/bin/bash
# ============================================================
# Build de production pour Plesk — BUZZ BOOSTER
# À exécuter depuis l'onglet Shell de Replit avant chaque push :
#   bash build-for-plesk.sh
#   bash push-to-github.sh "description des changements"
#
# Structure produite dans dist-deploy/ (structure attendue par Plesk) :
#   dist-deploy/api-server/           ← serveur Node.js (Plesk Node.js app)
#   dist-deploy/api-server/public/    ← frontend statique (document root Plesk)
# ============================================================

set -e

echo ""
echo "🔨 [1/4] Build API Server..."
pnpm --filter @workspace/api-server run build
echo "✅ API Server buildé"

echo ""
echo "🔨 [2/4] Build Frontend (BizPanel)..."
NODE_ENV=production BASE_PATH=/ pnpm --filter @workspace/bizpanel run build
echo "✅ Frontend buildé"

echo ""
echo "🔎 [2b/4] Pré-rendu SEO de la page d'accueil (contenu visible pour Google)..."
# Étape volontairement NON bloquante : si le navigateur headless échoue,
# le build continue avec l'index.html standard (le site reste fonctionnel).
if pnpm --filter @workspace/bizpanel run prerender; then
  echo "✅ Page d'accueil pré-rendue"
else
  echo "⚠️  Pré-rendu ignoré — le site reste fonctionnel, mais la page d'accueil"
  echo "    ne contiendra pas le contenu statique attendu par Google."
fi

echo ""
echo "📋 [3/4] Copie vers dist-deploy/ (structure Plesk)..."

# ── API Server ──────────────────────────────────────────────
mkdir -p dist-deploy/api-server
# Vide le contenu précédent sauf le dossier public/ (géré séparément)
find dist-deploy/api-server -mindepth 1 -maxdepth 1 ! -name 'public' -exec rm -rf {} +
cp -r artifacts/api-server/dist/. dist-deploy/api-server/
# Sécurité (audit 2026-12) : racine du document Plesk volontairement vide.
# Apache/nginx ne trouvent aucun fichier à servir eux-mêmes : toutes les
# requêtes passent par Node, qui ajoute les en-têtes de sécurité (helmet)
# et sert le frontend depuis public/.
mkdir -p dist-deploy/api-server/racine-vide
: > dist-deploy/api-server/racine-vide/.gitkeep

# Générer le package.json pour Plesk (point d'entrée Node.js)
cat > dist-deploy/api-server/package.json << 'EOF'
{
  "name": "buzz-booster-api",
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "start": "NODE_ENV=${NODE_ENV:-production} node --enable-source-maps index.mjs",
    "sabito:check": "node scripts/check-sabito-connection.mjs",
    "sabito:start": "NODE_ENV=${NODE_ENV:-production} node scripts/sabito-supervisor.mjs",
    "import:supabase-users": "node scripts/import-supabase-users.mjs",
    "import:supabase-history": "node scripts/import-supabase-history.mjs",
    "force-password-reset": "node scripts/force-password-reset.mjs",
    "admin-2fa-reset": "node scripts/admin-2fa-reset.mjs",
    "admin-list": "node scripts/admin-list.mjs",
    "migrate:mysql": "node scripts/migrate-mysql.mjs",
    "migrate:account-emails": "node scripts/migrate-mysql.mjs --from=008 --to=012"
  },
  "engines": {
    "node": ">=21"
  }
}
EOF

mkdir -p dist-deploy/api-server/migrations/mysql
cp migrations/mysql/*.sql dist-deploy/api-server/migrations/mysql/

echo "   ✓ dist-deploy/api-server/ mis à jour ($(du -sh dist-deploy/api-server/index.mjs | cut -f1))"

# ── Frontend → public/ (document root Plesk) ────────────────
rm -rf dist-deploy/api-server/public
mkdir -p dist-deploy/api-server/public
cp -r artifacts/bizpanel/dist/public/. dist-deploy/api-server/public/
echo "   ✓ dist-deploy/api-server/public/ créé ($(du -sh dist-deploy/api-server/public | cut -f1))"

echo ""
echo "============================================================"
echo "✅ [4/4] Build terminé ! Structure Plesk prête :"
echo ""
echo "   dist-deploy/api-server/           → Node.js app (index.mjs)"
echo "   dist-deploy/api-server/public/    → Frontend statique"
echo ""
echo "Pour déployer :"
echo '   bash push-to-github.sh "description des changements"'
echo "   → Puis dans Plesk : git pull + Deploy Now + Restart"
echo "============================================================"
