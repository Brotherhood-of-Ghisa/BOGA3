#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$root"
source scripts/runtime-guard.sh
usage() {
  echo 'Usage: ./boga metro local --backend dev|atlas
       ./boga metro deploy --backend dev|atlas [--ref <branch-or-commit>]
       ./boga metro status | rollback'
  exit "${1:-2}"
}
command_name="${1:-help}"
shift || true
backend= ref=
case "$command_name" in
  -h|--help|help) usage 0 ;;
  status|rollback) [[ $# = 0 ]] || usage ;;
  local|deploy)
    while (( $# )); do
      [[ $# -ge 2 && -n "$2" ]] || usage
      case "$1" in
        --backend) [[ -z "$backend" ]] || usage; backend="$2" ;;
        --ref) [[ "$command_name" = deploy && -z "$ref" ]] || usage; ref="$2" ;;
        *) usage ;;
      esac
      shift 2
    done
    [[ "$backend" = atlas || "$backend" = dev ]] || usage ;;
  *) usage ;;
esac

remote=(/usr/bin/ssh -o BatchMode=yes atlas-root)
if [[ "$command_name" = status || "$command_name" = rollback ]]; then
  exec "${remote[@]}" bash -s -- "$command_name" <scripts/dev/metro-atlas.sh
fi
boga_require_slot_lease "$root"
if [[ "$command_name" = local ]]; then
  boga_runtime_guard_script "$root" "$0" local --backend "$backend"
  port="$(boga_port_for_slot expo "$(boga_read_slot_file "$root")")"
  for candidate in "$port" 48971; do
    if lsof -nP -iTCP:"$candidate" -sTCP:LISTEN >/dev/null; then
      echo "Port $candidate is in use. Stop the previous Metro session." >&2; exit 1
    fi
  done
else
  if [[ -z "$ref" ]]; then
    git fetch origin main
    ref=origin/main
  fi
  sha="$(git rev-parse --verify --end-of-options "$ref^{commit}")"
  git cat-file -e "$sha:apps/mobile/scripts/preview-metro.Dockerfile" || {
    echo 'That revision predates Preview Metro support.' >&2; exit 1
  }
fi

# Existing mappings belong to their operators. Never repoint an unrelated
# service, especially a public Funnel, to a developer process.
serve_mac() {
  local https="$1" target="http://127.0.0.1:$2"
  tailscale serve status --json | node scripts/dev/metro-route.cjs "$BOGA_METRO_HOST" "$https" "$target"
  tailscale serve --bg --https="$https" "$target"
}
if [[ "$command_name" = local || "$backend" = dev ]]; then
  state="$(tailscale status --json)" || { echo 'Start Tailscale on the Mac first.' >&2; exit 1; }
  BOGA_METRO_HOST="$(jq -er '.Self.DNSName | rtrimstr(".") | select(length>0)' <<<"$state")"
  BOGA_METRO_OWNER="$(jq -er '.User[.Self.UserID|tostring].LoginName | select(length>0)' <<<"$state")"
  export BOGA_METRO_HOST BOGA_METRO_OWNER
fi
if [[ "$backend" = dev ]]; then
  main="$(boga_main_worktree_path "$root")"
  "$main/boga" db dev
  serve_mac 9444 "$(boga_port_for_slot api 100)"
fi
if [[ "$command_name" = local ]]; then
  revision="$(git rev-parse HEAD)"
  if [[ -n "$(git status --porcelain -- apps/mobile)" ]]; then revision="$revision-dirty"; fi
  cd apps/mobile
  [[ -x node_modules/.bin/expo ]] || npm ci
  cd "$root"
  serve_mac 9445 48971
  cd apps/mobile
  export BOGA_METRO_LOCATION=mac BOGA_METRO_REVISION="$revision" BOGA_METRO_BACKEND="$backend" BOGA_METRO_PORT="$port"
  exec node scripts/preview-server.cjs
fi

# Only committed mobile inputs. No Git credentials, .env files, or NAS mounts.
git archive "$sha:apps/mobile" .npmrc package.json package-lock.json app.config.ts tsconfig.json \
  app components src assets modules plugins drizzle metro.config.js preview-metro.cjs atlas-preview.cjs \
  atlas-upgrade.cjs scripts/preview-metro.Dockerfile scripts/preview-server.cjs |
  "${remote[@]}" docker build -t "boga-preview-metro:$sha" -f scripts/preview-metro.Dockerfile -
exec "${remote[@]}" bash -s -- deploy "$sha" "$backend" <scripts/dev/metro-atlas.sh
