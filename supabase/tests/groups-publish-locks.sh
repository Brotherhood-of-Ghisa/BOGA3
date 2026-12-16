#!/usr/bin/env bash

# groups-publish-locks.sh — the comparison publisher's lock on the group row
# (a body of the groups-leaderboards lane).
#
# Contract: docs/specs/tech/groups-contract.md ("RPC conventions", "Coherent
# publication"). Proves, with sessions held open against the real local stack,
# each scenario under the definitions before the change (installed verbatim
# in pg_temp from the migrations that hold them) and under today's:
#
#   - deadlock: an evaluator completion holds one comparison's queue row
#     (`group_eval_apply`, as `group_eval_complete` runs it per target) while a
#     publisher of that comparison waits for the row; the completion then
#     queues a second comparison, whose foreign-key check takes KEY SHARE on
#     the group row. The old publisher held that row FOR UPDATE: deadlock. The
#     publisher holds it FOR NO KEY UPDATE: the completion goes on, commits,
#     and the publisher finishes after it;
#   - readers: a screen read holding its member check does not block a
#     publisher (the old FOR SHARE check, or the old FOR UPDATE publisher, did),
#     and no live definition but the listed writers takes a share lock on it;
#   - CoW: lifecycle advance skips a group row held by either publisher or
#     a manager. After the manager releases it, start waits for queued scoring.
#   - stream: a reader that builds a page in one statement and decorates it
#     in a later one sees a publication committed in between (readers no longer
#     hold it off). A record card's event, record and group records must still
#     agree: the old decoration listed a newly led board in the group records
#     that the card's event did not hold, which the client rejects. The
#     stream now builds its page and every card in one statement, so no
#     publication falls between them: checked by its definition, and by its
#     cards agreeing when read after the publication.
#
# Direct-drain mode: the kick URL is unset and the sweep paused for the run.
# Hermetic: per-run users, deleted on exit with everything they own.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SUPABASE_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
# shellcheck disable=SC1091
source "${SUPABASE_DIR}/scripts/_common.sh"

LANE_LABEL="groups-publish-locks"
FIXTURE_EMAIL_PREFIX="groups-locks"
# shellcheck disable=SC1091
source "${SUPABASE_DIR}/tests/lib/groups-fixtures.sh"

for cmd in curl docker jq node; do
  command -v "${cmd}" >/dev/null 2>&1 || fail "${cmd} is required"
done

load_supabase_status_env
[[ -n "${API_URL:-}" && -n "${ANON_KEY:-}" && -n "${JWT_SECRET:-}" ]] ||
  fail "local Supabase status env is incomplete (API_URL/ANON_KEY/JWT_SECRET)"
DB_CONTAINER="$(resolve_db_container)" || exit 1
# Held sessions keep group and queue rows locked; a statement here that waits
# on one fails after 10 s instead of hanging the lane.
PSQL_SESSION_OPTIONS='-c lock_timeout=10s'
psql_session_start

RUN_TAG="$(date +%s)-$$-${RANDOM}"
PASSWORD="GroupsLocks!${RUN_TAG}"
UUID_RE='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
MIGRATIONS_DIR="${SUPABASE_DIR}/migrations"

RUN_USER_IDS=()
ORIGINAL_KICK_URL="$(run_psql "select coalesce(app_public.group_eval_config('group_eval_url'), '');")"
ORIGINAL_SWEEP_ACTIVE="$(run_psql "select active from cron.job where jobname = 'group-eval-sweep';")"

set_kick_url() { run_psql "select app_public.group_eval_set_url('$1');" >/dev/null; }
set_sweep_active() {
  run_psql "select cron.alter_job(jobid, active := $1) from cron.job where jobname = 'group-eval-sweep';" >/dev/null
}

# --- held sessions ---------------------------------------------------------------
#
# Three background psql sessions, each on its own pair of FIFOs and file
# descriptors (Bash 3.2 has no {fd} allocation): `bg_send` writes a batch and
# returns at once; `bg_read` returns its output once the batch has run. A
# batch's ERROR lines are part of its output, so a scenario can assert on them.
BG_NAMES="E P R"
bg_fds() { case "$1" in E) echo "3 4" ;; P) echo "5 6" ;; R) echo "13 14" ;; *) return 1 ;; esac; }
bg_var() { printf 'BG_%s_%s' "$1" "$2"; }

bg_start() {
  local name="$1" dir in out pid_var
  read -r in out <<<"$(bg_fds "${name}")"
  dir="$(mktemp -d)"
  mkfifo "${dir}/in" "${dir}/out"
  # A held session's own wait ends at 20 s (a scenario's `set local` shortens
  # it), before bg_read gives up at 30 s.
  docker exec -i -e PGOPTIONS='-c client_min_messages=warning -c lock_timeout=20s' "${DB_CONTAINER}" \
    sh -c 'exec psql -X -U postgres -d postgres -Atq 2>&1' <"${dir}/in" >"${dir}/out" &
  printf -v "$(bg_var "${name}" PID)" '%s' "$!"
  printf -v "$(bg_var "${name}" DIR)" '%s' "${dir}"
  eval "exec ${in}>\"${dir}/in\" ${out}<\"${dir}/out\""
  bg_send "${name}" "select pg_backend_pid();"
  pid_var="$(bg_var "${name}" BACKEND)"
  printf -v "${pid_var}" '%s' "$(bg_read "${name}")"
  [[ "${!pid_var}" =~ ^[0-9]+$ ]] || fail "held session ${name} did not start"
}

bg_send() {
  local in out
  read -r in out <<<"$(bg_fds "$1")"
  printf '%s\n;\n\\echo __bg_done__\n' "$2" >&"${in}"
}

# bg_read <name>: the batch's output lines, joined by spaces.
bg_read() {
  local in out line text=""
  read -r in out <<<"$(bg_fds "$1")"
  while IFS= read -r -t 30 line <&"${out}"; do
    if [[ "${line}" == "__bg_done__" ]]; then printf '%s' "${text% }"; return 0; fi
    text+="${line} "
  done
  fail "held session $1 did not answer within 30 s (so far: ${text})"
}

bg_stop() {
  local name="$1" in out pid_var dir_var backend_var
  pid_var="$(bg_var "${name}" PID)"; dir_var="$(bg_var "${name}" DIR)"; backend_var="$(bg_var "${name}" BACKEND)"
  [[ -n "${!pid_var:-}" ]] || return 0
  read -r in out <<<"$(bg_fds "${name}")"
  printf 'rollback;\n\\q\n' >&"${in}" 2>/dev/null || true
  eval "exec ${in}>&- ${out}<&-"
  # A session still waiting on a lock never reads its \q (a failed scenario
  # stops it mid-wait): end its backend, so the wait below returns.
  [[ ! "${!backend_var:-}" =~ ^[0-9]+$ ]] || run_psql_once "select pg_terminate_backend(pid) from pg_stat_activity
    where pid = ${!backend_var} and wait_event_type = 'Lock';" >/dev/null 2>&1 || true
  wait "${!pid_var}" 2>/dev/null || true
  rm -rf "${!dir_var}"
  printf -v "${pid_var}" '%s' ""
}

bg_stop_all() { local name; for name in ${BG_NAMES}; do bg_stop "${name}"; done; }

# wait_for_lock <name> <what>: until the session's backend waits on a lock.
wait_for_lock() {
  local pid_var deadline=$((SECONDS + 10))
  pid_var="$(bg_var "$1" BACKEND)"
  until [[ "$(run_psql "select exists(select 1 from pg_stat_activity where pid = ${!pid_var}
      and state = 'active' and wait_event_type = 'Lock');")" == t ]]; do
    [[ ${SECONDS} -lt ${deadline} ]] || fail "$2: session $1 never waited on a lock"
  done
}

# --- the definitions before the change ---------------------------------------------

# legacy_definition <file> <fn> <alias>: the file's last definition of
# app_public.<fn>, verbatim, renamed to pg_temp.<alias> (its body ends at the
# first `$$;` line after the header).
legacy_definition() {
  awk -v fn="$2" '
    tolower($0) ~ ("^create (or replace )?function app_public\\." fn "\\(") { buf = ""; take = 1 }
    take { buf = buf $0 "\n" }
    take && $0 ~ /\$\$;[[:space:]]*$/ { last = buf; take = 0 }
    END { printf "%s", last }
  ' "$1" | sed -E "1s/^create (or replace )?function app_public\\.$2\\(/create function pg_temp.$3(/I"
}
OLD_PUBLISH_SQL="$(legacy_definition "${MIGRATIONS_DIR}/../../apps/mobile/scripts/perf/groups/parity-definitions/20261023091259_group_metric_graph_referenced_sets.sql" group_metric_eval_publish group_metric_eval_publish__legacy)"
OLD_READER_SQL="$(legacy_definition "${MIGRATIONS_DIR}/20261004233855_group_competition_publication.sql" group_competition_require_member group_competition_require_member__legacy)"
OLD_STREAM_SQL="$(legacy_definition "${MIGRATIONS_DIR}/20261111160000_group_stream_group_record_metrics.sql" group_competition_stream_v4 group_competition_stream_v4__legacy)"
[[ "${OLD_PUBLISH_SQL}" == *"for update;"* && "${OLD_PUBLISH_SQL}" == "create function pg_temp."* ]] ||
  fail "the old publisher's definition was not found"
[[ "${OLD_READER_SQL}" == *"for share;"* && "${OLD_READER_SQL}" == "create function pg_temp."* ]] ||
  fail "the old reader check's definition was not found"
[[ "${OLD_STREAM_SQL}" == "create function pg_temp."* && "${OLD_STREAM_SQL}" == *"group_record_metrics"* ]] ||
  fail "the old stream decoration's definition was not found"

cleanup() {
  bg_stop_all
  set_kick_url "${ORIGINAL_KICK_URL}"
  if [[ "${ORIGINAL_SWEEP_ACTIVE}" == "t" ]]; then set_sweep_active true; else set_sweep_active false; fi
  [[ ${#RUN_USER_IDS[@]} -gt 0 ]] || return 0
  local ids
  ids="$(printf "'%s'::uuid," "${RUN_USER_IDS[@]}")"
  ids="${ids%,}"
  run_psql "
    begin;
      delete from public.app_logs where event like 'group.%' and user_id in (${ids});
      delete from app_public.group_eval_queue where member_user_id in (${ids});
      delete from app_public.groups
       where created_by in (${ids})
          or id in (select group_id from app_public.group_memberships where user_id in (${ids}));
      delete from auth.users where id in (${ids});
    commit;
  " >/dev/null
}

COMPLETED=0
cleanup_on_exit() {
  local status=$?
  trap - EXIT
  if [[ ${status} -eq 0 && ${COMPLETED} -ne 1 ]]; then
    echo "[${LANE_LABEL}] FAIL: the run stopped before completing" >&2
    status=1
  fi
  if ! cleanup; then
    echo "[${LANE_LABEL}] FAIL: cleanup of run ${RUN_TAG} failed" >&2
    [[ ${status} -ne 0 ]] || status=1
  fi
  psql_session_stop
  exit "${status}"
}
trap cleanup_on_exit EXIT

# =============================================================================
echo "[${LANE_LABEL}] run ${RUN_TAG}: setup"
# =============================================================================

provision OWNER owner
set_username "${OWNER_UID}" "locks_owner_${RUN_TAG//-/_}"
set_kick_url ""
set_sweep_active false

rpc "${OWNER_TOKEN}" group_create "$(jq -nc --arg n "Locks ${RUN_TAG}" '{p_name: $n, p_description: null}')"
expect_ok "group_create"
GID="$(jq -er '.group_id' <<<"${BODY}")"
for name in A B; do
  rpc "${OWNER_TOKEN}" group_competition_exercise_create \
    "$(jq -nc --arg g "${GID}" --arg n "Lift ${name}" '{p_group_id: $g, p_name: $n, p_load_input_mode: "total_load", p_source_exercise_id: null}')"
  expect_ok "group_competition_exercise_create ${name}"
  printf -v "GX_${name}" '%s' "$(jq -er '.exercise.group_exercise_id' <<<"${BODY}")"
done
# A due CoW on Lift A tests whether advancing it waits on group-row owners.
run_psql "update app_public.groups set cow_time_zone = 'UTC' where id = '${GID}';" >/dev/null
COW_ID="$(run_psql "insert into app_public.group_cows(id, group_id, group_exercise_id, week_start, time_zone, starts_at, ends_at,
    metrics, create_key, created_by, available_at, definition_xid)
  select gen_random_uuid(), '${GID}', '${GX_A}', w.week, 'UTC', now()-interval '1 day', now()+interval '1 day', array['e1rm'],
    'locks-${RUN_TAG}', '${OWNER_UID}', now(), 0
  from (select app_public.group_cow_week('UTC', now()) + 7 as week) w0,
    lateral (select w0.week, app_public.group_cow_bounds('UTC', w0.week) as bounds) w
  returning id;")"
[[ "${COW_ID}" =~ ${UUID_RE} ]] || fail "CoW fixture not created"

# reset_queue: Lift A's comparison queued and committed, Lift B's not queued;
# JOB_A and GEN_A name the job a publisher works on.
reset_queue() {
  run_psql "delete from app_public.group_metric_eval_queue where group_id = '${GID}';
    select app_public.group_metric_eval_enqueue('${GID}', '${GX_A}', 'set');" >/dev/null
  JOB_A="$(run_psql "select id from app_public.group_metric_eval_queue where group_exercise_id = '${GX_A}';")"
  GEN_A="$(run_psql "select generation from app_public.group_metric_eval_queue where group_exercise_id = '${GX_A}';")"
  [[ "${JOB_A}" =~ ^[0-9]+$ ]] || fail "comparison job not queued"
}

# publish_sql <old|new>: one publisher call for JOB_A. The claim never matches,
# so it takes its locks, finds the job not its own and writes nothing.
publish_sql() {
  local fn=app_public.group_metric_eval_publish
  [[ "$1" == new ]] || fn=pg_temp.group_metric_eval_publish__legacy
  printf "select %s(%s, %s, gen_random_uuid(), '{}'::jsonb);" "${fn}" "${JOB_A}" "${GEN_A}"
}
apply_sql() { printf "select app_public.group_eval_apply('%s', '%s', '%s', array['set']);" "${GID}" "${OWNER_UID}" "$1"; }
cow_advance_sql() { printf 'select app_public.group_cow_advance();'; }

# =============================================================================
echo "[${LANE_LABEL}] deadlock: an evaluator completion against a publisher"
# =============================================================================

deadlock_case() {
  local mode="$1" p_out e_out
  reset_queue
  bg_start E; bg_start P
  [[ "${mode}" == new ]] || { bg_send P "${OLD_PUBLISH_SQL}"; bg_read P >/dev/null; }
  # The completion re-applies Lift A first: it now holds A's queue row.
  bg_send E "begin; $(apply_sql "${GX_A}")"; bg_read E >/dev/null
  # The publisher takes the group row, then waits for A's queue row.
  bg_send P "begin; $(publish_sql "${mode}")"
  wait_for_lock P "${mode} publisher behind the completion"
  # The completion queues Lift B: its insert's FK check locks the group row KEY SHARE.
  bg_send E "$(apply_sql "${GX_B}")"
  e_out="$(bg_read E)"
  bg_send E "commit;"; bg_read E >/dev/null
  p_out="$(bg_read P)"
  bg_send P "commit;"; bg_read P >/dev/null
  bg_stop E; bg_stop P
  if [[ "${mode}" == old ]]; then
    [[ "${e_out} ${p_out}" == *"deadlock detected"* ]] ||
      fail "old lock order: expected a deadlock (completion: '${e_out}', publisher: '${p_out}')"
  else
    [[ "${e_out} ${p_out}" != *"ERROR"* ]] ||
      fail "new lock order: completion or publisher failed (completion: '${e_out}', publisher: '${p_out}')"
    [[ "$(jq -r '.completed' <<<"${p_out}")" == false ]] ||
      fail "new lock order: the publisher did not finish after the completion ('${p_out}')"
    expect_sql_eq "both comparisons stay queued, A re-queued past the publisher's generation" \
      "select count(*) = 2 and bool_and(group_exercise_id <> '${GX_A}' or generation = ${GEN_A} + 1)
         from app_public.group_metric_eval_queue where group_id = '${GID}';" t
  fi
  pass "deadlock (${mode} definitions): $([[ "${mode}" == old ]] && echo 'reproduced' || echo 'none; both finish')"
}

expect_sql_eq() {
  local actual
  actual="$(run_psql "$2")"
  [[ "${actual}" == "$3" ]] || fail "$1: expected '$3', got '${actual}'"
}

deadlock_case old
deadlock_case new

# =============================================================================
echo "[${LANE_LABEL}] readers: a held member check against a publisher"
# =============================================================================

reader_case() {
  local mode="$1" fn=app_public.group_competition_require_member p_out
  reset_queue
  bg_start R; bg_start P
  if [[ "${mode}" == old ]]; then
    fn=pg_temp.group_competition_require_member__legacy
    bg_send R "${OLD_READER_SQL}"; bg_read R >/dev/null
    bg_send P "${OLD_PUBLISH_SQL}"; bg_read P >/dev/null
  fi
  # A screen read's transaction: its member check, then a slow query.
  bg_send R "begin; select ${fn}('${GID}', '${OWNER_UID}');"
  [[ "$(bg_read R)" == owner ]] || fail "${mode} reader: member check did not pass"
  bg_send P "begin; set local lock_timeout = '2s'; $(publish_sql "${mode}")"
  p_out="$(bg_read P)"
  bg_send P "rollback;"; bg_read P >/dev/null
  bg_stop R; bg_stop P
  if [[ "${mode}" == old ]]; then
    [[ "${p_out}" == *"lock timeout"* ]] || fail "old definitions: the reader did not block the publisher ('${p_out}')"
  else
    [[ "$(jq -r '.completed' <<<"${p_out}" 2>/dev/null)" == false ]] ||
      fail "new definitions: the publisher waited on or failed behind a reader ('${p_out}')"
  fi
  pass "reader (${mode} definitions): $([[ "${mode}" == old ]] && echo 'blocked the publisher' || echo 'does not block the publisher')"
}

reader_case old
reader_case new

# =============================================================================
echo "[${LANE_LABEL}] readers take no row lock; publishers and managers still serialise"
# =============================================================================

# Every read-path member check, called as a screen read's first step. The
# prediction check refuses a group with Predictions off (NOT_FOUND): a refusal
# is an answer, a lock timeout is a wait.
reader_checks_sql() {
  printf "select app_public.group_competition_require_member('%s', '%s');
    select app_public.group_meet_require_reader('%s', '%s');
    do \$\$ begin perform app_public.group_prediction_require_reader('%s', '%s');
      exception when others then if sqlerrm like 'NOT_FOUND%%' then null; else raise; end if; end \$\$;" \
    "${GID}" "${OWNER_UID}" "${GID}" "${OWNER_UID}" "${GID}" "${OWNER_UID}"
}

# The settings read and the agent reads, called as an app user and as the
# owner's AI. With Predictions off the agent reads lock nothing (no group is
# listed), so the callers turn them on first.
agent_reader_checks_sql() {
  printf "do \$\$ begin
      perform set_config('request.jwt.claims', json_build_object('sub','%s','role','authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', '%s', true);
      perform set_config('request.headers', '{\"x-boga-group-contract\":\"4\"}', true); end \$\$;
    select app_public.group_prediction_settings_get('%s');
    select app_public.group_prediction_read_enter('%s', 'locks-ai', '%s');
    select app_public.agent_group_prediction_groups_at(now(), '%s', 'locks-ai');" \
    "${OWNER_UID}" "${OWNER_UID}" "${GID}" "${OWNER_UID}" "${GID}" "${OWNER_UID}"
}

# A publisher in flight holds the group row and waits for a completion's hold
# on its queue row; a read, the old check aside, runs without waiting for it.
reset_queue
bg_start E; bg_start P; bg_start R
bg_send E "begin; $(apply_sql "${GX_A}")"; bg_read E >/dev/null
bg_send P "begin; $(publish_sql new)"
wait_for_lock P "publisher in flight"
bg_send R "begin; set local lock_timeout = '2s'; $(reader_checks_sql) select 'read done';"
r_out="$(bg_read R)"
[[ "${r_out}" == *"read done"* && "${r_out}" != *"ERROR"* ]] || fail "a read waited on or failed behind a publisher in flight ('${r_out}')"
bg_send R "rollback;"; bg_read R >/dev/null
# The same read through the API, while the publisher still holds its locks.
rpc "${OWNER_TOKEN}" group_competition_exercise_list "$(jq -nc --arg g "${GID}" '{p_group_id: $g}')"
expect_ok "an API group read completes while a publisher is in flight"
bg_send E "rollback;"; bg_read E >/dev/null
bg_read P >/dev/null
bg_send P "rollback;"; bg_read P >/dev/null
bg_stop E; bg_stop P; bg_stop R
pass "reads: complete while a publisher is in flight"

# A manager's FOR UPDATE (a rule change takes the same) made the old check, and
# KEY SHARE before it, wait. The member checks take no lock, so they do not.
reset_queue # before the manager's hold: queueing a job takes the group row KEY SHARE
# Predictions on, also before the hold: the settings row's foreign key takes the group row KEY SHARE.
run_psql "insert into app_public.group_prediction_settings(group_id, enabled) values ('${GID}', true)
  on conflict (group_id) do update set enabled = true;" >/dev/null
bg_start E; bg_start R
bg_send E "begin; select app_public.group_require_member('${GID}', '${OWNER_UID}', true);"
[[ "$(bg_read E)" == owner ]] || fail "manager lock not taken"
bg_send R "${OLD_READER_SQL}"; bg_read R >/dev/null
bg_send R "begin; set local lock_timeout = '1s'; select pg_temp.group_competition_require_member__legacy('${GID}', '${OWNER_UID}');"
[[ "$(bg_read R)" == *"lock timeout"* ]] || fail "old check: the manager did not block the reader"
bg_send R "rollback;"; bg_read R >/dev/null
bg_send R "begin; set local lock_timeout = '2s'; $(reader_checks_sql) select 'read done';"
r_out="$(bg_read R)"
[[ "${r_out}" == *"read done"* && "${r_out}" != *"ERROR"* ]] || fail "a read waited on a manager ('${r_out}')"
bg_send R "rollback;"; bg_read R >/dev/null
# The settings and agent reads, with Predictions on so that they have a group to lock.
bg_send R "begin; set local lock_timeout = '2s'; $(agent_reader_checks_sql) select 'read done';"
r_out="$(bg_read R)"
[[ "${r_out}" == *"read done"* && "${r_out}" != *"ERROR"* ]] ||
  fail "a settings or agent read waited on a manager ('${r_out}')"
bg_send R "rollback;"; bg_read R >/dev/null
# A publisher still waits for the manager, which also holds the row FOR UPDATE.
bg_send R "begin; set local lock_timeout = '1s'; $(publish_sql new)"
[[ "$(bg_read R)" == *"lock timeout"* ]] || fail "a publisher did not wait for a manager"
bg_send R "rollback;"; bg_read R >/dev/null
bg_send E "rollback;"; bg_read E >/dev/null
bg_stop E; bg_stop R
run_psql "delete from app_public.group_prediction_settings where group_id = '${GID}';" >/dev/null
pass "reads: do not wait for a manager; a publisher still does"

# Two publishers of one group still serialise on the row.
reset_queue
bg_start P; bg_start R
bg_send P "begin; $(publish_sql new)"; bg_read P >/dev/null
bg_send R "begin; set local lock_timeout = '1s'; $(publish_sql new)"
[[ "$(bg_read R)" == *"lock timeout"* ]] || fail "a second publisher did not wait for the first"
bg_send R "rollback;"; bg_read R >/dev/null
bg_send P "commit;"; bg_read P >/dev/null
bg_send R "begin; set local lock_timeout = '2s'; $(publish_sql new)"
[[ "$(jq -r '.completed' <<<"$(bg_read R)" 2>/dev/null)" == false ]] || fail "a second publisher did not run after the first committed"
bg_send R "rollback;"; bg_read R >/dev/null
bg_stop P; bg_stop R
pass "publishers: two on one group still serialise"

# Every live definition, not only the reads above: only these writers take a
# share lock on the group row, so a read that gains one fails here. The old
# reader check is the plant the pattern must catch.
SHARE_LOCK_PATTERN='\mgroups\M[^;]*\mfor\s+(key\s+)?share\M'
expect_sql_eq "the share-lock pattern catches the old reader check" \
  "select \$plant\$${OLD_READER_SQL}\$plant\$ ~* '${SHARE_LOCK_PATTERN}';" t
expect_sql_eq "only writers take a share lock on the group row" \
  "select string_agg(p.proname, ',' order by p.proname) from pg_proc p
     join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('app_public', 'public') and p.prosrc ~* '${SHARE_LOCK_PATTERN}';" \
  group_prediction_enter,notification_admit_moments_counted,notification_begin_send,notification_workout_enqueue
pass "definitions: no read takes a share lock on the group row"

# =============================================================================
echo "[${LANE_LABEL}] CoW publication against a comparison publisher and a manager"
# =============================================================================

cow_case() {
  local mode="$1" c_out
  reset_queue
  bg_start E; bg_start P; bg_start R
  [[ "${mode}" == new ]] || { bg_send P "${OLD_PUBLISH_SQL}"; bg_read P >/dev/null; }
  # A comparison publisher in flight: it holds the group row while it waits
  # for a completion's hold on its queue row.
  bg_send E "begin; $(apply_sql "${GX_A}")"; bg_read E >/dev/null
  bg_send P "begin; $(publish_sql "${mode}")"
  wait_for_lock P "${mode} publisher in flight"
  bg_send R "begin; set local lock_timeout = '2s'; $(cow_advance_sql)"
  c_out="$(bg_read R)"
  bg_send R "rollback;"; bg_read R >/dev/null
  bg_send E "rollback;"; bg_read E >/dev/null
  bg_read P >/dev/null
  bg_stop E; bg_stop P; bg_stop R
  [[ "$(jq -r '.advanced' <<<"${c_out}" 2>/dev/null)" == false ]] ||
    fail "CoW advance waited on or failed behind the ${mode} comparison publisher ('${c_out}')"
  pass "CoW advance skips the ${mode} comparison publisher's locked row"
}

cow_case old
cow_case new

# A management call locks the group before the CoW.
bg_start E; bg_start R
bg_send E "begin; select app_public.group_require_member('${GID}', '${OWNER_UID}', true);"
[[ "$(bg_read E)" == owner ]] || fail "manager lock not taken"
bg_send R "begin; set local lock_timeout='2s'; $(cow_advance_sql)"
[[ "$(jq -r '.advanced' <<<"$(bg_read R)")" == false ]] || fail "CoW advance did not skip the manager"
bg_send R "rollback;"; bg_read R >/dev/null
bg_send E "rollback;"; bg_read E >/dev/null
bg_stop E; bg_stop R
[[ "$(run_psql "$(cow_advance_sql)" | jq -r '.done')" == deferred ]] || fail "CoW did not reach its pending score check after the manager released the row"
# The comparison job above exercises locking only and has no fixture scores.
run_psql "delete from app_public.group_metric_eval_queue where id=${JOB_A};
  update app_public.group_cows set available_at=clock_timestamp() where id='${COW_ID}';" >/dev/null
[[ "$(run_psql "$(cow_advance_sql)" | jq -r '.done')" == started ]] || fail "CoW did not start after the pending score job cleared"
pass "CoW advance skips a management lock and starts when shared scoring clears"

# =============================================================================
echo "[${LANE_LABEL}] stream: a record card decorated after a publication"
# =============================================================================

EVAL_SECRET="$(run_psql "select app_public.group_eval_config('group_eval_secret');")"
[[ -n "${EVAL_SECRET}" ]] || fail "no group_eval_secret in Vault"
CUAM="$(run_psql "select floor(extract(epoch from clock_timestamp())*1000)::bigint;")"
# Started after the owner joined (the share rule), finished a second later.
STARTED=$((CUAM - 1000))
push "${OWNER_TOKEN}" "a linked set that sets a record" "$(e_def "locks-def-${RUN_TAG}" Lift "${CUAM}")" \
  "$(e_session "locks-s-${RUN_TAG}" "${STARTED}" completed "${CUAM}" 1 null "${CUAM}")" \
  "$(e_se "locks-b-${RUN_TAG}" "locks-s-${RUN_TAG}" "locks-def-${RUN_TAG}" 0 Lift "${CUAM}")" \
  "$(e_set "locks-x-${RUN_TAG}" "locks-b-${RUN_TAG}" 0 100 5 '' "${CUAM}")" \
  "$(e_link "locks-def-${RUN_TAG}" "${GID}" "${GX_A}" "${CUAM}")"
for pass in 1 2; do eval_drain; expect_ok "group-eval drain ${pass}"; check "group-eval drain ${pass}: no failed job" '.failed == 0'; done
expect_sql_eq "the owner's first set holds a record on two Lift A boards" \
  "select count(*) > 0 from app_public.group_events where group_id = '${GID}' and kind = 'record'
     and jsonb_array_length(payload->'boards') > 1;" t

# In one rolled-back transaction: the record holds only its first board
# while stream_v3 builds its page; then a publication (stood in for by an
# update) gives it the other board it leads, and each stream_v4 decorates
# that page. Every card's group records must be record values of its own
# event, and the newly led board must have been seen.
stream_case_sql() {
  printf '%s\n' "begin;
do \$set\$ begin
  perform set_config('request.jwt.claims', json_build_object('sub','${OWNER_UID}','role','authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', '${OWNER_UID}', true);
  perform set_config('request.headers', '{\"x-boga-sync-protocol\":\"8\",\"x-boga-group-contract\":\"4\"}', true);
  execute replace(pg_get_functiondef('app_public.group_competition_stream_v3(uuid,text,integer)'::regprocedure),
    'FUNCTION app_public.group_competition_stream_v3(', 'FUNCTION pg_temp.stream_v3_page(');
  create temp table locks_boards on commit drop as select id, payload->'boards' as boards
    from app_public.group_events where group_id = '${GID}' and kind = 'record';
  update app_public.group_events e set payload = jsonb_set(e.payload, '{boards}', jsonb_build_array(b.boards->0))
    from locks_boards b where b.id = e.id;
end \$set\$;
create or replace function app_public.group_competition_stream_v3(p_group_id uuid default null, p_before text default null,
  p_limit integer default 20) returns jsonb language plpgsql security definer set search_path=app_public,pg_temp as \$f\$
declare page jsonb;
begin
  page := pg_temp.stream_v3_page(p_group_id, p_before, p_limit);
  update app_public.group_events e set payload = jsonb_set(e.payload, '{boards}', b.boards)
    from locks_boards b where b.id = e.id;
  return page;
end \$f\$;
${OLD_STREAM_SQL}
${2:-}
select '$1' as which;
with page as (select $1('${GID}', null, 20) as p),
  cards as (select i from page, jsonb_array_elements(page.p->'items') i where jsonb_typeof(i->'record') = 'object')
select (select count(*) from cards) > 0
  and (select bool_and(not exists(select 1 from jsonb_array_elements_text(c.i->'record'->'group_record_metrics') m
    where not exists(select 1 from jsonb_array_elements(c.i->'event'->'values') v
      where v->>'role' = 'record' and v->>'metric' = m.value))) from cards c)
  and (select bool_or(jsonb_array_length(c.i->'record'->'group_record_metrics') > 1) from cards c) as agrees;
rollback;"
}
old_agrees="$(run_psql "$(stream_case_sql pg_temp.group_competition_stream_v4__legacy)" | tail -1)"
[[ "${old_agrees}" == f ]] || fail "old stream decoration: expected a card whose group records its event does not hold (got '${old_agrees}')"
# The new stream builds its page and every card's event, record and group
# records in one statement (one snapshot), never through stream_v3's page:
# no publication can fall between them. Read after the publication, its
# cards agree and show the newly led board.
expect_sql_eq "stream v4 builds page and decoration in one statement, not through stream_v3" \
  "select position('group_competition_stream_v3(' in pg_get_functiondef('app_public.group_competition_stream_v4(uuid,text,integer)'::regprocedure)) = 0
     and position('group_competition_stream_v3(' in pg_get_functiondef('app_public.group_competition_stream_v3_level(uuid,text,integer,integer)'::regprocedure)) = 0
     and position('group_competition_stream_page_core(' in pg_get_functiondef('app_public.group_competition_stream_v3_level(uuid,text,integer,integer)'::regprocedure)) > 0;" t
new_agrees="$(run_psql "$(stream_case_sql app_public.group_competition_stream_v4 "update app_public.group_events e set payload = jsonb_set(e.payload, '{boards}', b.boards) from locks_boards b where b.id = e.id;")" | tail -1)"
[[ "${new_agrees}" == t ]] || fail "stream decoration: a card's event, record and group records disagree after a publication (got '${new_agrees}')"
pass "stream (old decoration): a newly led board in the group records only; (new, one statement): card agrees"

COMPLETED=1
echo "[${LANE_LABEL}] all publish-lock checks passed"
