#!/usr/bin/env bash
# Interactive management for the canvas deployment. Inspired by x-ui.
# Use as `qdeploy` (symlinked by bootstrap.sh) or `./deploy/scripts/manage.sh`.
#
# Non-interactive subcommands also work:
#   qdeploy deploy            - run the full deploy pipeline
#   qdeploy status            - show service status
#   qdeploy logs [-f]         - tail container logs
#   qdeploy restart           - restart Caddy
#   qdeploy update            - pull the site repo and self-update
#   qdeploy uninstall         - remove containers + runner (preserves repo)
set -euo pipefail

# manage.sh is symlinked as /usr/local/bin/qdeploy, so BASH_SOURCE points at
# the symlink. Resolve it before locating lib.sh.
SCRIPT_PATH=$(readlink -f "${BASH_SOURCE[0]}")
SCRIPT_DIR=$(cd -- "$(dirname -- "$SCRIPT_PATH")" && pwd)
# shellcheck source=./lib.sh
source "$SCRIPT_DIR/lib.sh"
load_env

# ─── primitive operations ───────────────────────────────────────────────────

cmd_deploy() {
  bash "$SCRIPT_DIR/deploy.sh" "$@"
}

cmd_status() {
  step "Containers"
  if docker compose -f "$DEPLOY_DIR/docker-compose.yml" ps --format table 2>/dev/null; then :; else
    warn "docker compose not running"
  fi

  step "Image"
  docker images quartz-canvas --format "  {{.Tag}}\t{{.Size}}\t{{.CreatedSince}}" 2>/dev/null || warn "no image"

  step "Disk"
  info "$(du -sh "$DEPLOY_ROOT" 2>/dev/null || echo "$DEPLOY_ROOT not present")"
  info "Docker: $(docker system df --format '{{.Type}}={{.Size}}' 2>/dev/null | tr '\n' ' ')"

  step "Last deploy"
  local last_log
  last_log="$DEPLOY_ROOT/last-deploy.log"
  if [[ -f "$last_log" ]]; then
    info "$(stat -c '%y' "$last_log" 2>/dev/null || stat -f '%Sm' "$last_log")"
    tail -3 "$last_log" | sed 's/^/    /'
  else
    info "no deploy log yet"
  fi

  step "Runner"
  local svc
  svc=$(systemctl list-units --type=service --no-legend 'actions.runner.*' 2>/dev/null | awk '{print $1}' | head -1)
  if [[ -n "$svc" ]] && systemctl is-active --quiet "$svc"; then
    ok "GitHub Actions runner: active ($svc)"
  elif [[ -n "$svc" ]]; then
    warn "Runner service exists but is not active: $svc"
  else
    warn "GitHub Actions runner not installed (run bootstrap.sh)"
  fi

  step "Site"
  if curl -fsS --max-time 3 -o /dev/null "http://localhost:80/"; then
    ok "http://localhost:80/ responds"
  else
    err "http://localhost:80/ down"
  fi
}

cmd_logs() {
  docker compose -f "$DEPLOY_DIR/docker-compose.yml" logs "$@" site
}

cmd_restart() {
  step "Restarting Caddy"
  docker compose -f "$DEPLOY_DIR/docker-compose.yml" restart site
  ok "Restarted"
}

cmd_update() {
  step "Updating site repo"
  run git -C "$SITE_DIR" fetch --quiet --prune origin
  run git -C "$SITE_DIR" pull --rebase --quiet --ff-only
  ok "Now at $(git -C "$SITE_DIR" rev-parse --short HEAD)"
  step "Re-linking qdeploy"
  ln -sf "$SCRIPT_DIR/manage.sh" /usr/local/bin/qdeploy
  chmod +x "$SCRIPT_DIR/"*.sh
  ok "qdeploy updated"
}

cmd_uninstall() {
  printf '%sThis will:%s\n' "${C_YELLOW}" "${C_RESET}"
  printf '  - stop and remove containers (caddy_data and caddy_config volumes are kept)\n'
  printf '  - remove the GitHub Actions runner systemd service\n'
  printf '  - keep %s on disk\n' "$DEPLOY_ROOT"
  read -r -p "Proceed? [y/N] " ans
  [[ "$ans" =~ ^[Yy]$ ]] || { info "cancelled"; return; }

  step "Stopping containers"
  docker compose -f "$DEPLOY_DIR/docker-compose.yml" down --remove-orphans || true
  ok "stopped"

  step "Removing runner service"
  local runner_dir="$DEPLOY_ROOT/runner"
  if [[ -x "$runner_dir/svc.sh" ]]; then
    (cd "$runner_dir" && ./svc.sh stop 2>/dev/null || true)
    (cd "$runner_dir" && ./svc.sh uninstall 2>/dev/null || true)
    ok "runner service removed"
  elif [[ -x "/home/quartz-runner/runner/svc.sh" ]]; then
    # Legacy location from earlier bootstraps.
    (cd "/home/quartz-runner/runner" && ./svc.sh stop 2>/dev/null || true)
    (cd "/home/quartz-runner/runner" && ./svc.sh uninstall 2>/dev/null || true)
    ok "runner service removed (legacy path)"
  else
    info "no runner to uninstall"
  fi

  step "Removing qdeploy shortcut"
  rm -f /usr/local/bin/qdeploy
  ok "done"
}

# ─── menu ───────────────────────────────────────────────────────────────────

print_header() {
  printf '\n%s' "${C_CYAN}"
  cat <<'EOF'
  ┌──────────────────────────────────────────────────┐
  │   Quartz canvas — deployment manager             │
  └──────────────────────────────────────────────────┘
EOF
  printf '%s' "${C_RESET}"
  printf '  %sDeploy root:%s %s\n' "${C_DIM}" "${C_RESET}" "$DEPLOY_ROOT"
  printf '  %sDomain:%s      %s\n' "${C_DIM}" "${C_RESET}" "${DOMAIN:-(not set)}"
  printf '  %sContent repo:%s %s\n' "${C_DIM}" "${C_RESET}" "${CONTENT_REPO:-(not set)}"
}

menu() {
  while :; do
    print_header
    cat <<EOF

   ${C_BOLD}1${C_RESET}) Status        — show containers, runner, last deploy
   ${C_BOLD}2${C_RESET}) Deploy        — pull + build + restart
   ${C_BOLD}3${C_RESET}) Logs          — tail container logs (Ctrl+C to exit)
   ${C_BOLD}4${C_RESET}) Restart       — restart Caddy without rebuilding
   ${C_BOLD}5${C_RESET}) Update        — pull this repo + self-update qdeploy
   ${C_BOLD}6${C_RESET}) Edit .env     — open $DEPLOY_DIR/.env in \$EDITOR
   ${C_BOLD}7${C_RESET}) Uninstall     — stop containers + remove runner service
   ${C_BOLD}0${C_RESET}) Exit

EOF
    read -r -p "  ${C_BOLD}→${C_RESET} choice: " choice
    case "$choice" in
      1) cmd_status ;;
      2) cmd_deploy ;;
      3) cmd_logs -f ;;
      4) cmd_restart ;;
      5) cmd_update ;;
      6) "${EDITOR:-nano}" "$DEPLOY_DIR/.env" ;;
      7) cmd_uninstall ;;
      0|q|exit) exit 0 ;;
      "") ;;
      *) warn "unknown choice: $choice" ;;
    esac
    printf '\n%s[enter to continue]%s ' "${C_DIM}" "${C_RESET}"
    read -r _
  done
}

# ─── dispatcher ─────────────────────────────────────────────────────────────

if [[ $# -eq 0 ]]; then
  menu
else
  case "$1" in
    deploy)    shift; cmd_deploy "$@" ;;
    status)    shift; cmd_status "$@" ;;
    logs)      shift; cmd_logs "$@" ;;
    restart)   shift; cmd_restart "$@" ;;
    update)    shift; cmd_update "$@" ;;
    uninstall) shift; cmd_uninstall "$@" ;;
    menu)      menu ;;
    -h|--help)
      sed -n '2,15p' "$0"; exit 0 ;;
    *)
      die "unknown subcommand: $1 (try -h)" ;;
  esac
fi
