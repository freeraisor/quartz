#!/usr/bin/env bash
# Pull both repos, build the Docker image, restart Caddy. Idempotent — safe
# to re-run any time. Invoked by:
#   - GitHub Actions (self-hosted runner) on push or repository_dispatch
#   - the manage.sh menu
#   - hand on the VPS
set -euo pipefail

SCRIPT_DIR=$(cd -- "$(dirname -- "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)
# shellcheck source=./lib.sh
source "$SCRIPT_DIR/lib.sh"
load_env

require_env CONTENT_REPO

banner "Quartz canvas — deploy"

# ─── 1. site repo ───────────────────────────────────────────────────────────

step "Site repo"
if [[ -d "$SITE_DIR/.git" ]]; then
  info "$(git -C "$SITE_DIR" remote get-url origin 2>/dev/null || echo "(local)")"
  run git -C "$SITE_DIR" fetch --quiet --prune origin
  # Auto-deploy: hard-reset to origin/<current branch> so any local drift
  # (mode bits, accidental edits) is wiped. The branch source of truth is
  # whatever's checked out — usually the one bootstrap pinned.
  branch=$(git -C "$SITE_DIR" symbolic-ref --short HEAD 2>/dev/null || true)
  if [[ -n "$branch" ]] && git -C "$SITE_DIR" rev-parse --verify --quiet "origin/$branch" >/dev/null; then
    run git -C "$SITE_DIR" reset --hard --quiet "origin/$branch"
  else
    info "detached HEAD or no upstream — using working tree as-is"
  fi
  ok "Site at $(git -C "$SITE_DIR" rev-parse --short HEAD) ($(git -C "$SITE_DIR" log -1 --format=%s | head -c 60))"
else
  warn "site repo not under git, using working tree as-is"
fi

# ─── 2. content repo ────────────────────────────────────────────────────────

step "Content repo"
info "$CONTENT_REPO (branch: $CONTENT_BRANCH)"
if [[ ! -d "$CONTENT_DIR/.git" ]]; then
  mkdir -p "$(dirname "$CONTENT_DIR")"
  run git clone --quiet --depth 1 --branch "$CONTENT_BRANCH" "$CONTENT_REPO" "$CONTENT_DIR"
else
  run git -C "$CONTENT_DIR" fetch --quiet --depth 1 origin "$CONTENT_BRANCH"
  run git -C "$CONTENT_DIR" reset --hard --quiet "origin/$CONTENT_BRANCH"
fi
content_sha=$(git -C "$CONTENT_DIR" rev-parse --short HEAD)
content_count=$(find "$CONTENT_DIR" -type f \( -name '*.md' -o -name '*.tldr' \) | wc -l | tr -d ' ')
ok "Content at $content_sha — $content_count markdown/tldr files"

# ─── 3. stage content into the build context ────────────────────────────────

step "Staging content for build"
need_cmd rsync
# Preserve the .gitkeep so the site repo's content/ stays committed-clean,
# but otherwise mirror the content repo into ./content.
mkdir -p "$SITE_DIR/content"
run rsync -a --delete \
  --exclude '.git' \
  --exclude '.github' \
  --exclude '.obsidian' \
  "$CONTENT_DIR"/ "$SITE_DIR/content/"
ok "$(find "$SITE_DIR/content" -type f | wc -l | tr -d ' ') files staged"

# ─── 4. build image ─────────────────────────────────────────────────────────

step "Building Docker image"
need_cmd docker
image_tag="quartz-canvas:$(date +%Y%m%d-%H%M%S)"
docker build \
  --pull \
  --file "$DEPLOY_DIR/Dockerfile" \
  --tag "$image_tag" \
  --tag "quartz-canvas:latest" \
  "$SITE_DIR" 2>&1 | sed 's/^/    /'
ok "Built $image_tag"

# ─── 5. restart service ─────────────────────────────────────────────────────

step "Restarting Caddy"
if docker compose -f "$DEPLOY_DIR/docker-compose.yml" --env-file "$DEPLOY_DIR/.env" up -d --remove-orphans 2>&1 | sed 's/^/    /'; then
  ok "Container up"
else
  die "docker compose up failed"
fi

# ─── 6. health check ────────────────────────────────────────────────────────

step "Health check"
target="http://localhost:80/"
deadline=$(( $(date +%s) + 30 ))
while :; do
  if curl -fsS --max-time 3 -o /dev/null "$target"; then
    ok "$target responds"
    break
  fi
  if (( $(date +%s) > deadline )); then
    err "$target did not respond in 30s"
    docker compose -f "$DEPLOY_DIR/docker-compose.yml" logs --tail=50 site || true
    exit 1
  fi
  sleep 1
done

# ─── 7. cleanup ─────────────────────────────────────────────────────────────

step "Cleanup"
# Drop dangling images from previous builds (keep the latest + tagged history).
removed=$(docker image prune -f 2>/dev/null | tail -1)
info "${removed:-no images removed}"
ok "Done"

banner "✓ Deploy successful"
