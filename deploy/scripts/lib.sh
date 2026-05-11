#!/usr/bin/env bash
# Shared helpers: colours, sections, env loader, error trap. Sourced by every
# script under deploy/scripts/. Safe to source multiple times.

[[ -n "${__QC_LIB_LOADED:-}" ]] && return 0
readonly __QC_LIB_LOADED=1

# ─── colours ────────────────────────────────────────────────────────────────

if [[ -t 1 ]] && [[ -z "${NO_COLOR:-}" ]]; then
  readonly C_RESET=$'\033[0m'
  readonly C_DIM=$'\033[2m'
  readonly C_BOLD=$'\033[1m'
  readonly C_RED=$'\033[31m'
  readonly C_GREEN=$'\033[32m'
  readonly C_YELLOW=$'\033[33m'
  readonly C_BLUE=$'\033[34m'
  readonly C_MAGENTA=$'\033[35m'
  readonly C_CYAN=$'\033[36m'
else
  readonly C_RESET= C_DIM= C_BOLD= C_RED= C_GREEN= C_YELLOW= C_BLUE= C_MAGENTA= C_CYAN=
fi

# ─── logging ────────────────────────────────────────────────────────────────

banner() {
  local title="$1"
  local width=60
  printf '\n%s┌' "${C_CYAN}"
  printf '─%.0s' $(seq 1 $((width - 2)))
  printf '┐\n│ %s%s%s' "${C_BOLD}" "$title" "${C_RESET}${C_CYAN}"
  printf ' %.0s' $(seq 1 $((width - 4 - ${#title})))
  printf '│\n└'
  printf '─%.0s' $(seq 1 $((width - 2)))
  printf '┘%s\n' "${C_RESET}"
}

step() { printf '\n%s▸%s %s%s%s\n' "${C_BLUE}" "${C_RESET}" "${C_BOLD}" "$1" "${C_RESET}"; }
ok()   { printf '  %s✓%s %s\n' "${C_GREEN}" "${C_RESET}" "$1"; }
info() { printf '  %s·%s %s%s%s\n' "${C_DIM}" "${C_RESET}" "${C_DIM}" "$1" "${C_RESET}"; }
warn() { printf '  %s!%s %s\n' "${C_YELLOW}" "${C_RESET}" "$1" >&2; }
err()  { printf '  %s✗%s %s\n' "${C_RED}" "${C_RESET}" "$1" >&2; }

die()  { err "$1"; exit "${2:-1}"; }

# ─── paths + env ────────────────────────────────────────────────────────────

# Resolve the deploy root (the dir containing docker-compose.yml). The caller
# might invoke us through a symlink (e.g. /usr/local/bin/qdeploy), so we
# resolve real paths before walking up. Scripts live under deploy/scripts/.
__qc_lib_path=$(readlink -f "${BASH_SOURCE[0]}")
SCRIPTS_DIR=$(cd -- "$(dirname -- "$__qc_lib_path")" && pwd)
DEPLOY_DIR=$(cd -- "$SCRIPTS_DIR/.." && pwd)
SITE_DIR=$(cd -- "$DEPLOY_DIR/.." && pwd)
unset __qc_lib_path
readonly SCRIPTS_DIR DEPLOY_DIR SITE_DIR

load_env() {
  local env_file="${1:-$DEPLOY_DIR/.env}"
  if [[ -f "$env_file" ]]; then
    set -a
    # shellcheck disable=SC1090
    source "$env_file"
    set +a
  fi

  : "${DOMAIN:=:80}"
  : "${ACME_EMAIL:=}"
  : "${CONTENT_REPO:=}"
  : "${CONTENT_BRANCH:=main}"
  : "${DEPLOY_ROOT:=/opt/quartz-canvas}"
  : "${CONTENT_DIR:=$DEPLOY_ROOT/content}"

  export DOMAIN ACME_EMAIL CONTENT_REPO CONTENT_BRANCH DEPLOY_ROOT CONTENT_DIR
}

require_env() {
  local name
  for name in "$@"; do
    if [[ -z "${!name:-}" ]]; then
      die "Missing required env var: $name (set in $DEPLOY_DIR/.env)"
    fi
  done
}

# ─── command guards ─────────────────────────────────────────────────────────

need_cmd() {
  command -v "$1" >/dev/null 2>&1 || die "Required command not found: $1"
}

run() {
  # Run a command, hide stdout, surface stderr only on failure. Use for
  # noisy/long commands where we already announce them with step/info.
  local out
  if ! out=$("$@" 2>&1); then
    printf '%s\n' "$out" >&2
    return 1
  fi
}

# ─── traps ──────────────────────────────────────────────────────────────────

__qc_on_err() {
  local code=$?
  err "Aborted at line ${BASH_LINENO[0]} (exit $code)"
  exit "$code"
}
trap __qc_on_err ERR
