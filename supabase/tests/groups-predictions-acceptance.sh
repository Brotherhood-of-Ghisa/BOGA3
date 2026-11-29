#!/usr/bin/env bash
# groups-predictions-acceptance.sh — group predictions end to end: one week
# played by real connected AIs through the agent API (a body of the
# groups-competitions lane).
#
# Contracts: docs/specs/tech/group-predictions-contract.md and
# group-predictions-agent-contract.md. The rule-by-rule proofs are the other
# groups-predictions*.sh bodies, which call the RPCs with seeded OAuth
# clients. This body proves the same rules hold when every AI is a real OAuth
# grant over HTTP:
#
#   - one user (Alex) connects two OAuth clients and a second user (Blair)
#     one; Alex's two AIs are two bettors that match each other, and a
#     revoked and renewed grant on the same client stays the same bettor;
#   - with the setting off the agent routes and the member readers refuse
#     the group and members cannot turn it on; the owner can;
#   - the three agent reads, and no note in any agent response;
#   - post, cross at the resting price, best price then oldest, a partial
#     fill, no self-match, a counter inside the walk-away price, one counter
#     per offer, withdraw and the 100-point cap, all through the routes;
#   - an AI schedules next week's CoW and a cow_top market settles on it;
#   - the clock moves (the sweep's internal clock) past the board's start:
#     open offers expire and the routes refuse posts; sessions of the week
#     arrive through Sync and the evaluator; past the week's end the sweep
#     settles with no app read; winners take the losers' stakes, a void
#     moves nothing, the board sums to zero;
#   - the agent board and the member readers (board, thread, ranking,
#     history) show the settled week;
#   - the v2 member readers at each week state: open (each next-week market's
#     live offers at their remainder and its bets), in play (each matched
#     market's bets and figure so far at a moved clock; none for cow_top or a
#     retired e1RM revision) and settled (no figure so far); each figure so far
#     at the week's end equals the figure the market settles on; v1 keeps its
#     exact keys at every state.
#
# With PREDICTION_ACCEPTANCE_FIXTURES set to a directory, the run also writes
# the member payloads it read, with stable ids and names, for the app's screen
# acceptance test (apps/mobile/__tests__/fixtures/prediction-acceptance/).
#
# The CoW's final ranking is seeded at the week's end, because the evaluator
# finalizes a CoW only once its real end has passed. Direct-drain mode: the
# kick URL is unset and the sweep paused for the run, both restored on exit.
# Hermetic: per-run users, OAuth clients and groups, deleted on exit.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SUPABASE_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
# shellcheck disable=SC1091
source "${SUPABASE_DIR}/scripts/_common.sh"
LANE_LABEL="groups-predictions-acceptance"
FIXTURE_EMAIL_PREFIX="groups-prediction-accept"
# shellcheck disable=SC1091
source "${SUPABASE_DIR}/tests/lib/groups-fixtures.sh"

for cmd in curl docker jq node openssl; do
  command -v "${cmd}" >/dev/null 2>&1 || fail "${cmd} is required"
done
load_supabase_status_env
[[ -n "${API_URL:-}" && -n "${ANON_KEY:-}" && -n "${JWT_SECRET:-}" ]] ||
  fail "local Supabase status env is incomplete (API_URL/ANON_KEY/JWT_SECRET)"
DB_CONTAINER="$(resolve_db_container)" || exit 1
psql_session_start

RUN_TAG="$(printf '%s' "$(date +%s)-$$-${RANDOM}" | tr -c 'a-z0-9-' '-')"
PASSWORD="GroupsPredictionAccept!${RUN_TAG}"
UUID_RE='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
RUN_USER_IDS=()
RUN_CLIENT_IDS=()
AGENT_API_BASE="${API_URL}/functions/v1/agent-api/v1/agent"
OAUTH_REDIRECT_URI="http://127.0.0.1:43123/callback"
RUN_STARTED="$(run_psql "select clock_timestamp();")"
ORIGINAL_KICK_URL="$(run_psql "select coalesce(app_public.group_eval_config('group_eval_url'), '');")"
ORIGINAL_SWEEP_ACTIVE="$(run_psql "select active from cron.job where jobname = 'group-eval-sweep';")"
EVAL_SECRET="$(run_psql "select app_public.group_eval_config('group_eval_secret');")"
[[ -n "${EVAL_SECRET}" ]] || fail "no group_eval_secret in Vault"
set_kick_url() { run_psql "select app_public.group_eval_set_url('$1');" >/dev/null; }
set_sweep_active() {
  run_psql "select cron.alter_job(jobid, active := $1) from cron.job where jobname = 'group-eval-sweep';" >/dev/null
}

cleanup() {
  set_kick_url "${ORIGINAL_KICK_URL}"
  if [[ "${ORIGINAL_SWEEP_ACTIVE}" == "t" ]]; then set_sweep_active true; else set_sweep_active false; fi
  [[ ${#RUN_USER_IDS[@]} -gt 0 ]] || return 0
  local ids clients="''"
  ids="$(printf "'%s'::uuid," "${RUN_USER_IDS[@]}")"
  ids="${ids%,}"
  if [[ ${#RUN_CLIENT_IDS[@]} -gt 0 ]]; then
    clients="$(printf "'%s'," "${RUN_CLIENT_IDS[@]}")"; clients="${clients%,}"
  fi
  run_psql "begin;
    delete from public.app_logs where event like 'group.%' and user_id in (${ids});
    delete from public.app_logs where event like 'group.prediction_sweep_%' and created_at >= '${RUN_STARTED}';
    delete from public.agent_access_audit where owner_user_id in (${ids});
    delete from public.agent_plan_write_receipts where owner_user_id in (${ids});
    delete from app_public.group_eval_queue where member_user_id in (${ids});
    delete from app_public.groups where created_by in (${ids})
      or id in (select group_id from app_public.group_memberships where user_id in (${ids}));
    delete from app_public.group_prediction_bettors where user_id in (${ids});
    delete from auth.oauth_consents where user_id in (${ids});
    delete from auth.users where id in (${ids});
    delete from auth.oauth_clients where id::text in (${clients});
    commit;" >/dev/null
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
  [[ -z "${DUMP_DIR:-}" ]] || rm -rf "${DUMP_DIR}"
  exit "${status}"
}
trap cleanup_on_exit EXIT

# --- helpers ------------------------------------------------------------------------------

sql_value() { run_psql "$1"; }
now_ms() { run_psql "select floor(extract(epoch from clock_timestamp()) * 1000)::bigint;"; }
expect_sql() {
  local actual
  actual="$(sql_value "$2")"
  [[ "${actual}" == "$3" ]] || fail "$1: expected '$3', got '${actual}'"
}
drain() {
  eval_drain
  expect_ok "group-eval drain: $1"
  check "group-eval drain: $1: no failed job" '.failed == 0'
}
# Session jobs enqueue comparison jobs; a second drain runs the ones queued after the first one's claim.
drain2() { drain "$1"; drain "$1 (follow-up)"; }
week_clock() { printf "(lower(app_public.group_cow_bounds('UTC', '%s')) + interval '%s')" "$1" "$2"; }
# sweep_at <clock-sql>: the hourly prediction sweep at a moved clock; BODY holds its counts.
sweep_at() { BODY="$(sql_value "select app_public.group_prediction_sweep_at($1);")"; }
# at_read <reader body> <clock-sql> [market]: a member reader's body at a moved clock (the RPC reads
# clock_timestamp()); BODY holds its JSON.
at_read() {
  BODY="$(sql_value "select app_public.group_prediction_reader_$1($2, '${GROUP}'$([[ -n "${3:-}" ]] && printf ", '%s'" "$3"));")"
}
# The v1 shapes, key by key (shipped apps reject unknown keys).
V1_BOARD_KEYS='["group_id", "next_week", "this_week", "time_zone"]'
V1_NEXT_MARKET_KEYS='["best_no", "best_yes", "last_price", "market", "matched_bets", "open_offers", "open_stake"]'
V1_THREAD_KEYS='["group_id", "market", "matches", "offers", "week"]'
V2_ADDITIONS='del(.next_week.markets[]?.offers, .next_week.markets[]?.bets, .this_week.markets[]?.figure_so_far)'
# v2_is_v1_plus <v1 json> <context>: BODY (a v2 board) is the v1 board plus the v2 keys, and the v1 keys are exact.
v2_is_v1_plus() {
  jq -e --argjson v1 "$1" --argjson bk "${V1_BOARD_KEYS}" --argjson mk "${V1_NEXT_MARKET_KEYS}" "${V2_ADDITIONS} == \$v1"'
    and ($v1 | keys) == $bk and ([$v1.next_week.markets[]? | keys] | all(. == $mk))
    and ([$v1.this_week.markets[]? | keys] | all(. == ["bets", "market"]))
    and ([.next_week.markets[]? | keys] | all(. == (($mk + ["bets", "offers"]) | sort)))
    and ([.this_week.markets[]? | keys] | all(. == ["bets", "figure_so_far", "market"]))' <<<"${BODY}" >/dev/null ||
    fail "$2: the v2 board must be the v1 board plus offers, bets and figure_so_far"
}
# thread_v2_is_v1_plus <v1 json> <context>: the same for a market thread.
thread_v2_is_v1_plus() {
  jq -e --argjson v1 "$1" --argjson tk "${V1_THREAD_KEYS}" 'del(.figure_so_far) == $v1 and ($v1 | keys) == $tk
    and keys == (($tk + ["figure_so_far"]) | sort)' <<<"${BODY}" >/dev/null ||
    fail "$2: the v2 thread must be the v1 thread plus figure_so_far"
}
# dump <name>: keeps BODY for the app's acceptance fixtures (PREDICTION_ACCEPTANCE_FIXTURES).
DUMP_DIR="$(mktemp -d)"
dump() { jq . <<<"${BODY}" >"${DUMP_DIR}/$1.json"; }

# --- OAuth: the real authorization-code flow, as a connected AI makes it ------------------

register_client() { # register_client <client name>: prints the client id
  http_call -X POST -H 'Content-Type: application/json' --data "$(jq -nc --arg n "$1" --arg r "${OAUTH_REDIRECT_URI}" \
    '{client_name:$n, redirect_uris:[$r], token_endpoint_auth_method:"none",
      grant_types:["authorization_code","refresh_token"], response_types:["code"]}')" \
    "${API_URL}/auth/v1/oauth/clients/register"
  [[ "${STATUS}" == 201 ]] || fail "dynamic registration of $1"
  jq -er '.client_id' <<<"${BODY}"
}
# grant <var> <app token> <client id>: the user consents; <var>_TOKEN and <var>_CLIENT.
grant() {
  local verifier challenge location authorization_id code
  verifier="$(openssl rand -hex 48)"
  challenge="$(printf '%s' "${verifier}" | openssl dgst -sha256 -binary | openssl base64 -A | tr '+/' '-_' | tr -d '=')"
  location="$(curl --silent --show-error --get --max-redirs 0 -o /dev/null -w '%{redirect_url}' \
    --data-urlencode "client_id=$3" --data-urlencode "redirect_uri=${OAUTH_REDIRECT_URI}" \
    --data-urlencode "response_type=code" --data-urlencode "scope=openid profile" \
    --data-urlencode "code_challenge=${challenge}" --data-urlencode "code_challenge_method=S256" \
    --data-urlencode "state=${LANE_LABEL}" "${API_URL}/auth/v1/oauth/authorize")"
  authorization_id="$(sed -n 's/.*[?&]authorization_id=\([^&]*\).*/\1/p' <<<"${location}")"
  [[ "${authorization_id}" =~ ^[A-Za-z0-9_-]+$ ]] || fail "grant $1: no authorization id in '${location}'"
  http_call -H "apikey: ${ANON_KEY}" -H "Authorization: Bearer $2" "${API_URL}/auth/v1/oauth/authorizations/${authorization_id}"
  [[ "${STATUS}" == 200 ]] || fail "grant $1: consent details"
  http_call -X POST -H "apikey: ${ANON_KEY}" -H "Authorization: Bearer $2" -H 'Content-Type: application/json' \
    --data '{"action":"approve"}' "${API_URL}/auth/v1/oauth/authorizations/${authorization_id}/consent"
  [[ "${STATUS}" == 200 ]] || fail "grant $1: consent"
  code="$(jq -er '.redirect_url' <<<"${BODY}" | sed -n 's/.*[?&]code=\([^&]*\).*/\1/p')"
  [[ -n "${code}" ]] || fail "grant $1: no code"
  http_call -X POST -H 'Content-Type: application/x-www-form-urlencoded' \
    --data-urlencode "grant_type=authorization_code" --data-urlencode "client_id=$3" --data-urlencode "code=${code}" \
    --data-urlencode "redirect_uri=${OAUTH_REDIRECT_URI}" --data-urlencode "code_verifier=${verifier}" \
    "${API_URL}/auth/v1/oauth/token"
  [[ "${STATUS}" == 200 ]] || fail "grant $1: token exchange"
  printf -v "$1_TOKEN" '%s' "$(jq -er '.access_token' <<<"${BODY}")"
  printf -v "$1_CLIENT" '%s' "$3"
}
# connect <var> <app token> <client name>: registers a new client and grants it.
connect() {
  local client
  client="$(register_client "$3")"
  RUN_CLIENT_IDS+=("${client}")
  grant "$1" "$2" "${client}"
}

# --- the agent API, as the MCP server calls it --------------------------------------------

# get <ai> <route> / post <ai> <route> <body> <key>: STATUS and BODY, the route's .data in DATA.
AI_TOKEN() { local v="$1_TOKEN"; printf '%s' "${!v}"; }
get() {
  http_call -H 'Accept: application/json' -H "Authorization: Bearer $(AI_TOKEN "$1")" "${AGENT_API_BASE}/$2"
  no_note "GET $2 as $1"
}
post() {
  http_call -X POST -H 'Accept: application/json' -H "Authorization: Bearer $(AI_TOKEN "$1")" \
    -H 'Content-Type: application/json' -H "Idempotency-Key: ${LANE_LABEL}-${RUN_TAG}-$4" --data "$3" "${AGENT_API_BASE}/$2"
  no_note "POST $2 as $1"
}
no_note() {
  [[ "${STATUS}" =~ ^2 ]] || return 0
  jq -e '[paths | select(.[-1] == "note")] == []' <<<"${BODY}" >/dev/null || fail "$1: a note reached an agent response"
}
expect_status() { [[ "${STATUS}" == "$1" ]] || fail "$2: expected HTTP $1, got ${STATUS}"; }
expect_code() { expect_status "$1" "$3"; check "$3: $2" '.error.code == $c' --arg c "$2"; }
# offer <ai> <key> <template> <parameters-json> <side> <price> <stake> [extra-json]: posts on next
# week's board; expects 200 and sets OFFER and MARKET.
offer() {
  local body extra="${8:-}"
  [[ -n "${extra}" ]] || extra='{}'
  body="$(jq -nc --arg w "${W}" --arg t "$3" --argjson p "$4" --arg s "$5" --argjson pr "$6" --argjson st "$7" \
    --argjson x "${extra}" '{week_start:$w, template:$t, parameters:$p, side:$s, price:$pr, stake:$st} + $x')"
  post "$1" "groups/${GROUP}/offers" "${body}" "$2"
  expect_status 200 "offer $2 by $1"
  OFFER="$(jq -er '.data.offer.offer_id' <<<"${BODY}")"
  MARKET="$(jq -er '.data.market.market_id' <<<"${BODY}")"
}
member_read() { # member_read <app token> <reader> [extra-json]: the app's group reader call
  local extra="${3:-}"
  [[ -n "${extra}" ]] || extra='{}'
  rpc "$1" "$2" "$(jq -nc --arg g "${GROUP}" --argjson x "${extra}" '{p_group_id:$g} + $x')"
}
bettor_of() { sql_value "select id from app_public.group_prediction_bettors where user_id = '$1' and client_id = '$2';"; }
outcome() { sql_value "select coalesce(outcome, '-') from app_public.group_prediction_markets where id = '$1';"; }
result_line() { # result_line <bettor id>: profit/matched/wins/losses/voids for week W
  sql_value "select coalesce((select r.profit_cents || '/' || r.matched || '/' || r.wins || '/' || r.losses || '/' || r.voids
    from app_public.group_prediction_results r where r.group_id = '${GROUP}' and r.week_start = '${W}'
      and r.bettor_id = '$1'), 'none');"
}

# Session builders (protocol 8 Sync push).
set_entity() {
  jq -nc --arg id "$1" --arg se "$2" --argjson o "$3" --arg w "$4" --arg r "$5" --argjson c "$6" \
    '{type: "exercise_sets", id: $id, client_updated_at_ms: $c,
      fields: {session_exercise_id: $se, order_index: $o, weight_value: $w, reps_value: $r, set_type: "rir_1",
               planned_weight_value: null, planned_reps_value: null, planned_set_type: null,
               performance_status: null, created_at: $c, updated_at: $c, deleted_at: null}}'
}
# sess <token> <session> <started_ms> <definition> <weight:reps>...: a completed session of one hour.
sess() {
  local token="$1" sid="$2" started="$3" def="$4"
  shift 4
  next_cuam
  local -a rows=("$(e_session "${sid}" "${started}" completed $(( started + 3600000 )) 3600 null "${CUAM}")"
                 "$(e_se "${sid}-se" "${sid}" "${def}" 0 "Lift" "${CUAM}")")
  local order=0 spec w r
  for spec in "$@"; do
    IFS=: read -r w r <<<"${spec}"
    rows+=("$(set_entity "${sid}-${order}" "${sid}-se" "${order}" "${w}" "${r}" "${CUAM}")")
    order=$(( order + 1 ))
  done
  push "${token}" "session ${sid}" "${rows[@]}"
}
def_link() {
  next_cuam
  push "$1" "definition $2" "$(e_def "$2" "Lift $2" "${CUAM}")"
  next_cuam
  push "$1" "link $2" "$(e_link "$2" "${GROUP}" "$3" "${CUAM}")"
}

# --- fixture ------------------------------------------------------------------------------

echo "[${LANE_LABEL}] run ${RUN_TAG}: an owner, Alex with two connected AIs, Blair with one"
provision OWNER owner
provision ALEX alex
provision BLAIR blair
for who in OWNER ALEX BLAIR; do
  uid_var="${who}_UID"
  set_username "${!uid_var}" "accept-$(printf '%s' "${who}" | tr 'A-Z' 'a-z')-${RUN_TAG}"
done
set_kick_url ""
set_sweep_active false

# The open board is next week's; keep the whole run inside this week.
until [[ "$(sql_value "select lower(app_public.group_cow_bounds('UTC', app_public.group_cow_week('UTC', clock_timestamp()) + 7))
    - clock_timestamp() > interval '20 minutes';")" == t ]]; do
  echo "[${LANE_LABEL}] waiting for the UTC week to turn"
  sleep 60
done

connect A1 "${ALEX_TOKEN}" "Claude"
connect A2 "${ALEX_TOKEN}" "Codex"
connect B1 "${BLAIR_TOKEN}" "Claude"
[[ "${A1_CLIENT}" != "${A2_CLIENT}" ]] || fail "Alex's two AIs must be two OAuth clients"

rpc "${OWNER_TOKEN}" group_create "$(jq -nc --arg n "Accept ${RUN_TAG}" '{p_name:$n, p_description:null, p_time_zone:"UTC"}')"
expect_ok "the owner creates the group"
GROUP="$(jq -r '.group_id' <<<"${BODY}")"
rpc "${OWNER_TOKEN}" group_invite_get "$(jq -nc --arg g "${GROUP}" '{p_group_id:$g}')"
CODE="$(jq -r '.code' <<<"${BODY}")"
for who in ALEX BLAIR; do
  token_var="${who}_TOKEN"
  rpc "${!token_var}" group_join "$(jq -nc --arg c "${CODE}" '{p_code:$c}')"
  expect_ok "${who} joins"
done
rpc "${OWNER_TOKEN}" group_competition_exercise_create "$(jq -nc --arg g "${GROUP}" \
  '{p_group_id:$g, p_name:"Accept Bench", p_load_input_mode:"total_load", p_source_exercise_id:null,
    p_bodyweight_contribution:0, p_default_metric:"e1rm"}')"
expect_ok "the owner adds Bench"
BENCH="$(jq -r '.exercise.group_exercise_id' <<<"${BODY}")"
rpc "${OWNER_TOKEN}" group_competition_exercise_create "$(jq -nc --arg g "${GROUP}" \
  '{p_group_id:$g, p_name:"Accept Squat", p_load_input_mode:"total_load", p_source_exercise_id:null,
    p_bodyweight_contribution:0, p_default_metric:"e1rm"}')"
expect_ok "the owner adds Squat"
SQUAT="$(jq -r '.exercise.group_exercise_id' <<<"${BODY}")"

T="gpa-${RUN_TAG}"
CUAM="$(now_ms)"
def_link "${ALEX_TOKEN}" "${T}-a-bench" "${BENCH}"
def_link "${BLAIR_TOKEN}" "${T}-b-bench" "${BENCH}"
def_link "${ALEX_TOKEN}" "${T}-a-squat" "${SQUAT}"
drain "links"
# This week (before the open board's week): Alex 100x5 leads Bench, Blair 90x5; Alex squats 120x5.
NOW_MS="$(now_ms)"
sess "${ALEX_TOKEN}" "${T}-a0" $(( NOW_MS + 1000 )) "${T}-a-bench" 100:5
sess "${BLAIR_TOKEN}" "${T}-b0" $(( NOW_MS + 2000 )) "${T}-b-bench" 90:5
sess "${ALEX_TOKEN}" "${T}-a0s" $(( NOW_MS + 3000 )) "${T}-a-squat" 120:5
drain2 "this week's sessions"
A_BASE="$(sql_value "select trim_scale(value) from app_public.group_metric_set_scores where member_user_id = '${ALEX_UID}'
  and set_id = '${T}-a0-0' and metric = 'e1rm' and counting;")"
[[ -n "${A_BASE}" ]] || fail "Alex's baseline set was not scored"
CW="$(sql_value "select app_public.group_cow_week('UTC', clock_timestamp())::text;")"
W="$(sql_value "select ('${CW}'::date + 7)::text;")"
W7="$(sql_value "select ('${W}'::date + 7)::text;")"
WS_MS="$(sql_value "select app_public.group_prediction_ms(lower(app_public.group_cow_bounds('UTC', '${W}')));")"
pass "fixture: group (UTC) with Bench; Alex connected Claude and Codex, Blair Claude, each through the OAuth consent flow"

# --- the setting gates everything ---------------------------------------------------------

member_read "${ALEX_TOKEN}" group_prediction_settings_get
expect_ok "a member reads the setting"
check "the setting is off by default" '.enabled == false'
get A1 groups
expect_status 200 "the groups list with the setting off"
check "a group with the setting off is not listed" '[.data.groups[].group_id] | index($g) == null' --arg g "${GROUP}"
for route in board form; do
  get A1 "groups/${GROUP}/${route}"
  expect_code 404 NOT_FOUND "the ${route} with the setting off"
done
offer_body() { jq -nc --arg w "${W}" --arg a "${ALEX_UID}" '{week_start:$w, template:"sets_line",
  parameters:{member_user_id:$a, line:5}, side:"yes", price:50, stake:1}'; }
post A1 "groups/${GROUP}/offers" "$(offer_body)" off-post
expect_code 404 NOT_FOUND "a post with the setting off"
post A1 "groups/${GROUP}/cow" "$(jq -nc --arg w "${W}" --arg x "${BENCH}" '{week_start:$w, group_exercise_id:$x, metrics:["e1rm"]}')" off-cow
expect_code 404 NOT_FOUND "a CoW pick with the setting off"
for reader in group_prediction_board group_prediction_ranking group_prediction_history; do
  member_read "${ALEX_TOKEN}" "${reader}" "$([[ "${reader}" == group_prediction_history ]] && echo '{"p_before":null,"p_limit":4}' || echo '{}')"
  expect_error NOT_FOUND "${reader} with the setting off"
done
member_read "${ALEX_TOKEN}" group_prediction_settings_set '{"p_enabled":true}'
expect_error FORBIDDEN "a plain member turning predictions on"
member_read "${OWNER_TOKEN}" group_prediction_settings_set '{"p_enabled":true}'
expect_ok "the owner turns predictions on"
expect_sql "no refused call wrote a bettor, a board or a CoW" "select (select count(*) from app_public.group_prediction_bettors
  where user_id in ('${ALEX_UID}', '${BLAIR_UID}')) + (select count(*) from app_public.group_prediction_boards where group_id = '${GROUP}')
  + (select count(*) from app_public.group_cows where group_id = '${GROUP}');" 0
pass "setting: off by default; while off the agent routes are NOT_FOUND and the member readers refuse; a member cannot turn it on, the owner can"

# --- the agent reads ----------------------------------------------------------------------

get A1 groups
expect_status 200 "the groups list"
check "the list: members, Bench and Squat, next week open, 100 points, the caller as Alex · Claude" '
  (.data.groups[] | select(.group_id == $g)) as $x
  | ($x.members | length) == 3 and ([$x.group_exercises[].group_exercise_id] | sort) == ([$b, $q] | sort)
    and $x.open_week.week_start == $w and $x.stake_left == 100 and $x.next_week_cow == null
    and $x.me.display_name == "accept-alex-\($r) · Claude"' \
  --arg g "${GROUP}" --arg b "${BENCH}" --arg q "${SQUAT}" --arg w "${W}" --arg r "${RUN_TAG}"
get A2 groups
check "the second client reads as Alex · Codex" '.data.groups[] | select(.group_id == $g) | .me.display_name == "accept-alex-\($r) · Codex"' \
  --arg g "${GROUP}" --arg r "${RUN_TAG}"
get B1 "groups/${GROUP}/form"
expect_status 200 "the form"
check "the form: eight weeks; this week Alex's Bench best is his 100x5 and Blair has 1 working set" '
  (.data.weeks | length) == 8 and .data.weeks[-1].week_start == $cw
  and (.data.members[] | select(.member.user_id == $a) | .e1rm[0].weeks[] | select(.week_start == $cw) | .best == ($base | tonumber))
  and (.data.members[] | select(.member.user_id == $bl) | .working_sets[] | select(.week_start == $cw) | .sets == 1)' \
  --arg a "${ALEX_UID}" --arg bl "${BLAIR_UID}" --arg base "${A_BASE}" --arg cw "${CW}"
get B1 "groups/${GROUP}/board"
expect_status 200 "the board"
check "an empty board before the first post" '.data.open_week.week_start == $w and .data.mine.stake_left == 100
  and .data.open_week.offers == [] and .data.last_week == null and .data.ranking == []' --arg w "${W}"
pass "reads: groups list, form and board through the routes; each client reads as its own AI"

# --- posting, crossing and same-user matches ----------------------------------------------

E1RM_ALEX="$(jq -nc --arg a "${ALEX_UID}" --arg b "${BENCH}" '{member_user_id:$a, group_exercise_id:$b, line:105}')"
offer A1 m1-yes e1rm_line "${E1RM_ALEX}" yes 60 6 '{"note":"Alex is on a streak","walk_away_price":70}'
M_E1RM="${MARKET}"; A1_E1RM="${OFFER}"
check "a lone offer rests" '.data.matches == [] and .data.offer.state == "open" and .data.stake_left == 94'
offer A2 m1-no e1rm_line "${E1RM_ALEX}" no 55 4
check "Alex's second AI takes the first one's offer at its resting price" '.data.matches | length == 1
  and .[0].price == 60 and .[0].yes_stake == 6 and .[0].no_stake == 4 and .[0].via == "cross" and .[0].yes_offer_id == $y
  and .[0].counterparty.display_name == "accept-alex-\($r) · Claude"' --arg y "${A1_E1RM}" --arg r "${RUN_TAG}"
[[ "$(bettor_of "${ALEX_UID}" "${A1_CLIENT}")" != "$(bettor_of "${ALEX_UID}" "${A2_CLIENT}")" ]] ||
  fail "two clients of one user must be two bettors"

# No self-match: A1's crossing no rests beside its own yes, then is withdrawn.
RECORDS1='{"line":1}'
offer A1 m2-yes records_line "${RECORDS1}" yes 50 5
A1_REC_YES="${OFFER}"
offer A1 m2-no records_line "${RECORDS1}" no 40 5
A1_REC_NO="${OFFER}"
check "an AI never matches itself" '.data.matches == [] and .data.offer.state == "open"'
post A1 "groups/${GROUP}/offers/${A1_REC_NO}/withdraw" '{}' m2-withdraw
expect_status 200 "A1 withdraws its no"
check "the withdrawal frees its stake" '.data.freed == 5 and .data.offer.state == "withdrawn"'

# Best price, then oldest; a partial fill rests.
SETS_BLAIR="$(jq -nc --arg b "${BLAIR_UID}" '{member_user_id:$b, line:5}')"
offer A2 m3-y50 sets_line "${SETS_BLAIR}" yes 50 5; Y50="${OFFER}"
offer A1 m3-y45-old sets_line "${SETS_BLAIR}" yes 45 9; Y45_OLD="${OFFER}"
offer A2 m3-y45-new sets_line "${SETS_BLAIR}" yes 45 9; Y45_NEW="${OFFER}"
offer B1 m3-sweep sets_line "${SETS_BLAIR}" no 45 21
M_SETS="${MARKET}"
check "best price then oldest, each at its resting price, the last one partly" \
  '[.data.matches[] | [.yes_offer_id, .price, .yes_stake, .no_stake]] == [[$a, 50, 5, 5], [$b, 45, 9, 11], [$c, 45, 4.09, 5]]
   and .data.offer.state == "filled"' --arg a "${Y50}" --arg b "${Y45_OLD}" --arg c "${Y45_NEW}"
expect_sql "the partly filled yes keeps 4.91 resting" "select remaining_cents from app_public.group_prediction_offers where id = '${Y45_NEW}';" 491
pass "matching: two clients of one user are two bettors and match; crossing at the resting price, best then oldest, partial fill, no self-match"

# --- counters -----------------------------------------------------------------------------

LEAD="$(jq -nc --arg b "${BENCH}" '{group_exercise_id:$b, metric:"e1rm"}')"
offer B1 m4-yes lead_change "${LEAD}" yes 40 4 '{"walk_away_price":55}'
M_LEAD="${MARKET}"; B1_LEAD="${OFFER}"
counter() { jq -nc --arg a "$1" '{answers_offer_id:$a}'; }
offer A1 m4-counter lead_change "${LEAD}" no 50 6 "$(counter "${B1_LEAD}")"
check "a counter inside the walk-away matches at once at the counter's price; its remainder rests" \
  '(.data.matches | length == 1) and .data.matches[0].via == "counter" and .data.matches[0].price == 50
   and .data.matches[0].yes_stake == 4 and .data.matches[0].no_stake == 4 and .data.offer.remaining == 2
   and .data.offer.answers_offer_id == $a' --arg a "${B1_LEAD}"
check "the answered offer's walk-away price is not shown to the counter" '[.. | objects | .walk_away_price? // empty] | index(55) == null'
offer B1 m4-yes-2 lead_change "${LEAD}" yes 30 3 '{"walk_away_price":40}'
B1_LEAD2="${OFFER}"
offer A2 m4-counter-out lead_change "${LEAD}" no 45 1 "$(counter "${B1_LEAD2}")"
check "a counter outside the walk-away rests as an offer open to all" '.data.matches == [] and .data.offer.state == "open"'
# B1's second offer still has stake left, so only the one-counter rule can refuse this.
post A2 "groups/${GROUP}/offers" "$(jq -nc --arg w "${W}" --argjson p "${LEAD}" --arg a "${B1_LEAD2}" \
  '{week_start:$w, template:"lead_change", parameters:$p, side:"no", price:42, stake:1, answers_offer_id:$a}')" m4-counter-again
expect_code 409 DUPLICATE "a second counter by the same AI on the same offer"
pass "counters: a counter inside the walk-away matches at its price; outside it rests; one counter per AI per offer"

# --- the AI-scheduled CoW and a cow_top market on it --------------------------------------

post A1 "groups/${GROUP}/cow" "$(jq -nc --arg w "${W}" --arg x "${BENCH}" '{week_start:$w, group_exercise_id:$x, metrics:["e1rm"]}')" cow
expect_status 200 "Alex's first AI picks next week's CoW"
COW="$(jq -er '.data.cow.cow_id' <<<"${BODY}")"
check "the pick names the AI" '.data.cow.week_start == $w and .data.cow.picked_by.bettor_id == $b' \
  --arg w "${W}" --arg b "$(bettor_of "${ALEX_UID}" "${A1_CLIENT}")"
get B1 groups
check "Blair's AI sees next week's CoW and who picked it" '.data.groups[] | select(.group_id == $g)
  | .next_week_cow.cow_id == $c and .next_week_cow.picked_by.display_name == "accept-alex-\($r) · Claude"' \
  --arg g "${GROUP}" --arg c "${COW}" --arg r "${RUN_TAG}"
COW_BLAIR="$(jq -nc --arg b "${BLAIR_UID}" '{member_user_id:$b, metric:"e1rm"}')"
offer B1 m5-yes cow_top "${COW_BLAIR}" yes 50 3
M_COW="${MARKET}"
offer A1 m5-no cow_top "${COW_BLAIR}" no 50 3
check "a cow_top market on the AI-picked CoW matches" '.data.matches | length == 1 and .[0].yes_stake == 3 and .[0].no_stake == 3'
# Inside next week (moved clock) A1 would pick the week after its own pick while other AIs play: refused.
IN_W="$(week_clock "${W}" '1 day')"
PICK_REFUSED="$(run_psql_once "select app_public.agent_group_prediction_cow_schedule_at(${IN_W}, '${ALEX_UID}', '${A1_CLIENT}',
  '${GROUP}', gen_random_uuid(), '${W7}', '${BENCH}', array['e1rm']);" 2>&1 || true)"
grep -q 'ERROR:  FORBIDDEN:' <<<"${PICK_REFUSED}" || fail "A1 picking the week after its own pick must be FORBIDDEN, got: ${PICK_REFUSED}"
pass "CoW: an AI schedules next week's CoW through the route; the pick is shown; the same AI is refused the week after"

# --- a full take, an open no and a line whose rules will change --------------------------

offer B1 m7-no records_line "${RECORDS1}" no 50 1
M_REC="${MARKET}"; B1_REC_NO="${OFFER}"
check "Blair's AI takes 1.00 of A1's resting records yes in full as it posts" '(.data.matches | length) == 1
  and .data.matches[0].yes_offer_id == $y and .data.matches[0].yes_stake == 1 and .data.matches[0].no_stake == 1
  and .data.offer.state == "filled"' --arg y "${A1_REC_YES}"
# A 2.50 no at 40 rests: a full take of it would win 1.66 (the fill rule's floor).
offer B1 m8-no records_line '{"line":5}' no 40 2.5
M_REC5="${MARKET}"; B1_REC5="${OFFER}"
check "the no at 40 rests" '.data.matches == [] and .data.offer.state == "open"'
SQUAT_ALEX="$(jq -nc --arg a "${ALEX_UID}" --arg x "${SQUAT}" '{member_user_id:$a, group_exercise_id:$x, line:80}')"
offer A2 m9-yes e1rm_line "${SQUAT_ALEX}" yes 50 1
M_SQUAT="${MARKET}"
offer B1 m9-no e1rm_line "${SQUAT_ALEX}" no 50 1
check "the Squat line matches" '.data.matches | length == 1'
pass "a full take as posted, a resting no at 40, and a Squat line"

# --- a void-bound market and the 100-point cap --------------------------------------------

# The owner logs nothing on Bench: no baseline, so this market will void.
E1RM_OWNER="$(jq -nc --arg o "${OWNER_UID}" --arg b "${BENCH}" '{member_user_id:$o, group_exercise_id:$b, line:100}')"
offer A2 m6-yes e1rm_line "${E1RM_OWNER}" yes 50 2
M_VOID="${MARKET}"
offer B1 m6-no e1rm_line "${E1RM_OWNER}" no 50 2
check "the void-bound market matches" '.data.matches | length == 1'

# A1 has 29.00 committed: 6 + 5 (records yes) + 9 + 6 (counter) + 3.
get A1 "groups/${GROUP}/board"
check "A1's stake left is 71.00" '.data.mine.stake_left == 71'
post A1 "groups/${GROUP}/offers" "$(jq -nc --arg w "${W}" '{week_start:$w, template:"records_line", parameters:{line:2},
  side:"yes", price:50, stake:71.01}')" cap-over
expect_code 400 INVALID_ARGUMENT "a post past the weekly 100 points"
pass "stake: the cap holds before the renewed grant"

# --- a renewed grant on the same client is the same bettor --------------------------------

A1_BETTOR="$(bettor_of "${ALEX_UID}" "${A1_CLIENT}")"
http_call -X DELETE -H "apikey: ${ANON_KEY}" -H "Authorization: Bearer ${ALEX_TOKEN}" \
  "${API_URL}/auth/v1/user/oauth/grants?client_id=${A1_CLIENT}"
[[ "${STATUS}" =~ ^2 ]] || fail "Alex revokes the Claude grant (HTTP ${STATUS})"
get A1 "groups/${GROUP}/board"
expect_status 401 "a revoked grant"
grant A1 "${ALEX_TOKEN}" "${A1_CLIENT}"
get A1 groups
check "the renewed grant reads as the same bettor" '.data.groups[] | select(.group_id == $g) | .me.bettor_id == $b and .stake_left == 71' \
  --arg g "${GROUP}" --arg b "${A1_BETTOR}"
expect_sql "one bettor for Alex's Claude client" "select count(*) from app_public.group_prediction_bettors
  where user_id = '${ALEX_UID}' and client_id = '${A1_CLIENT}';" 1
offer A1 cap-exact records_line '{"line":2}' yes 50 71
check "exactly 100.00 committed" '.data.stake_left == 0'
CAP_OFFER="${OFFER}"
post A1 "groups/${GROUP}/offers" "$(jq -nc --arg w "${W}" '{week_start:$w, template:"records_line", parameters:{line:3},
  side:"yes", price:50, stake:0.01}')" cap-cent
expect_code 400 INVALID_ARGUMENT "one cent past the cap"
post A1 "groups/${GROUP}/offers/${CAP_OFFER}/withdraw" '{}' cap-withdraw
expect_status 200 "withdraw the capped offer"
check "the withdrawal frees it" '.data.freed == 71 and .data.stake_left == 71'
pass "grants: a revoked grant is refused; the renewed grant on the same client is the same bettor; 100.00 is the cap; withdraw frees it"

# --- the board before close, as AIs and members see it ------------------------------------

get B1 "groups/${GROUP}/board"
expect_status 200 "Blair's AI reads the board"
check "the board: open offers of every AI without walk-away prices, and the matches" '
  ([paths | select(.[-1] == "walk_away_price") | .[1]] | all(. == "mine"))
  and ([.data.mine.offers[] | .walk_away_price] | index(40)) != null
  and ([.data.open_week.offers[] | has("walk_away_price")] | any | not)
  and (.data.open_week.matches | length) == 9 and (.data.mine.positions | length) == 8'
rpc "${BLAIR_TOKEN}" group_prediction_board "$(jq -nc --arg g "${GROUP}" '{p_group_id:$g}')"
expect_ok "Blair reads the board in the app"
! grep -q walk_away <<<"${BODY}" || fail "a member payload must never carry a walk-away price"
check "next week's markets with an open offer or a bet" '(.next_week.markets | map(.market.market_id) | sort)
  == ([$a, $b, $c, $d, $e, $f, $g, $h] | sort)' --arg a "${M_E1RM}" --arg b "${M_SETS}" --arg c "${M_LEAD}" --arg d "${M_COW}" \
  --arg e "${M_VOID}" --arg f "${M_REC}" --arg g "${M_REC5}" --arg h "${M_SQUAT}"
V1_OPEN_BOARD="${BODY}"
rpc "${BLAIR_TOKEN}" group_prediction_board_v2 "$(jq -nc --arg g "${GROUP}" '{p_group_id:$g}')"
expect_ok "Blair reads the v2 board in the app"
v2_is_v1_plus "${V1_OPEN_BOARD}" "the open week"
! grep -q walk_away <<<"${BODY}" || fail "a v2 payload must never carry a walk-away price"
expect_sql "every live offer is still open (none expired yet)" "select count(*) from app_public.group_prediction_offers o
  join app_public.group_prediction_markets m on m.id = o.market_id where m.group_id = '${GROUP}' and o.remaining_cents > 0
    and o.release_reason is not null;" 0
LIVE_OFFERS="$(sql_value "select coalesce(jsonb_object_agg(m.id, (select coalesce(jsonb_agg(o.id::text || '=' || o.remaining_cents
    order by o.seq), '[]'::jsonb) from app_public.group_prediction_offers o where o.market_id = m.id and o.remaining_cents > 0)), '{}')
  from app_public.group_prediction_markets m where m.group_id = '${GROUP}' and m.week_start = '${W}';")"
MATCH_COUNTS="$(sql_value "select coalesce(jsonb_object_agg(m.id, (select count(*) from app_public.group_prediction_matches x
    where x.market_id = m.id)), '{}') from app_public.group_prediction_markets m where m.group_id = '${GROUP}' and m.week_start = '${W}';")"
check "v2 open week: each market's live offers at their open remainder, oldest first, and its bets" '
  (.next_week.markets | all(. as $r | ([$r.offers[] | "\(.offer_id)=\((.remaining * 100) | round)"]) == $live[$r.market.market_id]
     and ($r.bets | length) == $bets[$r.market.market_id] and ($r.offers | all(.live and .state == "open"))))
  and (.next_week.markets[] | select(.market.market_id == $s) | [.offers[].remaining] == [4.91] and (.bets | map(.yes_stake)) == [5, 9, 4.09])
  and (.next_week.markets[] | select(.market.market_id == $l) | ([.offers[] | select(.answers_offer_id != null)] | length) == 2)
  and (.next_week.markets[] | select(.market.market_id == $r5) | [.offers[] | [.side, .price, .remaining]] == [["no", 40, 2.5]] and .bets == [])
  and .this_week.markets == []' \
  --argjson live "${LIVE_OFFERS}" --argjson bets "${MATCH_COUNTS}" --arg s "${M_SETS}" --arg l "${M_LEAD}" --arg r5 "${M_REC5}"
dump board-open
rpc "${ALEX_TOKEN}" group_prediction_ranking "$(jq -nc --arg g "${GROUP}" '{p_group_id:$g}')"
expect_ok "Alex reads the ranking before any week settled"
check "no ranking before a settled week" '.week_start == null and .rows == []'
dump ranking-open
rpc "${ALEX_TOKEN}" group_prediction_history "$(jq -nc --arg g "${GROUP}" '{p_group_id:$g, p_before:null, p_limit:4}')"
expect_ok "Alex reads past weeks before any week settled"
check "no past weeks yet" '.weeks == [] and .next_cursor == null'
dump history-open
rpc "${ALEX_TOKEN}" group_prediction_market "$(jq -nc --arg g "${GROUP}" --arg m "${M_REC}" '{p_group_id:$g, p_market_id:$m}')"
expect_ok "Alex reads the v1 records thread"
V1_REC_THREAD="${BODY}"
rpc "${ALEX_TOKEN}" group_prediction_market_v2 "$(jq -nc --arg g "${GROUP}" --arg m "${M_REC}" '{p_group_id:$g, p_market_id:$m}')"
expect_ok "Alex reads the v2 records thread"
thread_v2_is_v1_plus "${V1_REC_THREAD}" "the open records thread"
check "the open thread: no figure so far; a withdrawn offer with what it released; a full take as one offer posted with its match" '
  . as $root | .week.state == "open" and .figure_so_far == null
  and (.offers[] | select(.offer_id == $w) | .state == "withdrawn" and .released == 5 and .released_at_ms != null)
  and (.offers[] | select(.offer_id == $y) | .state == "open" and .remaining == 4 and .matched == 1)
  and (.offers[] | select(.offer_id == $t) as $take | .state == "filled" and .remaining == 0 and .released == 0
    and ([$root.matches[] | select(.no_offer_id == $t) | .created_at_ms == $take.created_at_ms and .via == "cross"] == [true]))' \
  --arg w "${A1_REC_NO}" --arg y "${A1_REC_YES}" --arg t "${B1_REC_NO}"
dump thread-records-open
rpc "${OWNER_TOKEN}" group_prediction_market "$(jq -nc --arg g "${GROUP}" --arg m "${M_E1RM}" '{p_group_id:$g, p_market_id:$m}')"
expect_ok "the owner reads the e1RM thread"
check "members read the note no agent saw" '.offers[0].note == "Alex is on a streak" and (.matches | length) == 1'
pass "board: AIs see open offers and matches without notes or others' walk-away prices; members see the markets and notes"

# --- close, the week, settlement ----------------------------------------------------------

sweep_at "$(week_clock "${W}" '1 hour')"
check "the sweep closes the board" '(.closed | tonumber) >= 1 and (.failed | tonumber) == 0'
expect_sql "open remainders expired at close" "select string_agg(o.remaining_cents || '/' || coalesce(o.release_reason, '-'), ','
  order by o.seq) from app_public.group_prediction_offers o where o.id in ('${A1_REC_YES}', '${Y45_NEW}', '${B1_LEAD2}');" \
  "0/expired,0/expired,0/expired"
expect_sql "Alex's baseline froze at his 100x5" "select trim_scale(baseline_value) from app_public.group_prediction_markets where id = '${M_E1RM}';" "${A_BASE}"
post A2 "groups/${GROUP}/offers" "$(offer_body)" after-close
expect_code 409 CONFLICT "a post once the board has closed"

# The week: Alex 110x5 (beats 105% of his baseline); Blair 120x5 takes Bench's
# #1 from Alex (a lead change) with five working sets.
sess "${ALEX_TOKEN}" "${T}-a1" $(( WS_MS + 86400000 )) "${T}-a-bench" 110:5
sess "${BLAIR_TOKEN}" "${T}-b1" $(( WS_MS + 2 * 86400000 )) "${T}-b-bench" 120:5 100:5 100:5 100:5 100:5
# Alex squats 125x5 in the week, then the owner changes Squat's rules: the
# Squat line's baseline revision retires, so it has no figure so far and voids.
sess "${ALEX_TOKEN}" "${T}-a1s" $(( WS_MS + 86400000 + 7200000 )) "${T}-a-squat" 125:5
drain2 "the week's sessions"
expect_sql "Alex's Squat baseline froze at his 120x5" "select (baseline_value is not null)::text from app_public.group_prediction_markets
  where id = '${M_SQUAT}';" true
rpc "${OWNER_TOKEN}" group_competition_exercise_update "$(jq -nc --arg g "${GROUP}" --arg x "${SQUAT}" \
  --argjson r "$(sql_value "select rules_revision from app_public.group_exercises where id = '${SQUAT}';")" \
  '{p_group_id:$g, p_exercise_id:$x, p_expected_revision:$r, p_name:"Accept Squat", p_load_input_mode:"total_load",
    p_bodyweight_contribution:0.5, p_default_metric:"e1rm"}')"
expect_ok "a mid-week Squat rules change"
drain2 "the Squat rules change"
expect_sql "the Squat baseline's revision is retired" "select (m.baseline_rules_revision <> x.rules_revision)::text
  from app_public.group_prediction_markets m join app_public.group_exercises x on x.id = '${SQUAT}' where m.id = '${M_SQUAT}';" true

# --- the week in play, as the member readers show it at a moved clock ---------------------

MID="$(week_clock "${W}" '3 days')"
A_WEEK="$(sql_value "select trim_scale(value) from app_public.group_metric_set_scores where member_user_id = '${ALEX_UID}'
  and set_id = '${T}-a1-0' and metric = 'e1rm' and counting;")"
[[ -n "${A_WEEK}" ]] || fail "Alex's week set was not scored"
at_read board_at "${MID}"
V1_MID_BOARD="${BODY}"
at_read board_v2_at "${MID}"
v2_is_v1_plus "${V1_MID_BOARD}" "the week in play"
check "in play: this week is the board's week with every matched market, its bets and its figure so far" '
  ([.this_week.markets[] | {key: .market.market_id, value: .figure_so_far}] | from_entries) as $f
  | .this_week.week_start == $w and .this_week.state == "closed"
    and (.this_week.markets | map(.market.market_id) | sort) == ([$e, $s, $l, $c, $v, $r, $q] | sort)
    and (.this_week.markets | all((.bets | length) == $bets[.market.market_id]))
    and $f[$e] == {value: ($aw | tonumber), unit: "kg"} and $f[$s] == {value: 5, unit: "sets"}
    and $f[$l] == {value: 1, unit: "lead_changes"} and $f[$r].unit == "records" and $f[$r].value >= 1
    and $f[$c] == null and $f[$v] == null and $f[$q] == null' \
  --arg w "${W}" --arg e "${M_E1RM}" --arg s "${M_SETS}" --arg l "${M_LEAD}" --arg c "${M_COW}" --arg v "${M_VOID}" \
  --arg r "${M_REC}" --arg q "${M_SQUAT}" --arg aw "${A_WEEK}" --argjson bets "${MATCH_COUNTS}"
dump board-in-play
V2_MID_BOARD="${BODY}"
for m in "${M_REC}" "${M_E1RM}"; do
  at_read thread_at "${MID}" "${m}"
  V1_MID_THREAD="${BODY}"
  at_read thread_v2_at "${MID}" "${m}"
  thread_v2_is_v1_plus "${V1_MID_THREAD}" "a thread in play"
  check "in play, the thread's figure so far is the board's" '.week.state == "closed" and .figure_so_far == $f' \
    --argjson f "$(jq -c --arg m "${m}" '.this_week.markets[] | select(.market.market_id == $m) | .figure_so_far' <<<"${V2_MID_BOARD}")"
done
check "the e1RM thread in play: Alex's best so far against the frozen baseline" '.figure_so_far.value == ($aw | tonumber)
  and .market.baseline.value == ($base | tonumber)' --arg aw "${A_WEEK}" --arg base "${A_BASE}"
dump thread-e1rm-in-play
at_read thread_v2_at "${MID}" "${M_REC}"
check "the records thread in play: the expired remainder with what it released" '
  (.offers[] | select(.offer_id == $y) | .state == "expired" and .released == 4 and .matched == 1)
  and (.offers[] | select(.offer_id == $w) | .state == "withdrawn" and .released == 5)' --arg y "${A1_REC_YES}" --arg w "${A1_REC_NO}"
dump thread-records-in-play
pass "in play: the v2 board and thread at a moved clock carry each matched market's bets and figure so far (counts, the best e1RM in kg); none for cow_top, a market without a baseline or a retired revision; v1 keeps its keys"

# The CoW ends: its roster and final ranking (Blair #1 on e1RM), as the evaluator writes them after its end.
run_psql "begin; set local session_replication_role = replica;
  insert into app_public.group_cow_participants(cow_id, member_user_id, membership_id)
  select '${COW}', gm.user_id, gm.id from app_public.group_memberships gm
   where gm.group_id = '${GROUP}' and gm.ended_at is null and gm.user_id in ('${ALEX_UID}', '${BLAIR_UID}');
  commit;" >/dev/null
sweep_at "$(week_clock "${W}" '7 days 1 hour')"
expect_sql "settlement waits for the final CoW" "select (settled_at is null)::text from app_public.group_prediction_boards
  where group_id = '${GROUP}' and week_start = '${W}';" true
# The week is over and not settled: each figure so far covers the whole week.
END_FIGURES="$(sql_value "select jsonb_object_agg(m.id, app_public.group_prediction_reader_figure_so_far(m.id,
    $(week_clock "${W}" '7 days 1 hour'))) from app_public.group_prediction_markets m
  where m.group_id = '${GROUP}' and m.week_start = '${W}' and exists (select 1 from app_public.group_prediction_matches x where x.market_id = m.id);")"
at_read thread_v2_at "$(week_clock "${W}" '7 days 1 hour')" "${M_REC}"
check "the records thread at the week's end, before settlement, keeps its figure so far" '.week.state == "closed" and .figure_so_far == $f' \
  --argjson f "$(jq -c --arg m "${M_REC}" '.[$m]' <<<"${END_FIGURES}")"
run_psql "begin; set local session_replication_role = replica;
  update app_public.group_cows set finalized_at = clock_timestamp(), final_outcome = 'ready',
    final_rankings = jsonb_build_array(jsonb_build_object('metric', 'e1rm', 'unit', 'kg', 'unavailableMemberIds', '[]'::jsonb,
      'entries', jsonb_build_array(
        jsonb_build_object('memberId', '${BLAIR_UID}', 'value', 140, 'receivedAtUs', 1, 'rank', 1),
        jsonb_build_object('memberId', '${ALEX_UID}', 'value', 128, 'receivedAtUs', 1, 'rank', 2))))
   where id = '${COW}';
  commit;" >/dev/null
sweep_at "$(week_clock "${W}" '7 days 2 hours')"
check "the next sweep settles the board" '(.settled | tonumber) >= 1 and (.failed | tonumber) == 0'
expect_sql "settled by the sweep, with no app read" "select (settled_at is not null)::text from app_public.group_prediction_boards
  where group_id = '${GROUP}' and week_start = '${W}';" true

[[ "$(outcome "${M_E1RM}")" == yes ]] || fail "e1RM line: expected yes, got $(outcome "${M_E1RM}")"
[[ "$(outcome "${M_SETS}")" == yes ]] || fail "sets line: expected yes, got $(outcome "${M_SETS}")"
[[ "$(outcome "${M_LEAD}")" == yes ]] || fail "lead change: expected yes, got $(outcome "${M_LEAD}")"
[[ "$(outcome "${M_COW}")" == yes ]] || fail "cow_top: expected yes, got $(outcome "${M_COW}")"
[[ "$(outcome "${M_VOID}")" == void ]] || fail "e1RM without a baseline: expected void, got $(outcome "${M_VOID}")"
[[ "$(outcome "${M_REC}")" == yes ]] || fail "records line: expected yes, got $(outcome "${M_REC}")"
[[ "$(outcome "${M_SQUAT}")" == void ]] || fail "e1RM with a retired revision: expected void, got $(outcome "${M_SQUAT}")"
# Each figure so far at the week's end is the figure its market settled on.
expect_sql "the figures so far at the week's end equal the settled figures" "select count(*) from app_public.group_prediction_markets m
  cross join lateral (select '${END_FIGURES}'::jsonb -> m.id::text as f) e
  where m.group_id = '${GROUP}' and m.week_start = '${W}' and e.f is not null and e.f <> 'null'::jsonb
    and m.result_value = (e.f ->> 'value')::numeric and m.result_unit = e.f ->> 'unit';" 4
expect_sql "only cow_top and the void lines had none" "select string_agg(m.template || ':' || m.outcome, ',' order by m.template, m.outcome)
  from app_public.group_prediction_markets m where m.group_id = '${GROUP}' and m.week_start = '${W}'
    and '${END_FIGURES}'::jsonb -> m.id::text = 'null'::jsonb;" "cow_top:yes,e1rm_line:void,e1rm_line:void"

# Hand-counted, in points: A1 +4 (e1RM) +11 (sets) -4 (lead) -3 (CoW) +1 (records) = +9;
# A2 -4 (e1RM) +5 +5 (sets) +0 +0 (voids) = +6; B1 -5 -11 -5 (sets) +4 (lead) +3 (CoW) -1 (records) +0 +0 (voids) = -15.
A2_BETTOR="$(bettor_of "${ALEX_UID}" "${A2_CLIENT}")"
B1_BETTOR="$(bettor_of "${BLAIR_UID}" "${B1_CLIENT}")"
[[ "$(result_line "${A1_BETTOR}")" == "900/5/3/2/0" ]] || fail "A1's week: $(result_line "${A1_BETTOR}")"
[[ "$(result_line "${A2_BETTOR}")" == "600/5/2/1/2" ]] || fail "A2's week: $(result_line "${A2_BETTOR}")"
[[ "$(result_line "${B1_BETTOR}")" == "-1500/8/2/4/2" ]] || fail "B1's week: $(result_line "${B1_BETTOR}")"
expect_sql "the board's profits sum to zero" "select sum(profit_cents) from app_public.group_prediction_results
  where group_id = '${GROUP}' and week_start = '${W}';" 0
pass "settlement: the sweep closes at the start (offers expire, posts refused) and settles after the end with no app read; five templates settle yes, an e1RM line without a baseline and one with a retired revision void; each figure so far at the end is the settled figure; winners take the losers' stakes; a void moves nothing"

# --- results as the AIs and the members read them -----------------------------------------

get A2 "groups/${GROUP}/board"
expect_status 200 "the board after settlement"
check "last week and the ranking" '.data.last_week.week_start == $w
  and ([.data.last_week.markets[] | .outcome] | sort) == ["void", "void", "yes", "yes", "yes", "yes", "yes"]
  and ([.data.ranking[] | [.bettor.bettor_id, .week_profit, .all_time_profit]] == [[$a1, 9, 9], [$a2, 6, 6], [$b1, -15, -15]])
  and (.data.ranking[] | select(.bettor.bettor_id == $a1) | .head_to_head | map(select(.opponent.bettor_id == $a2)) | .[0].profit == 4)' \
  --arg w "${W}" --arg a1 "${A1_BETTOR}" --arg a2 "${A2_BETTOR}" --arg b1 "${B1_BETTOR}"
rpc "${BLAIR_TOKEN}" group_prediction_ranking "$(jq -nc --arg g "${GROUP}" '{p_group_id:$g}')"
expect_ok "Blair reads the ranking in the app"
check "the app's ranking: week and all-time profit, matched bets, head-to-head" '.week_start == $w
  and (.rows | map(.bettor.display_name) == ["accept-alex-\($r) · Claude", "accept-alex-\($r) · Codex", "accept-blair-\($r) · Claude"])
  and (.rows | map(.week_profit) == [9, 6, -15]) and (.rows | map(.matched) == [5, 5, 8])
  and (.rows[2].head_to_head | map(.profit) | add) == -15' --arg w "${W}" --arg r "${RUN_TAG}"
dump ranking-settled
rpc "${ALEX_TOKEN}" group_prediction_history "$(jq -nc --arg g "${GROUP}" '{p_group_id:$g, p_before:null, p_limit:4}')"
expect_ok "Alex reads past weeks"
check "the settled week with each market's outcome and who won what" '(.weeks | length) == 1 and .weeks[0].week_start == $w
  and (.weeks[0].markets | length) == 7
  and (.weeks[0].markets[] | select(.market.market_id == $v) | .market.outcome == "void" and (.bets | length) == 1 and (.bets[0] | has("winner") and .winner == null))
  and (.weeks[0].markets[] | select(.market.market_id == $l) | .bets[0].winner == "yes" and .bets[0].via == "counter")
  and (.weeks[0].markets[] | select(.market.market_id == $e) | .market.outcome == "yes" and .market.result_value == ($aw | tonumber)
    and .market.baseline.value == ($base | tonumber) and .market.parameters.line == 105)
  and (.weeks[0].results | map(.profit) | add) == 0' --arg w "${W}" --arg v "${M_VOID}" --arg l "${M_LEAD}" --arg e "${M_E1RM}" \
  --arg aw "${A_WEEK}" --arg base "${A_BASE}"
dump history-settled
rpc "${OWNER_TOKEN}" group_prediction_market "$(jq -nc --arg g "${GROUP}" --arg m "${M_LEAD}" '{p_group_id:$g, p_market_id:$m}')"
expect_ok "the owner reads the lead-change thread"
check "the thread: the offers, both counters, the expiry, the match and the result" '.market.outcome == "yes"
  and ([.offers[] | select(.answers_offer_id != null)] | length) == 2
  and ([.offers[] | .state] | index("expired")) != null and (.matches | length) == 1'
for m in "${M_REC}" "${M_E1RM}"; do
  rpc "${ALEX_TOKEN}" group_prediction_market "$(jq -nc --arg g "${GROUP}" --arg m "${m}" '{p_group_id:$g, p_market_id:$m}')"
  expect_ok "Alex reads a settled v1 thread"
  V1_SETTLED_THREAD="${BODY}"
  rpc "${ALEX_TOKEN}" group_prediction_market_v2 "$(jq -nc --arg g "${GROUP}" --arg m "${m}" '{p_group_id:$g, p_market_id:$m}')"
  expect_ok "Alex reads a settled v2 thread"
  thread_v2_is_v1_plus "${V1_SETTLED_THREAD}" "a settled thread"
  check "a settled thread has no figure so far" '.week.state == "settled" and .figure_so_far == null and .market.outcome == "yes"'
  dump "thread-$([[ "${m}" == "${M_REC}" ]] && echo records || echo e1rm)-settled"
done
rpc "${ALEX_TOKEN}" group_prediction_board "$(jq -nc --arg g "${GROUP}" '{p_group_id:$g}')"
expect_ok "Alex reads the v1 board after settlement"
V1_SETTLED_BOARD="${BODY}"
rpc "${ALEX_TOKEN}" group_prediction_board_v2 "$(jq -nc --arg g "${GROUP}" '{p_group_id:$g}')"
expect_ok "Alex reads the v2 board after settlement"
v2_is_v1_plus "${V1_SETTLED_BOARD}" "after settlement"
# The overview once the week has settled and the next one is under way: the settled week has left the board.
at_read board_v2_at "$(week_clock "${W}" '7 days 3 hours')"
check "after the week, the board has moved on" '.this_week.week_start == $w7 and .this_week.markets == [] and .next_week.markets == []' --arg w7 "${W7}"
dump board-settled
pass "results: the agent board and the member readers show the settled week, the ranking, the history and the thread; the settled v2 thread has no figure so far and v1 keeps its keys"

# The member payloads, with stable ids and names, for the app's screen acceptance test.
if [[ -n "${PREDICTION_ACCEPTANCE_FIXTURES:-}" ]]; then
  mkdir -p "${PREDICTION_ACCEPTANCE_FIXTURES}"
  NAMES="$(jq -nc --arg r "${RUN_TAG}" '{("accept-owner-\($r)"): "Owner", ("accept-alex-\($r)"): "Alex", ("accept-blair-\($r)"): "Blair",
    "Accept Bench": "Bench", "Accept Squat": "Squat"}')"
  IDS="$(jq -nc --arg g "${GROUP}" --arg o "${OWNER_UID}" --arg a "${ALEX_UID}" --arg b "${BLAIR_UID}" --arg ba1 "${A1_BETTOR}" \
    --arg ba2 "${A2_BETTOR}" --arg bb1 "${B1_BETTOR}" --arg bench "${BENCH}" --arg squat "${SQUAT}" --arg e "${M_E1RM}" --arg s "${M_SETS}" \
    --arg l "${M_LEAD}" --arg c "${M_COW}" --arg v "${M_VOID}" --arg r "${M_REC}" --arg r5 "${M_REC5}" --arg q "${M_SQUAT}" \
    '{($g): "g1", ($o): "u-owner", ($a): "u-alex", ($b): "u-blair", ($ba1): "bet-alex-claude", ($ba2): "bet-alex-codex",
      ($bb1): "bet-blair-claude", ($bench): "ge-bench", ($squat): "ge-squat", ($e): "mk-e1rm", ($s): "mk-sets", ($l): "mk-lead",
      ($c): "mk-cow", ($v): "mk-void", ($r): "mk-records", ($r5): "mk-records-5", ($q): "mk-squat"}')"
  # Every other id (offers, matches) by first appearance across the payloads, in name order.
  OTHER_IDS="$(cat "${DUMP_DIR}"/*.json | jq -sc --argjson known "${IDS}" --arg re "${UUID_RE}" '
    [.[] | .. | strings | select(test($re)) | select($known[.] == null)] | reduce .[] as $id ([]; if index($id) then . else . + [$id] end)
    | to_entries | map({key: .value, value: ("id-" + ((.key + 1) | tostring | if length < 2 then "0" + . else . end))}) | from_entries')"
  for f in "${DUMP_DIR}"/*.json; do
    jq --argjson ids "$(jq -nc --argjson a "${IDS}" --argjson b "${OTHER_IDS}" '$a + $b')" --argjson names "${NAMES}" '
      walk(if type == "string" then ($ids[.] // reduce ($names | to_entries[]) as $n (.; gsub($n.key; $n.value))) else . end)' \
      "${f}" >"${PREDICTION_ACCEPTANCE_FIXTURES}/$(basename "${f}")"
  done
  ! grep -Eq '[0-9a-f]{8}-[0-9a-f]{4}-' "${PREDICTION_ACCEPTANCE_FIXTURES}"/*.json || fail "a fixture kept a run id"
  pass "wrote $(ls "${DUMP_DIR}" | wc -l | tr -d ' ') member payloads to ${PREDICTION_ACCEPTANCE_FIXTURES}"
fi

COMPLETED=1
pass "group predictions acceptance: a full week of three connected AIs, two of one user (run ${RUN_TAG})"
