#!/usr/bin/env bash
# Private iPhone session for the isolated Atlas sandbox. No .env writes, local
# Supabase, production credentials, provisioning or deep links to the live app.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck source=../worktree-lib.sh
source "$root/scripts/worktree-lib.sh"
boga_require_slot_lease "$root"
boga_is_linked_git_worktree "$root" || { echo 'Use a linked worktree for Atlas.' >&2; exit 1; }
port="$(boga_port_for_slot expo "$(boga_read_slot_file "$root")")"
host="$(ipconfig getifaddr en0 || ipconfig getifaddr en1 || true)"
[[ -n "$host" ]] || { echo 'Connect the Mac to the Atlas LAN.' >&2; exit 1; }
if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null; then
  echo "Metro port $port is occupied. Stop this slot’s other session before launching Atlas." >&2
  exit 1
fi
key_file="$HOME/.config/boga/atlas-test/publishable-key"
[[ -f "$key_file" ]] || { echo "Missing Atlas publishable key at $key_file" >&2; exit 1; }
key="$(cat "$key_file")"
[[ "$key" =~ ^sb_publishable_[A-Za-z0-9_-]+$ ]] || { echo 'Expected an Atlas publishable key.' >&2; exit 1; }
origin="$(node "$root/scripts/dev/atlas-hosts.cjs" lan)"
curl --noproxy '*' -fsS --max-time 8 "$origin/_atlas/health" | node -e '
  const body = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
  if (body.ok !== true || body.service !== "BOGA-backend") process.exit(1);'
cd "$root/apps/mobile"
[[ -x node_modules/.bin/expo ]] || npm ci
unset EXPO_TUNNEL_SUBDOMAIN EXPO_PUBLIC_BOGA_RECOVERY EXPO_PUBLIC_BOGA_RECOVERY_KEY EXPO_PUBLIC_BOGA_RECOVERY_OWNER
export APP_ENV=dev APP_NAME="BoGa Atlas" IOS_BUNDLE_ID=com.phano.boga3.dev
export EXPO_NO_DOTENV=1 EXPO_PUBLIC_BOGA_ATLAS=1
export EXPO_PUBLIC_SUPABASE_URL="$origin" EXPO_PUBLIC_SUPABASE_ANON_KEY="$key"
export REACT_NATIVE_PACKAGER_HOSTNAME="$host" EXPO_PACKAGER_PROXY_URL="http://$host:$port"
echo "Atlas test accounts only. Open BoGa Dev / Preview and enter http://$host:$port manually."
exec node_modules/.bin/expo start --dev-client --offline --port "$port" --clear
