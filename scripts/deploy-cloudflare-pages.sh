#!/usr/bin/env bash
# Deploy the site to Cloudflare Pages.
#
#   scripts/deploy-cloudflare-pages.sh [branch]
#
# The branch name becomes the Pages branch: "main" is production
# (davidplifschitz.com), any other branch is a preview deployment.
# Repo-only files are filtered out by scripts/build-deploy-dir.mjs before the
# upload. `wrangler pages deploy` does not honor .assetsignore here.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

BRANCH="${1:-$(git rev-parse --abbrev-ref HEAD)}"
PROJECT="${CLOUDFLARE_PAGES_PROJECT:-davidlifschitz}"
DIST_DIR="${CLOUDFLARE_PAGES_DIST:-$REPO_ROOT/.deploy-dist}"

if [[ -x "$REPO_ROOT/node_modules/.bin/wrangler" ]]; then
  # Pinned devDependency: deterministic version, no npx fetch on every run.
  WRANGLER=("$REPO_ROOT/node_modules/.bin/wrangler")
elif command -v wrangler >/dev/null 2>&1; then
  WRANGLER=(wrangler)
else
  WRANGLER=(npx --yes wrangler@4)
fi

if [[ -n "$(git status --porcelain)" ]]; then
  COMMIT_DIRTY="--commit-dirty=true"
else
  COMMIT_DIRTY="--commit-dirty=false"
fi

echo "Deploying '$BRANCH' to Cloudflare Pages project '$PROJECT'"
node scripts/build-deploy-dir.mjs "$DIST_DIR"

"${WRANGLER[@]}" pages deploy "$DIST_DIR" \
  --project-name="$PROJECT" \
  --branch="$BRANCH" \
  --commit-hash="$(git rev-parse HEAD)" \
  --commit-message="$(git log -1 --pretty=%s)" \
  "$COMMIT_DIRTY"

