#!/usr/bin/env bash
# Local operator launcher. The isolated pilot uses HTTPS to both test backends.
set -euo pipefail
umask 077
root="$(cd "$(dirname "$0")/../.." && pwd)"
source "$root/scripts/worktree-lib.sh"
boga_require_slot_lease "$root"
boga_is_linked_git_worktree "$root" || exit 1
port="$(boga_port_for_slot expo "$(boga_read_slot_file "$root")")"
if [[ "${1:-}" != --check ]] && lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null; then
  echo "The slot already has a packager on port $port. Stop that session before starting recovery." >&2
  exit 1
fi
cd "$root/apps/mobile"
[[ -x node_modules/.bin/expo ]] || npm ci
exec node - "$port" "${1:-}" <<'NODE'
const fs = require('node:fs');
const path = require('node:path');
const file = path.join(require('node:os').homedir(), '.config/boga/atlas-test/recovery.json');
const st = fs.lstatSync(file);
if (!st.isFile() || st.uid !== process.getuid() || (st.mode & 0o077)) throw Error('Private config required');
const {owner, url, atlasKey, drKey} = JSON.parse(fs.readFileSync(file, 'utf8'));
const hosts = require('../../scripts/dev/atlas-hosts.cjs')();
const prefix = 'https://' + hosts.public + ':8443/mobile/';
if (!url.startsWith(prefix) || !/^[a-z0-9_-]{40}$/.test(url.slice(prefix.length)) ||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(owner) || atlasKey === drKey ||
    ![atlasKey,drKey].every(key => /^sb_publishable_[a-z0-9_-]+$/i.test(key))) throw Error('Invalid recovery config');
const [port, mode] = process.argv.slice(2);
if (mode === '--check') { console.log('Preview owner and two distinct publishable keys verified.'); process.exit(0); }
if (mode !== '') throw Error('Only --check is supported');
require('../../scripts/dev/atlas-hosts.cjs').install();
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
  !/^(EXPO_PUBLIC_|EXPO_TUNNEL_|EXPO_PACKAGER_|REACT_NATIVE_PACKAGER_)/.test(k)));
Object.assign(env, {
  APP_ENV: 'dev', APP_NAME: 'BoGa Atlas', IOS_BUNDLE_ID: 'com.phano.boga3.dev',
  EXPO_NO_DOTENV: '1', EXPO_PUBLIC_BOGA_ATLAS: '1', EXPO_PUBLIC_BOGA_RECOVERY: '1',
  EXPO_PUBLIC_SUPABASE_URL: url, EXPO_PUBLIC_SUPABASE_ANON_KEY: atlasKey,
  EXPO_PUBLIC_BOGA_RECOVERY_OWNER: owner, EXPO_PUBLIC_BOGA_RECOVERY_KEY: drKey,
});
const run = require('node:child_process').spawnSync('node_modules/.bin/expo',
  ['start','--offline','--dev-client','--localhost','--port',port,'--clear'], { env, stdio:'inherit' });
process.exit(run.status ?? 1);
NODE
