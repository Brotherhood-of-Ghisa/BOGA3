#!/usr/bin/env bash

# groups-cutover-compare.sh — the board cutover rebuild-and-compare against THIS
# worktree's local Supabase stack (the hosted run is in
# docs/runbook-hosted-operations.md, "Group board cutover"). Rebuilds every
# group exercise with the full rebuild path inside rolled-back transactions and
# compares the result with the stored boards; exits 1 on any difference.
#
#   ./supabase/scripts/groups-cutover-compare.sh [--group <uuid>] [--exercise <uuid>]
#
# Contract: docs/specs/tech/groups-contract.md (Evaluator, full rebuild).

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
source "${SCRIPT_DIR}/_common.sh"
source "${REPO_ROOT}/scripts/runtime-guard.sh"
boga_runtime_guard_script "$REPO_ROOT" "$0" "$@"

load_supabase_status_env
[[ -n "${DB_URL:-}" ]] || { echo "[groups-cutover] FAIL: local Supabase status env is incomplete" >&2; exit 1; }
export DB_URL

cd "${REPO_ROOT}/apps/mobile"
exec npx tsx scripts/groups-cutover/cli.ts "$@"
