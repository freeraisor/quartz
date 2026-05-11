#!/usr/bin/env bash
# One-shot VPS bootstrap: install Docker, install a GitHub Actions runner,
# put `qdeploy` in /usr/local/bin pointing at manage.sh. Idempotent — running
# it again upgrades and re-registers the runner.
#
# Everything runs as root. This is intentional: the VPS is single-tenant,
# the runner needs docker anyway, and splitting into a dedicated runner user
# only buys file-ownership friction (git's "dubious ownership" complaints,
# permission denied when SSHing in as root for manual ops). If you want
# multi-tenant isolation, that's a different deployment shape.
#
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/<you>/quartz-extended/<branch>/deploy/scripts/bootstrap.sh | sudo bash -s -- \
#     --site-repo https://github.com/<you>/quartz-extended \
#     --branch v4 \
#     --runner-token <token from GitHub UI>
#
# Or, after cloning the repo by hand:
#   sudo ./deploy/scripts/bootstrap.sh --runner-token <...>
set -euo pipefail

# When invoked via `curl ... | sudo bash -s -- ...`, the script reads from
# stdin and BASH_SOURCE is empty. Fall back to inline helpers in that case;
# when the script is a file on disk next to lib.sh we source the real lib.
__qc_src=${BASH_SOURCE[0]:-}
if [[ -n "$__qc_src" ]]; then
  SCRIPT_DIR=$(cd -- "$(dirname -- "$(readlink -f "$__qc_src")")" && pwd)
else
  SCRIPT_DIR=""
fi
unset __qc_src

if [[ -n "$SCRIPT_DIR" && -f "$SCRIPT_DIR/lib.sh" ]]; then
  # shellcheck source=./lib.sh
  source "$SCRIPT_DIR/lib.sh"
else
  # Piped via curl | bash: lib.sh isn't on disk yet. Use minimal inline
  # helpers; the proper ones will be available next time you run anything
  # from /opt/quartz-canvas/site/deploy/scripts/.
  banner() { printf '\n=== %s ===\n' "$1"; }
  step()   { printf '\n▸ %s\n' "$1"; }
  ok()     { printf '  ✓ %s\n' "$1"; }
  info()   { printf '  · %s\n' "$1"; }
  warn()   { printf '  ! %s\n' "$1" >&2; }
  err()    { printf '  ✗ %s\n' "$1" >&2; }
  die()    { err "$1"; exit "${2:-1}"; }
  need_cmd() { command -v "$1" >/dev/null 2>&1 || die "Missing: $1"; }
fi

SITE_REPO=""
BRANCH="v4"
RUNNER_TOKEN=""
RUNNER_NAME="$(hostname)-quartz"
RUNNER_LABELS="self-hosted,Linux,quartz"
DEPLOY_ROOT="/opt/quartz-canvas"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --site-repo)    SITE_REPO="$2"; shift 2 ;;
    --branch)       BRANCH="$2"; shift 2 ;;
    --runner-token) RUNNER_TOKEN="$2"; shift 2 ;;
    --runner-name)  RUNNER_NAME="$2"; shift 2 ;;
    --runner-labels)RUNNER_LABELS="$2"; shift 2 ;;
    --deploy-root)  DEPLOY_ROOT="$2"; shift 2 ;;
    -h|--help)
      sed -n '2,20p' "$0"; exit 0 ;;
    *)
      die "Unknown argument: $1" ;;
  esac
done

[[ $EUID -eq 0 ]] || die "bootstrap.sh must run as root (use sudo)"

banner "Quartz canvas — VPS bootstrap"

# ─── packages ───────────────────────────────────────────────────────────────

step "Base packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq \
  ca-certificates curl gnupg lsb-release rsync git jq tar
ok "apt up to date"

# ─── docker ─────────────────────────────────────────────────────────────────

step "Docker"
if ! command -v docker >/dev/null 2>&1; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/debian/gpg | gpg --dearmor -o /etc/apt/keyrings/docker.gpg
  chmod a+r /etc/apt/keyrings/docker.gpg
  # shellcheck disable=SC1091
  . /etc/os-release
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/${ID:-debian} ${VERSION_CODENAME:-bookworm} stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -qq
  apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  systemctl enable --now docker
  ok "Docker installed"
else
  ok "Docker already present ($(docker --version))"
fi

# ─── site repo ──────────────────────────────────────────────────────────────

step "Site repo"
mkdir -p "$DEPLOY_ROOT"
if [[ -d "$DEPLOY_ROOT/site/.git" ]]; then
  # Hard-reset to origin so local mode/whitespace drift never blocks bootstrap.
  git -C "$DEPLOY_ROOT/site" fetch --quiet origin "$BRANCH"
  git -C "$DEPLOY_ROOT/site" checkout --quiet "$BRANCH" 2>/dev/null || true
  git -C "$DEPLOY_ROOT/site" reset --hard --quiet "origin/$BRANCH"
  ok "Site repo synced to origin/$BRANCH"
else
  [[ -n "$SITE_REPO" ]] || die "--site-repo is required on first bootstrap"
  git clone --quiet --branch "$BRANCH" "$SITE_REPO" "$DEPLOY_ROOT/site"
  ok "Site repo cloned to $DEPLOY_ROOT/site"
fi

# ─── .env ───────────────────────────────────────────────────────────────────

step "Deploy config"
ENV_FILE="$DEPLOY_ROOT/site/deploy/.env"
if [[ ! -f "$ENV_FILE" ]]; then
  cp "$DEPLOY_ROOT/site/deploy/.env.example" "$ENV_FILE"
  warn "Created $ENV_FILE from template — edit it before the first deploy"
else
  ok "$ENV_FILE already exists"
fi

# ─── manage.sh shortcut ─────────────────────────────────────────────────────

step "qdeploy command"
ln -sf "$DEPLOY_ROOT/site/deploy/scripts/manage.sh" /usr/local/bin/qdeploy
chmod +x "$DEPLOY_ROOT/site/deploy/scripts/"*.sh
ok "qdeploy → $DEPLOY_ROOT/site/deploy/scripts/manage.sh"

# ─── GitHub Actions runner ──────────────────────────────────────────────────

step "GitHub Actions runner"
RUNNER_DIR="$DEPLOY_ROOT/runner"
mkdir -p "$RUNNER_DIR"

if [[ ! -x "$RUNNER_DIR/run.sh" ]]; then
  arch=$(uname -m)
  case "$arch" in
    x86_64)  rarch=x64 ;;
    aarch64) rarch=arm64 ;;
    *)       die "Unsupported architecture: $arch" ;;
  esac
  latest=$(curl -fsSL https://api.github.com/repos/actions/runner/releases/latest | jq -r .tag_name | sed 's/^v//')
  url="https://github.com/actions/runner/releases/download/v${latest}/actions-runner-linux-${rarch}-${latest}.tar.gz"
  info "Downloading runner $latest ($rarch)"
  (cd "$RUNNER_DIR" && curl -fsSL -o runner.tar.gz "$url" && tar xzf runner.tar.gz && rm runner.tar.gz)
  ok "Runner unpacked"
else
  ok "Runner already unpacked"
fi

# Newer runner versions refuse to configure/run as root unless this is set.
export RUNNER_ALLOW_RUNASROOT=1

if [[ -n "$RUNNER_TOKEN" && -n "$SITE_REPO" ]]; then
  # Re-register cleanly: remove old config if present (it's tied to a token).
  if [[ -f "$RUNNER_DIR/.runner" ]]; then
    (cd "$RUNNER_DIR" && ./config.sh remove --token "$RUNNER_TOKEN") || true
  fi
  (cd "$RUNNER_DIR" && ./config.sh --unattended \
    --url "$SITE_REPO" \
    --token "$RUNNER_TOKEN" \
    --name "$RUNNER_NAME" \
    --labels "$RUNNER_LABELS" \
    --work _work \
    --replace)
  ok "Runner registered as $RUNNER_NAME"

  # Install as a systemd service running as root.
  (cd "$RUNNER_DIR" && ./svc.sh install root && ./svc.sh start)
  ok "Runner service started"
else
  warn "Skipping runner registration (no --runner-token / --site-repo)"
  info "Get a token at https://github.com/<repo>/settings/actions/runners/new"
  info "Then re-run: sudo $0 --site-repo <url> --runner-token <token>"
fi

# ─── done ───────────────────────────────────────────────────────────────────

banner "✓ Bootstrap complete"
cat <<EOF

Next steps:
  1) Edit $ENV_FILE — set DOMAIN, ACME_EMAIL, CONTENT_REPO at minimum.
  2) Run the first deploy:        qdeploy deploy
     or open the management menu: qdeploy
  3) Hook the content repo so pushes trigger redeploy — see
     $DEPLOY_ROOT/site/docs/deployment.md
EOF
