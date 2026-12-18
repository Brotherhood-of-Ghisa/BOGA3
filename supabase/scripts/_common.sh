#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SUPABASE_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
REPO_ROOT="$(cd "${SUPABASE_DIR}/.." && pwd)"

# shellcheck disable=SC1091
source "${REPO_ROOT}/scripts/worktree-lib.sh"

# Fail hard without this worktree's slot lease (docs/specs/12): nothing here
# sets one up or repairs config on the fly — `./boga worktree start` does.
boga_require_slot_lease "${REPO_ROOT}" || exit 1

require_worktree_runtime_config() {
  local template_file="${SUPABASE_DIR}/config.toml.template"
  local config_file="${SUPABASE_DIR}/config.toml"

  if [[ ! -f "${config_file}" ]]; then
    echo "[supabase] ${config_file} is missing; run ./boga worktree start" >&2
    exit 1
  fi
  if [[ -f "${template_file}" && "${template_file}" -nt "${config_file}" ]]; then
    echo "[supabase] ${config_file} is older than its template; run ./boga worktree start" >&2
    exit 1
  fi
}

require_worktree_runtime_config

WORKTREE_SLOT="$(boga_read_slot_file "${REPO_ROOT}")"
export WORKTREE_SLOT

# Resolve before sourcing the override file below: it may also assign
# SUPABASE_CLI_VERSION, and an explicit caller env value must still win.
resolved_supabase_cli_version="$(boga_supabase_cli_version "${REPO_ROOT}")"

if [[ -f "${SUPABASE_DIR}/.env.local" ]]; then
  # Script-only overrides (CLI version, optional local toggles).
  # shellcheck disable=SC1091
  source "${SUPABASE_DIR}/.env.local"
elif declare -F boga_config_root >/dev/null 2>&1 && [[ -f "$(boga_config_root)/supabase/cli.env" ]]; then
  # shellcheck disable=SC1091
  source "$(boga_config_root)/supabase/cli.env"
fi

SUPABASE_CLI_VERSION="${resolved_supabase_cli_version}"
FUNCTIONS_LOG_FILE="${SUPABASE_DIR}/.temp/health-functions-serve.log"
FUNCTION_ENV_FILE="${SUPABASE_DIR}/functions/.env.local"

ensure_tmp_dir() {
  mkdir -p "${SUPABASE_DIR}/.temp"
}

# When BOGA_SUPABASE_WORKDIR is set, every `supabase` call targets that project
# directory instead of this worktree's default (slot-0) stack. This is how the
# dedicated dev stack (project_id BOGA-dev, see supabase/scripts/dev-stack-lib.sh)
# reuses all of these helpers — load_supabase_status_env, the up/down/reset
# scripts, auth provisioning — against a second, isolated Supabase without a
# parallel copy of this machinery. Unset (the default), everything targets the
# gate stack exactly as before.
require_supported_supabase_cli() {
  boga_version_at_least "${SUPABASE_CLI_VERSION}" "${BOGA_SUPABASE_CLI_MIN_VERSION}" && return 0
  cat >&2 <<EOF
[supabase] Supabase CLI ${SUPABASE_CLI_VERSION} is below the supported minimum ${BOGA_SUPABASE_CLI_MIN_VERSION}.
[supabase] Older CLIs fetch deno.land on every edge-runtime start, so 'supabase start' fails with "Error status 502" when deno.land is unreachable.
[supabase] Remove or raise SUPABASE_CLI_VERSION in $(boga_config_root)/supabase/cli.env (repo default: ${BOGA_SUPABASE_CLI_DEFAULT_VERSION}); ./boga doctor checks this.
EOF
  return 1
}

run_supabase() {
  require_supported_supabase_cli || return 1
  (
    cd "${REPO_ROOT}"
    if [[ -n "${BOGA_SUPABASE_WORKDIR:-}" ]]; then
      npx -y "supabase@${SUPABASE_CLI_VERSION}" --workdir "${BOGA_SUPABASE_WORKDIR}" "$@"
    else
      npx -y "supabase@${SUPABASE_CLI_VERSION}" "$@"
    fi
  )
}

# Read the active Supabase project_id from config.toml. Honors
# BOGA_SUPABASE_WORKDIR so the dev stack resolves to BOGA-dev, not the slot-0 id.
# Echoes the id (empty string if config.toml is absent or has no project_id).
worktree_project_id() {
  local config_file="${SUPABASE_DIR}/config.toml"
  [[ -n "${BOGA_SUPABASE_WORKDIR:-}" ]] && config_file="${BOGA_SUPABASE_WORKDIR}/supabase/config.toml"
  [[ -f "${config_file}" ]] || return 0
  awk -F'"' '/^project_id[[:space:]]*=/ {print $2; exit}' "${config_file}" || true
}

# Read a [section] port from this worktree's config.toml (e.g. `db`, `api`).
# Echoes the port, or an empty string when config.toml or the key is absent.
worktree_config_port() {
  local section="$1"
  local config_file="${SUPABASE_DIR}/config.toml"
  [[ -n "${BOGA_SUPABASE_WORKDIR:-}" ]] && config_file="${BOGA_SUPABASE_WORKDIR}/supabase/config.toml"
  [[ -f "${config_file}" ]] || return 0
  awk -v section="[${section}]" '
    $0 == section { in_section = 1; next }
    /^\[/ { in_section = 0 }
    in_section && $1 == "port" {
      value = $0
      sub(/^[^=]+=[[:space:]]*/, "", value)
      gsub(/[" ]/, "", value)
      print value
      exit
    }
  ' "${config_file}" || true
}

# Container resolution lives in _containers.sh so it can be unit-tested without
# a slot lease (the meta-tests lane is infra-free and runs in CI).
# shellcheck disable=SC1091
source "${SCRIPT_DIR}/_containers.sh"

# Resolve the Postgres container for THIS worktree's Supabase stack.
#
# This host runs multiple worktree Supabase stacks at once, so a name match
# MUST be scoped to this worktree's project_id. An unscoped
# `grep '^supabase_db_' | head -n1` can select a FOREIGN worktree's database,
# producing fixture-owner UUID mismatches and spurious FK errors. We therefore
# resolve strictly through `resolve_worktree_container` — this worktree's
# project_id, or the one truncation Docker itself applies to it — and ERROR (no
# fallback) if no such container is running.
#
# On success: echoes the container name and returns 0.
# On failure: prints a clear diagnostic to stderr and returns 1.
resolve_db_container() {
  if ! command -v docker >/dev/null 2>&1; then
    echo "[resolve_db_container] docker is not available on PATH." >&2
    return 1
  fi

  local project_id
  project_id="$(worktree_project_id)"
  if [[ -z "${project_id}" ]]; then
    echo "[resolve_db_container] could not read project_id from ${SUPABASE_DIR}/config.toml;" \
         "run ./boga worktree start to generate this worktree's config." >&2
    return 1
  fi

  local container rc=0
  container="$(resolve_worktree_container db "${project_id}" "$(worktree_config_port db)")" || rc=$?

  # Refused (2): a container matched by name but is not this slot's. It already
  # said so, and telling the operator to "start the stack" would be wrong —
  # a stack IS up, it just isn't theirs. The fix is a shorter worktree name.
  if (( rc == 2 )); then
    return 1
  fi

  if (( rc != 0 )); then
    echo "[resolve_db_container] no running container named 'supabase_db_${project_id}'" \
         "for this worktree (project_id='${project_id}')." >&2
    echo "[resolve_db_container] running supabase db containers:" >&2
    docker ps --format '{{.Names}}' 2>/dev/null | grep '^supabase_db_' >&2 || echo "[resolve_db_container]   (none)" >&2
    echo "[resolve_db_container] this worktree's local Supabase stack is not up." \
         "Start it with ./supabase/scripts/ensure-local-runtime-baseline.sh" \
         "(or local-runtime-up.sh). NOT falling back to a foreign stack." >&2
    return 1
  fi

  printf '%s\n' "${container}"
  return 0
}

load_supabase_status_env() {
  local line key value
  local output
  # run-suite.sh loads the env once for all of its bodies (a `supabase status`
  # costs ~1 s); a stack's URLs and keys do not change while it is up.
  if [[ -n "${API_URL:-}" && "${BOGA_STATUS_ENV_LOADED_FOR:-}" == "${BOGA_SUPABASE_WORKDIR:-${REPO_ROOT}}" ]]; then
    return 0
  fi
  output="$(run_supabase status -o env)"

  while IFS= read -r line; do
    [[ -z "${line}" ]] && continue
    [[ "${line}" == *=* ]] || continue
    key="${line%%=*}"
    value="${line#*=}"
    [[ "${key}" =~ ^[A-Z0-9_]+$ ]] || continue
    if [[ "${value}" == \"*\" && "${value}" == *\" ]]; then
      value="${value#\"}"
      value="${value%\"}"
    fi
    export "${key}=${value}"
  done <<< "${output}"
}

health_url() {
  if [[ -z "${API_URL:-}" ]]; then
    load_supabase_status_env
  fi
  printf '%s/functions/v1/health' "${API_URL}"
}

curl_health() {
  local url
  url="$(health_url)"

  curl --silent --show-error --fail \
    -H "apikey: ${ANON_KEY}" \
    -H "Authorization: Bearer ${ANON_KEY}" \
    "$@" \
    "${url}"
}

# A reset drops app_public. PostgREST can still be backing off a failed
# schema reload after Kong and the independent Edge health route are ready.
wait_for_rest_after_reset() {
  local deadline=$((SECONDS + 45)) status
  while (( SECONDS < deadline )); do
    status="$(curl --silent --show-error --max-time 2 --output /dev/null --write-out '%{http_code}' \
      -H "apikey: ${ANON_KEY}" -H "Authorization: Bearer ${ANON_KEY}" \
      "${API_URL}/rest/v1/dev_fixture_principals?select=fixture_key&limit=1")" || return 1
    case "${status}" in
      200) return 0 ;;
      503) ;;
      *) echo "[supabase] REST readiness probe returned HTTP ${status} after reset" >&2; return 1 ;;
    esac
    sleep 1
  done
  echo "[supabase] timed out waiting for PostgREST after reset (HTTP 503)" >&2
  return 1
}

# Supabase CLI 2.76 may recreate the Edge Runtime container during db reset
# without refreshing Kong's cached upstream IP. The functions are healthy inside
# Docker, but the public /functions/v1 route then returns 502 forever. Restart
# only this worktree's proxy and wait for the real public health route. Kong's
# stop signal (SIGQUIT) is a graceful quit that waits out Docker's 10s stop
# timeout; Kong keeps no state (declarative config), so stop it after 1s.
refresh_edge_proxy_after_reset() {
  local project_id kong_container started_at now
  project_id="$(worktree_project_id)"
  if [[ -z "${project_id}" ]] ||
    ! kong_container="$(resolve_worktree_container kong "${project_id}" "$(worktree_config_port api)")"; then
    echo "[supabase] could not resolve this worktree's Kong container after reset" >&2
    echo "[supabase]   project_id: ${project_id:-<empty>}" >&2
    echo "[supabase]   running kong containers:" >&2
    docker ps --format '{{.Names}}' | grep '^supabase_kong_' >&2 || echo "[supabase]   (none)" >&2
    return 1
  fi
  echo "[supabase] refreshing Edge Function proxy routing after reset"
  docker restart -t 1 "${kong_container}" >/dev/null
  load_supabase_status_env
  started_at="$(date +%s)"
  until curl_health --max-time 2 >/dev/null 2>&1; do
    now="$(date +%s)"
    if (( now - started_at >= 45 )); then
      echo "[supabase] timed out waiting for the public health function after reset" >&2
      return 1
    fi
    sleep 1
  done
  wait_for_rest_after_reset
}

# Stop this worktree's edge function server: the whole npx process tree plus
# any orphans an earlier run left (boga_functions_serve_stop, worktree-lib.sh).
stop_functions_serve_if_running() {
  boga_functions_serve_stop "${REPO_ROOT}" "[supabase]"
}
