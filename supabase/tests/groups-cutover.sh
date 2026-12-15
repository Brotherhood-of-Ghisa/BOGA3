#!/usr/bin/env bash
# Board cutover compare (lane groups-cutover): the rebuild-and-compare script
# on a seeded history built the way the board property suite builds it (zero
# differences), then with one stored entry, score and event altered in turn
# (it must fail, name the row and leave it as planted), once inside a
# rolled-back transaction and once through the real CLI on committed data.
# Prints its seed; GROUPS_CUTOVER_SEED and GROUPS_CUTOVER_STEPS replay a run.
# Contract: docs/specs/tech/groups-contract.md (Evaluator, full rebuild);
# runbook: docs/runbook-hosted-operations.md, "Group board cutover".
# Execute only through its Boga lane.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SUPABASE_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
REPO_ROOT="$(cd "${SUPABASE_DIR}/.." && pwd)"
# shellcheck disable=SC1091
source "${SUPABASE_DIR}/scripts/_common.sh"

load_supabase_status_env
[[ -n "${DB_URL:-}" ]] || { echo "[groups-cutover] FAIL: local Supabase status env is incomplete" >&2; exit 1; }
export DB_URL

cd "${REPO_ROOT}/apps/mobile"
exec npx tsx scripts/groups-cutover/selftest.ts
