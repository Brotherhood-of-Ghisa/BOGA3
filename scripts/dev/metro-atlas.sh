#!/usr/bin/env bash
# Executed on Atlas via ssh. Keep the existing gateway and database independent.
set -euo pipefail
# This control script stays exclusively behind the existing atlas-root SSH login.
[[ "$EUID" = 0 ]] || { echo "Atlas owner required." >&2; exit 1; }
umask 077
exec 9>/run/lock/boga-preview-metro.lock
flock -n 9 || { echo "Another Metro deployment is active." >&2; exit 1; }
action="$1"
identity="$(tailscale status --json | python3 -c '
import json,sys
state=json.load(sys.stdin)
node=state["Self"]
assert state["BackendState"]=="Running"
print(node["DNSName"].rstrip("."),state["User"][str(node["UserID"])]["LoginName"])')"
read -r host owner <<<"$identity"
[[ -n "$host" && -n "$owner" ]]
# Use the live Serve mapping as the pointer. Never guess after an interrupted deployment.
active_port() {
  tailscale serve status --json | python3 -c '
import sys,json
s=json.load(sys.stdin) or {}
key=sys.argv[1]+":9443"
if s.get("AllowFunnel",{}).get(key): sys.exit("Refusing public Metro")
web=s.get("Web",{}).get(key,{})
if not web and "9443" not in s.get("TCP",{}): print("none")
else:
    h=web.get("Handlers",{})
    port=h.get("/",{}).get("Proxy","").removeprefix("http://127.0.0.1:")
    if list(h)!=["/"] or port not in ("48972","48973"): sys.exit("Port 9443 already in use")
    print(port)' "$host"
}
managed() {
  [[ "$(docker inspect -f '{{index .Config.Labels "boga.preview.metro"}}' "$1")" = managed ]]
}
probe() {
  python3 - "$1" "$owner" "$2" <<'PY'
import sys,time,json,urllib.request as request,urllib.error
port,owner,mode=sys.argv[1:]
def get(path, timeout):
    query=request.Request("http://127.0.0.1:"+port+path,headers={"Tailscale-User-Login":owner})
    return request.urlopen(query,timeout=timeout)
for i in range(45 if mode=="deploy" else 1):
    try:
        with get("/boga-preview",3) as response:
            meta=json.load(response)
        break
    except (OSError,ValueError):
        if i==44 or mode!="deploy": sys.exit("Metro unavailable")
        time.sleep(1)
if mode=="deploy":
    stamp=".".join(meta[k] for k in ("runtime","revision","backend"))
    path="/.expo/.virtual-metro-entry.bundle?platform=ios&dev=true&minify=false&hot=false&transform.engine=hermes&boga="+stamp
    with get(path,180) as response:
        if "javascript" not in response.headers.get_content_type() or len(response.read())<1024:
            sys.exit("Invalid iOS bundle")
print(json.dumps(meta))
PY
}
current="$(active_port)"
echo "https://$host:9443"
if [[ "$current" != none ]]; then
  managed "boga-preview-metro-$current" || exit 1
fi
if [[ "$action" = status ]]; then
  if [[ "$current" = none ]]; then echo 'No active deployment.'; exit 0; fi
  probe "$current" status
  exit
fi
next=48972
if [[ "$current" = 48972 ]]; then next=48973; fi
target="boga-preview-metro-$next"
saved="$target-previous"
restore_previous() {
  [[ "$(active_port)" = "$current" ]] || return 0
  if [[ "$action" = rollback ]]; then
    docker stop "$target" >/dev/null
    return
  fi
  if docker container inspect "$target" >/dev/null 2>&1; then
    managed "$target" && docker rm -f "$target" >/dev/null
  fi
  if docker container inspect "$saved" >/dev/null 2>&1; then
    managed "$saved" && docker rename "$saved" "$target"
  fi
}
if [[ "$action" = rollback ]]; then
  [[ "$current" != none ]] && managed "$target" || { echo 'No previous deployment.' >&2; exit 1; }
  docker start "$target"
  trap restore_previous EXIT
elif [[ "$action" = deploy ]]; then
  [[ "$2" =~ ^[0-9a-f]{40}$ && ( "$3" = dev || "$3" = atlas ) ]]
  if docker container inspect "$saved" >/dev/null 2>&1; then
    echo 'Previous deployment interrupted. Inspect the stopped container before retrying.' >&2
    exit 1
  fi
  if docker container inspect "$target" >/dev/null 2>&1; then
    managed "$target" || exit 1
    docker rename "$target" "$saved"
  fi
  trap restore_previous EXIT
  docker network inspect boga-preview-metro >/dev/null 2>&1 || docker network create boga-preview-metro
  docker run -d --init --name "$target" --label boga.preview.metro=managed \
    --network boga-preview-metro -p "127.0.0.1:$next:8082" --restart unless-stopped \
    --cap-drop ALL --security-opt no-new-privileges --memory 4g --cpus 2 \
    -e BOGA_METRO_HOST="$host" -e BOGA_METRO_OWNER="$owner" \
    -e BOGA_METRO_BACKEND="$3" -e BOGA_METRO_REVISION="$2" "boga-preview-metro:$2"
else
  exit 2
fi
[[ "$(docker port "$target" 8082/tcp)" = "127.0.0.1:$next" ]] || { echo "Metro needs a loopback port." >&2; exit 1; }
probe "$next" deploy
[[ "$(active_port)" = "$current" ]]
# Apply the same Serve configuration to deployments and rollbacks. Older
# images ignore the capability and remain owner-only.
tailscale serve --bg --https=9443 --accept-app-caps="$host/cap/atlas-metro" "http://127.0.0.1:$next"
[[ "$(active_port)" = "$next" ]]
trap - EXIT
if [[ "$current" != none ]]; then docker stop "boga-preview-metro-$current"; fi
if [[ "$action" = deploy ]] && docker container inspect "$saved" >/dev/null 2>&1; then
  managed "$saved" && docker rm "$saved"
fi
