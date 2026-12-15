#!/usr/bin/env bash
# Board properties (lane groups-board-properties): a seeded, reproducible
# sequence of set, session, link, share, membership, certification and rules
# operations across four members, inside one rolled-back transaction. At every
# comparison publication the live publisher's board (entries per metric and
# scope, places and ties, Certified scope, events, what the owner reads) must
# equal the full-rebuild path's (group_metric_eval_rebuild over the whole
# source graph) from the same state. Prints its seed; GROUPS_PROPERTIES_SEED
# and GROUPS_PROPERTIES_STEPS replay a run. Then it proves a seed replays and
# that a planted wrong entry, place or event fails at its step.
# Contract: docs/specs/tech/groups-contract.md (Evaluator, full rebuild).
# Execute only through its Boga lane.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SUPABASE_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
REPO_ROOT="$(cd "${SUPABASE_DIR}/.." && pwd)"
# shellcheck disable=SC1091
source "${SUPABASE_DIR}/scripts/_common.sh"

load_supabase_status_env
[[ -n "${DB_URL:-}" ]] || { echo "[groups-board-properties] FAIL: local Supabase status env is incomplete" >&2; exit 1; }
export DB_URL

cd "${REPO_ROOT}/apps/mobile"
exec npx tsx scripts/groups-properties/cli.ts
