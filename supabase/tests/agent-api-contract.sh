#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SUPABASE_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
# shellcheck disable=SC1091
source "${SUPABASE_DIR}/scripts/_common.sh"
# shellcheck disable=SC1091
source "${SUPABASE_DIR}/scripts/auth-fixture-constants.sh"

fail() {
  echo "[agent-api-test] FAIL: $*" >&2
  if [[ -n "${RESPONSE_BODY:-}" ]]; then
    echo "${RESPONSE_BODY}" >&2
  fi
  exit 1
}

require_command() {
  command -v "$1" >/dev/null 2>&1 || fail "$1 is required"
}

request() {
  local method="$1"
  local url="$2"
  local bearer="${3:-}"
  local api_key="${4:-}"
  local body="${5:-}"
  local content_type="${6:-application/json}"
  local response_file headers_file
  response_file="$(mktemp)"
  headers_file="$(mktemp)"
  local -a request_args=(
    --silent
    --show-error
    -X "${method}"
    -H "Accept: application/json"
    -D "${headers_file}"
    -o "${response_file}"
    -w "%{http_code}"
  )
  [[ -n "${bearer}" ]] && request_args+=(-H "Authorization: Bearer ${bearer}")
  [[ -n "${api_key}" ]] && request_args+=(-H "apikey: ${api_key}")
  if [[ -n "${body}" ]]; then
    request_args+=(-H "Content-Type: ${content_type}" --data "${body}")
  fi
  RESPONSE_STATUS="$(curl "${request_args[@]}" "${url}")"
  RESPONSE_BODY="$(cat "${response_file}")"
  RESPONSE_HEADERS="$(tr -d '\r' <"${headers_file}")"
  rm -f "${response_file}" "${headers_file}"
}

app_public_request() {
  local method="$1"
  local route="$2"
  local bearer="$3"
  local body="${4:-}"
  local response_file
  response_file="$(mktemp)"
  local -a request_args=(
    --silent
    --show-error
    -X "${method}"
    -H "Accept: application/json"
    -H "Accept-Profile: app_public"
    -H "Content-Profile: app_public"
    -H "Authorization: Bearer ${bearer}"
    -H "apikey: ${ANON_KEY}"
    -o "${response_file}"
    -w "%{http_code}"
  )
  if [[ -n "${body}" ]]; then
    request_args+=(-H "x-boga-sync-protocol: ${BOGA_TEST_SYNC_PROTOCOL:-8}" -H "Content-Type: application/json" --data "${body}")
  fi
  RESPONSE_STATUS="$(curl "${request_args[@]}" "${API_URL}/rest/v1/${route}")"
  RESPONSE_BODY="$(cat "${response_file}")"
  rm -f "${response_file}"
}

assert_status() {
  local expected="$1"
  local context="$2"
  [[ "${RESPONSE_STATUS}" == "${expected}" ]] ||
    fail "${context}: expected status ${expected}, got ${RESPONSE_STATUS}"
}

assert_non_2xx() {
  local context="$1"
  [[ ! "${RESPONSE_STATUS}" =~ ^2 ]] ||
    fail "${context}: expected a non-2xx response, got ${RESPONSE_STATUS}"
}

sign_in_password() {
  local email="$1"
  local password="$2"
  local payload
  payload="$(jq -nc --arg email "${email}" --arg password "${password}" \
    '{email: $email, password: $password}')"
  request POST "${API_URL}/auth/v1/token?grant_type=password" \
    "${ANON_KEY}" "${ANON_KEY}" "${payload}"
  assert_status "200" "password sign-in for ${email}"
  printf '%s' "${RESPONSE_BODY}" | jq -er '.access_token'
}

register_oauth_client() {
  local client_name="$1"
  local payload
  payload="$(jq -nc \
    --arg name "${client_name}" \
    --arg redirect "${OAUTH_REDIRECT_URI}" \
    '{
      client_name: $name,
      redirect_uris: [$redirect],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"]
    }')"
  request POST "${API_URL}/auth/v1/oauth/clients/register" "" "" "${payload}"
  assert_status "201" "dynamic OAuth client registration"
  printf '%s' "${RESPONSE_BODY}" | jq -er '.client_id'
}

mint_agent_token() {
  local user_email="$1"
  local user_password="$2"
  local client_name="$3"
  local app_token client_id verifier challenge location authorization_id
  local consent_payload redirect_url authorization_code token_payload
  local header_file body_file

  app_token="$(sign_in_password "${user_email}" "${user_password}")"
  client_id="$(register_oauth_client "${client_name}")"
  verifier="$(openssl rand -hex 48)"
  challenge="$(
    printf '%s' "${verifier}" |
      openssl dgst -sha256 -binary |
      openssl base64 -A |
      tr '+/' '-_' |
      tr -d '='
  )"

  header_file="$(mktemp)"
  body_file="$(mktemp)"
  RESPONSE_STATUS="$(
    curl --silent --show-error \
      --get \
      --max-redirs 0 \
      -D "${header_file}" \
      -o "${body_file}" \
      -w "%{http_code}" \
      --data-urlencode "client_id=${client_id}" \
      --data-urlencode "redirect_uri=${OAUTH_REDIRECT_URI}" \
      --data-urlencode "response_type=code" \
      --data-urlencode "scope=openid profile" \
      --data-urlencode "code_challenge=${challenge}" \
      --data-urlencode "code_challenge_method=S256" \
      --data-urlencode "state=agent-api-contract" \
      "${API_URL}/auth/v1/oauth/authorize"
  )"
  RESPONSE_BODY="$(cat "${body_file}")"
  location="$(
    tr -d '\r' <"${header_file}" |
      awk 'tolower($1) == "location:" {sub(/^[^:]+:[[:space:]]*/, ""); print; exit}'
  )"
  rm -f "${header_file}" "${body_file}"
  assert_status "302" "OAuth authorization start"
  authorization_id="$(printf '%s' "${location}" | sed -n 's/.*[?&]authorization_id=\([^&]*\).*/\1/p')"
  [[ "${authorization_id}" =~ ^[A-Za-z0-9_-]+$ ]] ||
    fail "OAuth authorization did not return an authorization identifier"

  request GET "${API_URL}/auth/v1/oauth/authorizations/${authorization_id}" \
    "${app_token}" "${ANON_KEY}"
  assert_status "200" "OAuth consent details"
  [[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.client.id')" == "${client_id}" ]] ||
    fail "OAuth consent details returned the wrong client"

  consent_payload='{"action":"approve"}'
  request POST "${API_URL}/auth/v1/oauth/authorizations/${authorization_id}/consent" \
    "${app_token}" "${ANON_KEY}" "${consent_payload}"
  assert_status "200" "explicit OAuth consent"
  redirect_url="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.redirect_url')"
  authorization_code="$(printf '%s' "${redirect_url}" | sed -n 's/.*[?&]code=\([^&]*\).*/\1/p')"
  [[ -n "${authorization_code}" ]] || fail "OAuth consent did not return a code"

  token_payload="$(
    curl --silent --show-error \
      -X POST \
      -H "Content-Type: application/x-www-form-urlencoded" \
      --data-urlencode "grant_type=authorization_code" \
      --data-urlencode "client_id=${client_id}" \
      --data-urlencode "code=${authorization_code}" \
      --data-urlencode "redirect_uri=${OAUTH_REDIRECT_URI}" \
      --data-urlencode "code_verifier=${verifier}" \
      "${API_URL}/auth/v1/oauth/token"
  )"
  AGENT_ACCESS_TOKEN="$(printf '%s' "${token_payload}" | jq -er '.access_token')" ||
    fail "OAuth token exchange did not return an access token"
  AGENT_REFRESH_TOKEN="$(printf '%s' "${token_payload}" | jq -er '.refresh_token')" ||
    fail "OAuth token exchange did not return a refresh token"
  AGENT_CLIENT_ID="${client_id}"
  APP_ACCESS_TOKEN="${app_token}"
}

make_expired_token() {
  node -e '
    const crypto = require("node:crypto");
    const token = process.argv[1];
    const parts = token.split(".");
    if (parts.length !== 3) process.exit(2);
    const header = { alg: "HS256", typ: "JWT" };
    const payload = JSON.parse(Buffer.from(parts[1], "base64url"));
    payload.exp = Math.floor(Date.now() / 1000) - 60;
    const encodedHeader = Buffer.from(JSON.stringify(header)).toString("base64url");
    const encodedPayload = Buffer.from(JSON.stringify(payload)).toString("base64url");
    const message = `${encodedHeader}.${encodedPayload}`;
    const signature = crypto
      .createHmac("sha256", "super-secret-jwt-token-with-at-least-32-characters-long")
      .update(message)
      .digest("base64url");
    process.stdout.write(`${message}.${signature}`);
  ' "$1"
}

run_psql() {
  local sql="$1"
  docker exec -i "${DB_CONTAINER}" psql -U postgres -v ON_ERROR_STOP=1 -Atq <<<"${sql}"
}

agent_get() {
  local route="$1"
  local token="${2:-${AGENT_ACCESS_TOKEN}}"
  request GET "${AGENT_API_BASE}/${route}" "${token}" ""
}

agent_post() {
  local route="$1"
  local body="$2"
  local idempotency_key="${3:-}"
  local token="${4:-${AGENT_ACCESS_TOKEN}}"
  local response_file
  response_file="$(mktemp)"
  local -a request_args=(
    --silent
    --show-error
    -X POST
    -H "Accept: application/json"
    -H "Authorization: Bearer ${token}"
    -H "Content-Type: application/json"
    -o "${response_file}"
    -w "%{http_code}"
  )
  [[ -n "${idempotency_key}" ]] && request_args+=(-H "Idempotency-Key: ${idempotency_key}")
  request_args+=(--data "${body}")
  RESPONSE_STATUS="$(curl "${request_args[@]}" "${AGENT_API_BASE}/${route}")"
  RESPONSE_BODY="$(cat "${response_file}")"
  rm -f "${response_file}"
}

agent_put() {
  local route="$1"
  local body="$2"
  local idempotency_key="${3:-}"
  local token="${4:-${AGENT_ACCESS_TOKEN}}"
  local response_file
  response_file="$(mktemp)"
  local -a request_args=(
    --silent
    --show-error
    -X PUT
    -H "Accept: application/json"
    -H "Authorization: Bearer ${token}"
    -H "Content-Type: application/json"
    -o "${response_file}"
    -w "%{http_code}"
  )
  [[ -n "${idempotency_key}" ]] && request_args+=(-H "Idempotency-Key: ${idempotency_key}")
  request_args+=(--data "${body}")
  RESPONSE_STATUS="$(curl "${request_args[@]}" "${AGENT_API_BASE}/${route}")"
  RESPONSE_BODY="$(cat "${response_file}")"
  rm -f "${response_file}"
}

agent_patch() {
  local route="$1"
  local body="$2"
  local idempotency_key="${3:-}"
  local token="${4:-${AGENT_ACCESS_TOKEN}}"
  local response_file
  response_file="$(mktemp)"
  local -a request_args=(
    --silent
    --show-error
    -X PATCH
    -H "Accept: application/json"
    -H "Authorization: Bearer ${token}"
    -H "Content-Type: application/json"
    -o "${response_file}"
    -w "%{http_code}"
  )
  [[ -n "${idempotency_key}" ]] && request_args+=(-H "Idempotency-Key: ${idempotency_key}")
  request_args+=(--data "${body}")
  RESPONSE_STATUS="$(curl "${request_args[@]}" "${AGENT_API_BASE}/${route}")"
  RESPONSE_BODY="$(cat "${response_file}")"
  rm -f "${response_file}"
}

# PostgREST against the default `public` schema (permission/receipt tables).
public_request() {
  local method="$1"
  local route="$2"
  local bearer="$3"
  local body="${4:-}"
  local response_file
  response_file="$(mktemp)"
  local -a request_args=(
    --silent
    --show-error
    -X "${method}"
    -H "Accept: application/json"
    -H "Accept-Profile: public"
    -H "Content-Profile: public"
    -H "Authorization: Bearer ${bearer}"
    -H "apikey: ${ANON_KEY}"
    -o "${response_file}"
    -w "%{http_code}"
  )
  if [[ -n "${body}" ]]; then
    request_args+=(-H "Content-Type: application/json" --data "${body}")
  fi
  RESPONSE_STATUS="$(curl "${request_args[@]}" "${API_URL}/rest/v1/${route}")"
  RESPONSE_BODY="$(cat "${response_file}")"
  rm -f "${response_file}"
}

fetch_grant_granted_at() {
  request GET "${API_URL}/auth/v1/user/oauth/grants" "${APP_ACCESS_TOKEN}" "${ANON_KEY}"
  assert_status "200" "oauth grants for the plan permission"
  printf '%s' "${RESPONSE_BODY}" |
    jq -er --arg cid "${AGENT_CLIENT_ID}" \
      '(if type == "array" then . else .grants end)[]
       | select((.client_id // .client.id) == $cid) | .granted_at'
}

# A failed run must not leave this slot's stack without Auth.
start_auth_container() {
  [[ "${AUTH_STOPPED:-0}" == "1" ]] || return 0
  docker start "${AUTH_CONTAINER}" >/dev/null
  for _ in $(seq 1 60); do
    request GET "${API_URL}/auth/v1/health" "" "${ANON_KEY}"
    if [[ "${RESPONSE_STATUS}" == "200" ]]; then
      AUTH_STOPPED=0
      return 0
    fi
    sleep 1
  done
  echo "[agent-api-test] Auth did not become healthy after restarting ${AUTH_CONTAINER}" >&2
  return 1
}

cleanup() {
  start_auth_container || true
  [[ -n "${RUN_TAG:-}" && -n "${USER_A_UUID:-}" && -n "${USER_B_UUID:-}" ]] || return 0
  run_psql "
    begin;
      set constraints all deferred;
      delete from public.agent_access_audit
        where owner_user_id in ('${USER_A_UUID}'::uuid, '${USER_B_UUID}'::uuid)
          and request_id like 'agent-api-${RUN_TAG}-%';
      delete from app_public.sessions s where s.owner_user_id in ('${USER_A_UUID}'::uuid, '${USER_B_UUID}'::uuid)
        and s.id in(select result_ids->>'session_id' from public.agent_plan_write_receipts
          where owner_user_id=s.owner_user_id and operation in ('start_workout','create_workout'));
      delete from public.agent_plan_write_receipts
        where owner_user_id in ('${USER_A_UUID}'::uuid, '${USER_B_UUID}'::uuid);
      delete from public.agent_workout_permissions
        where owner_user_id in ('${USER_A_UUID}'::uuid, '${USER_B_UUID}'::uuid);
      delete from public.agent_plan_permissions
        where owner_user_id in ('${USER_A_UUID}'::uuid, '${USER_B_UUID}'::uuid);
      delete from app_public.health_activities
        where user_id in ('${USER_A_UUID}'::uuid, '${USER_B_UUID}'::uuid)
          and external_id like 'agent-api-${RUN_TAG}-%';
      delete from app_public.training_notes
        where owner_user_id in ('${USER_A_UUID}'::uuid, '${USER_B_UUID}'::uuid)
          and (id like 'agent-api-${RUN_TAG}-%' or body like 'agent-api-${RUN_TAG} %'
            or session_id like 'agent-api-${RUN_TAG}-%' or set_id like 'agent-api-${RUN_TAG}-%'
            or activity_external_id like 'agent-api-${RUN_TAG}-%');
      delete from app_public.exercise_sets
        where owner_user_id in ('${USER_A_UUID}'::uuid, '${USER_B_UUID}'::uuid)
          and id like 'agent-api-${RUN_TAG}-%';
      delete from app_public.session_exercises
        where owner_user_id in ('${USER_A_UUID}'::uuid, '${USER_B_UUID}'::uuid)
          and id like 'agent-api-${RUN_TAG}-%';
      delete from app_public.sessions
        where owner_user_id in ('${USER_A_UUID}'::uuid, '${USER_B_UUID}'::uuid)
          and id like 'agent-api-${RUN_TAG}-%';
      delete from app_public.session_plan_uses
        where owner_user_id in ('${USER_A_UUID}'::uuid, '${USER_B_UUID}'::uuid);
      delete from app_public.session_plan_sets
        where owner_user_id in ('${USER_A_UUID}'::uuid, '${USER_B_UUID}'::uuid);
      delete from app_public.session_plan_exercises
        where owner_user_id in ('${USER_A_UUID}'::uuid, '${USER_B_UUID}'::uuid);
      delete from app_public.session_plans
        where owner_user_id in ('${USER_A_UUID}'::uuid, '${USER_B_UUID}'::uuid);
      delete from app_public.training_programmes
        where owner_user_id in ('${USER_A_UUID}'::uuid, '${USER_B_UUID}'::uuid);
      delete from app_public.exercise_muscle_mappings
        where owner_user_id in ('${USER_A_UUID}'::uuid, '${USER_B_UUID}'::uuid)
          and (id like 'agent-api-${RUN_TAG}-%' or id like 'map_agent-api-${RUN_TAG}-%'
            or exercise_definition_id in (select id from app_public.exercise_definitions
              where owner_user_id = '${USER_A_UUID}'::uuid and name like 'agent-api-${RUN_TAG} %'));
      delete from app_public.exercise_definitions
        where owner_user_id = '${USER_A_UUID}'::uuid and name like 'agent-api-${RUN_TAG} %';
      delete from app_public.body_weight_measurements
        where owner_user_id in ('${USER_A_UUID}'::uuid, '${USER_B_UUID}'::uuid)
          and id like 'agent-api-${RUN_TAG}-%';
      delete from app_public.muscle_groups
        where owner_user_id in ('${USER_A_UUID}'::uuid, '${USER_B_UUID}'::uuid)
          and id like 'agent-api-${RUN_TAG}-%';
      delete from app_public.exercise_definitions
        where owner_user_id in ('${USER_A_UUID}'::uuid, '${USER_B_UUID}'::uuid)
          and id like 'agent-api-${RUN_TAG}-%';
      delete from app_public.gyms
        where owner_user_id in ('${USER_A_UUID}'::uuid, '${USER_B_UUID}'::uuid)
          and id like 'agent-api-${RUN_TAG}-%';
      delete from app_public.groups where name like 'agent-api-${RUN_TAG} %';
      delete from app_public.group_prediction_bettors where user_id in ('${USER_A_UUID}'::uuid, '${USER_B_UUID}'::uuid);
      ${GP_RESTORE_SQL:-select 1;}
    commit;
  " >/dev/null 2>&1 || true
}

# Bash 3.2 hands the EXIT trap status 0 after an unbound-variable abort, so a
# run that never reached its last line fails here instead of passing.
COMPLETED=0
cleanup_with_status() {
  local status="$?"
  trap - EXIT
  if [[ ${status} -eq 0 && ${COMPLETED} -ne 1 ]]; then
    echo "[agent-api-test] FAIL: the run stopped before completing" >&2
    status=1
  fi
  cleanup
  exit "${status}"
}

require_command curl
require_command docker
require_command jq
require_command node
require_command openssl

load_supabase_status_env
DB_CONTAINER="$(resolve_db_container)"
# Service-role grant lookup ACLs and live consent transitions (transactional).
docker exec -i "${DB_CONTAINER}" psql -U postgres -v ON_ERROR_STOP=1 -q < "${SUPABASE_DIR}/tests/agent-active-oauth-grant.sql"
# shellcheck source=coach-handoff.sh
source "${SUPABASE_DIR}/tests/coach-handoff.sh"
AGENT_API_BASE="${API_URL}/functions/v1/agent-api/v1/agent"
OAUTH_REDIRECT_URI="http://127.0.0.1:43123/callback"
RUN_TAG="${AGENT_API_RUN_TAG:-$(date +%s)-$$-$RANDOM}"
RUN_TAG="$(printf '%s' "${RUN_TAG}" | tr -c 'a-zA-Z0-9-' '-')"
USER_A_UUID="$(run_psql "select subject_uuid from public.dev_fixture_principals where fixture_key = '${USER_A_FIXTURE_KEY}';")"
USER_B_UUID="$(run_psql "select subject_uuid from public.dev_fixture_principals where fixture_key = '${USER_B_FIXTURE_KEY}';")"
[[ -n "${USER_A_UUID}" && -n "${USER_B_UUID}" ]] ||
  fail "fixture users are not provisioned"
trap cleanup_with_status EXIT
cleanup

GYM_A="agent-api-${RUN_TAG}-gym-a"
EXERCISE_A="agent-api-${RUN_TAG}-exercise-a"
EXERCISE_A2="agent-api-${RUN_TAG}-exercise-a2"
EXERCISE_B="agent-api-${RUN_TAG}-exercise-b"
MUSCLE_A="agent-api-${RUN_TAG}-muscle-a"
MUSCLE_A2="agent-api-${RUN_TAG}-muscle-a2"
MUSCLE_B="agent-api-${RUN_TAG}-muscle-b"
MAPPING_A="agent-api-${RUN_TAG}-mapping-a"
SESSION_A="agent-api-${RUN_TAG}-session-a"
BLOCK_A="agent-api-${RUN_TAG}-block-a"
SET_A1="agent-api-${RUN_TAG}-set-a1"
SET_A2="agent-api-${RUN_TAG}-set-a2"
SET_A3="agent-api-${RUN_TAG}-set-a3-unperformed"
SET_A4="agent-api-${RUN_TAG}-set-a4-warm-up"
BLOCK_A2="agent-api-${RUN_TAG}-block-a2-warm-up-only"
SET_A2_W1="agent-api-${RUN_TAG}-set-a2-w1"
SET_A2_W2="agent-api-${RUN_TAG}-set-a2-w2"
NOW_MS="$(($(date +%s) * 1000))"
STARTED_MS="$((NOW_MS - 3600000))"
COMPLETED_MS="$((NOW_MS - 3000000))"

echo "[agent-api-test] seeding isolated user A/B training fixtures"
run_psql "
  begin;
    set constraints all deferred;
    insert into app_public.gyms
      (owner_user_id,id,name,created_at,updated_at,client_updated_at_ms)
    values
      ('${USER_A_UUID}'::uuid,'${GYM_A}','Agent A Gym',${NOW_MS},${NOW_MS},${NOW_MS});
    insert into app_public.exercise_definitions
      (owner_user_id,id,name,load_input_mode,created_at,updated_at,client_updated_at_ms)
    values
      ('${USER_A_UUID}'::uuid,'${EXERCISE_A}','Agent A Bench','total_load',${NOW_MS},${NOW_MS},${NOW_MS}),
      ('${USER_A_UUID}'::uuid,'${EXERCISE_A2}','Agent A Squat','per_side_load',${NOW_MS},${NOW_MS},${NOW_MS}),
      ('${USER_B_UUID}'::uuid,'${EXERCISE_B}','User B Secret Lift','total_load',${NOW_MS},${NOW_MS},${NOW_MS});
    insert into app_public.muscle_groups
      (owner_user_id,id,display_name,family_name,sort_order,is_editable,
       report_group,tracked,created_at,updated_at,client_updated_at_ms)
    values
      ('${USER_A_UUID}'::uuid,'${MUSCLE_A}','Pectorals','chest',0,0,
       null,1,${NOW_MS},${NOW_MS},${NOW_MS}),
      ('${USER_A_UUID}'::uuid,'${MUSCLE_A2}','Triceps','arms',1,0,
       'cm_arms',0,${NOW_MS},${NOW_MS},${NOW_MS}),
      ('${USER_B_UUID}'::uuid,'${MUSCLE_B}','User B Muscle','arms',0,0,
       null,1,${NOW_MS},${NOW_MS},${NOW_MS});
    insert into app_public.exercise_muscle_mappings
      (owner_user_id,id,exercise_definition_id,muscle_group_id,weight,role,
       created_at,updated_at,client_updated_at_ms)
    values
      ('${USER_A_UUID}'::uuid,'${MAPPING_A}','${EXERCISE_A}','${MUSCLE_A}',1.0,'primary',
       ${NOW_MS},${NOW_MS},${NOW_MS});
    insert into app_public.sessions
      (owner_user_id,id,gym_id,status,started_at,completed_at,duration_sec,
       created_at,updated_at,client_updated_at_ms)
    values
      ('${USER_A_UUID}'::uuid,'${SESSION_A}','${GYM_A}','completed',
       ${STARTED_MS},${COMPLETED_MS},600,${NOW_MS},${NOW_MS},${NOW_MS});
    insert into app_public.session_exercises
      (owner_user_id,id,session_id,exercise_definition_id,order_index,name,machine_name,
       created_at,updated_at,client_updated_at_ms)
    values
      ('${USER_A_UUID}'::uuid,'${BLOCK_A}','${SESSION_A}','${EXERCISE_A}',0,
       'Agent A Bench','Rack 1',${NOW_MS},${NOW_MS},${NOW_MS}),
      ('${USER_A_UUID}'::uuid,'${BLOCK_A2}','${SESSION_A}','${EXERCISE_A2}',1,
       'Agent A Squat',null,${NOW_MS},${NOW_MS},${NOW_MS});
    insert into app_public.exercise_sets
      (owner_user_id,id,session_exercise_id,order_index,weight_value,reps_value,set_type,
       performance_status,created_at,updated_at,client_updated_at_ms)
    values
      ('${USER_A_UUID}'::uuid,'${SET_A1}','${BLOCK_A}',0,'100','8','rir_2',
       null,${NOW_MS},${NOW_MS},${NOW_MS}),
      ('${USER_A_UUID}'::uuid,'${SET_A2}','${BLOCK_A}',1,'105','5',null,
       null,${NOW_MS},${NOW_MS},${NOW_MS}),
      ('${USER_A_UUID}'::uuid,'${SET_A3}','${BLOCK_A}',2,'200','10','rir_0',
       'unperformed',${NOW_MS},${NOW_MS},${NOW_MS}),
      -- A warm-up heavier than every working set: listed, never a stat.
      ('${USER_A_UUID}'::uuid,'${SET_A4}','${BLOCK_A}',3,'140','5','warm_up',
       null,${NOW_MS},${NOW_MS},${NOW_MS}),
      -- A warm-up-only exercise has no stat footprint for its session.
      ('${USER_A_UUID}'::uuid,'${SET_A2_W1}','${BLOCK_A2}',0,'60','10','warm_up',
       null,${NOW_MS},${NOW_MS},${NOW_MS}),
      ('${USER_A_UUID}'::uuid,'${SET_A2_W2}','${BLOCK_A2}',1,'100','5','warm_up',
       null,${NOW_MS},${NOW_MS},${NOW_MS});
  commit;
" >/dev/null

echo "[agent-api-test] minting a real OAuth access token through PKCE + consent"
mint_agent_token "${USER_A_EMAIL}" "${USER_A_PASSWORD}" "BoGa contract agent ${RUN_TAG}"
[[ -n "${AGENT_ACCESS_TOKEN}" && -n "${AGENT_CLIENT_ID}" && -n "${APP_ACCESS_TOKEN}" ]] ||
  fail "OAuth fixture did not produce required credentials"

echo "[agent-api-test] checking grant RPC isolation and repeated OAuth sessions"
GRANT_CHECK_BODY="$(jq -nc --arg owner "${USER_A_UUID}" --arg client "${AGENT_CLIENT_ID}" '{p_owner:$owner,p_client_id:$client}')"
for GRANT_CALLER in "${ANON_KEY}" "${APP_ACCESS_TOKEN}" "${AGENT_ACCESS_TOKEN}"; do
  public_request POST "rpc/agent_active_oauth_grant" "${GRANT_CALLER}" "${GRANT_CHECK_BODY}"
  assert_non_2xx "direct grant RPC access is server-only"
done
for _ in 1 2 3; do
  agent_get "session"
  assert_status "200" "repeated freshly-issued OAuth session"
done

echo "[agent-api-test] verifying profile privacy and user A exercise retrieval"
agent_get "profile"
assert_status "200" "training profile"
printf '%s' "${RESPONSE_BODY}" | jq -e '
  .data.units.load == "kg"
  and .data.timezone == "UTC"
  and (.data.active_gyms | map(.name) | index("Agent A Gym")) != null
  and (.data.available_equipment | index("Rack 1")) != null
  and (tostring | test("user_a.local@example.test|billing|password"; "i") | not)
' >/dev/null || fail "training profile leaked account data or omitted training context"

agent_get "exercises?query=Agent%20A&limit=10"
assert_status "200" "user A exercise search"
printf '%s' "${RESPONSE_BODY}" | jq -e \
  --arg a "${EXERCISE_A}" \
  --arg a2 "${EXERCISE_A2}" \
  --arg b "${EXERCISE_B}" '
    (.data.exercises | map(.id) | index($a)) != null
    and (.data.exercises | map(.id) | index($a2)) != null
    and (.data.exercises | map(.id) | index($b)) == null
  ' >/dev/null || fail "exercise search crossed the ownership boundary"

echo "[agent-api-test] verifying owned context, calculations, units, and ISO timestamps"
agent_get "exercises/${EXERCISE_A}/context?recent_sessions=5"
assert_status "200" "owned exercise context"
printf '%s' "${RESPONSE_BODY}" | jq -e \
  --arg exercise "${EXERCISE_A}" '
    .data.exercise.id == $exercise
    and (.data.recent_performances[0].sets | map(.set_type)) == ["rir_2", null, "warm_up"]
    and (.data.recent_performances[0].sets | map(.performance_status) | all(. == null))
    and .data.recent_performances[0].volume.unit == "kg_reps"
    and .data.personal_records.estimated_one_rep_max.unit == "kg"
    and (.data.last_performed_at | test("^[0-9]{4}-[0-9]{2}-[0-9]{2}T"))
    and (.data.unavailable_fields | index("user_authored_training_notes")) == null
    and .data.training_notes == [] and .data.training_notes_truncated == false
  ' >/dev/null || fail "exercise context schema/calculations are incomplete"

echo "[agent-api-test] verifying cross-owner IDs are indistinguishable from missing IDs"
agent_get "exercises/${EXERCISE_B}/context"
assert_status "404" "cross-owner exercise context"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.error.code')" == "NOT_FOUND" ]] ||
  fail "cross-owner context did not return the stable not-found envelope"
agent_get "exercises/agent-api-${RUN_TAG}-missing/context"
assert_status "404" "missing exercise context"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.error.code')" == "NOT_FOUND" ]] ||
  fail "missing context did not match cross-owner not-found behavior"

# The bucketing, ranking, windows and Today's Plan parity are the pure
# builder's, in apps/mobile/__tests__/agent-api-training-status.test.ts. Here:
# the route's reads, ownership and shape, before any write permission exists.
echo "[agent-api-test] verifying the training status is owner-scoped, read-only and bounded"
COMPLETED_DAY="$(node -e "process.stdout.write(new Date(${COMPLETED_MS}).toISOString().slice(0, 10))")"
agent_get "training-status"
assert_status "200" "training status without write permission"
printf '%s' "${RESPONSE_BODY}" | jq -e \
  --arg day "${COMPLETED_DAY}" \
  --arg muscle "${MUSCLE_A}" \
  --arg untracked "${MUSCLE_A2}" \
  --arg exercise "${EXERCISE_A}" \
  --arg warmup_only "${EXERCISE_A2}" '
    .data as $s
    | ($s.muscles | map(select(.id == $muscle)) | first) as $m
    | ($s.favourite_exercises | map(select(.exercise_id == $exercise)) | first) as $f
    | $s.metric_revision == "working_sets_v11"
    and $s.time_zone == "UTC"
    and $s.complete == true
    and ($s.today | test("^[0-9]{4}-[0-9]{2}-[0-9]{2}$"))
    and ($s.targets.mode == "single" or $s.targets.mode == "per_muscle")
    and ($s.targets.default_weekly_sets | type) == "number"
    and ($s.targets.revision | type) == "number"
    and ($s.counts_secondary_sets | type) == "boolean"
    and ($s.volume_primary_only | type) == "boolean"
    and $m != null
    and ($m.weekly_target | type) == "number"
    and ([$m.recovery_days[].sets // 0] | add) + ($m.today_sets // 0) == 2
    and $m.last_trained_on == $day
    and ($m.weekly_sets_last_4_weeks | length) == 4
    and ($s.muscles | map(.id) | index($untracked)) == null
    and $f.sessions_28d == 1
    and $f.last_done_on == $day
    and ($f.best_e1rm_kg.last_28d | type) == "number"
    and $f.best_e1rm_kg.previous_28d == null
    and $f.record_history_complete == true
    and ($s.favourite_exercises | map(.exercise_id) | index($warmup_only)) == null
  ' >/dev/null || fail "training status shape or figures are wrong"
printf '%s' "${RESPONSE_BODY}" | jq -e \
  --arg exercise_b "${EXERCISE_B}" --arg muscle_b "${MUSCLE_B}" '
    tostring | (contains($exercise_b) or contains($muscle_b)) | not
  ' >/dev/null || fail "training status crossed the ownership boundary"
agent_get "training-status?days=7"
assert_status "400" "training status takes no inputs"
[[ "$(run_psql "select count(*) from public.agent_access_audit
  where owner_user_id = '${USER_A_UUID}'::uuid and oauth_client_id = '${AGENT_CLIENT_ID}'
    and tool_name = 'get_training_status' and http_status = 200;")" -ge 1 ]] ||
  fail "training status was not audited under its tool name"

echo "[agent-api-test] verifying identity inputs and bounded pagination"
agent_get "exercises?user_id=${USER_B_UUID}"
assert_status "400" "caller-supplied user_id"
agent_get "exercises?owner_user_id=${USER_B_UUID}"
assert_status "400" "caller-supplied owner_user_id"
agent_get "exercises?limit=51"
assert_status "400" "exercise maximum limit"
agent_get "workouts/recent?limit=26"
assert_status "400" "workout maximum limit"
agent_get "exercises?query=Agent%20A&limit=1"
assert_status "200" "first exercise page"
FIRST_EXERCISE_ID="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.exercises[0].id')"
NEXT_CURSOR="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.next_cursor')"
[[ -n "${NEXT_CURSOR}" && "${NEXT_CURSOR}" != "null" ]] ||
  fail "bounded exercise page did not return a cursor"
agent_get "exercises?query=Agent%20A&limit=1&cursor=${NEXT_CURSOR}"
assert_status "200" "second exercise page"
SECOND_EXERCISE_ID="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.exercises[0].id')"
[[ "${FIRST_EXERCISE_ID}" != "${SECOND_EXERCISE_ID}" ]] ||
  fail "exercise cursor repeated the first page"

agent_get "workouts/recent?limit=1"
assert_status "200" "recent workouts"
printf '%s' "${RESPONSE_BODY}" | jq -e \
  --arg session "${SESSION_A}" '
    .data.workouts[0].id == $session
    and .data.workouts[0].total_volume.unit == "kg_reps"
    and (.data.workouts[0].completed_at | test("^[0-9]{4}-[0-9]{2}-[0-9]{2}T"))
  ' >/dev/null || fail "recent workout response is not compact and explicit"

echo "[agent-api-test] verifying exact keyset-paginated exercise history"
agent_get "exercises/${EXERCISE_A}/history?limit=1"
assert_status "200" "first exercise history page"
HISTORY_FIRST_SET_ID="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.sets[0].id')"
HISTORY_NEXT_CURSOR="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.next_cursor')"
[[ -n "${HISTORY_NEXT_CURSOR}" && "${HISTORY_NEXT_CURSOR}" != "null" ]] ||
  fail "first exercise history page did not return a cursor"
printf '%s' "${RESPONSE_BODY}" | jq -e \
  --arg session "${SESSION_A}" \
  --arg set "${SET_A1}" '
    .data.sets[0].id == $set
    and .data.sets[0].session_id == $session
    and .data.sets[0].load.value == 100
    and .data.sets[0].reps == 8
    and .data.sets[0].set_type == "rir_2"
    and .data.sets[0].volume.unit == "kg_reps"
    and (.data.sets[0].session_completed_at | test("^[0-9]{4}-[0-9]{2}-[0-9]{2}T"))
  ' >/dev/null || fail "first exercise history set payload is invalid"

agent_get "exercises/${EXERCISE_A}/history?limit=1&cursor=${HISTORY_NEXT_CURSOR}"
assert_status "200" "second exercise history page"
HISTORY_SECOND_SET_ID="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.sets[0].id')"
[[ "${HISTORY_FIRST_SET_ID}" != "${HISTORY_SECOND_SET_ID}" ]] ||
  fail "exercise history cursor repeated the first page"
[[ "${HISTORY_SECOND_SET_ID}" == "${SET_A2}" ]] ||
  fail "second exercise history page was not SET_A2"

# Cross-owner and missing exercise history
agent_get "exercises/${EXERCISE_B}/history"
assert_status "404" "cross-owner exercise history"
agent_get "exercises/agent-api-${RUN_TAG}-missing/history"
assert_status "404" "missing exercise history"

echo "[agent-api-test] verifying exact completed workout detail"
agent_get "workouts/${SESSION_A}?limit=1"
assert_status "200" "workout detail first page"
WORKOUT_FIRST_SET_ID="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.workout.sets[0].id')"
WORKOUT_NEXT_CURSOR="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.workout.next_cursor')"
[[ -n "${WORKOUT_NEXT_CURSOR}" && "${WORKOUT_NEXT_CURSOR}" != "null" ]] ||
  fail "workout detail first page did not return a cursor"
printf '%s' "${RESPONSE_BODY}" | jq -e \
  --arg session "${SESSION_A}" \
  --arg gym "Agent A Gym" \
  --arg set "${SET_A1}" '
    .data.workout.id == $session
    and .data.workout.gym.name == $gym
    and .data.workout.total_volume.unit == "kg_reps"
    and (.data.workout.completed_at | test("^[0-9]{4}-[0-9]{2}-[0-9]{2}T"))
    and (.data.workout.exercises | length) == 2
    and .data.workout.sets[0].id == $set
  ' >/dev/null || fail "workout detail payload is invalid"

agent_get "workouts/${SESSION_A}?limit=1&cursor=${WORKOUT_NEXT_CURSOR}"
assert_status "200" "workout detail second page"
WORKOUT_SECOND_SET_ID="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.workout.sets[0].id')"
[[ "${WORKOUT_FIRST_SET_ID}" != "${WORKOUT_SECOND_SET_ID}" ]] ||
  fail "workout detail cursor repeated the first page"
[[ "${WORKOUT_SECOND_SET_ID}" == "${SET_A2}" ]] ||
  fail "second workout detail page was not SET_A2"

# Missing workout detail
agent_get "workouts/agent-api-${RUN_TAG}-missing"
assert_status "404" "missing workout detail"

echo "[agent-api-test] verifying equal order_index set pagination preserves sets via set_id tie-breaker"
EXERCISE_EQ="agent-api-${RUN_TAG}-exercise-eq"
EQ_SESSION="agent-api-${RUN_TAG}-eq-session"
EQ_BLOCK="agent-api-${RUN_TAG}-eq-block"
EQ_SET_1="agent-api-${RUN_TAG}-eq-set-1"
EQ_SET_2="agent-api-${RUN_TAG}-eq-set-2"
run_psql "
  begin;
    set constraints all deferred;
    insert into app_public.exercise_definitions
      (owner_user_id,id,name,load_input_mode,created_at,updated_at,client_updated_at_ms)
    values
      ('${USER_A_UUID}'::uuid,'${EXERCISE_EQ}','Agent A Overhead','total_load',${NOW_MS},${NOW_MS},${NOW_MS});
    insert into app_public.sessions
      (owner_user_id,id,gym_id,status,started_at,completed_at,duration_sec,
       created_at,updated_at,client_updated_at_ms)
    values
      ('${USER_A_UUID}'::uuid,'${EQ_SESSION}','${GYM_A}','completed',
       $((NOW_MS - 5000000)),$((NOW_MS - 4500000)),300,${NOW_MS},${NOW_MS},${NOW_MS});
    insert into app_public.session_exercises
      (owner_user_id,id,session_id,exercise_definition_id,order_index,name,machine_name,
       created_at,updated_at,client_updated_at_ms)
    values
      ('${USER_A_UUID}'::uuid,'${EQ_BLOCK}','${EQ_SESSION}','${EXERCISE_EQ}',0,
       'Agent A Overhead',null,${NOW_MS},${NOW_MS},${NOW_MS});
    insert into app_public.exercise_sets
      (owner_user_id,id,session_exercise_id,order_index,weight_value,reps_value,set_type,
       performance_status,created_at,updated_at,client_updated_at_ms)
    values
      ('${USER_A_UUID}'::uuid,'${EQ_SET_1}','${EQ_BLOCK}',0,'110','5',null,
       null,${NOW_MS},${NOW_MS},${NOW_MS}),
      ('${USER_A_UUID}'::uuid,'${EQ_SET_2}','${EQ_BLOCK}',0,'115','5',null,
       null,${NOW_MS},${NOW_MS},${NOW_MS});
  commit;
" >/dev/null

agent_get "workouts/${EQ_SESSION}?limit=1"
assert_status "200" "equal order_index workout detail page 1"
EQ_PAGE1_SET_ID="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.workout.sets[0].id')"
EQ_PAGE1_CURSOR="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.workout.next_cursor')"
[[ "${EQ_PAGE1_SET_ID}" == "${EQ_SET_1}" ]] || fail "expected page 1 to return EQ_SET_1"
[[ -n "${EQ_PAGE1_CURSOR}" && "${EQ_PAGE1_CURSOR}" != "null" ]] || fail "expected page 1 to return a cursor"

agent_get "workouts/${EQ_SESSION}?limit=1&cursor=${EQ_PAGE1_CURSOR}"
assert_status "200" "equal order_index workout detail page 2"
EQ_PAGE2_SET_ID="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.workout.sets[0].id')"
[[ "${EQ_PAGE2_SET_ID}" == "${EQ_SET_2}" ]] || fail "equal order_index workout detail page 2 did not return EQ_SET_2"

agent_get "exercises/${EXERCISE_EQ}/history?limit=1"
assert_status "200" "history with EQ_SESSION page 1"
EQ_HIST_PAGE1_SET_ID="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.sets[0].id')"
EQ_HIST_PAGE1_CURSOR="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.next_cursor')"
[[ "${EQ_HIST_PAGE1_SET_ID}" == "${EQ_SET_1}" ]] || fail "expected history page 1 to return latest completed set EQ_SET_1"

agent_get "exercises/${EXERCISE_EQ}/history?limit=1&cursor=${EQ_HIST_PAGE1_CURSOR}"
assert_status "200" "history with EQ_SESSION page 2"
EQ_HIST_PAGE2_SET_ID="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.sets[0].id')"
[[ "${EQ_HIST_PAGE2_SET_ID}" == "${EQ_SET_2}" ]] || fail "equal order_index history page 2 did not return EQ_SET_2 via tie-breaker"

echo "[agent-api-test] verifying warm-ups are listed but feed no derived figure"
agent_get "exercises/${EXERCISE_A}/context"
assert_status "200" "working-set exercise context"
printf '%s' "${RESPONSE_BODY}" | jq -e '
  .data.metric_revision == "working_sets_v11"
  and .data.recent_performances[0].volume.value == 1325
  and .data.recent_performances[0].volume.eligible_set_count == 2
  and .data.recent_performances[0].estimated_one_rep_max.value < 140
  and .data.recent_performances[0].sets[2].set_type == "warm_up"
  and .data.recent_performances[0].sets[2].volume.value == 700
  and .data.recent_performances[0].sets[2].estimated_one_rep_max.value > 140
  and .data.personal_records.top_weight.value == 105
  and .data.personal_records.estimated_one_rep_max.value < 140
  and .data.personal_records.max_session_volume.value == 1325
  and .data.volume_series[-1].value == 1325
' >/dev/null || fail "a heavier warm-up leaked into exercise-context figures"
agent_get "exercises/${EXERCISE_A2}/context"
assert_status "200" "warm-up-only exercise context"
printf '%s' "${RESPONSE_BODY}" | jq -e '
  .data.recent_performances == []
  and .data.volume_series == []
  and .data.last_performed_at == null
  and .data.personal_records.estimated_one_rep_max == null
  and .data.personal_records.top_weight == null
  and .data.personal_records.max_session_volume == null
  and .data.personal_records.excluded_incomplete_volume_sessions == 0
' >/dev/null || fail "a warm-up-only session left a stat footprint"
agent_get "workouts/recent?limit=1"
assert_status "200" "working-set recent workouts"
printf '%s' "${RESPONSE_BODY}" | jq -e '
  .data.metric_revision == "working_sets_v11"
  and .data.workouts[0].exercise_count == 1
  and (.data.workouts[0].exercises | length) == 2
  and .data.workouts[0].completed_set_count == 2
  and .data.workouts[0].total_volume.value == 1325
  and .data.workouts[0].total_volume.eligible_set_count == 2
  and .data.workouts[0].exercises[0].set_count == 2
  and .data.workouts[0].exercises[0].volume.value == 1325
  and .data.workouts[0].exercises[1].set_count == 0
  and .data.workouts[0].exercises[1].volume.value == 0
' >/dev/null || fail "warm-ups leaked into workout counts or volume"

echo "[agent-api-test] verifying a split exercise reports the whole exercise unless a gym is named"
GYM_SPLIT="agent-api-${RUN_TAG}-gym-split"
GYM_SPLIT_WARMUP="agent-api-${RUN_TAG}-gym-warmup"
EXERCISE_SPLIT="agent-api-${RUN_TAG}-exercise-split"
SPLIT_WARMUP_SESSION="agent-api-${RUN_TAG}-split-warmup-session"
SPLIT_HOME_SESSION="agent-api-${RUN_TAG}-split-home-session"
SPLIT_NONE_SESSION="agent-api-${RUN_TAG}-split-none-session"
SPLIT_AWAY_SESSION="agent-api-${RUN_TAG}-split-away-session"
run_psql "
  begin;
    set constraints all deferred;
    insert into app_public.gyms
      (owner_user_id,id,name,created_at,updated_at,client_updated_at_ms)
    values
      ('${USER_A_UUID}'::uuid,'${GYM_SPLIT}','Agent A Away Gym',${NOW_MS},${NOW_MS},${NOW_MS}),
      ('${USER_A_UUID}'::uuid,'${GYM_SPLIT_WARMUP}','Agent A Warm-Up Gym',${NOW_MS},${NOW_MS},${NOW_MS});
    insert into app_public.exercise_definitions
      (owner_user_id,id,name,load_input_mode,split_by_gym,created_at,updated_at,client_updated_at_ms)
    values
      ('${USER_A_UUID}'::uuid,'${EXERCISE_SPLIT}','Agent A Split Row','total_load',true,
       ${NOW_MS},${NOW_MS},${NOW_MS});
    insert into app_public.sessions
      (owner_user_id,id,gym_id,status,started_at,completed_at,duration_sec,
       created_at,updated_at,client_updated_at_ms)
    values
      -- The heaviest history is the oldest gym, so a reader that pooled its
      -- gyms' records would report 200 kg for every gym.
      ('${USER_A_UUID}'::uuid,'${SPLIT_HOME_SESSION}','${GYM_A}','completed',
       $((NOW_MS - 9100000)),$((NOW_MS - 9000000)),600,${NOW_MS},${NOW_MS},${NOW_MS}),
      ('${USER_A_UUID}'::uuid,'${SPLIT_NONE_SESSION}',null,'completed',
       $((NOW_MS - 6100000)),$((NOW_MS - 6000000)),600,${NOW_MS},${NOW_MS},${NOW_MS}),
      ('${USER_A_UUID}'::uuid,'${SPLIT_AWAY_SESSION}','${GYM_SPLIT}','completed',
       $((NOW_MS - 5100000)),$((NOW_MS - 5000000)),600,${NOW_MS},${NOW_MS},${NOW_MS}),
      -- This exercise's newest session, and warm-ups only: no stat footprint,
      -- so its gym is not listed as a bucket.
      ('${USER_A_UUID}'::uuid,'${SPLIT_WARMUP_SESSION}','${GYM_SPLIT_WARMUP}','completed',
       $((NOW_MS - 4100000)),$((NOW_MS - 4000000)),600,${NOW_MS},${NOW_MS},${NOW_MS});
    insert into app_public.session_exercises
      (owner_user_id,id,session_id,exercise_definition_id,order_index,name,machine_name,
       created_at,updated_at,client_updated_at_ms)
    values
      ('${USER_A_UUID}'::uuid,'${SPLIT_HOME_SESSION}-block','${SPLIT_HOME_SESSION}','${EXERCISE_SPLIT}',0,
       'Agent A Split Row',null,${NOW_MS},${NOW_MS},${NOW_MS}),
      ('${USER_A_UUID}'::uuid,'${SPLIT_NONE_SESSION}-block','${SPLIT_NONE_SESSION}','${EXERCISE_SPLIT}',0,
       'Agent A Split Row',null,${NOW_MS},${NOW_MS},${NOW_MS}),
      ('${USER_A_UUID}'::uuid,'${SPLIT_AWAY_SESSION}-block','${SPLIT_AWAY_SESSION}','${EXERCISE_SPLIT}',0,
       'Agent A Split Row',null,${NOW_MS},${NOW_MS},${NOW_MS}),
      ('${USER_A_UUID}'::uuid,'${SPLIT_WARMUP_SESSION}-block','${SPLIT_WARMUP_SESSION}','${EXERCISE_SPLIT}',0,
       'Agent A Split Row',null,${NOW_MS},${NOW_MS},${NOW_MS});
    insert into app_public.exercise_sets
      (owner_user_id,id,session_exercise_id,order_index,weight_value,reps_value,set_type,
       performance_status,created_at,updated_at,client_updated_at_ms)
    values
      ('${USER_A_UUID}'::uuid,'${SPLIT_HOME_SESSION}-set','${SPLIT_HOME_SESSION}-block',0,'200','5',null,
       null,${NOW_MS},${NOW_MS},${NOW_MS}),
      ('${USER_A_UUID}'::uuid,'${SPLIT_NONE_SESSION}-set','${SPLIT_NONE_SESSION}-block',0,'150','5',null,
       null,${NOW_MS},${NOW_MS},${NOW_MS}),
      ('${USER_A_UUID}'::uuid,'${SPLIT_AWAY_SESSION}-set','${SPLIT_AWAY_SESSION}-block',0,'100','5',null,
       null,${NOW_MS},${NOW_MS},${NOW_MS}),
      ('${USER_A_UUID}'::uuid,'${SPLIT_AWAY_SESSION}-set-2','${SPLIT_AWAY_SESSION}-block',1,'95','5',null,
       null,${NOW_MS},${NOW_MS},${NOW_MS}),
      ('${USER_A_UUID}'::uuid,'${SPLIT_WARMUP_SESSION}-set','${SPLIT_WARMUP_SESSION}-block',0,'250','3','warm_up',
       null,${NOW_MS},${NOW_MS},${NOW_MS});
  commit;
" >/dev/null

agent_get "exercises/${EXERCISE_SPLIT}/context"
assert_status "200" "split exercise context"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg away "${GYM_SPLIT}" --arg home "${GYM_A}" \
  --arg warmup "${GYM_SPLIT_WARMUP}" '
  .data.exercise.split_by_gym == true
  # Unset gym_bucket is the whole exercise, so no single gym owns the response.
  and (.data.exercise | has("gym") | not)
  and (.data.exercise.gym_buckets | length) == 2
  # No-gym sessions are never a bucket: they count only in the whole exercise.
  and (.data.exercise.gym_buckets | map(.gym.id)) == [$away, $home]
  and (.data.exercise.gym_buckets[0].gym.name == "Agent A Away Gym")
  # Every gym reports its own records beside the whole exercise.
  and (.data.exercise.gym_buckets | map(.personal_records.top_weight.value)) == [100, 200]
  and (.data.exercise.gym_buckets | map(.session_count)) == [1, 1]
  # The newest session is warm-ups only, so its gym is not listed and its
  # 250 kg never becomes a record.
  and (.data.exercise.gym_buckets | map(.gym.id) | index($warmup)) == null
  and (.data.exercise | has("gym_buckets_truncated") | not)
  # The whole exercise holds every gym and the no-gym session, each labelled.
  and (.data.recent_performances | map(.session_id)) == [
    "'"${SPLIT_AWAY_SESSION}"'", "'"${SPLIT_NONE_SESSION}"'", "'"${SPLIT_HOME_SESSION}"'"]
  and (.data.recent_performances | map(.gym.id // null)) == [$away, null, $home]
  and (.data.recent_performances | map(has("gym")) | all)
  and .data.personal_records.top_weight.value == 200
  # The volume series runs oldest first and names the gym of each point too.
  and (.data.volume_series | map(.gym.id // null)) == [$home, null, $away]
  and (.data.volume_series | map(has("gym")) | all)
' >/dev/null || fail "split exercise context did not report the whole exercise beside each gym"

agent_get "exercises/${EXERCISE_SPLIT}/context?gym_bucket=${GYM_A}"
assert_status "200" "split exercise context for a named gym"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg home "${GYM_A}" '
  .data.exercise.gym.id == $home
  and (.data.exercise.gym_buckets | length) == 2
  and (.data.recent_performances | map(.gym.id)) == [$home]
  and .data.personal_records.top_weight.value == 200
' >/dev/null || fail "gym_bucket did not select the named gym"

agent_get "exercises/${EXERCISE_SPLIT}/context?gym_bucket=${GYM_SPLIT}"
assert_status "200" "split exercise context for the newest gym"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg away "${GYM_SPLIT}" '
  .data.exercise.gym.id == $away
  and (.data.recent_performances | length) == 1
  and .data.personal_records.top_weight.value == 100
' >/dev/null || fail "gym_bucket pooled another gym into the named one"

# The sessions with no gym are no longer a bucket, so the old selector fails
# loud instead of returning figures a caller would misread.
agent_get "exercises/${EXERCISE_SPLIT}/context?gym_bucket=none"
assert_status "400" "gym_bucket=none on split exercise context"
printf '%s' "${RESPONSE_BODY}" | jq -e '
  .error.code == "INVALID_ARGUMENT" and (.error.message | test("whole exercise"))
' >/dev/null || fail "gym_bucket=none did not explain that no-gym sessions count in the whole exercise"

agent_get "exercises/${EXERCISE_SPLIT}/history"
assert_status "200" "split exercise history"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg away "${GYM_SPLIT}" --arg home "${GYM_A}" \
  --arg warmup "${GYM_SPLIT_WARMUP}" '
  # Paging does not partition by gym: one page, every gym, each set labelled.
  (.data.exercise | has("gym") | not)
  and (.data.exercise | has("gym_buckets") | not)
  and (.data.exercise | has("gym_buckets_truncated") | not)
  and (.data.sets | length) == 5
  # Raw history keeps every performed set, warm-up included, newest first.
  and (.data.sets | map(.gym.id // null)) == [$warmup, $away, $away, null, $home]
  and .data.next_cursor == null
' >/dev/null || fail "split exercise history partitioned its page by gym"

agent_get "exercises/${EXERCISE_SPLIT}/history?gym_bucket=none"
assert_status "400" "gym_bucket=none on split exercise history"

# An unfiltered drain walks every gym in one chronological stream; a filtered
# one keeps its filter even when the caller stops repeating gym_bucket.
agent_get "exercises/${EXERCISE_SPLIT}/history?limit=2"
assert_status "200" "unfiltered history page 1"
ALL_CURSOR="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.next_cursor')"
[[ -n "${ALL_CURSOR}" && "${ALL_CURSOR}" != "null" ]] || fail "a five-set history returned no cursor"
agent_get "exercises/${EXERCISE_SPLIT}/history?limit=3&cursor=${ALL_CURSOR}"
assert_status "200" "unfiltered history page 2"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg away "${GYM_SPLIT}" --arg home "${GYM_A}" '
  (.data.sets | map(.gym.id // null)) == [$away, null, $home]
  and .data.next_cursor == null
' >/dev/null || fail "an unfiltered cursor did not keep walking every gym"

agent_get "exercises/${EXERCISE_SPLIT}/history?gym_bucket=${GYM_SPLIT}&limit=1"
assert_status "200" "filtered history page 1"
AWAY_CURSOR="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.next_cursor')"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg away "${GYM_SPLIT}" '
  .data.exercise.gym.id == $away and (.data.sets | length) == 1
' >/dev/null || fail "gym_bucket did not filter the first page"
[[ -n "${AWAY_CURSOR}" && "${AWAY_CURSOR}" != "null" ]] || fail "the filtered two-set bucket returned no cursor"
agent_get "exercises/${EXERCISE_SPLIT}/history?limit=1&cursor=${AWAY_CURSOR}"
assert_status "200" "filtered history page 2 without gym_bucket"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg away "${GYM_SPLIT}" '
  .data.exercise.gym.id == $away
  and (.data.sets | map(.gym.id)) == [$away]
  and .data.sets[0].session_id == "'"${SPLIT_AWAY_SESSION}"'"
' >/dev/null || fail "following a filtered cursor left its gym"
agent_get "exercises/${EXERCISE_SPLIT}/history?limit=1&cursor=${AWAY_CURSOR}&gym_bucket=${GYM_A}"
assert_status "400" "cursor and gym_bucket naming different buckets"
printf '%s' "${RESPONSE_BODY}" | jq -e '.error.message | test("does not match the cursor")' >/dev/null ||
  fail "a cursor for one gym and gym_bucket for another did not conflict"
# A cursor pinned to the old no-gym bucket (gym_bucket: null) names a bucket
# that no longer exists; it is rejected, never widened to every gym.
NO_GYM_CURSOR="$(printf '%s' "${AWAY_CURSOR}" | tr '_-' '/+' | awk '{ while (length($0) % 4) $0 = $0 "="; print }' |
  jq -Rr '@base64d | fromjson | .gym_bucket = null | tojson | @base64' | tr '+/' '-_' | tr -d '=')"
agent_get "exercises/${EXERCISE_SPLIT}/history?limit=1&cursor=${NO_GYM_CURSOR}"
assert_status "400" "a cursor pinned to the no-gym bucket"
printf '%s' "${RESPONSE_BODY}" | jq -e '
  .error.code == "INVALID_CURSOR" and (.error.message | test("sessions with no gym"))
' >/dev/null || fail "a cursor pinned to the no-gym bucket was not rejected for its bucket"

agent_get "exercises/${EXERCISE_SPLIT}/context?gym_bucket=agent-api-${RUN_TAG}-gym-absent"
assert_status "404" "gym_bucket naming a gym the user does not own"
agent_get "exercises/${EXERCISE_SPLIT}/context?gym_bucket="
assert_status "400" "empty gym_bucket"

agent_get "exercises/${EXERCISE_A}/context"
assert_status "200" "unsplit exercise context"
printf '%s' "${RESPONSE_BODY}" | jq -e '
  .data.exercise.split_by_gym == false
  and (.data.exercise | has("gym") | not)
  and (.data.exercise | has("gym_buckets") | not)
  and (.data.recent_performances[0] | has("gym") | not)
  and (.data.volume_series[0] | has("gym") | not)
  and (.data.recent_performances[0].sets[0] | has("gym") | not)
' >/dev/null || fail "an unsplit exercise carries gym-bucket fields"

agent_get "exercises/${EXERCISE_A}/context?gym_bucket=none"
assert_status "400" "gym_bucket on an unsplit exercise"
agent_get "exercises/${EXERCISE_A}/history?gym_bucket=none"
assert_status "400" "gym_bucket on an unsplit exercise history"

# Exercise and workout projections share the mobile load-calculation kernel.
# Updates use the owner's database identity, as ordinary sync writes do, while
# ownership triggers remain active throughout every parity vector.
update_training_fixture() {
  run_psql "begin;
    select set_config('request.jwt.claims', json_build_object('sub', '${USER_A_UUID}', 'role', 'authenticated')::text, true);
    $1
    commit;"
}

assert_training_payload() {
  local expression="$1"
  local context="$2"
  assert_status "200" "${context}"
  printf '%s' "${RESPONSE_BODY}" | jq -e "${expression}" >/dev/null || fail "${context}"
}

echo "[agent-api-test] verifying conventional response compatibility"
agent_get "exercises/${EXERCISE_A}/context"
assert_training_payload '
  .data.metric_revision == "working_sets_v11"
  and (.data.exercise | has("bodyweight_contribution") | not)
  and (.data.recent_performances[0] | has("session_body_weight") | not)
  and .data.recent_performances[0].volume.value == 1325
  and .data.recent_performances[0].volume.complete == true
  and .data.personal_records.top_weight.value == 105
  and .data.recent_performances[0].sets[0].load.unit == "kg"
  and .data.recent_performances[0].sets[0].calculated_load.unit == "kg"
' 'conventional fields retain numeric values and kg units'

echo "[agent-api-test] verifying the private preference, contribution and dated reading"
update_training_fixture "
  insert into app_public.user_settings
    (owner_user_id,id,bodyweight_calculations_enabled,created_at,updated_at,client_updated_at_ms)
    values ('${USER_A_UUID}'::uuid,'settings',true,${NOW_MS},${NOW_MS},${NOW_MS})
    on conflict(owner_user_id,id) do update set bodyweight_calculations_enabled=true,
      updated_at=excluded.updated_at,client_updated_at_ms=excluded.client_updated_at_ms;
  update app_public.exercise_definitions set bodyweight_contribution=1
    where owner_user_id='${USER_A_UUID}'::uuid and id='${EXERCISE_A}';
  insert into app_public.body_weight_measurements
    (owner_user_id,id,weight_kg,measured_at,created_at,updated_at,client_updated_at_ms)
    values ('${USER_A_UUID}'::uuid,'agent-api-${RUN_TAG}-asof',80,
      ${STARTED_MS},${NOW_MS},${NOW_MS},${NOW_MS});
  update app_public.exercise_sets set weight_value='20',reps_value='8'
    where owner_user_id='${USER_A_UUID}'::uuid and id='${SET_A1}';
  update app_public.exercise_sets set weight_value='',reps_value='8'
    where owner_user_id='${USER_A_UUID}'::uuid and id='${SET_A2}';
" >/dev/null
agent_get "exercises/${EXERCISE_A}/context"
assert_training_payload '
  .data.exercise.bodyweight_contribution == 1
  and .data.exercise.load_input_mode == "total_load"
  and .data.recent_performances[0].session_body_weight.value == 80
  and .data.recent_performances[0].session_body_weight.status == "known"
  and .data.recent_performances[0].volume.value == 1440
  and .data.recent_performances[0].sets[0].load.value == 20
  and .data.recent_performances[0].sets[0].calculated_load.value == 100
  and .data.recent_performances[0].sets[1].load.value == 0
  and .data.recent_performances[0].sets[1].calculated_load.value == 80
  and .data.personal_records.estimated_one_rep_max.value > 47.6
  and .data.personal_records.estimated_one_rep_max.value < 47.8
  and .data.personal_records.top_weight.value == 20
' 'bodyweight-aware values match app fixtures including canonical blank zero'
agent_get "workouts/recent?limit=1"
assert_training_payload '.data.workouts[0].total_volume.value == 1440
  and .data.workouts[0].total_volume.complete == true
  and .data.workouts[0].completed_set_count == 2
  and .data.workouts[0].session_body_weight.status == "known"
  and .data.workouts[0].exercises[0].bodyweight_contribution == 1
' 'workout and exercise totals agree'

# The per-side adjustment (body contribution counted once, then 2 × the entered
# load), the personal zero fallback for a session with no reading and the
# known/missing/invalid reading payload are the shared TS projection's, in
# apps/mobile/__tests__/agent-api-training-metrics.test.ts.
echo "[agent-api-test] verifying dated readings, correction and future exclusion"
update_training_fixture "
  update app_public.exercise_sets set performance_status='unperformed'
    where owner_user_id='${USER_A_UUID}'::uuid and id='${SET_A2}';
  insert into app_public.body_weight_measurements
    (owner_user_id,id,weight_kg,measured_at,created_at,updated_at,client_updated_at_ms)
    values ('${USER_A_UUID}'::uuid,'agent-api-${RUN_TAG}-reading',90,
      ${NOW_MS},${NOW_MS},${NOW_MS},${NOW_MS});
" >/dev/null
agent_get "exercises/${EXERCISE_A}/context"
assert_training_payload '.data.recent_performances[0].session_body_weight.value == 80
  and .data.recent_performances[0].session_body_weight.status == "known"
  and (.data.recent_performances[0].session_body_weight.measured_at | endswith("Z"))
  and .data.recent_performances[0].volume.value == 800
  and (tostring | contains("measurement_id") | not)
' 'dated B is identifiable and a later reading does not replace it'
update_training_fixture "
  update app_public.body_weight_measurements set weight_kg=95,deleted_at=${NOW_MS}
    where owner_user_id='${USER_A_UUID}'::uuid and id='agent-api-${RUN_TAG}-reading';
" >/dev/null
agent_get "exercises/${EXERCISE_A}/context"
assert_training_payload '.data.recent_performances[0].volume.value == 800
  and .data.recent_performances[0].session_body_weight.value == 80
' 'editing or deleting a later reading leaves earlier history unchanged'
update_training_fixture "
  update app_public.body_weight_measurements set weight_kg=82
    where owner_user_id='${USER_A_UUID}'::uuid and id='agent-api-${RUN_TAG}-asof';
" >/dev/null
agent_get "exercises/${EXERCISE_A}/context"
assert_training_payload '.data.recent_performances[0].volume.value == 816
  and .data.recent_performances[0].session_body_weight.value == 82
' 'editing an applicable reading refreshes metrics'

echo "[agent-api-test] verifying preference off returns the ordinary contract"
update_training_fixture "
  update app_public.user_settings set bodyweight_calculations_enabled=false,
    updated_at=${NOW_MS}+1,client_updated_at_ms=${NOW_MS}+1
    where owner_user_id='${USER_A_UUID}'::uuid and id='settings';
" >/dev/null
agent_get "exercises/${EXERCISE_A}/context"
assert_training_payload '(.data.exercise | has("bodyweight_contribution") | not)
  and (.data.recent_performances[0] | has("session_body_weight") | not)
  and .data.recent_performances[0].volume.value == 160
  and .data.recent_performances[0].sets[0].load.value == 20
  and .data.recent_performances[0].sets[0].calculated_load.value == 20
' 'disabled preference returns ordinary Weight math without reading context'
echo "[agent-api-test] PASS: bodyweight projection parity and completeness"


echo "[agent-api-test] verifying the plan permission is default-denied"
PLAN_KEY="agent-api-${RUN_TAG}-plan-key"
PROG_KEY="agent-api-${RUN_TAG}-prog-key"
PLAN_BODY="$(jq -nc --arg gym "${GYM_A}" --arg ex "${EXERCISE_A}" --argjson now "${NOW_MS}" '
  {title:"Agent upcoming plan",gym_id:$gym,scheduled_for:($now + 86400000),
   exercises:[{exercise_definition_id:$ex,name:"Bench press",
     sets:[{target_reps:5,target_weight_value:"100",target_set_type:"rir_2"},
           {recording_mode:"hold",target_duration_sec:45,target_weight_value:null,target_set_type:null}]}]}')"
UNSCHEDULED_BODY="$(jq -nc --arg ex "${EXERCISE_A}" '
  {title:"Agent unscheduled plan",
   exercises:[{exercise_definition_id:$ex,name:"Bench press",sets:[{target_reps:10}]}]}')"
PROG_BODY="$(jq -nc --arg ex "${EXERCISE_A}" '
  {name:"Agent programme",description:"Two-week wave",
   plans:[
     {title:"Week 1",exercises:[{exercise_definition_id:$ex,name:"Bench press",sets:[{target_reps:5}]}]},
     {title:"Week 2",exercises:[{exercise_definition_id:$ex,name:"Bench press",sets:[{target_reps:6}]}]}]}')"

agent_get "session-plans"
assert_status "403" "default-denied plan read"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.error.code')" == "PLAN_PERMISSION_REQUIRED" ]] ||
  fail "default-denied plan read did not return PLAN_PERMISSION_REQUIRED"
agent_get "group-technique-videos"
assert_status "403" "default-denied technique video targets"
jq -e '.error.code == "PLAN_PERMISSION_REQUIRED"' <<<"${RESPONSE_BODY}" >/dev/null || fail "technique targets permission"
agent_post "group-technique-videos" '{}' "agent-api-${RUN_TAG}-technique-denied"
assert_status "403" "default-denied technique video submission"
agent_post "session-plans" "${PLAN_BODY}" "${PLAN_KEY}"
assert_status "403" "default-denied plan create"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.error.code')" == "PLAN_PERMISSION_REQUIRED" ]] ||
  fail "default-denied plan create did not return PLAN_PERMISSION_REQUIRED"
agent_post "programmes" "${PROG_BODY}" "${PROG_KEY}"
assert_status "403" "default-denied programme create"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.error.code')" == "PLAN_PERMISSION_REQUIRED" ]] ||
  fail "default-denied programme create did not return PLAN_PERMISSION_REQUIRED"
agent_post "exercises" "$(jq -nc --arg m "${MUSCLE_A}" --arg name "agent-api-${RUN_TAG} Denied" \
  '{name:$name,muscles:[{muscle_id:$m,role:"primary"}]}')" "agent-api-${RUN_TAG}-ex-denied"
assert_status "403" "default-denied exercise create"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.error.code')" == "PLAN_PERMISSION_REQUIRED" ]] ||
  fail "default-denied exercise create did not return PLAN_PERMISSION_REQUIRED"
agent_post "exercises/${EXERCISE_A}" "$(jq -nc --argjson rev "${NOW_MS}" '{expected_revision:$rev,split_by_gym:true}')" \
  "agent-api-${RUN_TAG}-ex-denied-update"
assert_status "403" "default-denied exercise update"
SETTINGS_BEFORE_DENIED="$(run_psql "select coalesce(weekly_working_set_target::text, 'none') || ',' || client_updated_at_ms
  from app_public.user_settings where owner_user_id = '${USER_A_UUID}'::uuid and id = 'settings';")"
agent_put "muscle-targets" '{"default_weekly_sets":12}' "agent-api-${RUN_TAG}-targets-denied"
assert_status "403" "default-denied muscle targets write"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.error.code')" == "PLAN_PERMISSION_REQUIRED" ]] ||
  fail "default-denied muscle targets write did not return PLAN_PERMISSION_REQUIRED"
[[ "$(run_psql "select coalesce(weekly_working_set_target::text, 'none') || ',' || client_updated_at_ms
  from app_public.user_settings where owner_user_id = '${USER_A_UUID}'::uuid and id = 'settings';")" == "${SETTINGS_BEFORE_DENIED}" ]] ||
  fail "a denied muscle targets write changed the settings row"
[[ "$(run_psql "select split_by_gym from app_public.exercise_definitions
  where owner_user_id = '${USER_A_UUID}'::uuid and id = '${EXERCISE_A}';")" == "f" ]] ||
  fail "a denied exercise update changed the exercise"
agent_post "notes" "$(jq -nc --arg body "agent-api-${RUN_TAG} denied note" '{body:$body}')" "agent-api-${RUN_TAG}-note-denied"
assert_status "403" "default-denied note add"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.error.code')" == "PLAN_PERMISSION_REQUIRED" ]] ||
  fail "default-denied note add did not return PLAN_PERMISSION_REQUIRED"
agent_post "notes/agent-api-${RUN_TAG}-note-missing/remove" '{}' "agent-api-${RUN_TAG}-note-remove-denied"
assert_status "403" "default-denied note removal, before the note is resolved"
[[ "$(run_psql "select count(*) from app_public.training_notes
  where owner_user_id = '${USER_A_UUID}'::uuid and body like 'agent-api-${RUN_TAG} %';")" == "0" ]] ||
  fail "a denied note add stored a note"
agent_post "injuries" "$(jq -nc --arg label "agent-api-${RUN_TAG} denied injury" '{label:$label}')" "agent-api-${RUN_TAG}-inj-denied"
assert_status "403" "default-denied injury add"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.error.code')" == "INJURY_PERMISSION_REQUIRED" ]] ||
  fail "default-denied injury add did not return INJURY_PERMISSION_REQUIRED"
agent_patch "injuries/agent-api-${RUN_TAG}-inj-missing" '{"status":"managing"}' "agent-api-${RUN_TAG}-inj-update-denied"
assert_status "403" "default-denied injury update"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.error.code')" == "INJURY_PERMISSION_REQUIRED" ]] ||
  fail "default-denied injury update did not return INJURY_PERMISSION_REQUIRED"
[[ "$(run_psql "select count(*) from app_public.injuries
  where owner_user_id = '${USER_A_UUID}'::uuid and label like 'agent-api-${RUN_TAG} %';")" == "0" ]] ||
  fail "a denied injury add stored an injury"

echo "[agent-api-test] verifying the permission table is app-only and owner-scoped"
GRANTED_AT="$(fetch_grant_granted_at)"
PERMISSION_ROW="$(jq -nc --arg owner "${USER_A_UUID}" --arg cid "${AGENT_CLIENT_ID}" --arg at "${GRANTED_AT}" '
  {owner_user_id:$owner,client_id:$cid,plan_access_enabled:true,granted_at:$at}')"
public_request POST "agent_plan_permissions" "${APP_ACCESS_TOKEN}" "${PERMISSION_ROW}"
[[ "${RESPONSE_STATUS}" =~ ^2 ]] || fail "app owner could not insert a permission row (${RESPONSE_STATUS})"
public_request GET "agent_plan_permissions?select=client_id,plan_access_enabled" "${APP_ACCESS_TOKEN}"
assert_status "200" "app owner permission read"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq 'length')" == "1" ]] ||
  fail "app owner did not see exactly its own permission row"
public_request GET "agent_plan_permissions?select=client_id" "${AGENT_ACCESS_TOKEN}"
assert_status "200" "oauth permission read"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq 'length')" == "0" ]] ||
  fail "an OAuth agent token read the permission table"
public_request POST "agent_plan_permissions" "${AGENT_ACCESS_TOKEN}" "${PERMISSION_ROW}"
assert_non_2xx "oauth permission insert"
CROSS_ROW="$(jq -nc --arg owner "${USER_B_UUID}" --arg cid "${AGENT_CLIENT_ID}" --arg at "${GRANTED_AT}" '
  {owner_user_id:$owner,client_id:$cid,plan_access_enabled:true,granted_at:$at}')"
public_request POST "agent_plan_permissions" "${APP_ACCESS_TOKEN}" "${CROSS_ROW}"
assert_non_2xx "cross-owner permission insert"
request POST "${API_URL}/rest/v1/agent_plan_permissions" "${ANON_KEY}" "${ANON_KEY}" "${PERMISSION_ROW}"
assert_non_2xx "anon permission insert"

echo "[agent-api-test] verifying technique video targets and the shared contribution limit"
TV_GROUP="$(run_psql "select gen_random_uuid();")"
TV_EXERCISE="$(run_psql "select gen_random_uuid();")"
TV_ARCHIVED="$(run_psql "select gen_random_uuid();")"
TV_DISABLED="$(run_psql "select gen_random_uuid();")"
TV_FOREIGN="$(run_psql "select gen_random_uuid();")"
run_psql "
  insert into app_public.groups(id,name,technique_videos_enabled) values
    ('${TV_GROUP}','agent-api-${RUN_TAG} Videos',true),
    ('${TV_DISABLED}','agent-api-${RUN_TAG} Closed',false),
    ('${TV_FOREIGN}','agent-api-${RUN_TAG} Foreign',true);
  insert into app_public.group_memberships(group_id,user_id,role) values
    ('${TV_GROUP}','${USER_A_UUID}','owner'), ('${TV_DISABLED}','${USER_A_UUID}','owner'),
    ('${TV_FOREIGN}','${USER_B_UUID}','owner');
  insert into app_public.group_exercises(id,group_id,name,load_input_mode,archived_at) values
    ('${TV_EXERCISE}','${TV_GROUP}','Bench press','total_load',null),
    ('${TV_ARCHIVED}','${TV_GROUP}','Archived exercise','total_load',now());
  insert into app_public.group_exercises(group_id,name,load_input_mode) values
    ('${TV_DISABLED}','Closed exercise','total_load'), ('${TV_FOREIGN}','Foreign exercise','total_load');
" >/dev/null
agent_get "group-technique-videos"
assert_status "200" "eligible technique video targets"
jq -e --arg g "${TV_GROUP}" --arg e "${TV_EXERCISE}" '
  (.data.groups | length) == 1 and .data.groups[0].group_id == $g
    and .data.groups[0].exercises == [{exercise_id:$e,exercise_name:"Bench press"}]
' <<<"${RESPONSE_BODY}" >/dev/null || fail "disabled, foreign and archived targets must be absent"

TV_BODY="$(jq -nc --arg g "${TV_GROUP}" --arg e "${TV_EXERCISE}" '{group_id:$g,exercise_id:$e,youtube_url:"https://youtu.be/M7lc1UVf-VE?t=1m30s",end_seconds:110}')"
TV_KEY="agent-api-${RUN_TAG}-technique"
agent_post "group-technique-videos" "${TV_BODY}" "${TV_KEY}"
assert_status "200" "agent shares a clip"
TV_CLIP="$(jq -er '.data.clip_id' <<<"${RESPONSE_BODY}")"
[[ "$(run_psql "select start_seconds || ',' || end_seconds || ',' || shared_by_user_id
  from app_public.group_technique_videos where id='${TV_CLIP}';")" == "90,110,${USER_A_UUID}" ]] ||
  fail "the clip did not use the copied timestamp and verified contributor"
agent_post "group-technique-videos" "${TV_BODY}" "${TV_KEY}"
assert_status "200" "agent retry replays the clip"
jq -e --arg clip "${TV_CLIP}" '.data.clip_id == $clip and .data.idempotent_replay' <<<"${RESPONSE_BODY}" >/dev/null ||
  fail "technique video retry did not return its receipt"
agent_post "group-technique-videos" "$(jq -c '. + {start_seconds:100}' <<<"${TV_BODY}")" "${TV_KEY}"
assert_status "409" "same key with a new clip conflicts"
agent_post "group-technique-videos" "${TV_BODY}" "${TV_KEY}-dupe"
assert_status "409" "duplicate clip with a new key conflicts"
agent_post "group-technique-videos" "$(jq -c --arg id "${TV_ARCHIVED}" '.exercise_id=$id' <<<"${TV_BODY}")" "${TV_KEY}-archived"
assert_status "400" "archived exercise refuses a contribution"
agent_post "group-technique-videos" "$(jq -c --arg id "${TV_FOREIGN}" '.group_id=$id' <<<"${TV_BODY}")" "${TV_KEY}-foreign"
assert_status "404" "foreign group refuses a contribution"
run_psql "
  select app_public.group_technique_video_insert('${TV_GROUP}', '${TV_EXERCISE}', '${USER_A_UUID}',
    'M7lc1UVf-VE', start_at, null, null) from generate_series(1,3) start_at;
" >/dev/null
TV_RACE="$(mktemp -d)"
(
  agent_post "group-technique-videos" "$(jq -c '. + {start_seconds:30}' <<<"${TV_BODY}")" "${TV_KEY}-race"
  printf '%s' "${RESPONSE_STATUS}" >"${TV_RACE}/agent"
) &
tv_agent_pid=$!
(
  app_body="$(jq -nc --arg g "${TV_GROUP}" --arg e "${TV_EXERCISE}" \
    '{p_group_id:$g,p_exercise_id:$e,p_youtube_id:"M7lc1UVf-VE",p_start_seconds:40}')"
  curl --silent --show-error -o /dev/null -w '%{http_code}' -X POST \
    "${API_URL}/rest/v1/rpc/group_technique_video_add" -H "apikey: ${ANON_KEY}" \
    -H "Authorization: Bearer ${APP_ACCESS_TOKEN}" -H "Content-Profile: app_public" \
    -H "Content-Type: application/json" -H "x-boga-group-contract: 4" --data "${app_body}" >"${TV_RACE}/app"
) &
tv_app_pid=$!
wait "${tv_agent_pid}" "${tv_app_pid}"
tv_status="$(cat "${TV_RACE}/app" "${TV_RACE}/agent")"
rm -r "${TV_RACE}"
[[ "${tv_status}" == 200400 || "${tv_status}" == 400200 ]] ||
  fail "app and agent must admit exactly one request for the remaining slot (got ${tv_status})"
[[ "$(run_psql "select count(*) from app_public.group_technique_videos where exercise_id='${TV_EXERCISE}';")" == "5" ]] ||
  fail "the app/agent race did not leave exactly five clips"
agent_post "group-technique-videos" "$(jq -c '. + {start_seconds:100}' <<<"${TV_BODY}")" "${TV_KEY}-sixth"
assert_status "400" "app and agent additions share five slots"
jq -e '.error.message | contains("contribution limit")' <<<"${RESPONSE_BODY}" >/dev/null || fail "expected shared limit error"
run_psql "update app_public.groups set technique_videos_enabled=false where id='${TV_GROUP}';" >/dev/null
agent_post "group-technique-videos" "${TV_BODY}" "${TV_KEY}"
assert_status "403" "disabling the library also denies replays"
run_psql "update app_public.groups set technique_videos_enabled=true where id='${TV_GROUP}';" >/dev/null
run_psql "update public.agent_plan_permissions set plan_access_enabled=false
  where owner_user_id='${USER_A_UUID}' and client_id='${AGENT_CLIENT_ID}';" >/dev/null
agent_post "group-technique-videos" "${TV_BODY}" "${TV_KEY}"
assert_status "403" "revoking Make changes also denies replays"
run_psql "update public.agent_plan_permissions set plan_access_enabled=true
  where owner_user_id='${USER_A_UUID}' and client_id='${AGENT_CLIENT_ID}';" >/dev/null
[[ "$(run_psql "select has_function_privilege('authenticated',
  'app_public.agent_group_technique_targets(uuid,text,timestamp with time zone)', 'execute');")" == "f" ]] ||
  fail "a client can execute the agent-only target reader"

echo "[agent-api-test] verifying authorized reads and atomic plan/programme writes"
SESSIONS_BEFORE="$(run_psql "
  select count(*) from app_public.sessions where owner_user_id = '${USER_A_UUID}'::uuid;
")"
PERFORMED_BEFORE="$(run_psql "
  select count(*) from app_public.session_exercises
  where owner_user_id = '${USER_A_UUID}'::uuid and id not like 'agent-api-%';
")"
agent_get "session-plans?include_unscheduled=true"
assert_status "200" "authorized plan read"
agent_post "session-plans" "${PLAN_BODY}" "${PLAN_KEY}"
assert_status "200" "create session plan"
PLAN_ID="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.plan_id')"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.data.idempotent_replay')" == "false" ]] ||
  fail "first plan create was marked as a replay"
agent_post "session-plans" "${UNSCHEDULED_BODY}" "agent-api-${RUN_TAG}-plan-key-2"
assert_status "200" "create unscheduled session plan"
UNSCHEDULED_ID="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.plan_id')"
agent_post "programmes" "${PROG_BODY}" "${PROG_KEY}"
assert_status "200" "create training programme"
PROGRAMME_ID="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.programme_id')"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.data.plan_ids | length')" == "2" ]] ||
  fail "programme create did not emit two child plans"

agent_get "session-plans"
assert_status "200" "upcoming plan read"
printf '%s' "${RESPONSE_BODY}" | jq -e \
  --arg plan "${PLAN_ID}" --arg unscheduled "${UNSCHEDULED_ID}" '
    (.data.plans | map(.id) | index($plan)) != null
    and (.data.plans | map(.id) | index($unscheduled)) == null
    and (.data.plans[] | select(.id == $plan) | .provenance) == "agent"
    and (.data.plans[] | select(.id == $plan) | .progress) == "planned"
    and (.data.plans[] | select(.id == $plan) | .next_block_id) != null
    and (.data.plans[] | select(.id == $plan) | .exercises[0].sets | length) == 2
    and (.data.plans[] | select(.id == $plan) | .exercises[0].sets[1] |
      .recording_mode=="hold" and .target_duration_sec==45 and .target_reps==null and .target_set_type==null)
  ' >/dev/null || fail "upcoming plan read is missing provenance, progress or snapshots"
agent_get "session-plans?include_unscheduled=true"
assert_status "200" "unscheduled plan read"
printf '%s' "${RESPONSE_BODY}" | jq -e \
  --arg unscheduled "${UNSCHEDULED_ID}" '(.data.plans | map(.id) | index($unscheduled)) != null' \
  >/dev/null || fail "include_unscheduled did not return the unscheduled plan"

echo "[agent-api-test] verifying Routine availability preserves coaching compatibility"
update_training_fixture "update app_public.session_plans set is_routine=true where owner_user_id='${USER_A_UUID}'::uuid and id='${UNSCHEDULED_ID}';" >/dev/null
agent_get "session-plans?include_unscheduled=true"
assert_status "200" "Routine excluded from coaching due queue"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg routine "${UNSCHEDULED_ID}" --arg ordinary "${PLAN_ID}" '
  (.data.plans | map(.id) | index($routine)) == null and (.data.plans | map(.id) | index($ordinary)) != null
' >/dev/null || fail "Routine leaked into coaching due queue or removed an ordinary plan"
agent_post "session-plans" "${UNSCHEDULED_BODY}" "agent-api-${RUN_TAG}-plan-key-2"
assert_status "200" "existing agent create replay on a converted Routine"
[[ "$(run_psql "select is_routine from app_public.session_plans where owner_user_id='${USER_A_UUID}'::uuid and id='${UNSCHEDULED_ID}';")" == "t" ]] || fail "agent create replay cleared Routine availability"
ROUTINE_BLOCK="$(run_psql "select id from app_public.session_plan_exercises where owner_user_id='${USER_A_UUID}'::uuid and session_plan_id='${UNSCHEDULED_ID}' limit 1;")"
update_training_fixture "
  insert into app_public.session_plan_uses(owner_user_id,id,session_plan_id,slot_index,kind,created_at,updated_at,client_updated_at_ms)
    values('${USER_A_UUID}'::uuid,'agent-api-${RUN_TAG}-use','${UNSCHEDULED_ID}',1,'workout',${NOW_MS},${NOW_MS},${NOW_MS});
  insert into app_public.sessions(owner_user_id,id,status,source_plan_id,source_plan_use_id,started_at,created_at,updated_at,client_updated_at_ms)
    values('${USER_A_UUID}'::uuid,'agent-api-${RUN_TAG}-routine-session','active','${UNSCHEDULED_ID}','agent-api-${RUN_TAG}-use',${NOW_MS},${NOW_MS},${NOW_MS},${NOW_MS});
  insert into app_public.session_exercises(owner_user_id,id,session_id,exercise_definition_id,name,order_index,source_plan_exercise_id,source_plan_use_id,created_at,updated_at,client_updated_at_ms)
    values('${USER_A_UUID}'::uuid,'agent-api-${RUN_TAG}-routine-card','agent-api-${RUN_TAG}-routine-session','${EXERCISE_A}','Bench press',0,'${ROUTINE_BLOCK}','agent-api-${RUN_TAG}-use',${NOW_MS},${NOW_MS},${NOW_MS});
  update app_public.session_plans set is_routine=false where owner_user_id='${USER_A_UUID}'::uuid and id='${UNSCHEDULED_ID}';
" >/dev/null
agent_get "session-plans?include_unscheduled=true"
assert_status "200" "switched-off Routine ordinary queue"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg plan "${UNSCHEDULED_ID}" --arg block "${ROUTINE_BLOCK}" '
  .data.plans[] | select(.id==$plan) | .progress=="planned" and .next_block_id==$block
' >/dev/null || fail "historical Routine-use card consumed ordinary plan availability"
# Past use snapshots do not freeze future authored intent, including after off.
run_psql "select app_public.agent_update_plan_block(
  '${USER_A_UUID}'::uuid, '${AGENT_CLIENT_ID}', 'agent-api-${RUN_TAG}-routine-edit',
  'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
  '${UNSCHEDULED_ID}', '${ROUTINE_BLOCK}',
  to_char(app_public.agent_plan_graph_version('${USER_A_UUID}'::uuid, '${UNSCHEDULED_ID}') at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"'),
  '{\"name\":\"Future Routine block\"}'::jsonb
);" >/dev/null
[[ "$(run_psql "select name from app_public.session_exercises where owner_user_id='${USER_A_UUID}'::uuid and id='agent-api-${RUN_TAG}-routine-card';")" == "Bench press" ]] || fail "future Routine edit changed its performed snapshot"
update_training_fixture "delete from app_public.sessions where owner_user_id='${USER_A_UUID}'::uuid and id='agent-api-${RUN_TAG}-routine-session';
  delete from app_public.session_plan_uses where owner_user_id='${USER_A_UUID}'::uuid and id='agent-api-${RUN_TAG}-use';" >/dev/null

echo "[agent-api-test] verifying live session card attached to block derives in_progress and excludes next_block_id"
BLOCK_ID="$(run_psql "
  select id from app_public.session_plan_exercises
  where owner_user_id = '${USER_A_UUID}'::uuid and session_plan_id = '${PLAN_ID}'
  limit 1;
")"
ATTACH_SESSION_ID="agent-api-${RUN_TAG}-attach-sess"
ATTACH_CARD_ID="agent-api-${RUN_TAG}-attach-card"
run_psql "
  insert into app_public.sessions (id, owner_user_id, status, started_at, created_at, updated_at, client_updated_at_ms)
  values ('${ATTACH_SESSION_ID}', '${USER_A_UUID}'::uuid, 'active', ${NOW_MS}, ${NOW_MS}, ${NOW_MS}, ${NOW_MS});
  insert into app_public.session_exercises (id, owner_user_id, session_id, exercise_definition_id, order_index, name, source_plan_exercise_id, created_at, updated_at, client_updated_at_ms)
  values ('${ATTACH_CARD_ID}', '${USER_A_UUID}'::uuid, '${ATTACH_SESSION_ID}', '${EXERCISE_A}', 0, 'Bench press', '${BLOCK_ID}', ${NOW_MS}, ${NOW_MS}, ${NOW_MS});
" >/dev/null
agent_get "session-plans"
assert_status "200" "plan read with attached block"
printf '%s' "${RESPONSE_BODY}" | jq -e \
  --arg plan "${PLAN_ID}" '
    (.data.plans[] | select(.id == $plan) | .progress) == "in_progress"
    and (.data.plans[] | select(.id == $plan) | .next_block_id) == null
  ' >/dev/null || fail "attached live session did not derive in_progress or clear next_block_id"
run_psql "
  delete from app_public.session_exercises where id = '${ATTACH_CARD_ID}';
  delete from app_public.sessions where id = '${ATTACH_SESSION_ID}';
" >/dev/null

echo "[agent-api-test] verifying the write graph is pending-only and performed-free"
PLAN_STATE="$(run_psql "
  select p.provenance || '|' ||
    (select count(*) from app_public.session_plan_exercises e
      where e.owner_user_id = p.owner_user_id and e.session_plan_id = p.id and e.progress_status = 'pending') || '|' ||
    (select count(*) from app_public.session_plan_exercises e
      where e.owner_user_id = p.owner_user_id and e.session_plan_id = p.id)
  from app_public.session_plans p
  where p.owner_user_id = '${USER_A_UUID}'::uuid and p.id = '${PLAN_ID}';
")"
[[ "${PLAN_STATE}" == "agent|1|1" ]] || fail "created plan is not a single pending agent block (${PLAN_STATE})"
PROG_STATE="$(run_psql "
  select
    (select count(*) from app_public.session_plans
      where owner_user_id = '${USER_A_UUID}'::uuid and programme_id = '${PROGRAMME_ID}') || '|' ||
    (select count(*) from app_public.session_plan_exercises
      where owner_user_id = '${USER_A_UUID}'::uuid
        and session_plan_id in (select id from app_public.session_plans
          where owner_user_id = '${USER_A_UUID}'::uuid and programme_id = '${PROGRAMME_ID}'));
")"
[[ "${PROG_STATE}" == "2|2" ]] || fail "programme graph is incomplete (${PROG_STATE})"
PERFORMED_EXERCISES="$(run_psql "
  select count(*) from app_public.session_exercises
  where owner_user_id = '${USER_A_UUID}'::uuid and id not like 'agent-api-%';
")"
[[ "${PERFORMED_EXERCISES}" == "${PERFORMED_BEFORE}" ]] || fail "agent plan writes created performed exercise rows"
PERFORMED_SESSIONS="$(run_psql "
  select count(*) from app_public.sessions where owner_user_id = '${USER_A_UUID}'::uuid;
")"
[[ "${PERFORMED_SESSIONS}" == "${SESSIONS_BEFORE}" ]] || fail "agent plan writes changed the performed session count"

echo "[agent-api-test] verifying idempotency replay, conflict and rejection"
agent_post "session-plans" "${PLAN_BODY}" "${PLAN_KEY}"
assert_status "200" "idempotent replay"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.data.plan_id')" == "${PLAN_ID}" ]] ||
  fail "idempotent replay returned a different plan id"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.data.idempotent_replay')" == "true" ]] ||
  fail "idempotent replay was not flagged"
CONFLICT_BODY="$(jq -nc --arg gym "${GYM_A}" --arg ex "${EXERCISE_A}" --argjson now "${NOW_MS}" '
  {title:"Agent conflicting plan",gym_id:$gym,scheduled_for:($now + 172800000),
   exercises:[{exercise_definition_id:$ex,name:"Bench press",sets:[{target_reps:3}]}]}')"
agent_post "session-plans" "${CONFLICT_BODY}" "${PLAN_KEY}"
assert_status "409" "idempotency conflict"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.error.code')" == "IDEMPOTENCY_CONFLICT" ]] ||
  fail "idempotency conflict did not return IDEMPOTENCY_CONFLICT"
agent_post "session-plans" "${PLAN_BODY}" ""
assert_status "400" "missing idempotency key"
FOREIGN_BODY="$(jq -nc '{title:"Foreign ref",exercises:[{exercise_definition_id:"agent-api-missing",name:"X",sets:[{target_reps:5}]}]}')"
agent_post "session-plans" "${FOREIGN_BODY}" "agent-api-${RUN_TAG}-foreign"
assert_status "400" "foreign exercise reference"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.error.code')" == "FOREIGN_RESOURCE_REFERENCE" ]] ||
  fail "foreign exercise did not return FOREIGN_RESOURCE_REFERENCE"
CROSS_BODY="$(jq -nc --arg ex "${EXERCISE_B}" '{title:"Cross ref",exercises:[{exercise_definition_id:$ex,name:"X",sets:[{target_reps:5}]}]}')"
agent_post "session-plans" "${CROSS_BODY}" "agent-api-${RUN_TAG}-cross"
assert_status "400" "cross-owner exercise reference"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.error.code')" == "FOREIGN_RESOURCE_REFERENCE" ]] ||
  fail "cross-owner exercise did not match the foreign-reference error"
IDENTITY_BODY="$(jq -nc --arg owner "${USER_B_UUID}" '
  {title:"Identity",owner_user_id:$owner,exercises:[{name:"X",sets:[{target_reps:5}]}]}')"
agent_post "session-plans" "${IDENTITY_BODY}" "agent-api-${RUN_TAG}-identity"
assert_status "400" "identity-shaped request field"
OVERSIZED_BODY="$(jq -nc --arg ex "${EXERCISE_A}" '
  {title:"Too many",exercises:[range(31) | {exercise_definition_id:$ex,name:"X",sets:[{target_reps:5}]}]}')"
agent_post "session-plans" "${OVERSIZED_BODY}" "agent-api-${RUN_TAG}-oversized"
assert_status "400" "oversized plan graph"
INVALID_SET_TYPE_BODY="$(jq -nc --arg ex "${EXERCISE_A}" '
  {title:"Bad set type",exercises:[{exercise_definition_id:$ex,name:"X",sets:[{target_reps:5,target_set_type:"invalid_type"}]}]}')"
agent_post "session-plans" "${INVALID_SET_TYPE_BODY}" "agent-api-${RUN_TAG}-bad-set-type"
assert_status "400" "invalid target set type"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.error.code')" == "INVALID_ARGUMENT" ]] ||
  fail "invalid target set type did not return INVALID_ARGUMENT"
PARTIAL_ROWS="$(run_psql "
  select
    (select count(*) from app_public.session_plans
      where owner_user_id = '${USER_A_UUID}'::uuid and title in ('Foreign ref','Cross ref','Identity','Too many'))
    + (select count(*) from public.agent_plan_write_receipts
      where owner_user_id = '${USER_A_UUID}'::uuid
        and idempotency_key in ('agent-api-${RUN_TAG}-foreign','agent-api-${RUN_TAG}-cross',
          'agent-api-${RUN_TAG}-identity','agent-api-${RUN_TAG}-oversized'));
")"
[[ "${PARTIAL_ROWS}" == "0" ]] || fail "a rejected write left a partial plan row or receipt"

echo "[agent-api-test] verifying stale grants, disable and re-enable"
run_psql "update public.agent_plan_permissions
  set granted_at = granted_at - interval '1 hour'
  where owner_user_id = '${USER_A_UUID}'::uuid and client_id = '${AGENT_CLIENT_ID}';" >/dev/null
agent_get "session-plans"
assert_status "403" "stale grant timestamp"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.error.code')" == "PLAN_PERMISSION_REQUIRED" ]] ||
  fail "stale grant did not return PLAN_PERMISSION_REQUIRED"
run_psql "update public.agent_plan_permissions
  set granted_at = '${GRANTED_AT}', plan_access_enabled = false
  where owner_user_id = '${USER_A_UUID}'::uuid and client_id = '${AGENT_CLIENT_ID}';" >/dev/null
agent_get "session-plans"
assert_status "403" "disabled permission"
agent_post "exercises/${EXERCISE_A}" "$(jq -nc --argjson rev "${NOW_MS}" '{expected_revision:$rev,name:"Disabled"}')" \
  "agent-api-${RUN_TAG}-ex-disabled"
assert_status "403" "disabled permission exercise write"
run_psql "update public.agent_plan_permissions
  set plan_access_enabled = true
  where owner_user_id = '${USER_A_UUID}'::uuid and client_id = '${AGENT_CLIENT_ID}';" >/dev/null
agent_get "session-plans"
assert_status "200" "re-enabled permission"

echo "[agent-api-test] verifying service-role atomic plan and programme mutation RPCs"

rpc_expect_error() {
  local expected_err="$1"
  local sql="$2"
  local context="$3"
  local out
  out="$(docker exec "${DB_CONTAINER}" psql -U postgres -Atq -c "${sql}" 2>&1 || true)"
  if [[ "${out}" != *"${expected_err}"* ]]; then
    fail "${context}: expected error containing '${expected_err}', got: ${out}"
  fi
}

MUT_KEY_BASE="agent-api-${RUN_TAG}-mut"
MUT_HASH_1="e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
MUT_HASH_2="ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb"

for fn in agent_update_plan_meta agent_update_programme_meta agent_insert_plan_block agent_update_plan_block agent_reorder_plan_blocks agent_reorder_programme_plans agent_reorder_block_sets agent_tombstone_plan_block agent_detach_programme_plan agent_tombstone_plan agent_tombstone_programme; do
  [[ "$(run_psql "select has_function_privilege('anon', to_regproc('app_public.${fn}'), 'execute');")" == "f" ]] ||
    fail "anon has execute privilege on ${fn}"
  [[ "$(run_psql "select has_function_privilege('authenticated', to_regproc('app_public.${fn}'), 'execute');")" == "f" ]] ||
    fail "authenticated has execute privilege on ${fn}"
  [[ "$(run_psql "select has_function_privilege('service_role', to_regproc('app_public.${fn}'), 'execute');")" == "t" ]] ||
    fail "service_role lacks execute privilege on ${fn}"
done

V_PLAN_INITIAL="$(run_psql "select to_char(app_public.agent_plan_graph_version('${USER_A_UUID}'::uuid, '${PLAN_ID}') at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"');")"
rpc_expect_error "PLAN_CONCURRENT_MODIFICATION" "
  select app_public.agent_update_plan_meta(
    '${USER_A_UUID}'::uuid,
    '${AGENT_CLIENT_ID}',
    '${MUT_KEY_BASE}-stale-1',
    '${MUT_HASH_1}',
    '${PLAN_ID}',
    '2020-01-01T00:00:00.000000Z',
    '{\"title\": \"Should Not Land\"}'::jsonb
  );
" "stale base_version plan update"
[[ "$(run_psql "select title from app_public.session_plans where id = '${PLAN_ID}';")" != "Should Not Land" ]] ||
  fail "stale plan update wrote title"

BLOCK1_ID="$(run_psql "select id from app_public.session_plan_exercises where session_plan_id = '${PLAN_ID}' and deleted_at is null order by order_index limit 1;")"
ATTACH_SESS_ID="agent-api-${RUN_TAG}-mut-attach-sess"
ATTACH_CARD_ID="agent-api-${RUN_TAG}-mut-attach-card"
run_psql "
  insert into app_public.sessions (owner_user_id, id, status, started_at, created_at, updated_at, client_updated_at_ms)
    values ('${USER_A_UUID}'::uuid, '${ATTACH_SESS_ID}', 'active', ${NOW_MS}, ${NOW_MS}, ${NOW_MS}, ${NOW_MS});
  insert into app_public.session_exercises (owner_user_id, id, session_id, source_plan_exercise_id, order_index, name, created_at, updated_at, client_updated_at_ms)
    values ('${USER_A_UUID}'::uuid, '${ATTACH_CARD_ID}', '${ATTACH_SESS_ID}', '${BLOCK1_ID}', 0, 'Attached Block', ${NOW_MS}, ${NOW_MS}, ${NOW_MS});
" >/dev/null
rpc_expect_error "IMMUTABLE_BLOCK_MUTATION" "
  select app_public.agent_update_plan_block(
    '${USER_A_UUID}'::uuid, '${AGENT_CLIENT_ID}', '${MUT_KEY_BASE}-att-upd', '${MUT_HASH_1}',
    '${PLAN_ID}', '${BLOCK1_ID}', '${V_PLAN_INITIAL}',
    '{\"name\": \"Mutated Attached\"}'::jsonb
  );
" "attached block update"
rpc_expect_error "IMMUTABLE_BLOCK_MUTATION" "
  select app_public.agent_tombstone_plan_block(
    '${USER_A_UUID}'::uuid, '${AGENT_CLIENT_ID}', '${MUT_KEY_BASE}-att-del', '${MUT_HASH_1}',
    '${PLAN_ID}', '${BLOCK1_ID}', '${V_PLAN_INITIAL}'
  );
" "attached block tombstone"
rpc_expect_error "IMMUTABLE_BLOCK_MUTATION" "
  select app_public.agent_reorder_plan_blocks(
    '${USER_A_UUID}'::uuid, '${AGENT_CLIENT_ID}', '${MUT_KEY_BASE}-att-reord', '${MUT_HASH_1}',
    '${PLAN_ID}', '${V_PLAN_INITIAL}',
    jsonb_build_array('${BLOCK1_ID}')
  );
" "attached block reorder"
rpc_expect_error "IMMUTABLE_BLOCK_MUTATION" "
  select app_public.agent_tombstone_plan(
    '${USER_A_UUID}'::uuid, '${AGENT_CLIENT_ID}', '${MUT_KEY_BASE}-att-pldel', '${MUT_HASH_1}',
    '${PLAN_ID}', '${V_PLAN_INITIAL}'
  );
" "attached plan tombstone"
run_psql "
  delete from app_public.session_exercises where id = '${ATTACH_CARD_ID}';
  delete from app_public.sessions where id = '${ATTACH_SESS_ID}';
" >/dev/null

update_training_fixture "update app_public.session_plan_exercises set progress_status = 'completed' where id = '${BLOCK1_ID}';"
V_RESOLVED="$(run_psql "select to_char(app_public.agent_plan_graph_version('${USER_A_UUID}'::uuid, '${PLAN_ID}') at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"');")"
rpc_expect_error "IMMUTABLE_BLOCK_MUTATION" "
  select app_public.agent_update_plan_block(
    '${USER_A_UUID}'::uuid, '${AGENT_CLIENT_ID}', '${MUT_KEY_BASE}-res-upd', '${MUT_HASH_1}',
    '${PLAN_ID}', '${BLOCK1_ID}', '${V_RESOLVED}',
    '{\"name\": \"Mutated Resolved\"}'::jsonb
  );
" "resolved block update"
rpc_expect_error "IMMUTABLE_BLOCK_MUTATION" "
  select app_public.agent_reorder_plan_blocks(
    '${USER_A_UUID}'::uuid, '${AGENT_CLIENT_ID}', '${MUT_KEY_BASE}-res-reord', '${MUT_HASH_1}',
    '${PLAN_ID}', '${V_RESOLVED}',
    jsonb_build_array('${BLOCK1_ID}')
  );
" "resolved block reorder"
update_training_fixture "update app_public.session_plan_exercises set progress_status = 'pending' where id = '${BLOCK1_ID}';"

# Finding 4: Deleting a preceding sibling when a subsequent block is consumed raises IMMUTABLE_BLOCK_MUTATION
IMMUT_SIB_ID="agent-api-${RUN_TAG}-mut-consumed-sib"
run_psql "
  insert into app_public.session_plan_exercises (
    owner_user_id, id, session_plan_id, order_index, name, progress_status, last_modified_by,
    created_at, updated_at, deleted_at, client_updated_at_ms, server_received_at
  ) values (
    '${USER_A_UUID}'::uuid, '${IMMUT_SIB_ID}', '${PLAN_ID}', 1, 'Consumed Sibling',
    'completed', 'human', ${NOW_MS}, ${NOW_MS}, null, ${NOW_MS}, timezone('utc', now())
  );
" >/dev/null
V_IMMUT_TEST="$(run_psql "select to_char(app_public.agent_plan_graph_version('${USER_A_UUID}'::uuid, '${PLAN_ID}') at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"');")"
rpc_expect_error "IMMUTABLE_BLOCK_MUTATION" "
  select app_public.agent_tombstone_plan_block(
    '${USER_A_UUID}'::uuid, '${AGENT_CLIENT_ID}', '${MUT_KEY_BASE}-tomb-prior-to-consumed', '${MUT_HASH_1}',
    '${PLAN_ID}', '${BLOCK1_ID}', '${V_IMMUT_TEST}'
  );
" "deletion renumbering consumed block"
run_psql "delete from app_public.session_plan_exercises where id = '${IMMUT_SIB_ID}';" >/dev/null

V_PLAN_CUR="$(run_psql "select to_char(app_public.agent_plan_graph_version('${USER_A_UUID}'::uuid, '${PLAN_ID}') at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"');")"
rpc_expect_error "INVALID_ARGUMENT" "
  select app_public.agent_tombstone_plan_block(
    '${USER_A_UUID}'::uuid, '${AGENT_CLIENT_ID}', '${MUT_KEY_BASE}-tomb-one', '${MUT_HASH_1}',
    '${PLAN_ID}', '${BLOCK1_ID}', '${V_PLAN_CUR}'
  );
" "tombstone sole block"

PROG_CHILD_1="$(run_psql "select id from app_public.session_plans where programme_id = '${PROGRAMME_ID}' and deleted_at is null order by programme_order_index limit 1;")"
V_PROG_CUR="$(run_psql "select to_char(app_public.agent_programme_graph_version('${USER_A_UUID}'::uuid, '${PROGRAMME_ID}') at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"');")"
rpc_expect_error "INVALID_ARGUMENT" "
  select app_public.agent_detach_programme_plan(
    '${USER_A_UUID}'::uuid, '${AGENT_CLIENT_ID}', '${MUT_KEY_BASE}-detach-under', '${MUT_HASH_1}',
    '${PROGRAMME_ID}', '${PROG_CHILD_1}', '${V_PROG_CUR}'
  );
" "detach leaving < 2 plans"

# Finding 5: tombstone_plan leaving < 2 plans in programme raises INVALID_ARGUMENT
rpc_expect_error "INVALID_ARGUMENT" "
  select app_public.agent_tombstone_plan(
    '${USER_A_UUID}'::uuid, '${AGENT_CLIENT_ID}', '${MUT_KEY_BASE}-pldel-under', '${MUT_HASH_1}',
    '${PROG_CHILD_1}', '${V_PROG_CUR}'
  );
" "tombstone plan leaving < 2 plans in programme"

RES_META="$(run_psql "
  select app_public.agent_update_plan_meta(
    '${USER_A_UUID}'::uuid, '${AGENT_CLIENT_ID}', '${MUT_KEY_BASE}-meta-1', '${MUT_HASH_1}',
    '${PLAN_ID}', '${V_PLAN_CUR}',
    '{\"title\": \"Renamed Plan Agent\", \"gym_id\": \"${GYM_A}\"}'::jsonb
  );
")"
[[ "$(printf '%s' "${RES_META}" | jq -r '.plan_id')" == "${PLAN_ID}" ]] || fail "update_plan_meta result missing plan_id"
[[ "$(printf '%s' "${RES_META}" | jq -r '.idempotent_replay')" == "false" ]] || fail "initial update_plan_meta was replay"
[[ "$(run_psql "select title || '|' || last_modified_by from app_public.session_plans where id = '${PLAN_ID}';")" == "Renamed Plan Agent|agent" ]] ||
  fail "update_plan_meta did not stamp title and last_modified_by = 'agent'"

RES_REPLAY="$(run_psql "
  select app_public.agent_update_plan_meta(
    '${USER_A_UUID}'::uuid, '${AGENT_CLIENT_ID}', '${MUT_KEY_BASE}-meta-1', '${MUT_HASH_1}',
    '${PLAN_ID}', '${V_PLAN_CUR}',
    '{\"title\": \"Renamed Plan Agent\", \"gym_id\": \"${GYM_A}\"}'::jsonb
  );
")"
[[ "$(printf '%s' "${RES_REPLAY}" | jq -r '.idempotent_replay')" == "true" ]] || fail "replay was not flagged"
[[ "$(printf '%s' "${RES_REPLAY}" | jq -r '.version')" == "$(printf '%s' "${RES_META}" | jq -r '.version')" ]] ||
  fail "replay returned different version"

rpc_expect_error "IDEMPOTENCY_CONFLICT" "
  select app_public.agent_update_plan_meta(
    '${USER_A_UUID}'::uuid, '${AGENT_CLIENT_ID}', '${MUT_KEY_BASE}-meta-1', '${MUT_HASH_2}',
    '${PLAN_ID}', '${V_PLAN_CUR}',
    '{\"title\": \"Differing Payload\"}'::jsonb
  );
" "idempotency conflict on update_plan_meta"

V_PLAN_CUR="$(run_psql "select to_char(app_public.agent_plan_graph_version('${USER_A_UUID}'::uuid, '${PLAN_ID}') at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"');")"
rpc_expect_error "FOREIGN_RESOURCE_REFERENCE" "
  select app_public.agent_update_plan_meta(
    '${USER_A_UUID}'::uuid, '${AGENT_CLIENT_ID}', '${MUT_KEY_BASE}-meta-foreign', '${MUT_HASH_1}',
    '${PLAN_ID}', '${V_PLAN_CUR}',
    '{\"gym_id\": \"agent-api-nonexistent-gym\"}'::jsonb
  );
" "foreign gym in update_plan_meta"
rpc_expect_error "INVALID_ARGUMENT" "
  select app_public.agent_update_plan_meta(
    '${USER_A_UUID}'::uuid, '${AGENT_CLIENT_ID}', '${MUT_KEY_BASE}-meta-empty', '${MUT_HASH_1}',
    '${PLAN_ID}', '${V_PLAN_CUR}',
    '{\"title\": \"\"}'::jsonb
  );
" "empty title in update_plan_meta"

RES_INS_BLOCK="$(run_psql "
  select app_public.agent_insert_plan_block(
    '${USER_A_UUID}'::uuid, '${AGENT_CLIENT_ID}', '${MUT_KEY_BASE}-ins-blk', '${MUT_HASH_1}',
    '${PLAN_ID}', '${V_PLAN_CUR}',
    jsonb_build_object(
      'exercise_definition_id', '${EXERCISE_A2}',
      'name', 'Block Two Bench',
      'sets', jsonb_build_array(
        jsonb_build_object('target_reps', 10, 'target_weight_value', '60'),
        jsonb_build_object('target_reps', 8, 'target_weight_value', '70')
      )
    )
  );
")"
BLOCK2_ID="$(printf '%s' "${RES_INS_BLOCK}" | jq -er '.exercise_id')"
[[ "$(printf '%s' "${RES_INS_BLOCK}" | jq '.set_ids | length')" == "2" ]] || fail "insert_plan_block did not return 2 set IDs"
[[ "$(run_psql "select order_index || '|' || last_modified_by from app_public.session_plan_exercises where id = '${BLOCK2_ID}';")" == "1|agent" ]] ||
  fail "new block did not get dense order_index 1 and last_modified_by = 'agent'"
[[ "$(run_psql "select count(*) from app_public.session_plan_sets where session_plan_exercise_id = '${BLOCK2_ID}' and last_modified_by = 'agent';")" == "2" ]] ||
  fail "inserted sets lack last_modified_by = 'agent'"

V_PLAN_CUR="$(run_psql "select to_char(app_public.agent_plan_graph_version('${USER_A_UUID}'::uuid, '${PLAN_ID}') at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"');")"
SET2_ID_1="$(printf '%s' "${RES_INS_BLOCK}" | jq -r '.set_ids[0]')"
SET2_ID_2="$(printf '%s' "${RES_INS_BLOCK}" | jq -r '.set_ids[1]')"
RES_UPD_BLOCK="$(run_psql "
  select app_public.agent_update_plan_block(
    '${USER_A_UUID}'::uuid, '${AGENT_CLIENT_ID}', '${MUT_KEY_BASE}-upd-blk', '${MUT_HASH_1}',
    '${PLAN_ID}', '${BLOCK2_ID}', '${V_PLAN_CUR}',
    jsonb_build_object(
      'name', 'Block Two Bench Edited',
      'sets', jsonb_build_array(
        jsonb_build_object('id', '${SET2_ID_1}', 'target_reps', 12, 'target_weight_value', '65'),
        jsonb_build_object('target_reps', 6, 'target_weight_value', '75')
      )
    )
  );
")"
[[ "$(run_psql "select name || '|' || last_modified_by from app_public.session_plan_exercises where id = '${BLOCK2_ID}';")" == "Block Two Bench Edited|agent" ]] ||
  fail "block update did not stamp name and agent attribution"
[[ "$(run_psql "select target_reps || '|' || (deleted_at is null) from app_public.session_plan_sets where id = '${SET2_ID_1}';")" == "12|true" ]] ||
  fail "kept set was not updated"
[[ "$(run_psql "select deleted_at is not null from app_public.session_plan_sets where id = '${SET2_ID_2}';")" == "t" ]] ||
  fail "omitted set was not tombstoned"
[[ "$(run_psql "select order_index >= 2000000 from app_public.session_plan_sets where id = '${SET2_ID_2}';")" == "t" ]] ||
  fail "omitted set was not parked at order_index >= 2000000"

V_PLAN_CUR="$(run_psql "select to_char(app_public.agent_plan_graph_version('${USER_A_UUID}'::uuid, '${PLAN_ID}') at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"');")"
LIVE_SET_IDS="$(run_psql "select json_agg(id order by order_index desc) from app_public.session_plan_sets where session_plan_exercise_id = '${BLOCK2_ID}' and deleted_at is null;")"
run_psql "
  select app_public.agent_reorder_block_sets(
    '${USER_A_UUID}'::uuid, '${AGENT_CLIENT_ID}', '${MUT_KEY_BASE}-reord-sets', '${MUT_HASH_1}',
    '${PLAN_ID}', '${BLOCK2_ID}', '${V_PLAN_CUR}',
    '${LIVE_SET_IDS}'::jsonb
  );
" >/dev/null
FIRST_SET_ID="$(printf '%s' "${LIVE_SET_IDS}" | jq -r '.[0]')"
[[ "$(run_psql "select order_index from app_public.session_plan_sets where id = '${FIRST_SET_ID}';")" == "0" ]] ||
  fail "sets reorder did not update order_index to 0"

V_PLAN_CUR="$(run_psql "select to_char(app_public.agent_plan_graph_version('${USER_A_UUID}'::uuid, '${PLAN_ID}') at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"');")"
run_psql "
  select app_public.agent_reorder_plan_blocks(
    '${USER_A_UUID}'::uuid, '${AGENT_CLIENT_ID}', '${MUT_KEY_BASE}-reord-blks', '${MUT_HASH_1}',
    '${PLAN_ID}', '${V_PLAN_CUR}',
    jsonb_build_array('${BLOCK2_ID}', '${BLOCK1_ID}')
  );
" >/dev/null
[[ "$(run_psql "select order_index from app_public.session_plan_exercises where id = '${BLOCK2_ID}';")" == "0" ]] ||
  fail "block reorder did not set block 2 to order 0"
[[ "$(run_psql "select order_index from app_public.session_plan_exercises where id = '${BLOCK1_ID}';")" == "1" ]] ||
  fail "block reorder did not set block 1 to order 1"

V_PLAN_CUR="$(run_psql "select to_char(app_public.agent_plan_graph_version('${USER_A_UUID}'::uuid, '${PLAN_ID}') at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"');")"
run_psql "
  select app_public.agent_tombstone_plan_block(
    '${USER_A_UUID}'::uuid, '${AGENT_CLIENT_ID}', '${MUT_KEY_BASE}-tomb-blk2', '${MUT_HASH_1}',
    '${PLAN_ID}', '${BLOCK2_ID}', '${V_PLAN_CUR}'
  );
" >/dev/null
[[ "$(run_psql "select deleted_at is not null from app_public.session_plan_exercises where id = '${BLOCK2_ID}';")" == "t" ]] ||
  fail "tombstoned block is not deleted"
[[ "$(run_psql "select order_index >= 2000000 from app_public.session_plan_exercises where id = '${BLOCK2_ID}';")" == "t" ]] ||
  fail "tombstoned block was not parked at order_index >= 2000000"
[[ "$(run_psql "select bool_and(order_index >= 2000000) from app_public.session_plan_sets where session_plan_exercise_id = '${BLOCK2_ID}';")" == "t" ]] ||
  fail "tombstoned block child sets were not parked at order_index >= 2000000"
[[ "$(run_psql "select order_index from app_public.session_plan_exercises where id = '${BLOCK1_ID}';")" == "0" ]] ||
  fail "remaining sibling block was not redensified to order_index 0"

V_PROG_CUR="$(run_psql "select to_char(app_public.agent_programme_graph_version('${USER_A_UUID}'::uuid, '${PROGRAMME_ID}') at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"');")"
run_psql "
  select app_public.agent_update_programme_meta(
    '${USER_A_UUID}'::uuid, '${AGENT_CLIENT_ID}', '${MUT_KEY_BASE}-prog-meta', '${MUT_HASH_1}',
    '${PROGRAMME_ID}', '${V_PROG_CUR}',
    '{\"name\": \"Renamed Coaching Wave\", \"description\": \"Updated description\"}'::jsonb
  );
" >/dev/null
[[ "$(run_psql "select name || '|' || last_modified_by from app_public.training_programmes where id = '${PROGRAMME_ID}';")" == "Renamed Coaching Wave|agent" ]] ||
  fail "update_programme_meta did not update name and agent attribution"

PROG_CHILD_3="agent-api-${RUN_TAG}-child-3"
run_psql "
  select app_public.agent_insert_plan_graph(
    '${USER_A_UUID}'::uuid,
    '${PROG_CHILD_3}',
    '${PROGRAMME_ID}',
    2,
    jsonb_build_object(
      'title', 'Child Plan 3',
      'exercises', jsonb_build_array(
        jsonb_build_object('exercise_definition_id', '${EXERCISE_A}', 'name', 'Exercise 1', 'sets', jsonb_build_array(jsonb_build_object('target_reps', 5)))
      )
    ),
    ${NOW_MS}
  );
" >/dev/null
PROG_CHILD_2="$(run_psql "select id from app_public.session_plans where programme_id = '${PROGRAMME_ID}' and id not in ('${PROG_CHILD_1}', '${PROG_CHILD_3}') and deleted_at is null;")"
V_PROG_CUR="$(run_psql "select to_char(app_public.agent_programme_graph_version('${USER_A_UUID}'::uuid, '${PROGRAMME_ID}') at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"');")"
run_psql "
  select app_public.agent_reorder_programme_plans(
    '${USER_A_UUID}'::uuid, '${AGENT_CLIENT_ID}', '${MUT_KEY_BASE}-reord-progs', '${MUT_HASH_1}',
    '${PROGRAMME_ID}', '${V_PROG_CUR}',
    jsonb_build_array('${PROG_CHILD_3}', '${PROG_CHILD_1}', '${PROG_CHILD_2}')
  );
" >/dev/null
[[ "$(run_psql "select programme_order_index from app_public.session_plans where id = '${PROG_CHILD_3}';")" == "0" ]] ||
  fail "reorder_programme_plans did not set plan 3 to order 0"

V_PROG_CUR="$(run_psql "select to_char(app_public.agent_programme_graph_version('${USER_A_UUID}'::uuid, '${PROGRAMME_ID}') at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"');")"
run_psql "
  select app_public.agent_detach_programme_plan(
    '${USER_A_UUID}'::uuid, '${AGENT_CLIENT_ID}', '${MUT_KEY_BASE}-detach-3', '${MUT_HASH_1}',
    '${PROGRAMME_ID}', '${PROG_CHILD_3}', '${V_PROG_CUR}'
  );
" >/dev/null
[[ "$(run_psql "select (programme_id is null) || '|' || (deleted_at is null) || '|' || last_modified_by from app_public.session_plans where id = '${PROG_CHILD_3}';")" == "true|true|agent" ]] ||
  fail "detached plan is not standalone live with agent attribution"
[[ "$(run_psql "select count(*) from app_public.session_plans where programme_id = '${PROGRAMME_ID}' and deleted_at is null;")" == "2" ]] ||
  fail "programme does not have exactly 2 plans left"
[[ "$(run_psql "select programme_order_index from app_public.session_plans where id = '${PROG_CHILD_1}';")" == "0" ]] ||
  fail "remaining plan 1 not redensified to order 0"

V_CHILD3="$(run_psql "select to_char(app_public.agent_plan_graph_version('${USER_A_UUID}'::uuid, '${PROG_CHILD_3}') at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"');")"
run_psql "
  select app_public.agent_tombstone_plan(
    '${USER_A_UUID}'::uuid, '${AGENT_CLIENT_ID}', '${MUT_KEY_BASE}-tomb-pl3', '${MUT_HASH_1}',
    '${PROG_CHILD_3}', '${V_CHILD3}'
  );
" >/dev/null
[[ "$(run_psql "select deleted_at is not null from app_public.session_plans where id = '${PROG_CHILD_3}';")" == "t" ]] ||
  fail "tombstoned standalone plan is not deleted"

V_PROG_CUR="$(run_psql "select to_char(app_public.agent_programme_graph_version('${USER_A_UUID}'::uuid, '${PROGRAMME_ID}') at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"');")"
run_psql "
  select app_public.agent_tombstone_programme(
    '${USER_A_UUID}'::uuid, '${AGENT_CLIENT_ID}', '${MUT_KEY_BASE}-tomb-prog', '${MUT_HASH_1}',
    '${PROGRAMME_ID}', '${V_PROG_CUR}'
  );
" >/dev/null
[[ "$(run_psql "select deleted_at is not null from app_public.training_programmes where id = '${PROGRAMME_ID}';")" == "t" ]] ||
  fail "tombstoned programme is not deleted"
[[ "$(run_psql "select count(*) from app_public.session_plans where id in ('${PROG_CHILD_1}', '${PROG_CHILD_2}') and programme_id is null and deleted_at is null;")" == "2" ]] ||
  fail "tombstone_programme did not detach live child plans as standalone live"

# Finding 1: Two-owner isolation with shared child IDs
SHARED_BLK_ID="shared-blk-${RUN_TAG}"
SHARED_SET_ID="shared-set-${RUN_TAG}"
PLAN_ISO_A="agent-api-${RUN_TAG}-iso-a"
PLAN_ISO_B="agent-api-${RUN_TAG}-iso-b"
run_psql "
  insert into app_public.session_plans (owner_user_id, id, title, created_at, updated_at, client_updated_at_ms)
    values ('${USER_A_UUID}'::uuid, '${PLAN_ISO_A}', 'Plan Iso A', ${NOW_MS}, ${NOW_MS}, ${NOW_MS});
  insert into app_public.session_plans (owner_user_id, id, title, created_at, updated_at, client_updated_at_ms)
    values ('${USER_B_UUID}'::uuid, '${PLAN_ISO_B}', 'Plan Iso B', ${NOW_MS}, ${NOW_MS}, ${NOW_MS});

  -- User A has 2 blocks: blk-0 at 0, SHARED_BLK_ID at 1
  insert into app_public.session_plan_exercises (owner_user_id, id, session_plan_id, order_index, name, progress_status, last_modified_by, created_at, updated_at, client_updated_at_ms)
    values ('${USER_A_UUID}'::uuid, '${SHARED_BLK_ID}-0', '${PLAN_ISO_A}', 0, 'User A Blk 0', 'pending', 'human', ${NOW_MS}, ${NOW_MS}, ${NOW_MS});
  insert into app_public.session_plan_exercises (owner_user_id, id, session_plan_id, order_index, name, progress_status, last_modified_by, created_at, updated_at, client_updated_at_ms)
    values ('${USER_A_UUID}'::uuid, '${SHARED_BLK_ID}', '${PLAN_ISO_A}', 1, 'User A Shared Blk', 'pending', 'human', ${NOW_MS}, ${NOW_MS}, ${NOW_MS});

  -- User B also has SHARED_BLK_ID at order_index 1
  insert into app_public.session_plan_exercises (owner_user_id, id, session_plan_id, order_index, name, progress_status, last_modified_by, created_at, updated_at, client_updated_at_ms)
    values ('${USER_B_UUID}'::uuid, '${SHARED_BLK_ID}', '${PLAN_ISO_B}', 1, 'User B Shared Blk', 'pending', 'human', ${NOW_MS}, ${NOW_MS}, ${NOW_MS});
" >/dev/null

V_ISO_A="$(run_psql "select to_char(app_public.agent_plan_graph_version('${USER_A_UUID}'::uuid, '${PLAN_ISO_A}') at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"');")"
run_psql "
  select app_public.agent_tombstone_plan_block(
    '${USER_A_UUID}'::uuid, '${AGENT_CLIENT_ID}', '${MUT_KEY_BASE}-iso-tomb', '${MUT_HASH_1}',
    '${PLAN_ISO_A}', '${SHARED_BLK_ID}-0', '${V_ISO_A}'
  );
" >/dev/null
# User A's shared block must be renumbered to 0 with agent attribution
[[ "$(run_psql "select order_index || '|' || last_modified_by from app_public.session_plan_exercises where id = '${SHARED_BLK_ID}' and owner_user_id = '${USER_A_UUID}'::uuid;")" == "0|agent" ]] ||
  fail "user A shared block was not renumbered"
# User B's shared block MUST NOT be affected (still order 1, last_modified_by = 'human')
[[ "$(run_psql "select order_index || '|' || last_modified_by from app_public.session_plan_exercises where id = '${SHARED_BLK_ID}' and owner_user_id = '${USER_B_UUID}'::uuid;")" == "1|human" ]] ||
  fail "user A block deletion renumbering mutated user B shared block"

# Finding 1: Two-owner isolation on programme plan renumbering
SHARED_PROG_PL_ID="shared-pl-${RUN_TAG}"
PROG_ISO_A="agent-api-${RUN_TAG}-prog-iso-a"
PROG_ISO_B="agent-api-${RUN_TAG}-prog-iso-b"
run_psql "
  insert into app_public.training_programmes (owner_user_id, id, name, created_at, updated_at, client_updated_at_ms)
    values ('${USER_A_UUID}'::uuid, '${PROG_ISO_A}', 'Prog Iso A', ${NOW_MS}, ${NOW_MS}, ${NOW_MS});
  insert into app_public.training_programmes (owner_user_id, id, name, created_at, updated_at, client_updated_at_ms)
    values ('${USER_B_UUID}'::uuid, '${PROG_ISO_B}', 'Prog Iso B', ${NOW_MS}, ${NOW_MS}, ${NOW_MS});

  -- User A has 3 plans: pl-0 at 0, SHARED_PROG_PL_ID at 1, pl-2 at 2
  insert into app_public.session_plans (owner_user_id, id, programme_id, programme_order_index, title, last_modified_by, created_at, updated_at, client_updated_at_ms)
    values ('${USER_A_UUID}'::uuid, '${SHARED_PROG_PL_ID}-0', '${PROG_ISO_A}', 0, 'User A Pl 0', 'human', ${NOW_MS}, ${NOW_MS}, ${NOW_MS});
  insert into app_public.session_plans (owner_user_id, id, programme_id, programme_order_index, title, last_modified_by, created_at, updated_at, client_updated_at_ms)
    values ('${USER_A_UUID}'::uuid, '${SHARED_PROG_PL_ID}', '${PROG_ISO_A}', 1, 'User A Shared Pl', 'human', ${NOW_MS}, ${NOW_MS}, ${NOW_MS});
  insert into app_public.session_plans (owner_user_id, id, programme_id, programme_order_index, title, last_modified_by, created_at, updated_at, client_updated_at_ms)
    values ('${USER_A_UUID}'::uuid, '${SHARED_PROG_PL_ID}-2', '${PROG_ISO_A}', 2, 'User A Pl 2', 'human', ${NOW_MS}, ${NOW_MS}, ${NOW_MS});

  -- User B also has SHARED_PROG_PL_ID in programme B at programme_order_index 1
  insert into app_public.session_plans (owner_user_id, id, programme_id, programme_order_index, title, last_modified_by, created_at, updated_at, client_updated_at_ms)
    values ('${USER_B_UUID}'::uuid, '${SHARED_PROG_PL_ID}', '${PROG_ISO_B}', 1, 'User B Shared Pl', 'human', ${NOW_MS}, ${NOW_MS}, ${NOW_MS});
" >/dev/null

V_PROG_ISO_A="$(run_psql "select to_char(app_public.agent_programme_graph_version('${USER_A_UUID}'::uuid, '${PROG_ISO_A}') at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"');")"
run_psql "
  select app_public.agent_detach_programme_plan(
    '${USER_A_UUID}'::uuid, '${AGENT_CLIENT_ID}', '${MUT_KEY_BASE}-iso-detach', '${MUT_HASH_1}',
    '${PROG_ISO_A}', '${SHARED_PROG_PL_ID}-0', '${V_PROG_ISO_A}'
  );
" >/dev/null
# User A's shared plan was renumbered to order 0 with agent attribution
[[ "$(run_psql "select programme_order_index || '|' || last_modified_by from app_public.session_plans where id = '${SHARED_PROG_PL_ID}' and owner_user_id = '${USER_A_UUID}'::uuid;")" == "0|agent" ]] ||
  fail "user A shared programme plan was not renumbered"
# User B's shared plan MUST NOT be affected (still order 1, last_modified_by = 'human')
[[ "$(run_psql "select programme_order_index || '|' || last_modified_by from app_public.session_plans where id = '${SHARED_PROG_PL_ID}' and owner_user_id = '${USER_B_UUID}'::uuid;")" == "1|human" ]] ||
  fail "user A programme detach renumbering mutated user B shared plan"

# Finding 3: Two-connection concurrency race on same base version
V_RACE_PLAN="agent-api-${RUN_TAG}-race-plan"
run_psql "
  insert into app_public.session_plans (owner_user_id, id, title, created_at, updated_at, client_updated_at_ms)
    values ('${USER_A_UUID}'::uuid, '${V_RACE_PLAN}', 'Initial Race Title', ${NOW_MS}, ${NOW_MS}, ${NOW_MS});
" >/dev/null
V_RACE_BASE="$(run_psql "select to_char(app_public.agent_plan_graph_version('${USER_A_UUID}'::uuid, '${V_RACE_PLAN}') at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"');")"

# Conn 1 locks row in transaction and sleeps 1s
docker exec "${DB_CONTAINER}" psql -U postgres -c "
  begin;
  select app_public.agent_update_plan_meta(
    '${USER_A_UUID}'::uuid, '${AGENT_CLIENT_ID}', '${MUT_KEY_BASE}-race-1', '${MUT_HASH_1}',
    '${V_RACE_PLAN}', '${V_RACE_BASE}', '{\"title\": \"Race Winner 1\"}'::jsonb
  );
  select pg_sleep(1);
  commit;
" >/dev/null 2>&1 &
CONN1_PID=$!
sleep 0.2

# Conn 2 concurrently calls with same base version V but different receipt key
CONN2_OUT="$(docker exec "${DB_CONTAINER}" psql -U postgres -Atq -c "
  select app_public.agent_update_plan_meta(
    '${USER_A_UUID}'::uuid, '${AGENT_CLIENT_ID}', '${MUT_KEY_BASE}-race-2', '${MUT_HASH_2}',
    '${V_RACE_PLAN}', '${V_RACE_BASE}', '{\"title\": \"Race Loser 2\"}'::jsonb
  );
" 2>&1 || true)"
wait "${CONN1_PID}"

if [[ "${CONN2_OUT}" != *"PLAN_CONCURRENT_MODIFICATION"* ]]; then
  fail "concurrency race: connection 2 did not raise PLAN_CONCURRENT_MODIFICATION, got: ${CONN2_OUT}"
fi
[[ "$(run_psql "select title from app_public.session_plans where id = '${V_RACE_PLAN}';")" == "Race Winner 1" ]] ||
  fail "concurrency race: winning title was not preserved"

# Finding 2: Two-connection race: mobile sync attachment vs agent block mutation
PLAN_RACE_ATTACH="agent-api-${RUN_TAG}-race-attach"
BLOCK_RACE_ATTACH="agent-api-${RUN_TAG}-blk-attach"
run_psql "
  insert into app_public.session_plans (owner_user_id, id, title, created_at, updated_at, client_updated_at_ms)
    values ('${USER_A_UUID}'::uuid, '${PLAN_RACE_ATTACH}', 'Race Attach Plan', ${NOW_MS}, ${NOW_MS}, ${NOW_MS});
  insert into app_public.session_plan_exercises (owner_user_id, id, session_plan_id, order_index, name, progress_status, last_modified_by, created_at, updated_at, client_updated_at_ms)
    values ('${USER_A_UUID}'::uuid, '${BLOCK_RACE_ATTACH}', '${PLAN_RACE_ATTACH}', 0, 'Original Unattached Block', 'pending', 'human', ${NOW_MS}, ${NOW_MS}, ${NOW_MS});
  insert into app_public.session_plan_sets (owner_user_id, id, session_plan_exercise_id, order_index, target_reps, last_modified_by, created_at, updated_at, client_updated_at_ms)
    values ('${USER_A_UUID}'::uuid, 'sps-race-${RUN_TAG}', '${BLOCK_RACE_ATTACH}', 0, 5, 'human', ${NOW_MS}, ${NOW_MS}, ${NOW_MS});
" >/dev/null

V_ATTACH_BASE="$(run_psql "select to_char(app_public.agent_plan_graph_version('${USER_A_UUID}'::uuid, '${PLAN_RACE_ATTACH}') at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"');")"

# Conn 1: Sync materialization attaches session_exercises referencing BLOCK_RACE_ATTACH under transaction
docker exec "${DB_CONTAINER}" psql -U postgres -c "
  begin;
  insert into app_public.session_exercises (
    owner_user_id, id, session_id, exercise_definition_id, source_plan_exercise_id,
    order_index, name, created_at, updated_at, client_updated_at_ms
  ) values (
    '${USER_A_UUID}'::uuid, 'sx-race-${RUN_TAG}', '${SESSION_A}', '${EXERCISE_A}', '${BLOCK_RACE_ATTACH}',
    0, 'Attached Session Exercise', ${NOW_MS}, ${NOW_MS}, ${NOW_MS}
  );
  select pg_sleep(1);
  commit;
" >/dev/null 2>&1 &
CONN1_ATTACH_PID=$!
sleep 0.2

# Conn 2: Agent tries to update block name while sync attachment is in flight
CONN2_ATTACH_OUT="$(docker exec "${DB_CONTAINER}" psql -U postgres -Atq -c "
  select app_public.agent_update_plan_block(
    '${USER_A_UUID}'::uuid, '${AGENT_CLIENT_ID}', '${MUT_KEY_BASE}-race-attach', '${MUT_HASH_1}',
    '${PLAN_RACE_ATTACH}', '${BLOCK_RACE_ATTACH}', '${V_ATTACH_BASE}',
    '{\"name\": \"Mutated Block Name\"}'::jsonb
  );
" 2>&1 || true)"
wait "${CONN1_ATTACH_PID}"

if [[ "${CONN2_ATTACH_OUT}" != *"IMMUTABLE_BLOCK_MUTATION"* ]]; then
  fail "concurrency race: agent mutation did not raise IMMUTABLE_BLOCK_MUTATION when racing sync attachment, got: ${CONN2_ATTACH_OUT}"
fi
[[ "$(run_psql "select name from app_public.session_plan_exercises where id = '${BLOCK_RACE_ATTACH}';")" == "Original Unattached Block" ]] ||
  fail "concurrency race: attached block name was mutated"
run_psql "delete from app_public.session_exercises where id = 'sx-race-${RUN_TAG}';"

# Finding 3: Two-connection race: child block sync update vs agent block mutation
PLAN_RACE_EDIT="agent-api-${RUN_TAG}-race-edit"
BLOCK_RACE_EDIT="agent-api-${RUN_TAG}-blk-edit"
run_psql "
  insert into app_public.session_plans (owner_user_id, id, title, created_at, updated_at, client_updated_at_ms)
    values ('${USER_A_UUID}'::uuid, '${PLAN_RACE_EDIT}', 'Race Edit Plan', ${NOW_MS}, ${NOW_MS}, ${NOW_MS});
  insert into app_public.session_plan_exercises (owner_user_id, id, session_plan_id, order_index, name, progress_status, last_modified_by, created_at, updated_at, client_updated_at_ms)
    values ('${USER_A_UUID}'::uuid, '${BLOCK_RACE_EDIT}', '${PLAN_RACE_EDIT}', 0, 'Original Pending Block', 'pending', 'human', ${NOW_MS}, ${NOW_MS}, ${NOW_MS});
  insert into app_public.session_plan_sets (owner_user_id, id, session_plan_exercise_id, order_index, target_reps, last_modified_by, created_at, updated_at, client_updated_at_ms)
    values ('${USER_A_UUID}'::uuid, 'sps-edit-${RUN_TAG}', '${BLOCK_RACE_EDIT}', 0, 5, 'human', ${NOW_MS}, ${NOW_MS}, ${NOW_MS});
" >/dev/null

V_EDIT_BASE="$(run_psql "select to_char(app_public.agent_plan_graph_version('${USER_A_UUID}'::uuid, '${PLAN_RACE_EDIT}') at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"');")"

# Conn 1: Sync updates pending session_plan_exercises row directly under transaction (holding coordinate lock)
docker exec "${DB_CONTAINER}" psql -U postgres -c "
  begin;
  select set_config('request.jwt.claim.sub', '${USER_A_UUID}', true);
  update app_public.session_plan_exercises
     set name = 'Phone Edited Block',
         client_updated_at_ms = $((NOW_MS + 5000))
   where owner_user_id = '${USER_A_UUID}'::uuid
     and id = '${BLOCK_RACE_EDIT}';
  select pg_sleep(1);
  commit;
" >/dev/null 2>&1 &
CONN1_EDIT_PID=$!
sleep 0.2

# Conn 2: Agent tries to update block with stale base version while sync edit is in flight
CONN2_EDIT_OUT="$(docker exec "${DB_CONTAINER}" psql -U postgres -Atq -c "
  select app_public.agent_update_plan_block(
    '${USER_A_UUID}'::uuid, '${AGENT_CLIENT_ID}', '${MUT_KEY_BASE}-race-edit', '${MUT_HASH_1}',
    '${PLAN_RACE_EDIT}', '${BLOCK_RACE_EDIT}', '${V_EDIT_BASE}',
    '{\"name\": \"Stale Agent Block Name\"}'::jsonb
  );
" 2>&1 || true)"
wait "${CONN1_EDIT_PID}"

if [[ "${CONN2_EDIT_OUT}" != *"PLAN_CONCURRENT_MODIFICATION"* ]]; then
  fail "concurrency race: agent mutation did not raise PLAN_CONCURRENT_MODIFICATION when racing child block sync update, got: ${CONN2_EDIT_OUT}"
fi
[[ "$(run_psql "select name from app_public.session_plan_exercises where id = '${BLOCK_RACE_EDIT}';")" == "Phone Edited Block" ]] ||
  fail "concurrency race: phone-edited block name was overwritten by stale agent mutation"

# Finding 2: Transaction / commit-order inversion race test
# Conn 1 starts at t0 (freezing now() to t0) and sleeps before updating a child block.
# Conn 2 (Agent) mutates plan title at t1 > t0 and receives version V1.
# Conn 1 updates pending child block and commits at t2 > t1 (so spe.server_received_at would be t0 < t1 if now() were used,
# but session_plans.graph_version is advanced using clock_timestamp() to t2 > t1).
# Conn 3 (Agent) attempts block mutation with base version V1.
# Assert failure with PLAN_CONCURRENT_MODIFICATION and phone's child block update is preserved.
PLAN_RACE_INVERT="agent-api-${RUN_TAG}-race-invert"
BLOCK_RACE_INVERT="agent-api-${RUN_TAG}-blk-invert"
run_psql "
  insert into app_public.session_plans (owner_user_id, id, title, created_at, updated_at, client_updated_at_ms)
    values ('${USER_A_UUID}'::uuid, '${PLAN_RACE_INVERT}', 'Inversion Initial Title', ${NOW_MS}, ${NOW_MS}, ${NOW_MS});
  insert into app_public.session_plan_exercises (owner_user_id, id, session_plan_id, order_index, name, progress_status, last_modified_by, created_at, updated_at, client_updated_at_ms)
    values ('${USER_A_UUID}'::uuid, '${BLOCK_RACE_INVERT}', '${PLAN_RACE_INVERT}', 0, 'Original Inversion Block', 'pending', 'human', ${NOW_MS}, ${NOW_MS}, ${NOW_MS});
  insert into app_public.session_plan_sets (owner_user_id, id, session_plan_exercise_id, order_index, target_reps, last_modified_by, created_at, updated_at, client_updated_at_ms)
    values ('${USER_A_UUID}'::uuid, 'sps-invert-${RUN_TAG}', '${BLOCK_RACE_INVERT}', 0, 5, 'human', ${NOW_MS}, ${NOW_MS}, ${NOW_MS});
" >/dev/null

V_INVERT_BASE="$(run_psql "select to_char(app_public.agent_plan_graph_version('${USER_A_UUID}'::uuid, '${PLAN_RACE_INVERT}') at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"');")"

# Conn 1 starts transaction at t0: now() is frozen at t0. Sleeps 0.8s before executing its update.
docker exec "${DB_CONTAINER}" psql -U postgres -c "
  begin;
  select set_config('request.jwt.claim.sub', '${USER_A_UUID}', true);
  select pg_sleep(0.8);
  update app_public.session_plan_exercises
     set name = 'Phone Inversion Block',
         client_updated_at_ms = $((NOW_MS + 8000))
   where owner_user_id = '${USER_A_UUID}'::uuid
     and id = '${BLOCK_RACE_INVERT}';
  commit;
" >/dev/null 2>&1 &
CONN1_INVERT_PID=$!
sleep 0.2

# Conn 2: Agent mutates plan title at t1 > t0 and receives version V1
AGENT_MUT_OUT="$(run_psql "
  select app_public.agent_update_plan_meta(
    '${USER_A_UUID}'::uuid, '${AGENT_CLIENT_ID}', '${MUT_KEY_BASE}-invert-1', '${MUT_HASH_1}',
    '${PLAN_RACE_INVERT}', '${V_INVERT_BASE}', '{\"title\": \"Agent Mutated Plan Title\"}'::jsonb
  );
")"
V_AGENT_V1="$(printf '%s' "${AGENT_MUT_OUT}" | jq -r '.version')"
[[ -n "${V_AGENT_V1}" && "${V_AGENT_V1}" != "null" ]] ||
  fail "concurrency inversion: agent mutation failed to return version V1, got: ${AGENT_MUT_OUT}"

# Wait for Conn 1 to execute its update and commit at t2 > t1
wait "${CONN1_INVERT_PID}"

# Conn 3: Agent attempts block mutation with base version V1 (believing plan has not changed since t1)
CONN3_INVERT_OUT="$(docker exec "${DB_CONTAINER}" psql -U postgres -Atq -c "
  select app_public.agent_update_plan_block(
    '${USER_A_UUID}'::uuid, '${AGENT_CLIENT_ID}', '${MUT_KEY_BASE}-invert-stale', '${MUT_HASH_2}',
    '${PLAN_RACE_INVERT}', '${BLOCK_RACE_INVERT}', '${V_AGENT_V1}',
    '{\"name\": \"Stale Override Block\"}'::jsonb
  );
" 2>&1 || true)"

if [[ "${CONN3_INVERT_OUT}" != *"PLAN_CONCURRENT_MODIFICATION"* ]]; then
  fail "commit-order inversion race: agent mutation with V1 did not raise PLAN_CONCURRENT_MODIFICATION after t2 child block commit, got: ${CONN3_INVERT_OUT}"
fi
[[ "$(run_psql "select name from app_public.session_plan_exercises where id = '${BLOCK_RACE_INVERT}';")" == "Phone Inversion Block" ]] ||
  fail "commit-order inversion race: phone inversion child block update was not preserved"

echo "[agent-api-test] letting the per-minute request windows reset before the edit endpoints block"
sleep 61
echo "[agent-api-test] verifying HTTP agent plan and programme edit endpoints and permission gate"

# 1. Create a dedicated session plan via HTTP to test edits
HTTP_PLAN_KEY="agent-api-${RUN_TAG}-http-edit-plan"
HTTP_PLAN_BODY="$(jq -nc --arg gym "${GYM_A}" --arg ex "${EXERCISE_A}" --argjson now "${NOW_MS}" '
  {title:"HTTP Edit Plan",gym_id:$gym,scheduled_for:($now + 86400000),
   exercises:[{exercise_definition_id:$ex,name:"Bench Block 1",sets:[{target_reps:8,target_weight_value:"80"}]}]}')"
agent_post "session-plans" "${HTTP_PLAN_BODY}" "${HTTP_PLAN_KEY}"
assert_status "200" "create plan for http edits"
HTTP_PLAN_ID="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.plan_id')"

# Browser CORS preflight for PATCH
CORS_PREFLIGHT_RESP="$(curl -s -D - -o /dev/null -X OPTIONS "${AGENT_API_BASE}/session-plans/${HTTP_PLAN_ID}" \
  -H "Origin: https://app.example.com" \
  -H "Access-Control-Request-Method: PATCH")"
echo "${CORS_PREFLIGHT_RESP}" | grep -qi "HTTP/[12].* 20[04]" || fail "OPTIONS preflight did not return 2xx (200 or 204)"
echo "${CORS_PREFLIGHT_RESP}" | grep -qi "access-control-allow-methods:.*PATCH" || fail "OPTIONS preflight response missing PATCH in access-control-allow-methods"

EDGE_CONTAINER="${DB_CONTAINER/supabase_db_/supabase_edge_runtime_}"
EDGE_IP="$(docker inspect -f '{{range.NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "${EDGE_CONTAINER}" 2>/dev/null || true)"
if [[ -n "${EDGE_IP}" ]]; then
  EDGE_PREFLIGHT_RESP="$(curl -s -D - -o /dev/null -X OPTIONS "http://${EDGE_IP}:8081/agent-api/v1/agent/session-plans/${HTTP_PLAN_ID}" \
    -H "Origin: https://app.example.com" \
    -H "Access-Control-Request-Method: PATCH" 2>/dev/null || true)"
  if [[ -n "${EDGE_PREFLIGHT_RESP}" ]]; then
    echo "${EDGE_PREFLIGHT_RESP}" | grep -qi "HTTP/[12].* 204" || fail "direct edge runtime OPTIONS preflight did not return 204"
    echo "${EDGE_PREFLIGHT_RESP}" | grep -qi "access-control-allow-methods:.*PATCH" || fail "direct edge runtime response missing PATCH in access-control-allow-methods"
  fi
fi

# Verify GET /v1/agent/session-plans returns graph version tokens
agent_get "session-plans"
assert_status "200" "get session-plans includes version tokens"
V_PLAN_TOKEN="$(printf '%s' "${RESPONSE_BODY}" | jq -er --arg p "${HTTP_PLAN_ID}" '.data.plans[] | select(.id == $p) | .version_token')"
V_PLAN_VER="$(printf '%s' "${RESPONSE_BODY}" | jq -er --arg p "${HTTP_PLAN_ID}" '.data.plans[] | select(.id == $p) | .version')"
[[ -n "${V_PLAN_TOKEN}" && -n "${V_PLAN_VER}" ]] || fail "session plan missing version_token or version"

# 2. Permission gate: plan_edit_enabled = false rejects PATCH with 403 PLAN_EDIT_PERMISSION_REQUIRED
run_psql "update public.agent_plan_permissions
  set plan_edit_enabled = false
  where owner_user_id = '${USER_A_UUID}'::uuid and client_id = '${AGENT_CLIENT_ID}';" >/dev/null

HTTP_PATCH_BODY_1="$(jq -nc --arg ver "${V_PLAN_TOKEN}" '{operation:"update_plan_meta",base_version:$ver,title:"Denied Plan Title"}')"
agent_patch "session-plans/${HTTP_PLAN_ID}" "${HTTP_PATCH_BODY_1}" "agent-api-${RUN_TAG}-perm-gate"
assert_status "403" "patch plan rejected when plan_edit_enabled=false"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.error.code')" == "PLAN_EDIT_PERMISSION_REQUIRED" ]] ||
  fail "disabled edit permission did not return PLAN_EDIT_PERMISSION_REQUIRED"

# Re-enable edit permission
run_psql "update public.agent_plan_permissions
  set plan_edit_enabled = true
  where owner_user_id = '${USER_A_UUID}'::uuid and client_id = '${AGENT_CLIENT_ID}';" >/dev/null

# 3. Optimistic concurrency: stale base_version rejected with 409 PLAN_CONCURRENT_MODIFICATION
STALE_BODY="$(jq -nc '{operation:"update_plan_meta",base_version:"2020-01-01T00:00:00.000000Z",title:"Stale Edit"}')"
agent_patch "session-plans/${HTTP_PLAN_ID}" "${STALE_BODY}" "agent-api-${RUN_TAG}-stale-patch"
assert_status "409" "stale base_version rejects concurrent modification"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.error.code')" == "PLAN_CONCURRENT_MODIFICATION" ]] ||
  fail "stale base_version did not return PLAN_CONCURRENT_MODIFICATION"

# 4. Valid update_plan_meta: succeeds and returns new version
HTTP_PATCH_META_KEY="agent-api-${RUN_TAG}-patch-meta-1"
VALID_META_BODY="$(jq -nc --arg ver "${V_PLAN_TOKEN}" '{operation:"update_plan_meta",base_version:$ver,title:"Updated Plan Title"}')"
agent_patch "session-plans/${HTTP_PLAN_ID}" "${VALID_META_BODY}" "${HTTP_PATCH_META_KEY}"
assert_status "200" "valid update_plan_meta PATCH"
V_PLAN_TOKEN_2="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.version_token')"
[[ "${V_PLAN_TOKEN_2}" != "${V_PLAN_TOKEN}" ]] || fail "version_token did not advance after meta update"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.data.idempotent_replay')" == "false" ]] || fail "first patch was marked as replay"

# Idempotency replay with exact same payload and key: returns 200 with idempotent_replay: true
agent_patch "session-plans/${HTTP_PLAN_ID}" "${VALID_META_BODY}" "${HTTP_PATCH_META_KEY}"
assert_status "200" "idempotent replay for plan patch"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.data.idempotent_replay')" == "true" ]] || fail "idempotent replay not indicated"

# Idempotency conflict: same key with different payload returns 409 IDEMPOTENCY_CONFLICT
CONFLICT_PATCH_BODY="$(jq -nc --arg ver "${V_PLAN_TOKEN}" '{operation:"update_plan_meta",base_version:$ver,title:"Conflicting Plan Title"}')"
agent_patch "session-plans/${HTTP_PLAN_ID}" "${CONFLICT_PATCH_BODY}" "${HTTP_PATCH_META_KEY}"
assert_status "409" "idempotency conflict for plan patch"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.error.code')" == "IDEMPOTENCY_CONFLICT" ]] ||
  fail "differing payload on same idempotency key did not return IDEMPOTENCY_CONFLICT"

# 5. Insert plan block via PATCH
HTTP_INS_KEY="agent-api-${RUN_TAG}-ins-blk"
INS_BODY="$(jq -nc --arg ver "${V_PLAN_TOKEN_2}" --arg ex "${EXERCISE_A2}" '
  {operation:"insert_plan_block",base_version:$ver,
   block:{exercise_id:$ex,name:"Incline Dumbbell Press",sets:[{target_reps:10,target_weight_value:"30"}]}}')"
agent_patch "session-plans/${HTTP_PLAN_ID}" "${INS_BODY}" "${HTTP_INS_KEY}"
assert_status "200" "insert_plan_block via PATCH"
NEW_BLOCK_ID="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.exercise_id')"
V_PLAN_TOKEN_3="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.version_token')"
[[ -n "${NEW_BLOCK_ID}" ]] || fail "insert_plan_block did not return exercise_id"

# 6. Update plan block via PATCH
HTTP_UPD_BLK_KEY="agent-api-${RUN_TAG}-upd-blk"
UPD_BLK_BODY="$(jq -nc --arg ver "${V_PLAN_TOKEN_3}" --arg blk "${NEW_BLOCK_ID}" '
  {operation:"update_plan_block",base_version:$ver,exercise_id:$blk,
   name:"Updated Incline Press",sets:[{target_reps:12,target_weight_value:"32.5"}]}')"
agent_patch "session-plans/${HTTP_PLAN_ID}" "${UPD_BLK_BODY}" "${HTTP_UPD_BLK_KEY}"
assert_status "200" "update_plan_block via PATCH"
V_PLAN_TOKEN_4="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.version_token')"

# Update plan block: clear exercise definition link (exercise_definition_id: null)
HTTP_CLEAR_DEF_KEY="agent-api-${RUN_TAG}-clear-def"
CLEAR_DEF_BODY="$(jq -nc --arg ver "${V_PLAN_TOKEN_4}" --arg blk "${NEW_BLOCK_ID}" '
  {operation:"update_plan_block",base_version:$ver,exercise_id:$blk,exercise_definition_id:null}')"
agent_patch "session-plans/${HTTP_PLAN_ID}" "${CLEAR_DEF_BODY}" "${HTTP_CLEAR_DEF_KEY}"
assert_status "200" "update_plan_block clear exercise_definition_id via PATCH"
V_PLAN_TOKEN_4="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.version_token')"
[[ "$(run_psql "select exercise_definition_id is null from app_public.session_plan_exercises where id = '${NEW_BLOCK_ID}';")" == "t" ]] ||
  fail "update_plan_block with exercise_definition_id: null did not clear definition link in db"

# 7. Reorder sets and blocks via PATCH
INITIAL_BLOCK_ID="$(run_psql "select id from app_public.session_plan_exercises where session_plan_id = '${HTTP_PLAN_ID}' and id != '${NEW_BLOCK_ID}' and deleted_at is null;")"
HTTP_REORD_BLK_KEY="agent-api-${RUN_TAG}-reord-blk"
REORD_BLK_BODY="$(jq -nc --arg ver "${V_PLAN_TOKEN_4}" --arg b1 "${NEW_BLOCK_ID}" --arg b2 "${INITIAL_BLOCK_ID}" '
  {operation:"reorder_plan_blocks",base_version:$ver,exercise_ids:[$b1,$b2]}')"
agent_patch "session-plans/${HTTP_PLAN_ID}" "${REORD_BLK_BODY}" "${HTTP_REORD_BLK_KEY}"
assert_status "200" "reorder_plan_blocks via PATCH"
V_PLAN_TOKEN_5="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.version_token')"
[[ "$(run_psql "select order_index from app_public.session_plan_exercises where id = '${NEW_BLOCK_ID}';")" == "0" ]] ||
  fail "reorder_plan_blocks did not place new block at order_index 0"

# 8. Immutable block mutation rejection
ATTACH_SESS_HTTP="agent-api-${RUN_TAG}-http-attach-sess"
ATTACH_CARD_HTTP="agent-api-${RUN_TAG}-http-attach-card"
run_psql "
  insert into app_public.sessions (id, owner_user_id, status, started_at, created_at, updated_at, client_updated_at_ms)
  values ('${ATTACH_SESS_HTTP}', '${USER_A_UUID}'::uuid, 'active', ${NOW_MS}, ${NOW_MS}, ${NOW_MS}, ${NOW_MS});
  insert into app_public.session_exercises (id, owner_user_id, session_id, exercise_definition_id, order_index, name, source_plan_exercise_id, created_at, updated_at, client_updated_at_ms)
  values ('${ATTACH_CARD_HTTP}', '${USER_A_UUID}'::uuid, '${ATTACH_SESS_HTTP}', '${EXERCISE_A}', 0, 'Attached Card', '${NEW_BLOCK_ID}', ${NOW_MS}, ${NOW_MS}, ${NOW_MS});
" >/dev/null

IMMUT_PATCH_BODY="$(jq -nc --arg ver "${V_PLAN_TOKEN_5}" --arg blk "${NEW_BLOCK_ID}" '
  {operation:"update_plan_block",base_version:$ver,exercise_id:$blk,name:"Illegal Edit While Active"}')"
agent_patch "session-plans/${HTTP_PLAN_ID}" "${IMMUT_PATCH_BODY}" "agent-api-${RUN_TAG}-immut-blk"
assert_status "400" "immutable block edit rejected"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.error.code')" == "IMMUTABLE_BLOCK_MUTATION" ]] ||
  fail "active session block edit did not return IMMUTABLE_BLOCK_MUTATION"

run_psql "
  delete from app_public.session_exercises where id = '${ATTACH_CARD_HTTP}';
  delete from app_public.sessions where id = '${ATTACH_SESS_HTTP}';
" >/dev/null

# 9. Tombstone block via PATCH
HTTP_DEL_BLK_KEY="agent-api-${RUN_TAG}-del-blk"
DEL_BLK_BODY="$(jq -nc --arg ver "${V_PLAN_TOKEN_5}" --arg blk "${NEW_BLOCK_ID}" '
  {operation:"tombstone_plan_block",base_version:$ver,exercise_id:$blk}')"
agent_patch "session-plans/${HTTP_PLAN_ID}" "${DEL_BLK_BODY}" "${HTTP_DEL_BLK_KEY}"
assert_status "200" "tombstone_plan_block via PATCH"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.data.deleted')" == "true" ]] || fail "tombstone block response missing deleted: true"
V_PLAN_TOKEN_6="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.version_token')"

# 10. Tombstone plan via PATCH
HTTP_DEL_PLAN_KEY="agent-api-${RUN_TAG}-del-plan"
DEL_PLAN_BODY="$(jq -nc --arg ver "${V_PLAN_TOKEN_6}" '
  {operation:"tombstone_plan",base_version:$ver}')"
agent_patch "session-plans/${HTTP_PLAN_ID}" "${DEL_PLAN_BODY}" "${HTTP_DEL_PLAN_KEY}"
assert_status "200" "tombstone_plan via PATCH"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.data.deleted')" == "true" ]] || fail "tombstone plan response missing deleted: true"
[[ "$(run_psql "select deleted_at is not null from app_public.session_plans where id = '${HTTP_PLAN_ID}';")" == "t" ]] ||
  fail "plan was not tombstoned in db"

# 11. Training programme operations: create programme with 3 plans
HTTP_PROG_KEY="agent-api-${RUN_TAG}-http-prog"
HTTP_PROG_BODY="$(jq -nc --arg gym "${GYM_A}" --arg ex "${EXERCISE_A}" --argjson now "${NOW_MS}" '
  {name:"HTTP Coaching Programme",description:"Initial Programme Description",
   plans:[
     {title:"Prog Plan A",gym_id:$gym,scheduled_for:($now + 86400000),exercises:[{exercise_definition_id:$ex,name:"A",sets:[{target_reps:5}]}]},
     {title:"Prog Plan B",gym_id:$gym,scheduled_for:($now + 172800000),exercises:[{exercise_definition_id:$ex,name:"B",sets:[{target_reps:5}]}]},
     {title:"Prog Plan C",gym_id:$gym,scheduled_for:($now + 259200000),exercises:[{exercise_definition_id:$ex,name:"C",sets:[{target_reps:5}]}]}
   ]}')"
agent_post "programmes" "${HTTP_PROG_BODY}" "${HTTP_PROG_KEY}"
assert_status "200" "create programme with 3 plans"
HTTP_PROG_ID="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.programme_id')"

# GET /v1/agent/programmes/:programmeId
agent_get "programmes/${HTTP_PROG_ID}"
assert_status "200" "get programme detail"
printf '%s' "${RESPONSE_BODY}" | jq -e '
  .data.name == "HTTP Coaching Programme"
  and .data.description == "Initial Programme Description"
  and .data.version_token != null
  and (.data.plans | length) == 3
  and .data.plans[0].version_token != null
  and .data.programme == null
' >/dev/null || fail "get programme detail response missing expected fields or duplicate programme object present"
PROG_DETAIL_BYTES=$(printf '%s' "${RESPONSE_BODY}" | wc -c)
[[ "${PROG_DETAIL_BYTES}" -lt 262144 ]] || fail "programme detail exceeded 256 KiB budget: ${PROG_DETAIL_BYTES} bytes"
V_PROG_TOKEN="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.version_token')"
HTTP_PLAN_A_ID="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.plans[0].id')"
HTTP_PLAN_B_ID="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.plans[1].id')"
HTTP_PLAN_C_ID="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.plans[2].id')"

# Cross-target idempotency conflict: reusing the same idempotency key across different plans returns 409 IDEMPOTENCY_CONFLICT
CROSS_IDEM_KEY="agent-api-${RUN_TAG}-cross-target-idem"
V_PLAN_A_TOKEN="$(run_psql "select coalesce(graph_version::text, updated_at::text) from app_public.session_plans where id = '${HTTP_PLAN_A_ID}';")"
V_PLAN_B_TOKEN="$(run_psql "select coalesce(graph_version::text, updated_at::text) from app_public.session_plans where id = '${HTTP_PLAN_B_ID}';")"
CROSS_PAYLOAD_A="$(jq -nc --arg ver "${V_PLAN_A_TOKEN}" '{operation:"update_plan_meta",base_version:$ver,title:"Cross Target Title"}')"
agent_patch "session-plans/${HTTP_PLAN_A_ID}" "${CROSS_PAYLOAD_A}" "${CROSS_IDEM_KEY}"
assert_status "200" "patch plan A with cross-target idempotency key"

CROSS_PAYLOAD_B="$(jq -nc --arg ver "${V_PLAN_B_TOKEN}" '{operation:"update_plan_meta",base_version:$ver,title:"Cross Target Title"}')"
agent_patch "session-plans/${HTTP_PLAN_B_ID}" "${CROSS_PAYLOAD_B}" "${CROSS_IDEM_KEY}"
assert_status "409" "reusing idempotency key on plan B returns 409 conflict"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.error.code')" == "IDEMPOTENCY_CONFLICT" ]] ||
  fail "reusing idempotency key across targets did not return IDEMPOTENCY_CONFLICT"

# Re-read programme version since updating child plan advanced the programme's graph version
agent_get "programmes/${HTTP_PROG_ID}"
assert_status "200" "get updated programme detail"
V_PROG_TOKEN="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.version_token')"

# GET non-existent programme returns 404
agent_get "programmes/agent-api-${RUN_TAG}-missing-prog"
assert_status "404" "missing programme returns 404"

# PATCH programme permission check
run_psql "update public.agent_plan_permissions
  set plan_edit_enabled = false
  where owner_user_id = '${USER_A_UUID}'::uuid and client_id = '${AGENT_CLIENT_ID}';" >/dev/null
PROG_PATCH_DENIED="$(jq -nc --arg ver "${V_PROG_TOKEN}" '{operation:"update_programme_meta",base_version:$ver,name:"Denied Prog"}')"
agent_patch "programmes/${HTTP_PROG_ID}" "${PROG_PATCH_DENIED}" "agent-api-${RUN_TAG}-prog-perm-gate"
assert_status "403" "patch programme rejected when plan_edit_enabled=false"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.error.code')" == "PLAN_EDIT_PERMISSION_REQUIRED" ]] ||
  fail "disabled edit permission did not return PLAN_EDIT_PERMISSION_REQUIRED on programme PATCH"

run_psql "update public.agent_plan_permissions
  set plan_edit_enabled = true
  where owner_user_id = '${USER_A_UUID}'::uuid and client_id = '${AGENT_CLIENT_ID}';" >/dev/null

# PATCH programme: update_programme_meta
HTTP_PROG_META_KEY="agent-api-${RUN_TAG}-prog-meta"
PROG_META_BODY="$(jq -nc --arg ver "${V_PROG_TOKEN}" '
  {operation:"update_programme_meta",base_version:$ver,name:"Renamed HTTP Programme",description:"New Description"}')"
agent_patch "programmes/${HTTP_PROG_ID}" "${PROG_META_BODY}" "${HTTP_PROG_META_KEY}"
assert_status "200" "update_programme_meta via PATCH"
V_PROG_TOKEN_2="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.version_token')"
[[ "${V_PROG_TOKEN_2}" != "${V_PROG_TOKEN}" ]] || fail "programme version_token did not advance"

# PATCH programme: reorder_programme_plans
HTTP_PROG_REORD_KEY="agent-api-${RUN_TAG}-prog-reord"
PROG_REORD_BODY="$(jq -nc --arg ver "${V_PROG_TOKEN_2}" --arg a "${HTTP_PLAN_A_ID}" --arg b "${HTTP_PLAN_B_ID}" --arg c "${HTTP_PLAN_C_ID}" '
  {operation:"reorder_programme_plans",base_version:$ver,plan_ids:[$c,$a,$b]}')"
agent_patch "programmes/${HTTP_PROG_ID}" "${PROG_REORD_BODY}" "${HTTP_PROG_REORD_KEY}"
assert_status "200" "reorder_programme_plans via PATCH"
V_PROG_TOKEN_3="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.version_token')"
[[ "$(run_psql "select programme_order_index from app_public.session_plans where id = '${HTTP_PLAN_C_ID}';")" == "0" ]] ||
  fail "reorder_programme_plans did not set plan C to index 0"

# PATCH programme: detach_programme_plan
HTTP_PROG_DETACH_KEY="agent-api-${RUN_TAG}-prog-detach"
PROG_DETACH_BODY="$(jq -nc --arg ver "${V_PROG_TOKEN_3}" --arg c "${HTTP_PLAN_C_ID}" '
  {operation:"detach_programme_plan",base_version:$ver,plan_id:$c}')"
agent_patch "programmes/${HTTP_PROG_ID}" "${PROG_DETACH_BODY}" "${HTTP_PROG_DETACH_KEY}"
assert_status "200" "detach_programme_plan via PATCH"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.data.detached')" == "true" ]] || fail "detach response missing detached: true"
V_PROG_TOKEN_4="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.version_token')"
[[ "$(run_psql "select programme_id is null from app_public.session_plans where id = '${HTTP_PLAN_C_ID}';")" == "t" ]] ||
  fail "detached plan still points to programme"

# Detach when only 2 plans remain rejects with 400 INVALID_ARGUMENT
DETACH_INVALID_BODY="$(jq -nc --arg ver "${V_PROG_TOKEN_4}" --arg a "${HTTP_PLAN_A_ID}" '
  {operation:"detach_programme_plan",base_version:$ver,plan_id:$a}')"
agent_patch "programmes/${HTTP_PROG_ID}" "${DETACH_INVALID_BODY}" "agent-api-${RUN_TAG}-prog-detach-min"
assert_status "400" "detach rejected when <2 plans remain"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.error.code')" == "INVALID_ARGUMENT" ]] ||
  fail "detaching below minimum plans did not return INVALID_ARGUMENT"

# PATCH programme: tombstone_programme
HTTP_PROG_DEL_KEY="agent-api-${RUN_TAG}-prog-del"
PROG_DEL_BODY="$(jq -nc --arg ver "${V_PROG_TOKEN_4}" '
  {operation:"tombstone_programme",base_version:$ver}')"
agent_patch "programmes/${HTTP_PROG_ID}" "${PROG_DEL_BODY}" "${HTTP_PROG_DEL_KEY}"
assert_status "200" "tombstone_programme via PATCH"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.data.deleted')" == "true" ]] || fail "tombstone programme response missing deleted: true"
[[ "$(run_psql "select deleted_at is not null from app_public.training_programmes where id = '${HTTP_PROG_ID}';")" == "t" ]] ||
  fail "programme was not tombstoned in db"

# Programme detail response size regression: multiweek programme fits comfortably within MAX_RESPONSE_BYTES (256 KiB)
HTTP_LARGE_PROG_KEY="agent-api-${RUN_TAG}-large-prog"
HTTP_LARGE_PROG_BODY="$(jq -nc --arg gym "${GYM_A}" --arg ex "${EXERCISE_A}" --argjson now "${NOW_MS}" '
  {name:"Multiweek Heavy Programme",description:"10 week progression",
   plans:[range(10) | {
     title: ("Week Plan " + (. | tostring)),
     gym_id: $gym,
     scheduled_for: ($now + (. * 86400000)),
     exercises: [range(4) | {
       exercise_definition_id: $ex,
       name: ("Exercise Block " + (. | tostring)),
       sets: [range(4) | {target_reps: (8 + .), target_weight_value: "80"}]
     }]
   }]}')"
agent_post "programmes" "${HTTP_LARGE_PROG_BODY}" "${HTTP_LARGE_PROG_KEY}"
assert_status "200" "create multiweek programme"
LARGE_PROG_ID="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.programme_id')"

agent_get "programmes/${LARGE_PROG_ID}"
assert_status "200" "get multiweek programme detail"
LARGE_PROG_BYTES=$(printf '%s' "${RESPONSE_BODY}" | wc -c)
[[ "${LARGE_PROG_BYTES}" -lt 262144 ]] || fail "multiweek programme detail exceeded 256 KiB budget: ${LARGE_PROG_BYTES} bytes"
printf '%s' "${RESPONSE_BODY}" | jq -e '(.data.plans | length) == 10 and .data.programme == null' >/dev/null ||
  fail "multiweek programme detail did not return 10 plans or contained duplicated programme"


echo "[agent-api-test] verifying the muscle list and the exercise catalog view"
agent_get "muscles"
assert_status "200" "muscle list"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg a "${MUSCLE_A}" --arg a2 "${MUSCLE_A2}" --arg b "${MUSCLE_B}" '
  (.data.muscles | map(.id) | index($a)) != null
  and (.data.muscles | map(.id) | index($a2)) != null
  and (.data.muscles | map(.id) | index($b)) == null
  and (.data.muscles[] | select(.id == $a) | .family) == "chest"
' >/dev/null || fail "muscle list is not the owner taxonomy"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg a "${MUSCLE_A}" --arg a2 "${MUSCLE_A2}" '
  (.data.muscles[] | select(.id == $a) | {report_group, tracked}) == {report_group: null, tracked: true}
  and (.data.muscles[] | select(.id == $a2) | {report_group, tracked}) == {report_group: null, tracked: false}
  and .data.combined_muscles == []
' >/dev/null || fail "muscle list does not read a key with no stored combined muscle as the entry's own"
agent_get "exercises?query=Agent%20A%20Bench"
assert_status "200" "catalog view"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg ex "${EXERCISE_A}" --argjson rev "${NOW_MS}" '
  .data.exercises[] | select(.id == $ex)
  | .split_by_gym == false and .rest_timer_sec == null and .deleted == false and .revision == $rev
' >/dev/null || fail "catalog view lacks split_by_gym, rest_timer_sec, revision or deleted"
# Gym usage counts sessions holding a working set: the warm-up-only exercise has none.
agent_get "exercises/${EXERCISE_A}/context"
assert_status "200" "gym usage of an unsplit exercise"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg gym "${GYM_A}" '
  .data.exercise.gym_usage.gyms | length == 1 and .[0].gym == {id:$gym,name:"Agent A Gym"} and .[0].session_count == 1
' >/dev/null || fail "context gym usage does not count the working-set session at its gym"
printf '%s' "${RESPONSE_BODY}" | jq -e '.data.exercise.gym_usage | .no_gym_session_count == 0 and .complete == true' \
  >/dev/null || fail "context gym usage lacks no-gym count or completeness"
agent_get "exercises/${EXERCISE_A2}/context"
assert_status "200" "gym usage of a warm-up-only exercise"
printf '%s' "${RESPONSE_BODY}" | jq -e '.data.exercise.gym_usage.gyms == []' >/dev/null ||
  fail "a warm-up-only session counted toward gym usage"

echo "[agent-api-test] verifying exercise create, replay and validation"
CREATE_NAME="agent-api-${RUN_TAG} Cable Fly"
CREATE_KEY="agent-api-${RUN_TAG}-ex-create"
CREATE_BODY="$(jq -nc --arg name "${CREATE_NAME}" --arg a "${MUSCLE_A}" --arg a2 "${MUSCLE_A2}" '
  {name:$name,split_by_gym:true,rest_timer_sec:120,
   muscles:[{muscle_id:$a2,role:"secondary"},{muscle_id:$a,role:"primary"}]}')"
agent_post "exercises" "${CREATE_BODY}" "${CREATE_KEY}"
assert_status "200" "exercise create"
CREATED_ID="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.exercise_id')"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg name "${CREATE_NAME}" '
  .data.idempotent_replay == false
  and .data.exercise.name == $name and .data.exercise.split_by_gym == true
  and .data.exercise.rest_timer_sec == 120
  and .data.exercise.load_input_mode == "total_load"
  and .data.exercise.revision == .data.revision
  and (.data.exercise.muscles | map(.role) | sort) == ["primary","secondary"]
' >/dev/null || fail "exercise create did not return the created exercise"
[[ "$(run_psql "select string_agg(id || ':' || role || ':' || weight, ',' order by role)
  from app_public.exercise_muscle_mappings
  where owner_user_id = '${USER_A_UUID}'::uuid and exercise_definition_id = '${CREATED_ID}';")" == \
  "map_${CREATED_ID}__${MUSCLE_A}:primary:1,map_${CREATED_ID}__${MUSCLE_A2}:secondary:0.5" ]] ||
  fail "created muscle links are not pair-id rows weighted 1 and 0.5"
agent_post "exercises" "${CREATE_BODY}" "${CREATE_KEY}"
assert_status "200" "exercise create replay"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg id "${CREATED_ID}" \
  '.data.exercise_id == $id and .data.idempotent_replay == true' >/dev/null ||
  fail "exercise create replay did not return the original exercise"
agent_post "exercises" "$(jq -nc --arg name "agent-api-${RUN_TAG} Foreign" --arg b "${MUSCLE_B}" \
  '{name:$name,muscles:[{muscle_id:$b,role:"primary"}]}')" "agent-api-${RUN_TAG}-ex-foreign"
assert_status "400" "exercise create with another owner's muscle"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.error.code')" == "FOREIGN_RESOURCE_REFERENCE" ]] ||
  fail "another owner's muscle did not return FOREIGN_RESOURCE_REFERENCE"
agent_post "exercises" "$(jq -nc --arg name "agent-api-${RUN_TAG} Two primaries" --arg a "${MUSCLE_A}" --arg a2 "${MUSCLE_A2}" \
  '{name:$name,muscles:[{muscle_id:$a,role:"primary"},{muscle_id:$a2,role:"primary"}]}')" "agent-api-${RUN_TAG}-ex-two"
assert_status "200" "exercise create with two primaries"
printf '%s' "${RESPONSE_BODY}" | jq -e '
  .data.exercise.muscles | length == 2 and all(.role == "primary" and .weight == 1)
' >/dev/null || fail "exercise create lost a co-primary or changed its role weight"
agent_post "exercises" "$(jq -nc --arg name "agent-api-${RUN_TAG} No primary" --arg a "${MUSCLE_A}" \
  '{name:$name,muscles:[{muscle_id:$a,role:"secondary"}]}')" "agent-api-${RUN_TAG}-ex-no-primary"
assert_status "400" "exercise create without a primary"
agent_post "exercises" "$(jq -nc --arg name "agent-api-${RUN_TAG} Duplicate" --arg a "${MUSCLE_A}" \
  '{name:$name,muscles:[{muscle_id:$a,role:"primary"},{muscle_id:$a,role:"secondary"}]}')" "agent-api-${RUN_TAG}-ex-duplicate"
assert_status "400" "exercise create with overlapping roles"
[[ "$(run_psql "select count(*) from app_public.exercise_definitions
  where owner_user_id = '${USER_A_UUID}'::uuid and name in
    ('agent-api-${RUN_TAG} Foreign','agent-api-${RUN_TAG} No primary','agent-api-${RUN_TAG} Duplicate','agent-api-${RUN_TAG} Denied');")" == "0" ]] ||
  fail "a rejected exercise create left a row"

echo "[agent-api-test] verifying revision-checked exercise update and muscle reconciliation"
UPDATE_BODY="$(jq -nc --argjson rev "${NOW_MS}" --arg a "${MUSCLE_A}" --arg a2 "${MUSCLE_A2}" '
  {expected_revision:$rev,split_by_gym:true,name:"Agent A Bench Press",
   muscles:[{muscle_id:$a2,role:"primary"},{muscle_id:$a,role:"secondary"}]}')"
agent_post "exercises/${EXERCISE_A}" "${UPDATE_BODY}" "agent-api-${RUN_TAG}-ex-update"
assert_status "200" "exercise update"
REVISION_A="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.revision')"
(( REVISION_A > NOW_MS )) || fail "exercise update did not advance the revision (${REVISION_A})"
printf '%s' "${RESPONSE_BODY}" | jq -e '.data.exercise.split_by_gym == true and .data.exercise.name == "Agent A Bench Press"' \
  >/dev/null || fail "exercise update response does not show the change"
[[ "$(run_psql "select string_agg(id || ':' || role || ':' || weight || ':' || (deleted_at is null), ',' order by id)
  from app_public.exercise_muscle_mappings
  where owner_user_id = '${USER_A_UUID}'::uuid and exercise_definition_id = '${EXERCISE_A}';")" == \
  "${MAPPING_A}:secondary:0.5:true,map_${EXERCISE_A}__${MUSCLE_A2}:primary:1:true" ]] ||
  fail "update did not revive the existing link in place and add a pair-id link"
[[ "$(run_psql "select count(*) from app_public.exercise_muscle_mappings
  where owner_user_id = '${USER_A_UUID}'::uuid and exercise_definition_id = '${EXERCISE_A}'
    and client_updated_at_ms = ${REVISION_A};")" == "2" ]] ||
  fail "changed links were not stamped with the update's revision"
agent_post "exercises/${EXERCISE_A}" "$(jq -nc --argjson rev "${NOW_MS}" '{expected_revision:$rev,split_by_gym:false}')" \
  "agent-api-${RUN_TAG}-ex-stale"
assert_status "409" "stale exercise revision"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.error.code')" == "REVISION_CONFLICT" ]] ||
  fail "a stale revision did not return REVISION_CONFLICT"
agent_post "exercises/${EXERCISE_A}" "$(jq -nc --argjson rev "${REVISION_A}" --arg a "${MUSCLE_A}" --arg a2 "${MUSCLE_A2}" \
  '{expected_revision:$rev,muscles:[{muscle_id:$a,role:"primary"},{muscle_id:$a2,role:"primary"}]}')" "agent-api-${RUN_TAG}-ex-co-primary"
assert_status "200" "exercise update with co-primaries"
REVISION_A="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.revision')"
printf '%s' "${RESPONSE_BODY}" | jq -e '
  .data.exercise.muscles | length == 2 and all(.role == "primary" and .weight == 1)
' >/dev/null || fail "exercise update lost a co-primary or changed its role weight"
# The dated-reading vector above left SET_A2 unperformed: one working set
# remains, credited once to each visible or hidden Primary muscle.
agent_get "training-status"
assert_status "200" "co-primary historical training status"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg muscle "${MUSCLE_A}" --arg hidden "${MUSCLE_A2}" '
  .data as $s
  | ($s.muscles | map(select(.id == $muscle)) | first) as $m
  | $s.metric_revision == "working_sets_v11"
  and ([$m.recovery_days[].sets // 0] | add) + ($m.today_sets // 0) == 1
  and ($s.muscles | map(.id) | index($hidden)) == null
' >/dev/null || fail "co-primary history redistributed the hidden muscle share"

agent_post "exercises/${EXERCISE_A}" "$(jq -nc --argjson rev "${REVISION_A}" --arg a "${MUSCLE_A}" \
  '{expected_revision:$rev,muscles:[{muscle_id:$a,role:"secondary"}]}')" "agent-api-${RUN_TAG}-ex-update-no-primary"
assert_status "400" "exercise update without a primary"
agent_post "exercises/${EXERCISE_A}" "$(jq -nc --argjson rev "${REVISION_A}" --arg a "${MUSCLE_A}" \
  '{expected_revision:$rev,muscles:[{muscle_id:$a,role:"primary"},{muscle_id:$a,role:"primary"}]}')" "agent-api-${RUN_TAG}-ex-update-duplicate"
assert_status "400" "exercise update with duplicate primaries"
agent_post "exercises/${EXERCISE_A}" "$(jq -nc --argjson rev "${REVISION_A}" --arg a "${MUSCLE_A}" \
  '{expected_revision:$rev,muscles:[{muscle_id:$a,role:"primary"}]}')" "agent-api-${RUN_TAG}-ex-drop"
assert_status "200" "exercise update dropping a muscle"
REVISION_A="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.revision')"
[[ "$(run_psql "select string_agg(id || ':' || role || ':' || (deleted_at is null), ',' order by id)
  from app_public.exercise_muscle_mappings
  where owner_user_id = '${USER_A_UUID}'::uuid and exercise_definition_id = '${EXERCISE_A}';")" == \
  "${MAPPING_A}:primary:true,map_${EXERCISE_A}__${MUSCLE_A2}:primary:false" ]] ||
  fail "a dropped muscle was not kept as a tombstone"
agent_post "exercises/${EXERCISE_A2}" "$(jq -nc --argjson rev "${NOW_MS}" '{expected_revision:$rev,load_input_mode:"total_load"}')" \
  "agent-api-${RUN_TAG}-ex-mode"
assert_status "200" "exercise load-mode update"
[[ "$(run_psql "select load_input_mode from app_public.exercise_definitions
  where owner_user_id = '${USER_A_UUID}'::uuid and id = '${EXERCISE_A2}';")" == "total_load" ]] ||
  fail "load-mode update did not land"
agent_post "exercises/${EXERCISE_B}" "$(jq -nc --argjson rev "${NOW_MS}" '{expected_revision:$rev,name:"Stolen"}')" \
  "agent-api-${RUN_TAG}-ex-cross"
assert_status "404" "cross-owner exercise update"
[[ "$(run_psql "select name from app_public.exercise_definitions
  where owner_user_id = '${USER_B_UUID}'::uuid and id = '${EXERCISE_B}';")" == "User B Secret Lift" ]] ||
  fail "a cross-owner update touched user B's exercise"

echo "[agent-api-test] verifying an agent exercise edit keeps the synced sprite animation"
update_training_fixture "update app_public.exercise_definitions set sprite_animation = 'squat'
  where owner_user_id = '${USER_A_UUID}'::uuid and id = '${CREATED_ID}';" >/dev/null
SPRITE_REVISION="$(run_psql "select client_updated_at_ms from app_public.exercise_definitions
  where owner_user_id = '${USER_A_UUID}'::uuid and id = '${CREATED_ID}';")"
agent_post "exercises/${CREATED_ID}" "$(jq -nc --argjson rev "${SPRITE_REVISION}" '{expected_revision:$rev,split_by_gym:false}')" \
  "agent-api-${RUN_TAG}-ex-sprite-kept"
assert_status "200" "exercise update with a sprite animation stored"
[[ "$(run_psql "select coalesce(sprite_animation, 'null') from app_public.exercise_definitions
  where owner_user_id = '${USER_A_UUID}'::uuid and id = '${CREATED_ID}';")" == "squat" ]] ||
  fail "an agent exercise update cleared the sprite animation"
update_training_fixture "update app_public.exercise_definitions set sprite_animation = null
  where owner_user_id = '${USER_A_UUID}'::uuid and id = '${CREATED_ID}';" >/dev/null

echo "[agent-api-test] verifying the exercise rest timer is range-checked and clears on null"
REST_REVISION="$(run_psql "select client_updated_at_ms from app_public.exercise_definitions
  where owner_user_id = '${USER_A_UUID}'::uuid and id = '${CREATED_ID}';")"
agent_post "exercises/${CREATED_ID}" "$(jq -nc --argjson rev "${REST_REVISION}" '{expected_revision:$rev,rest_timer_sec:601}')" \
  "agent-api-${RUN_TAG}-ex-rest-range"
assert_status "400" "exercise rest timer out of range"
agent_post "exercises/${CREATED_ID}" "$(jq -nc --argjson rev "${REST_REVISION}" '{expected_revision:$rev,load_input_mode:"per_side_load"}')" \
  "agent-api-${RUN_TAG}-ex-rest-kept"
assert_status "200" "exercise update omitting rest_timer_sec"
REST_REVISION="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.revision')"
printf '%s' "${RESPONSE_BODY}" | jq -e '.data.exercise.rest_timer_sec == 120' >/dev/null ||
  fail "an update omitting rest_timer_sec changed it"
agent_post "exercises/${CREATED_ID}" "$(jq -nc --argjson rev "${REST_REVISION}" '{expected_revision:$rev,rest_timer_sec:null}')" \
  "agent-api-${RUN_TAG}-ex-rest-clear"
assert_status "200" "exercise rest timer cleared"
[[ "$(run_psql "select coalesce(rest_timer_sec::text, 'null') from app_public.exercise_definitions
  where owner_user_id = '${USER_A_UUID}'::uuid and id = '${CREATED_ID}';")" == "null" ]] ||
  fail "an explicit null did not clear the exercise rest timer"
# The range is not a server CHECK: a stored value outside it (another writer)
# reads as null, the global timer, as it does in the app.
update_training_fixture "update app_public.exercise_definitions set rest_timer_sec = 5
  where owner_user_id = '${USER_A_UUID}'::uuid and id = '${CREATED_ID}';" >/dev/null
agent_get "exercises?query=Cable%20Fly"
assert_status "200" "catalog view of an out-of-range rest timer"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg id "${CREATED_ID}" \
  '.data.exercises[] | select(.id == $id) | .rest_timer_sec == null' >/dev/null ||
  fail "an out-of-range stored rest timer reached the agent"
update_training_fixture "update app_public.exercise_definitions set rest_timer_sec = null
  where owner_user_id = '${USER_A_UUID}'::uuid and id = '${CREATED_ID}';" >/dev/null

echo "[agent-api-test] verifying soft delete and restore"
CREATED_REVISION="$(run_psql "select client_updated_at_ms from app_public.exercise_definitions
  where owner_user_id = '${USER_A_UUID}'::uuid and id = '${CREATED_ID}';")"
agent_post "exercises/${CREATED_ID}/delete" "$(jq -nc --argjson rev "${CREATED_REVISION}" '{expected_revision:$rev}')" \
  "agent-api-${RUN_TAG}-ex-delete"
assert_status "200" "exercise delete"
printf '%s' "${RESPONSE_BODY}" | jq -e '.data.deleted == true and .data.changed == true and .data.exercise.deleted == true' \
  >/dev/null || fail "exercise delete did not report the deleted exercise"
DELETED_REVISION="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.revision')"
agent_get "exercises?query=Cable%20Fly"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg id "${CREATED_ID}" '(.data.exercises | map(.id) | index($id)) == null' \
  >/dev/null || fail "a deleted exercise is still in the default search"
agent_get "exercises?query=Cable%20Fly&include_deleted=true"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg id "${CREATED_ID}" '.data.exercises[] | select(.id == $id) | .deleted == true' \
  >/dev/null || fail "include_deleted did not list the deleted exercise"
agent_post "exercises/${CREATED_ID}/delete" "$(jq -nc --argjson rev "${CREATED_REVISION}" '{expected_revision:$rev}')" \
  "agent-api-${RUN_TAG}-ex-delete-again"
assert_status "200" "delete of a deleted exercise with an old revision"
printf '%s' "${RESPONSE_BODY}" | jq -e --argjson rev "${DELETED_REVISION}" '.data.changed == false and .data.revision == $rev' \
  >/dev/null || fail "deleting a deleted exercise was not a no-op"
agent_post "exercises/${CREATED_ID}" "$(jq -nc --argjson rev "${DELETED_REVISION}" '{expected_revision:$rev,name:"Nope"}')" \
  "agent-api-${RUN_TAG}-ex-edit-deleted"
assert_status "409" "edit of a deleted exercise"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.error.code')" == "EXERCISE_DELETED" ]] ||
  fail "editing a deleted exercise did not return EXERCISE_DELETED"
agent_post "exercises/${CREATED_ID}/restore" "$(jq -nc --argjson rev "${DELETED_REVISION}" '{expected_revision:$rev}')" \
  "agent-api-${RUN_TAG}-ex-restore"
assert_status "200" "exercise restore"
printf '%s' "${RESPONSE_BODY}" | jq -e '.data.deleted == false and .data.changed == true and .data.exercise.deleted == false' \
  >/dev/null || fail "exercise restore did not report the live exercise"
[[ "$(run_psql "select count(*) from app_public.session_exercises
  where owner_user_id = '${USER_A_UUID}'::uuid and exercise_definition_id = '${EXERCISE_A}';")" == "1" ]] ||
  fail "exercise edits changed performed history"
[[ "$(run_psql "select string_agg(distinct tool_name, ',' order by tool_name) from public.agent_access_audit
  where owner_user_id = '${USER_A_UUID}'::uuid and oauth_client_id = '${AGENT_CLIENT_ID}'
    and tool_name in ('list_muscles','create_exercise','update_exercise','delete_exercise','restore_exercise');")" == \
  "create_exercise,delete_exercise,list_muscles,restore_exercise,update_exercise" ]] ||
  fail "exercise routes are not audited under their tool names"

echo "[agent-api-test] letting the per-minute request windows reset before the notes block"
# The sections above spend the function's 120-per-minute read window; the
# notes block makes ~35 requests and the block after it resets the window again.
sleep 61
echo "[agent-api-test] verifying training notes: list, filters, context, status and ownership"
# The date, body, range and cursor rules are the pure module's, in
# apps/mobile/__tests__/agent-api-notes.test.ts. Here: the reads, ownership,
# the write permission, receipts and soft removal against the real tables.
NOTE_PREFIX="agent-api-${RUN_TAG}-note"
NOTE_EXERCISE_DELETED="agent-api-${RUN_TAG}-exercise-deleted"
note_day() { node -e "process.stdout.write(new Date(Date.now() + Number(process.argv[1]) * 86400000).toISOString().slice(0, 10))" -- "$1"; }
NOTE_TODAY="$(note_day 0)"
# The exercise sections above renamed it; notes name it as it is now.
EXERCISE_A_NAME="$(run_psql "select name from app_public.exercise_definitions
  where owner_user_id = '${USER_A_UUID}'::uuid and id = '${EXERCISE_A}';")"
note_sql_row() { # <owner> <suffix> <exercise or null> <days ago> <created ms> <deleted ms or null>
  local exercise="null"
  [[ "$3" == "null" ]] || exercise="'$3'"
  printf "('%s'::uuid,'%s-%s',%s,'agent-api-%s %s','%s','app',%s,%s,%s,%s)" \
    "$1" "${NOTE_PREFIX}" "$2" "${exercise}" "${RUN_TAG}" "$2" "$(note_day "-$4")" "$5" "$5" "$6" "$5"
}
# User A: an exercise note and a general note on the same day (the newer
# creation first), an older exercise note, one on a deleted exercise, a
# general note older than the status's 56 days and a removed note.
run_psql "
  begin;
    set constraints all deferred;
    insert into app_public.exercise_definitions
      (owner_user_id,id,name,load_input_mode,created_at,updated_at,deleted_at,client_updated_at_ms)
    values ('${USER_A_UUID}'::uuid,'${NOTE_EXERCISE_DELETED}','Agent A Retired Lift','total_load',
      ${NOW_MS},${NOW_MS},${NOW_MS},${NOW_MS});
    insert into app_public.training_notes
      (owner_user_id,id,exercise_definition_id,body,noted_on,source,created_at,updated_at,deleted_at,client_updated_at_ms)
    values
      $(note_sql_row "${USER_A_UUID}" ex1 "${EXERCISE_A}" 3 $((NOW_MS + 1)) null),
      $(note_sql_row "${USER_A_UUID}" gen "null" 3 "${NOW_MS}" null),
      $(note_sql_row "${USER_A_UUID}" retired "${NOTE_EXERCISE_DELETED}" 5 "${NOW_MS}" null),
      $(note_sql_row "${USER_A_UUID}" ex-old "${EXERCISE_A}" 10 "${NOW_MS}" null),
      $(note_sql_row "${USER_A_UUID}" gen-old "null" 60 "${NOW_MS}" null),
      $(note_sql_row "${USER_A_UUID}" removed "null" 1 "${NOW_MS}" "${NOW_MS}"),
      $(note_sql_row "${USER_B_UUID}" b "null" 1 "${NOW_MS}" null);
  commit;
" >/dev/null
# Every check keeps only this run's notes, so leftovers of another run cannot interfere.
own_notes='[.[] | select(.id | startswith($p)) | .id | ltrimstr($p + "-")]'
agent_get "notes?limit=50"
assert_status "200" "list notes"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg p "${NOTE_PREFIX}" --arg ex "${EXERCISE_A}" --arg name "${EXERCISE_A_NAME}" "
  (.data.notes | ${own_notes}) == [\"ex1\", \"gen\", \"retired\", \"ex-old\", \"gen-old\"]
  and (.data.notes[] | select(.id == \$p + \"-retired\") | .exercise_name) == \"Agent A Retired Lift\"
  and (.data.notes[] | select(.id == \$p + \"-ex1\")
    | .exercise_id == \$ex and .exercise_name == \$name and .source == \"app\"
      and (.created_at | test(\"^[0-9]{4}-[0-9]{2}-[0-9]{2}T\")))
  and (.data.notes[] | select(.id == \$p + \"-gen\") | .exercise_id == null and .exercise_name == null)
" >/dev/null || fail "list notes order, projection, removal or ownership is wrong"
agent_get "notes?exercise_id=${EXERCISE_A}&limit=1"
assert_status "200" "first page of one exercise's notes"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg p "${NOTE_PREFIX}" "
  (.data.notes | ${own_notes}) == [\"ex1\"] and (.data.next_cursor | type) == \"string\"" >/dev/null ||
  fail "the first page of one exercise's notes is wrong"
agent_get "notes?exercise_id=${EXERCISE_A}&limit=1&cursor=$(printf '%s' "${RESPONSE_BODY}" | jq -r '.data.next_cursor')"
assert_status "200" "second page of one exercise's notes"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg p "${NOTE_PREFIX}" "
  (.data.notes | ${own_notes}) == [\"ex-old\"] and .data.next_cursor == null" >/dev/null ||
  fail "the second page did not continue to the older note and stop"
agent_get "notes?from=$(note_day -5)&to=$(note_day -3)"
assert_status "200" "notes in a date range"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg p "${NOTE_PREFIX}" "
  (.data.notes | ${own_notes}) == [\"ex1\", \"gen\", \"retired\"]" >/dev/null ||
  fail "the date range did not include both of its days and nothing outside"
agent_get "notes?from=2026-02-30"
assert_status "400" "an impossible note date"
agent_get "notes?from=$(note_day -3)&to=$(note_day -5)"
assert_status "400" "a reversed note range"
agent_get "notes?days=7"
assert_status "400" "an unknown notes parameter"
agent_get "notes?cursor=$(printf '%s' '{"kind":"activity","id":"x"}' | base64 | tr '+/' '-_' | tr -d '=')"
assert_status "400" "another route's cursor on notes"
agent_get "exercises/${EXERCISE_A}/context"
assert_status "200" "exercise context with notes"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg p "${NOTE_PREFIX}" "
  (.data.training_notes | ${own_notes}) == [\"ex1\", \"ex-old\"] and .data.training_notes_truncated == false
" >/dev/null || fail "exercise context did not return the exercise's own live notes, newest first"
agent_get "training-status"
assert_status "200" "training status with general notes"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg p "${NOTE_PREFIX}" --arg from "$(note_day -55)" "
  (.data.general_notes.notes | ${own_notes}) == [\"gen\"]
  and .data.general_notes.from == \$from and (.data.general_notes.complete | type) == \"boolean\"
  and (tostring | contains(\$p + \"-b\") | not)
" >/dev/null || fail "training status did not return only the general notes of its 56 days"

echo "[agent-api-test] verifying the coach adds and removes notes, idempotently"
NOTE_KEY="agent-api-${RUN_TAG}-note-add"
NOTE_ADD_BODY="$(jq -nc --arg body "  agent-api-${RUN_TAG} agent note  " --arg ex "${EXERCISE_A}" --arg on "$(note_day -1)" \
  '{body:$body,author:"agent",exercise_id:$ex,noted_on:$on}')"
agent_post "notes" "${NOTE_ADD_BODY}" "${NOTE_KEY}"
assert_status "200" "coach adds a note"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg body "agent-api-${RUN_TAG} agent note" --arg ex "${EXERCISE_A}" --arg on "$(note_day -1)" \
  --arg name "${EXERCISE_A_NAME}" '
  .data.idempotent_replay == false
  and (.data.note | .body == $body and .exercise_id == $ex and .exercise_name == $name
    and .noted_on == $on and .source == "agent" and (.created_at | test("^[0-9]{4}-[0-9]{2}-[0-9]{2}T")))
' >/dev/null || fail "the added note is wrong"
AGENT_NOTE_ID="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.note.id')"
[[ "$(run_psql "select body || '|' || source || '|' || (deleted_at is null) || '|' || (client_updated_at_ms = created_at)
  from app_public.training_notes where owner_user_id = '${USER_A_UUID}'::uuid and id = '${AGENT_NOTE_ID}';")" == \
  "agent-api-${RUN_TAG} agent note|agent|true|true" ]] || fail "the stored agent note is wrong"
agent_post "notes" "${NOTE_ADD_BODY}" "${NOTE_KEY}"
assert_status "200" "note add replay"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg id "${AGENT_NOTE_ID}" '.data.idempotent_replay == true and .data.note.id == $id' \
  >/dev/null || fail "a repeated key did not replay the first note"
agent_post "notes" "$(jq -nc --arg body "agent-api-${RUN_TAG} other" '{body:$body,author:"agent"}')" "${NOTE_KEY}"
assert_status "409" "note key reused with another body"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.error.code')" == "IDEMPOTENCY_CONFLICT" ]] ||
  fail "a reused note key did not return IDEMPOTENCY_CONFLICT"
agent_post "notes" "$(jq -nc --arg body "agent-api-${RUN_TAG} general" '{body:$body,author:"agent"}')" "${NOTE_KEY}-general"
assert_status "200" "coach adds a general note dated today"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg today "${NOTE_TODAY}" '.data.note.noted_on == $today and .data.note.exercise_id == null' \
  >/dev/null || fail "an undated general note was not dated today in the profile zone"
agent_post "notes" "$(jq -nc --arg body "agent-api-${RUN_TAG} retired" --arg ex "${NOTE_EXERCISE_DELETED}" '{body:$body,author:"agent",exercise_id:$ex}')" \
  "${NOTE_KEY}-retired"
assert_status "409" "note on a deleted exercise"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.error.code')" == "EXERCISE_DELETED" ]] ||
  fail "a note on a deleted exercise did not return EXERCISE_DELETED"
agent_post "notes" "$(jq -nc --arg body "agent-api-${RUN_TAG} foreign" --arg ex "${EXERCISE_B}" '{body:$body,author:"agent",exercise_id:$ex}')" \
  "${NOTE_KEY}-foreign"
assert_status "400" "note on another owner's exercise"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.error.code')" == "FOREIGN_RESOURCE_REFERENCE" ]] ||
  fail "a note on another owner's exercise did not return FOREIGN_RESOURCE_REFERENCE"
for BAD in \
  "$(jq -nc --arg on "$(note_day 1)" '{body:"tomorrow",noted_on:$on}')" \
  "$(jq -nc '{body:"   "}')" \
  "$(jq -nc '{body:"ok",noted_on:"2026-02-30"}')" \
  "$(jq -nc '{body:"ok",source:"app"}')"; do
  agent_post "notes" "${BAD}" "${NOTE_KEY}-bad"
  assert_status "400" "invalid note ${BAD}"
  [[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.error.code')" == "INVALID_ARGUMENT" ]] ||
    fail "invalid note ${BAD} did not return INVALID_ARGUMENT"
done
agent_post "notes" '{"body":"ok"}' ""
assert_status "400" "note add without an idempotency key"
agent_put "notes" '{"body":"ok"}' "${NOTE_KEY}-put"
assert_status "405" "PUT on the notes route"
[[ "$(run_psql "select count(*) from app_public.training_notes
  where owner_user_id = '${USER_A_UUID}'::uuid and source = 'agent' and body like 'agent-api-${RUN_TAG} %';")" == "2" ]] ||
  fail "a rejected or replayed note add stored a note"

agent_post "notes/${AGENT_NOTE_ID}/remove" '{}' "${NOTE_KEY}-remove"
assert_status "200" "coach removes a note"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg id "${AGENT_NOTE_ID}" '.data == {removed: true, note_id: $id, idempotent_replay: false}' \
  >/dev/null || fail "the removal response is wrong"
agent_post "notes/${AGENT_NOTE_ID}/remove" '{}' "${NOTE_KEY}-remove"
assert_status "200" "note removal replay"
printf '%s' "${RESPONSE_BODY}" | jq -e '.data.idempotent_replay == true' >/dev/null || fail "a repeated removal key did not replay"
agent_post "notes/${AGENT_NOTE_ID}/remove" '{}' "${NOTE_KEY}-remove-again"
assert_status "404" "removing a removed note"
agent_post "notes/${NOTE_PREFIX}-b/remove" '{}' "${NOTE_KEY}-remove-foreign"
assert_status "404" "removing another owner's note"
agent_post "notes/${NOTE_PREFIX}-gen/remove" '{"note_id":"x"}' "${NOTE_KEY}-remove-body"
assert_status "400" "a removal with a body field"
[[ "$(run_psql "select string_agg(id || ':' || (deleted_at is not null), ',' order by id) from app_public.training_notes
  where (owner_user_id = '${USER_A_UUID}'::uuid and id in ('${AGENT_NOTE_ID}', '${NOTE_PREFIX}-gen'))
     or (owner_user_id = '${USER_B_UUID}'::uuid and id = '${NOTE_PREFIX}-b');")" == \
  "${NOTE_PREFIX}-b:false,${NOTE_PREFIX}-gen:false,${AGENT_NOTE_ID}:true" ]] ||
  fail "removal soft-deleted the wrong notes"
agent_get "notes?exercise_id=${EXERCISE_A}"
assert_status "200" "notes after a removal"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg id "${AGENT_NOTE_ID}" '(.data.notes | map(.id) | index($id)) == null' >/dev/null ||
  fail "a removed note is still listed"
[[ "$(run_psql "select string_agg(distinct tool_name, ',' order by tool_name) from public.agent_access_audit
  where owner_user_id = '${USER_A_UUID}'::uuid and oauth_client_id = '${AGENT_CLIENT_ID}'
    and tool_name in ('list_notes','add_note','remove_note') and http_status = 200;")" == "add_note,list_notes,remove_note" ]] ||
  fail "note routes are not audited under their tool names"

echo "[agent-api-test] letting the per-minute request windows reset before the targets block"
# The earlier sections spend most of the function's 120-per-minute read window;
# the seeded-history check and the targets block make ~30 more requests and a
# 30-write rate-limit probe.
sleep 61
echo "[agent-api-test] verifying imported health activities: the app write path, RLS and the coach's reads"
# The overlap rule, range parsing and weekly cardio buckets are the pure
# module's, in apps/mobile/__tests__/agent-api-activities.test.ts. Here: the
# owner-only RPC and table boundary, and the route's reads, shape and paging.
ACTIVITY_RUN="agent-api-${RUN_TAG}-activity-run"
ACTIVITY_LIFT="agent-api-${RUN_TAG}-activity-lift"
ACTIVITY_B="agent-api-${RUN_TAG}-activity-b"
iso_ms() { node -e "process.stdout.write(new Date(Number(process.argv[1])).toISOString())" "$1"; }
RUN_START="$(iso_ms $((NOW_MS - 10800000)))"
RUN_END="$(iso_ms $((NOW_MS - 9000000)))"
# Inside SESSION_A (STARTED_MS..COMPLETED_MS): the watch recorded the same lifting.
LIFT_START="$(iso_ms $((STARTED_MS + 120000)))"
LIFT_END="$(iso_ms $((COMPLETED_MS - 60000)))"
activity_payload() {
  jq -nc --arg run "${ACTIVITY_RUN}" --arg lift "${ACTIVITY_LIFT}" \
    --arg rs "${RUN_START}" --arg re "${RUN_END}" --arg ls "${LIFT_START}" --arg le "${LIFT_END}" --argjson km "$1" '{
    p_source: "apple_health",
    p_upserts: [
      {external_id: $run, activity_type: "running", started_at: $rs, ended_at: $re, duration_sec: 1800,
       distance_m: $km, active_energy_kcal: 312.5, avg_heart_rate_bpm: 151, max_heart_rate_bpm: 176,
       elevation_gain_m: 18, source_name: "Workout", device_name: "Apple Watch"},
      {external_id: $lift, activity_type: "traditional_strength_training", started_at: $ls, ended_at: $le,
       duration_sec: 420, active_energy_kcal: 90}
    ]
  }'
}
run_psql "insert into app_public.health_activities
  (user_id,source,external_id,activity_type,started_at,ended_at,duration_sec)
  values ('${USER_B_UUID}'::uuid,'apple_health','${ACTIVITY_B}','running',now() - interval '1 hour',now(),3600);" >/dev/null

app_public_request POST "rpc/health_activities_apply" "${APP_ACCESS_TOKEN}" "$(activity_payload 4000)"
assert_status "200" "app imports activities"
printf '%s' "${RESPONSE_BODY}" | jq -e '. == {upserted: 2, deleted: 0, pruned: 0}' >/dev/null ||
  fail "activity import did not report two upserts"
# A re-import of the same workouts updates them in place: idempotent by (owner, source, external id).
app_public_request POST "rpc/health_activities_apply" "${APP_ACCESS_TOKEN}" "$(activity_payload 4321.5)"
assert_status "200" "app re-imports activities"
[[ "$(run_psql "select count(*) || ':' || max(distance_m) from app_public.health_activities
  where user_id = '${USER_A_UUID}'::uuid and external_id in ('${ACTIVITY_RUN}','${ACTIVITY_LIFT}');")" == "2:4321.5" ]] ||
  fail "a re-import duplicated or did not update the activity"

app_public_request POST "rpc/health_activities_apply" "${APP_ACCESS_TOKEN}" \
  "$(activity_payload 1 | jq -c '.p_upserts[0].route = []')"
assert_non_2xx "an unknown activity field"
printf '%s' "${RESPONSE_BODY}" | jq -e '.message | test("INVALID_ARGUMENT: unknown activity field route")' >/dev/null ||
  fail "an unknown activity field was not rejected by name"
app_public_request POST "rpc/health_activities_apply" "${APP_ACCESS_TOKEN}" \
  "$(activity_payload 1 | jq -c '.p_upserts[0].max_heart_rate_bpm = 900')"
assert_non_2xx "an out-of-range heart rate"
printf '%s' "${RESPONSE_BODY}" | jq -e '.message | test("INVALID_ARGUMENT: .*max_heart_rate_bpm")' >/dev/null ||
  fail "an out-of-range figure was not rejected naming its check"
[[ "$(run_psql "select distance_m from app_public.health_activities
  where user_id = '${USER_A_UUID}'::uuid and external_id = '${ACTIVITY_RUN}';")" == "4321.5" ]] ||
  fail "a rejected batch changed stored activities"

app_public_request GET "health_activities?select=external_id" "${APP_ACCESS_TOKEN}"
assert_status "200" "owner app reads its activities"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg run "${ACTIVITY_RUN}" --arg b "${ACTIVITY_B}" \
  '(map(.external_id) | index($run)) != null and (map(.external_id) | index($b)) == null' >/dev/null ||
  fail "the owner read crossed the ownership boundary"
app_public_request POST "health_activities" "${APP_ACCESS_TOKEN}" \
  "$(jq -nc --arg u "${USER_A_UUID}" '{user_id: $u, source: "apple_health", external_id: "direct",
    activity_type: "running", started_at: "2026-01-01T00:00:00Z", ended_at: "2026-01-01T00:10:00Z", duration_sec: 600}')"
assert_non_2xx "a direct app insert"
app_public_request GET "health_activities?select=external_id" "${AGENT_ACCESS_TOKEN}"
[[ "${RESPONSE_STATUS}" != "200" || "$(printf '%s' "${RESPONSE_BODY}" | jq 'length')" == "0" ]] ||
  fail "an OAuth token read activities directly"
app_public_request POST "rpc/health_activities_apply" "${AGENT_ACCESS_TOKEN}" "$(activity_payload 1)"
assert_non_2xx "an OAuth token import"
printf '%s' "${RESPONSE_BODY}" | jq -e '.message | test("AGENT_FORBIDDEN")' >/dev/null ||
  fail "an OAuth token import was not refused as AGENT_FORBIDDEN"

agent_get "activities?limit=50"
assert_status "200" "recent activities"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg run "${ACTIVITY_RUN}" --arg lift "${ACTIVITY_LIFT}" \
  --arg b "${ACTIVITY_B}" --arg session "${SESSION_A}" --arg rs "${RUN_START}" '
    .data.activities as $a
    | ($a | map(select(.external_id == $run)) | first) as $r
    | ($a | map(select(.external_id == $lift)) | first) as $l
    | ($a | map(.started_at)) == ($a | map(.started_at) | sort | reverse)
    and ($a | map(.external_id) | index($b)) == null
    and $r.started_at == $rs and $r.activity_type == "running" and $r.duration_seconds == 1800
    and $r.distance_m == 4321.5 and $r.max_heart_rate_bpm == 176 and $r.device_name == "Apple Watch"
    and $r.overlaps_logged_session == false and $r.overlapping_session_id == null
    and $l.overlaps_logged_session == true and $l.overlapping_session_id == $session
    and $l.distance_m == null and .data.overlap_complete == true
  ' >/dev/null || fail "recent activities shape, order, ownership or overlap flag is wrong"
RANGE_TO="$(iso_ms $((NOW_MS + 60000)))"
agent_get "activities?limit=1&from=${RUN_START}&to=${RANGE_TO}"
assert_status "200" "first page of a bounded range"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg lift "${ACTIVITY_LIFT}" \
  '(.data.activities | map(.external_id)) == [$lift] and (.data.next_cursor | type) == "string"' >/dev/null ||
  fail "a bounded first page did not return only the newest activity in range"
agent_get "activities?limit=1&from=${RUN_START}&to=${RANGE_TO}&cursor=$(printf '%s' "${RESPONSE_BODY}" | jq -r '.data.next_cursor')"
assert_status "200" "second page of a bounded range"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg run "${ACTIVITY_RUN}" \
  '(.data.activities | map(.external_id)) == [$run] and .data.next_cursor == null' >/dev/null ||
  fail "the second page did not continue to the older activity and stop at the range start"
agent_get "activities?from=2026-11-01"
assert_status "400" "a range bound without a time and zone"
agent_get "activities?days=7"
assert_status "400" "an unknown activities parameter"
agent_get "activities?cursor=$(printf '%s' '{"kind":"workout","id":"x"}' | base64 | tr '+/' '-_' | tr -d '=')"
assert_status "400" "another route's cursor"

agent_get "training-status"
assert_status "200" "training status with imported activities"
printf '%s' "${RESPONSE_BODY}" | jq -e '
    .data.cardio as $c
    | ([$c.this_week, $c.last_4_weeks[]] | map(.by_type[] | select(.activity_type == "running") | .distance_m) | add // 0) as $km
    | ($c.last_4_weeks | length) == 4
    and ($c.this_week.week_start == .data.week_start)
    and $km >= 4322
    and $c.overlapping_excluded >= 1
    and ([$c.this_week, $c.last_4_weeks[]] | map(.by_type[] | select(.activity_type == "traditional_strength_training")) | length) == 0
    and ($c.complete | type) == "boolean"
  ' >/dev/null || fail "the cardio summary did not count the run and exclude the overlapping strength workout"
[[ "$(run_psql "select count(*) from public.agent_access_audit
  where owner_user_id = '${USER_A_UUID}'::uuid and oauth_client_id = '${AGENT_CLIENT_ID}'
    and tool_name = 'get_recent_activities' and http_status = 200;")" -ge 1 ]] ||
  fail "recent activities were not audited under their tool name"

# Structured scopes, author/channel separation, and validated connection provenance.
SCOPED_KEY="agent-api-${RUN_TAG}-scoped"
agent_post "notes" "$(jq -nc --arg session "${SESSION_A}" '{body:"My own words",author:"user",session_id:$session}')" "${SCOPED_KEY}-session"
assert_status "200" "user words on a workout through the coach"
SESSION_NOTE_ID="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.note.id')"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg client "${AGENT_CLIENT_ID}" --arg session "${SESSION_A}" '
  .data.note | .source == "agent" and .author == "user" and .client_id == $client
  and .session_id == $session and (.target_label | length) > 0' >/dev/null || fail "scoped session provenance missing"
agent_post "notes" "$(jq -nc --arg set "${SET_A1}" '{body:"Steady reps",author:"agent",set_id:$set}')" "${SCOPED_KEY}-set"
assert_status "200" "coach observation on a set"
SET_NOTE_ID="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.note.id')"
agent_get "workouts/${SESSION_A}?limit=100"
assert_status "200" "workout embeds session and set notes"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg a "${SESSION_NOTE_ID}" --arg b "${SET_NOTE_ID}" '
  [.data.workout.training_notes[].id] | index($a) != null and index($b) != null' >/dev/null || fail "workout notes missing"
agent_post "notes" "$(jq -nc --arg run "${ACTIVITY_RUN}" '{body:"Steady run",author:"agent",activity_source:"apple_health",activity_external_id:$run}')" "${SCOPED_KEY}-run"
assert_status "200" "coach note on imported activity"
ACTIVITY_NOTE_ID="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.note.id')"
agent_get "activities?limit=50"
assert_status "200" "activity embeds notes"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg run "${ACTIVITY_RUN}" --arg id "${ACTIVITY_NOTE_ID}" '
  .data.activities[] | select(.external_id==$run) | .training_notes[0].id==$id and .training_notes_truncated==false' >/dev/null || fail "activity note missing"
for scope in "session_id=${SESSION_A}" "set_id=${SET_A1}" "activity_source=apple_health&activity_external_id=${ACTIVITY_RUN}"; do
  agent_get "notes?${scope}"
  assert_status "200" "target-filtered notes"
  printf '%s' "${RESPONSE_BODY}" | jq -e '.data.notes | length == 1' >/dev/null || fail "scope filter leaked notes"
done
agent_get "training-status"
assert_status "200" "general notes exclude all scoped notes"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg a "${SESSION_NOTE_ID}" --arg b "${SET_NOTE_ID}" --arg c "${ACTIVITY_NOTE_ID}" '
  [.data.general_notes.notes[].id] | index($a)==null and index($b)==null and index($c)==null' >/dev/null || fail "scoped notes became general notes"
for payload in \
  '{"body":"no author"}' \
  "$(jq -nc --arg s "${SESSION_A}" --arg x "${SET_A1}" '{body:"two",author:"agent",session_id:$s,set_id:$x}')" \
  '{"body":"partial activity", "author":"agent", "activity_source":"apple_health"}'; do
  agent_post "notes" "${payload}" "${SCOPED_KEY}-bad"
  assert_status "400" "invalid scoped input"
done
FOREIGN_NOTE_SESSION="${SCOPED_KEY}-foreign-session"
FOREIGN_NOTE_BLOCK="${SCOPED_KEY}-foreign-block"
FOREIGN_NOTE_SET="${SCOPED_KEY}-foreign-set"
run_psql "insert into app_public.sessions(owner_user_id,id,status,started_at,created_at,updated_at,client_updated_at_ms)
  values ('${USER_B_UUID}','${FOREIGN_NOTE_SESSION}','active',${NOW_MS},${NOW_MS},${NOW_MS},${NOW_MS});
  insert into app_public.session_exercises(owner_user_id,id,session_id,order_index,name,created_at,updated_at,client_updated_at_ms)
  values ('${USER_B_UUID}','${FOREIGN_NOTE_BLOCK}','${FOREIGN_NOTE_SESSION}',0,'Private lift',${NOW_MS},${NOW_MS},${NOW_MS});
  insert into app_public.exercise_sets(owner_user_id,id,session_exercise_id,order_index,created_at,updated_at,client_updated_at_ms)
  values ('${USER_B_UUID}','${FOREIGN_NOTE_SET}','${FOREIGN_NOTE_BLOCK}',0,${NOW_MS},${NOW_MS},${NOW_MS});" >/dev/null
for scope in "session_id" "set_id"; do
  foreign_target="${FOREIGN_NOTE_SESSION}"
  [[ "$scope" == "set_id" ]] && foreign_target="${FOREIGN_NOTE_SET}"
  agent_post "notes" "$(jq -nc --arg scope "$scope" --arg target "${foreign_target}" '{body:"foreign",author:"agent",($scope):$target}')" "${SCOPED_KEY}-foreign-${scope}"
  assert_status "400" "existing foreign target denied"
done
agent_post "notes" "$(jq -nc --arg run "${ACTIVITY_B}" '{body:"foreign run",author:"agent",activity_source:"apple_health",activity_external_id:$run}')" "${SCOPED_KEY}-foreign-run"
assert_status "400" "foreign activity denied"
# An older app may soft-remove a note without sending the new columns.
NOTE_PUSH_STAMP="$(node -e 'process.stdout.write(String(Date.now()+1000))')"
app_public_request POST "rpc/sync_push" "${APP_ACCESS_TOKEN}" "$(jq -nc --arg id "${SET_NOTE_ID}" --argjson now "${NOTE_PUSH_STAMP}" --arg on "${NOTE_TODAY}" '{entities:[{type:"training_notes",id:$id,client_updated_at_ms:$now,fields:{body:"Steady reps",source:"agent",noted_on:$on,created_at:$now,updated_at:$now,deleted_at:$now}}]}')"
assert_status "200" "legacy app note tombstone"
[[ "$(run_psql "select author||':'||set_id||':'||client_id from app_public.training_notes where owner_user_id='${USER_A_UUID}' and id='${SET_NOTE_ID}' and deleted_at is not null;")" == "agent:${SET_A1}:${AGENT_CLIENT_ID}" ]] || fail "legacy push erased scoped provenance"
# Upgraded legacy clients may send explicit null metadata after adding columns.
app_public_request POST "rpc/sync_push" "${APP_ACCESS_TOKEN}" "$(jq -nc --arg id "${SET_NOTE_ID}" --argjson now "$((NOTE_PUSH_STAMP+1))" --arg on "${NOTE_TODAY}" '{entities:[{type:"training_notes",id:$id,client_updated_at_ms:$now,fields:{body:"Steady reps",source:"agent",noted_on:$on,created_at:$now,updated_at:$now,deleted_at:$now,author:null,client_id:null,set_id:null,target_label:null,target_started_at:null}}]}')"
assert_status "200" "upgraded legacy tombstone with unknown metadata"
[[ "$(run_psql "select author||':'||set_id||':'||client_id from app_public.training_notes where owner_user_id='${USER_A_UUID}' and id='${SET_NOTE_ID}' and deleted_at is not null and target_started_at is not null;")" == "agent:${SET_A1}:${AGENT_CLIENT_ID}" ]] || fail "explicit nulls erased metadata"
agent_post "notes/${SESSION_NOTE_ID}/remove" '{}' "${SCOPED_KEY}-remove-user"
assert_status "200" "Make changes permits removal of user-authored notes"

# HealthKit deletions remove rows; a fresh backfill's complete id list prunes the rest.
FUTURE_A="agent-api-${RUN_TAG}-activity-future-a"
FUTURE_B="agent-api-${RUN_TAG}-activity-future-b"
future_activity() { jq -nc --arg id "$1" --arg s "$2" '{external_id: $id, activity_type: "walking",
  started_at: $s, ended_at: $s, duration_sec: 0}'; }
app_public_request POST "rpc/health_activities_apply" "${APP_ACCESS_TOKEN}" "$(jq -nc \
  --argjson a "$(future_activity "${FUTURE_A}" 2031-01-02T08:00:00Z)" \
  --argjson b "$(future_activity "${FUTURE_B}" 2031-01-03T08:00:00Z)" \
  --arg run "${ACTIVITY_RUN}" '{p_source: "apple_health", p_upserts: [$a, $b], p_deletes: [$run]}')"
assert_status "200" "an import with a deletion"
printf '%s' "${RESPONSE_BODY}" | jq -e '. == {upserted: 2, deleted: 1, pruned: 0}' >/dev/null ||
  fail "a HealthKit deletion did not delete the activity"
agent_get "notes?activity_source=apple_health&activity_external_id=${ACTIVITY_RUN}"
assert_status "200" "note survives target deletion"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg id "${ACTIVITY_NOTE_ID}" '.data.notes[0] | .id==$id and (.target_label | length)>0' >/dev/null || fail "activity deletion lost the note or label"
app_public_request POST "rpc/health_activities_apply" "${APP_ACCESS_TOKEN}" "$(jq -nc \
  --arg b "${FUTURE_B}" \
  '{p_source: "apple_health", p_complete_since: "2031-01-01T00:00:00Z"}')"
assert_non_2xx "a complete window without its id list"
# The closing call of a multi-batch backfill: no upserts of its own, the whole id list.
app_public_request POST "rpc/health_activities_apply" "${APP_ACCESS_TOKEN}" "$(jq -nc \
  --arg b "${FUTURE_B}" \
  '{p_source: "apple_health", p_complete_since: "2031-01-01T00:00:00Z", p_complete_ids: [$b]}')"
assert_status "200" "a complete backfill window"
# Another run's leftover 2031 rows may be pruned too; the rows below pin this run's outcome.
printf '%s' "${RESPONSE_BODY}" | jq -e '.upserted == 0 and .deleted == 0 and .pruned >= 1' >/dev/null ||
  fail "a complete window did not keep the listed activity and prune the one the store no longer has"
[[ "$(run_psql "select string_agg(external_id, ',' order by external_id) from app_public.health_activities
  where user_id = '${USER_A_UUID}'::uuid and external_id like 'agent-api-${RUN_TAG}-%';")" == \
  "${FUTURE_B},${ACTIVITY_LIFT}" ]] || fail "deletion or pruning touched the wrong activities"
app_public_request POST "rpc/health_activities_apply" "${APP_ACCESS_TOKEN}" \
  "$(activity_payload 1 | jq -c '.p_upserts[0].started_at = "2026-11-01T24:00:00Z"')"
assert_non_2xx "an hour-24 start"
printf '%s' "${RESPONSE_BODY}" | jq -e '.message | test("INVALID_ARGUMENT: started_at")' >/dev/null ||
  fail "an hour-24 start was not rejected like the read side rejects it"
[[ "$(run_psql "select count(*) from app_public.health_activities where user_id = '${USER_B_UUID}'::uuid
  and external_id = '${ACTIVITY_B}';")" == "1" ]] || fail "another owner's activity was deleted"

echo "[agent-api-test] verifying the training status figures over a seeded seven-week history"
# Figures worked out by hand from the rows below (UTC, the fixture's zone).
# The muscle's sets fall on the Thursdays of the 1st, 2nd and 4th full weeks
# before this one, so this week, today and the recovery days hold none; the
# second exercise maps to no muscle and its single-rep sets make each 1RM its
# weight: 95 (50 days ago, the baseline), 100 (40, a record), 105 (20, a
# record), 102 (10, no record).
HISTORY_MUSCLE="agent-api-${RUN_TAG}-history-muscle"
HISTORY_LIFT="agent-api-${RUN_TAG}-history-lift"
HISTORY_SINGLES="agent-api-${RUN_TAG}-history-singles"
read -r WEEK_START_MS HISTORY_LAST_TRAINED HISTORY_SERIES_STARTS SINGLES_LAST_DONE SINGLES_LAST_RECORD < <(node -e '
  const now = Number(process.argv[1]);
  const day = 86400000;
  const midnight = Math.floor(now / day) * day;
  const weekStart = midnight - ((new Date(midnight).getUTCDay() + 6) % 7) * day;
  const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
  const starts = [4, 3, 2, 1].map((k) => iso(weekStart - k * 7 * day)).join(",");
  console.log(weekStart, iso(weekStart - 4 * day), starts, iso(now - 10 * day), iso(now - 20 * day));
' "${NOW_MS}")
history_session_sql() { # <suffix> <completed ms> <exercise> <sets as order:weight:reps:type,...>
  local id="agent-api-${RUN_TAG}-history-$1" values="" entry order weight reps type
  for entry in ${4//,/ }; do
    IFS=: read -r order weight reps type <<<"${entry}"
    [[ "${type}" == "-" ]] && type="null" || type="'${type}'"
    values+="${values:+,}('${USER_A_UUID}'::uuid,'${id}-set-${order}','${id}-block',${order},'${weight}','${reps}',${type},${NOW_MS},${NOW_MS},${NOW_MS})"
  done
  printf "insert into app_public.sessions (owner_user_id,id,gym_id,status,started_at,completed_at,duration_sec,created_at,updated_at,client_updated_at_ms)
    values ('%s'::uuid,'%s','%s','completed',%s,%s,3600,%s,%s,%s);
  insert into app_public.session_exercises (owner_user_id,id,session_id,exercise_definition_id,order_index,name,created_at,updated_at,client_updated_at_ms)
    values ('%s'::uuid,'%s-block','%s','%s',0,'History',%s,%s,%s);
  insert into app_public.exercise_sets (owner_user_id,id,session_exercise_id,order_index,weight_value,reps_value,set_type,created_at,updated_at,client_updated_at_ms)
    values %s;\n" \
    "${USER_A_UUID}" "${id}" "${GYM_A}" "$(($2 - 3600000))" "$2" "${NOW_MS}" "${NOW_MS}" "${NOW_MS}" \
    "${USER_A_UUID}" "${id}" "${id}" "$3" "${NOW_MS}" "${NOW_MS}" "${NOW_MS}" "${values}"
}
THURSDAY_NOON_MS="$((3 * 86400000 + 43200000))"
run_psql "
  begin;
    set constraints all deferred;
    insert into app_public.muscle_groups
      (owner_user_id,id,display_name,family_name,sort_order,is_editable,report_group,tracked,created_at,updated_at,client_updated_at_ms)
    values ('${USER_A_UUID}'::uuid,'${HISTORY_MUSCLE}','History Muscle','back',0,0,null,1,${NOW_MS},${NOW_MS},${NOW_MS});
    insert into app_public.exercise_definitions
      (owner_user_id,id,name,load_input_mode,created_at,updated_at,client_updated_at_ms)
    values ('${USER_A_UUID}'::uuid,'${HISTORY_LIFT}','History Row','total_load',${NOW_MS},${NOW_MS},${NOW_MS}),
      ('${USER_A_UUID}'::uuid,'${HISTORY_SINGLES}','History Singles','total_load',${NOW_MS},${NOW_MS},${NOW_MS});
    insert into app_public.exercise_muscle_mappings
      (owner_user_id,id,exercise_definition_id,muscle_group_id,weight,role,created_at,updated_at,client_updated_at_ms)
    values ('${USER_A_UUID}'::uuid,'agent-api-${RUN_TAG}-history-map','${HISTORY_LIFT}','${HISTORY_MUSCLE}',1.0,'primary',${NOW_MS},${NOW_MS},${NOW_MS});
    $(history_session_sql w1 "$((WEEK_START_MS - 7 * 86400000 + THURSDAY_NOON_MS))" "${HISTORY_LIFT}" 0:40:10:warm_up,1:60:8:-,2:60:8:-,3:60:8:rir_1)
    $(history_session_sql w2 "$((WEEK_START_MS - 14 * 86400000 + THURSDAY_NOON_MS))" "${HISTORY_LIFT}" 0:60:8:-,1:60:8:-)
    $(history_session_sql w4 "$((WEEK_START_MS - 28 * 86400000 + THURSDAY_NOON_MS))" "${HISTORY_LIFT}" 0:40:10:warm_up,1:55:8:-,2:55:8:-,3:55:8:-,4:55:8:-)
    $(history_session_sql s10 "$((NOW_MS - 10 * 86400000))" "${HISTORY_SINGLES}" 0:102:1:-)
    $(history_session_sql s20 "$((NOW_MS - 20 * 86400000))" "${HISTORY_SINGLES}" 0:105:1:-)
    $(history_session_sql s40 "$((NOW_MS - 40 * 86400000))" "${HISTORY_SINGLES}" 0:100:1:-)
    $(history_session_sql s50 "$((NOW_MS - 50 * 86400000))" "${HISTORY_SINGLES}" 0:95:1:-)
  commit;
" >/dev/null
agent_get "training-status"
assert_status "200" "training status over the seeded history"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.data.week_start')" == "$(node -e \
  'process.stdout.write(new Date(Number(process.argv[1])).toISOString().slice(0, 10))' "${WEEK_START_MS}")" ]] ||
  fail "the server's week is not the one the seeded history was laid out for (did the run cross a UTC Monday?)"
printf '%s' "${RESPONSE_BODY}" | jq -e \
  --arg muscle "${HISTORY_MUSCLE}" --arg singles "${HISTORY_SINGLES}" \
  --arg trained "${HISTORY_LAST_TRAINED}" --arg starts "${HISTORY_SERIES_STARTS}" \
  --arg done "${SINGLES_LAST_DONE}" --arg record "${SINGLES_LAST_RECORD}" '
    .data as $s
    | ($s.muscles | map(select(.id == $muscle)) | first) as $m
    | ($s.favourite_exercises | map(select(.exercise_id == $singles)) | first) as $f
    | $m.week_sets == 0 and $m.today_sets == null
    and ([$m.recovery_days[].sets] | all(. == null))
    and $m.last_trained_on == $trained
    and ($m.weekly_sets_last_4_weeks | map(.sets)) == [4, 0, 2, 3]
    and ($m.weekly_sets_last_4_weeks | map(.week_start) | join(",")) == $starts
    and $f.sessions_28d == 2 and $f.last_done_on == $done
    and $f.best_e1rm_kg.last_28d == 105 and $f.best_e1rm_kg.previous_28d == 100
    and $f.last_record_on == $record and $f.record_history_complete == true
  ' >/dev/null || fail "training status figures over the seeded history differ from the hand-worked ones"

echo "[agent-api-test] verifying the coach sets weekly muscle targets"
TARGETS_KEY="agent-api-${RUN_TAG}-targets"
# Another muscle's override, a legacy per-setup map, a combined muscle and
# independent counting choices already on the row: a target-only write keeps all.
update_training_fixture "insert into app_public.user_settings
    (owner_user_id, id, created_at, updated_at, client_updated_at_ms, weekly_working_set_target,
     muscle_target_mode, muscle_target_overrides, muscle_targets, combined_muscles,
     count_secondary_muscles, volume_primary_only)
  values ('${USER_A_UUID}'::uuid, 'settings', ${NOW_MS}, ${NOW_MS}, ${NOW_MS}, 6, 'single',
     '{\"detailed\":{\"agent-api-legacy\":3}}'::jsonb, '{\"agent-api-keep\":3}'::jsonb,
     '[{\"key\":\"cm_arms\",\"name\":\"Arms\",\"family\":\"arms\"}]'::jsonb, false, true)
  on conflict (owner_user_id, id) do update set
    weekly_working_set_target = excluded.weekly_working_set_target,
    muscle_target_mode = excluded.muscle_target_mode,
    muscle_target_overrides = excluded.muscle_target_overrides,
    muscle_targets = excluded.muscle_targets,
    combined_muscles = excluded.combined_muscles,
    count_secondary_muscles = excluded.count_secondary_muscles,
    volume_primary_only = excluded.volume_primary_only,
    deleted_at = null, client_updated_at_ms = excluded.client_updated_at_ms;" >/dev/null
agent_get "muscles"
assert_status "200" "muscle list with a stored combined muscle"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg a2 "${MUSCLE_A2}" '
  (.data.muscles[] | select(.id == $a2) | .report_group) == "cm_arms"
  and .data.combined_muscles == [{key: "cm_arms", name: "Arms", family: "arms"}]
' >/dev/null || fail "muscle list does not carry the stored combined muscles and their members"
agent_get "training-status"
assert_status "200" "training status before the coach sets targets"
printf '%s' "${RESPONSE_BODY}" | jq -e --argjson rev "${NOW_MS}" '
  .data.targets.default_weekly_sets == 6 and .data.targets.mode == "single" and .data.targets.revision == $rev
' >/dev/null || fail "training status did not read the seeded targets and revision"
TARGETS_REVISION="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.targets.revision')"

TARGETS_BODY="$(jq -nc --argjson rev "${TARGETS_REVISION}" --arg m "${MUSCLE_A}" \
  '{default_weekly_sets:11,mode:"per_muscle",overrides:{($m):14},expected_revision:$rev}')"
TARGETS_BEFORE_MS="$(node -e 'process.stdout.write(String(Date.now()))')"
agent_put "muscle-targets" "${TARGETS_BODY}" "${TARGETS_KEY}"
assert_status "200" "coach sets muscle targets"
TARGETS_NEW_REVISION="$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.targets.revision')"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg m "${MUSCLE_A}" '
  .data.targets.default_weekly_sets == 11 and .data.targets.mode == "per_muscle"
  and .data.targets.uploaded == true and .data.overrides[$m] == 14 and .data.overrides["agent-api-keep"] == 3
  and .data.idempotent_replay == false and (.data | has("scope") | not)
' >/dev/null || fail "muscle targets response is wrong"
[[ "${TARGETS_NEW_REVISION}" -ge "${TARGETS_BEFORE_MS}" ]] ||
  fail "the targets write was not stamped with the server's now"
[[ "$(run_psql "select weekly_working_set_target || ',' || muscle_target_mode || ',' || client_updated_at_ms
    || ',' || (muscle_targets ->> '${MUSCLE_A}') || ',' || count_secondary_muscles || ',' || volume_primary_only
  from app_public.user_settings where owner_user_id = '${USER_A_UUID}'::uuid and id = 'settings';")" == \
  "11,per_muscle,${TARGETS_NEW_REVISION},14,false,true" ]] ||
  fail "the settings row did not take the coach's targets and stamp"
[[ "$(run_psql "select (muscle_targets ->> 'agent-api-keep') || ',' || muscle_target_overrides::text
    || ',' || jsonb_array_length(combined_muscles)
  from app_public.user_settings where owner_user_id = '${USER_A_UUID}'::uuid and id = 'settings';")" == \
  '3,{"detailed": {"agent-api-legacy": 3}},1' ]] ||
  fail "the write dropped another muscle's override, the legacy map or the combined muscles"

echo "[agent-api-test] verifying the targets reach the app through sync_pull and the status"
TARGETS_CURSOR_AT="$(run_psql "select to_char((server_received_at - interval '1 second') at time zone 'UTC',
    'YYYY-MM-DD\"T\"HH24:MI:SS.US\"+00:00\"')
  from app_public.user_settings where owner_user_id = '${USER_A_UUID}'::uuid and id = 'settings';")"
app_public_request POST "rpc/sync_pull" "${APP_ACCESS_TOKEN}" "$(jq -nc --arg at "${TARGETS_CURSOR_AT}" \
  '{layer:0,limit:200,cursor:{server_received_at:$at,owner_user_id:"00000000-0000-0000-0000-000000000000",type:"gyms",id:""}}')"
assert_status "200" "sync pull after the coach sets targets"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg m "${MUSCLE_A}" --argjson rev "${TARGETS_NEW_REVISION}" '
  [.entities[] | select(.type == "user_settings")] | length == 1
  and (.[0].client_updated_at_ms == $rev)
  and (.[0].fields.weekly_working_set_target == 11 and .[0].fields.muscle_target_mode == "per_muscle")
  and ((.[0].fields.muscle_targets | fromjson)[$m] == 14)
  and ((.[0].fields.combined_muscles | fromjson)[0].key == "cm_arms")
' >/dev/null || fail "sync_pull did not return the coach's targets"
agent_get "training-status"
assert_status "200" "training status after the coach sets targets"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg m "${MUSCLE_A}" --argjson rev "${TARGETS_NEW_REVISION}" '
  .data.targets.default_weekly_sets == 11 and .data.targets.mode == "per_muscle" and .data.targets.revision == $rev
  and (.data.muscles[] | select(.id == $m) | .weekly_target == 14)
' >/dev/null || fail "training status did not show the coach's targets"

echo "[agent-api-test] verifying replay, conflicts, clearing and validation"
agent_put "muscle-targets" "${TARGETS_BODY}" "${TARGETS_KEY}"
assert_status "200" "idempotent muscle targets replay"
printf '%s' "${RESPONSE_BODY}" | jq -e --argjson rev "${TARGETS_NEW_REVISION}" \
  '.data.idempotent_replay == true and .data.targets.revision == $rev' >/dev/null ||
  fail "a repeated idempotency key did not replay the first result"
agent_put "muscle-targets" "$(jq -nc --argjson rev "${TARGETS_REVISION}" '{default_weekly_sets:3,expected_revision:$rev}')" "${TARGETS_KEY}"
assert_status "409" "idempotency key reused with another body"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.error.code')" == "IDEMPOTENCY_CONFLICT" ]] ||
  fail "a reused key with another body did not return IDEMPOTENCY_CONFLICT"
agent_put "muscle-targets" "${TARGETS_BODY}" "${TARGETS_KEY}-stale"
assert_status "409" "stale targets revision"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.error.code')" == "REVISION_CONFLICT" ]] ||
  fail "a stale revision did not return REVISION_CONFLICT"
[[ "$(run_psql "select client_updated_at_ms from app_public.user_settings
  where owner_user_id = '${USER_A_UUID}'::uuid and id = 'settings';")" == "${TARGETS_NEW_REVISION}" ]] ||
  fail "a conflicting write changed the settings row"
for BAD in \
  "$(jq -nc '{default_weekly_sets:0}')" \
  "$(jq -nc '{default_weekly_sets:8.5}')" \
  "$(jq -nc '{mode:"per-muscle"}')" \
  "$(jq -nc --arg m "${MUSCLE_A}" '{overrides:{($m):-2}}')" \
  "$(jq -nc --arg m "${MUSCLE_A}" '{overrides:{($m):1.5}}')" \
  "$(jq -nc --arg m "${MUSCLE_A}" '{overrides:{($m):"9"}}')" \
  "$(jq -nc '{count_secondary_muscles:true}')" \
  "$(jq -nc '{volume_primary_only:true}')" \
  "$(jq -nc '{}')"; do
  BAD="$(printf '%s' "${BAD}" | jq -c --argjson rev "${TARGETS_NEW_REVISION}" '. + {expected_revision:$rev}')"
  agent_put "muscle-targets" "${BAD}" "${TARGETS_KEY}-bad"
  assert_status "400" "invalid muscle targets ${BAD}"
  [[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.error.code')" == "VALIDATION_ERROR" ]] ||
    fail "invalid muscle targets ${BAD} did not return VALIDATION_ERROR"
done
agent_put "muscle-targets" "$(jq -nc --arg m "${MUSCLE_A2}" --argjson rev "${TARGETS_NEW_REVISION}" '{overrides:{($m):9},expected_revision:$rev}')" "${TARGETS_KEY}-untracked"
assert_status "400" "override for a muscle the setup does not report"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg m "${MUSCLE_A2}" '.error.code == "VALIDATION_ERROR" and (.error.message | contains($m))' \
  >/dev/null || fail "the rejected override did not name the muscle id"
agent_put "muscle-targets" "$(jq -nc --arg m "${MUSCLE_B}" --argjson rev "${TARGETS_NEW_REVISION}" '{overrides:{($m):9},expected_revision:$rev}')" "${TARGETS_KEY}-foreign"
assert_status "400" "override for another owner's muscle"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg m "${MUSCLE_B}" '.error.code == "VALIDATION_ERROR" and (.error.message | contains($m))' \
  >/dev/null || fail "the foreign override did not name the muscle id"
agent_put "muscle-targets" "$(jq -nc --argjson rev "${TARGETS_NEW_REVISION}" '{default_weekly_sets:9,expected_revision:$rev}')" ""
assert_status "400" "muscle targets without an idempotency key"
agent_put "muscle-targets?x=1" "${TARGETS_BODY}" "${TARGETS_KEY}-query"
assert_status "400" "muscle targets with a query parameter"
agent_post "muscle-targets" "${TARGETS_BODY}" "${TARGETS_KEY}-post"
assert_status "405" "muscle targets over POST"
[[ "$(run_psql "select weekly_working_set_target || ',' || muscle_target_mode
  from app_public.user_settings where owner_user_id = '${USER_A_UUID}'::uuid and id = 'settings';")" == "11,per_muscle" ]] ||
  fail "a rejected muscle targets write changed the settings row"

agent_put "muscle-targets" "$(jq -nc --argjson rev "${TARGETS_NEW_REVISION}" --arg m "${MUSCLE_A}" \
  '{overrides:{($m):null},expected_revision:$rev}')" "${TARGETS_KEY}-clear"
assert_status "200" "null clears an override"
CLEARED_BODY="${RESPONSE_BODY}"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg m "${MUSCLE_A}" '(.data.overrides | has($m) | not) and .data.targets.default_weekly_sets == 11' >/dev/null ||
  fail "clearing an override changed more than that override"
[[ "$(run_psql "select coalesce(muscle_targets ->> '${MUSCLE_A}', 'cleared')
  from app_public.user_settings where owner_user_id = '${USER_A_UUID}'::uuid and id = 'settings';")" == "cleared" ]] ||
  fail "the override was not cleared on the row"
agent_put "muscle-targets" '{"default_weekly_sets":9}' "${TARGETS_KEY}-no-revision"
assert_status "400" "write without a quoted revision"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.error.code')" == "VALIDATION_ERROR" ]] ||
  fail "a write without a quoted revision did not return VALIDATION_ERROR"
CLEARED_REVISION="$(printf '%s' "${CLEARED_BODY}" | jq -er '.data.targets.revision')"
agent_put "muscle-targets" "$(jq -nc --argjson rev "${CLEARED_REVISION}" '{default_weekly_sets:9,expected_revision:$rev}')" "${TARGETS_KEY}-final"
assert_status "200" "write quoting the current revision"
RATE_BODY="$(jq -nc --argjson rev "$(printf '%s' "${RESPONSE_BODY}" | jq -er '.data.targets.revision')" '{default_weekly_sets:9,expected_revision:$rev}')"
[[ "$(run_psql "select count(*) from public.agent_access_audit
  where owner_user_id = '${USER_A_UUID}'::uuid and oauth_client_id = '${AGENT_CLIENT_ID}'
    and tool_name = 'set_muscle_targets' and http_status = 200;")" -ge 3 ]] ||
  fail "muscle targets writes were not audited under their tool name"

echo "[agent-api-test] verifying a coach write before any device uploaded targets builds on the app defaults"
# A row with null targets, a deleted row with stale targets and no row at all
# are all "not uploaded" to the status; the write fills the app's defaults for
# what it omits and ignores what the stale row holds.
assert_defaults_after_first_write() {
  local label="$1"
  local secondary="${2:-false}"
  [[ "$(run_psql "select weekly_working_set_target || ',' || muscle_target_mode || ',' || count_secondary_muscles || ',' || volume_primary_only
      || ',' || muscle_targets::text || ',' || coalesce(deleted_at::text, 'live')
    from app_public.user_settings where owner_user_id = '${USER_A_UUID}'::uuid and id = 'settings';")" == \
    "8,per_muscle,${secondary},false,{},live" ]] || fail "${label}: the first write did not build on the app defaults"
}
update_training_fixture "update app_public.user_settings
  set weekly_working_set_target = null, muscle_target_mode = null, muscle_target_overrides = null,
      muscle_targets = null, count_secondary_muscles = null, volume_primary_only = null, client_updated_at_ms = ${NOW_MS}
  where owner_user_id = '${USER_A_UUID}'::uuid and id = 'settings';" >/dev/null
agent_get "training-status"
printf '%s' "${RESPONSE_BODY}" | jq -e --argjson rev "${NOW_MS}" \
  '.data.targets.uploaded == false and .data.targets.revision == $rev
    and .data.counts_secondary_sets == true and .data.volume_primary_only == false' >/dev/null ||
  fail "training status did not report the unuploaded row"
agent_put "muscle-targets" "$(jq -nc --argjson rev "${NOW_MS}" '{mode:"per_muscle",expected_revision:$rev}')" "${TARGETS_KEY}-first"
assert_status "200" "write before any device uploaded targets"
printf '%s' "${RESPONSE_BODY}" | jq -e '.data.targets.uploaded == true and .data.targets.default_weekly_sets == 8 and .data.targets.mode == "per_muscle"' \
  >/dev/null || fail "the first write did not return the defaults it built on"
assert_defaults_after_first_write "legacy null targets" true

echo "[agent-api-test] verifying a coach write on a legacy per-setup map builds on the targets the status shows"
# An older build's row: no single map yet. The rows here spell out no preset
# (one entry carries a key), so the legacy custom map is the one in force.
update_training_fixture "update app_public.user_settings
  set weekly_working_set_target = 6, muscle_target_mode = 'per_muscle', muscle_targets = null, combined_muscles = null,
      muscle_target_overrides = '{\"custom\":{\"${MUSCLE_A}\":5},\"detailed\":{\"${MUSCLE_A}\":40}}'::jsonb,
      client_updated_at_ms = ${NOW_MS}
  where owner_user_id = '${USER_A_UUID}'::uuid and id = 'settings';" >/dev/null
agent_get "training-status"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg m "${MUSCLE_A}" '
  (.data.muscles[] | select(.id == $m) | .weekly_target) == 5 and .data.muscle_setup == "detailed"
' >/dev/null || fail "training status did not read the legacy map for the setup the rows spell out"
agent_put "muscle-targets" "$(jq -nc --argjson rev "${NOW_MS}" '{default_weekly_sets:7,expected_revision:$rev}')" "${TARGETS_KEY}-legacy"
assert_status "200" "write over a legacy per-setup map"
printf '%s' "${RESPONSE_BODY}" | jq -e --arg m "${MUSCLE_A}" '.data.overrides == {($m): 5}' >/dev/null ||
  fail "the write did not build its map on the legacy targets"
[[ "$(run_psql "select muscle_targets::text || ',' || (muscle_target_overrides -> 'detailed' ->> '${MUSCLE_A}')
  from app_public.user_settings where owner_user_id = '${USER_A_UUID}'::uuid and id = 'settings';")" == \
  "{\"${MUSCLE_A}\": 5},40" ]] || fail "the legacy write did not store the single map, or changed the legacy one"
update_training_fixture "update app_public.user_settings
  set weekly_working_set_target = null, muscle_target_mode = null, muscle_target_overrides = null,
      muscle_targets = null, count_secondary_muscles = null, volume_primary_only = null, client_updated_at_ms = ${NOW_MS}
  where owner_user_id = '${USER_A_UUID}'::uuid and id = 'settings';" >/dev/null

update_training_fixture "update app_public.user_settings
  set weekly_working_set_target = 6, muscle_target_mode = 'single',
      muscle_target_overrides = '{\"broad\":{\"agent-api-stale\":3}}'::jsonb,
      muscle_targets = '{\"agent-api-stale\":3}'::jsonb,
      count_secondary_muscles = false, deleted_at = ${NOW_MS}
  where owner_user_id = '${USER_A_UUID}'::uuid and id = 'settings';" >/dev/null
agent_put "muscle-targets" "$(jq -nc '{mode:"per_muscle",expected_revision:0}')" "${TARGETS_KEY}-deleted"
assert_status "200" "write against a deleted settings row at revision 0"
assert_defaults_after_first_write "deleted row"

update_training_fixture "delete from app_public.user_settings where owner_user_id = '${USER_A_UUID}'::uuid and id = 'settings';" >/dev/null
agent_get "training-status"
printf '%s' "${RESPONSE_BODY}" | jq -e '.data.targets.uploaded == false and .data.targets.revision == 0' >/dev/null ||
  fail "training status did not report the missing row as not uploaded at revision 0"
agent_put "muscle-targets" "$(jq -nc '{mode:"per_muscle",expected_revision:1}')" "${TARGETS_KEY}-missing-stale"
assert_status "409" "write against a missing row quoting another revision"
agent_put "muscle-targets" "$(jq -nc '{mode:"per_muscle",expected_revision:0}')" "${TARGETS_KEY}-missing"
assert_status "200" "write against a missing settings row"
assert_defaults_after_first_write "missing row"
[[ "$(run_psql "select bodyweight_calculations_enabled from app_public.user_settings
  where owner_user_id = '${USER_A_UUID}'::uuid and id = 'settings';")" == "f" ]] ||
  fail "a created settings row did not default the bodyweight switch to off"

echo "[agent-api-test] verifying the targets route is PUT-only and PUT reaches no other route"
PLANS_BEFORE_PUT="$(run_psql "select count(*) from app_public.session_plans where owner_user_id = '${USER_A_UUID}'::uuid;")"
agent_put "session-plans" "${PLAN_BODY}" "agent-api-${RUN_TAG}-plan-put"
assert_status "405" "PUT on the plans route"
agent_put "exercises" '{}' "agent-api-${RUN_TAG}-ex-put"
assert_status "405" "PUT on the exercises route"
agent_put "programmes" "${PROG_BODY}" "agent-api-${RUN_TAG}-prog-put"
assert_status "405" "PUT on the programmes route"
[[ "$(run_psql "select count(*) from app_public.session_plans where owner_user_id = '${USER_A_UUID}'::uuid;")" == "${PLANS_BEFORE_PUT}" ]] ||
  fail "a PUT created a session plan"

echo "[agent-api-test] verifying the muscle targets write rate limit"
TARGETS_LIMITED=0
for ((CALL = 0; CALL < 40; CALL++)); do
  agent_put "muscle-targets" "${RATE_BODY}" "${TARGETS_KEY}-final"
  if [[ "${RESPONSE_STATUS}" == "429" ]]; then
    TARGETS_LIMITED=1
    break
  fi
done
[[ "${TARGETS_LIMITED}" == "1" ]] || fail "muscle targets writes were never rate limited"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.error.code')" == "RATE_LIMITED" ]] ||
  fail "the muscle targets rate limit did not return RATE_LIMITED"

echo "[agent-api-test] verifying plan tables stay closed to direct OAuth access"
app_public_request GET "session_plans?select=id" "${AGENT_ACCESS_TOKEN}"
assert_status "200" "agent direct plan-table read denial"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq 'length')" == "0" ]] ||
  fail "agent credential bypassed the plan-table boundary"


echo "[agent-api-test] verifying invalid and expired credentials"
agent_get "profile" "not-a-token"
assert_status "401" "invalid bearer token"
EXPIRED_TOKEN="$(make_expired_token "${AGENT_ACCESS_TOKEN}")" ||
  fail "could not construct a locally signed expired token"
agent_get "profile" "${EXPIRED_TOKEN}"
assert_status "401" "expired bearer token"

echo "[agent-api-test] verifying a Supabase Auth outage is retryable, not a token rejection"
AUTH_CONTAINER="${DB_CONTAINER/#supabase_db_/supabase_auth_}"
docker ps --format '{{.Names}}' | grep -Fxq "${AUTH_CONTAINER}" ||
  fail "this slot's Auth container ${AUTH_CONTAINER} is not running"
AUTH_STOPPED=1
docker stop "${AUTH_CONTAINER}" >/dev/null
agent_get "profile"
assert_status "503" "agent request during an Auth outage"
printf '%s' "${RESPONSE_BODY}" | jq -e '.error.code == "UPSTREAM_UNAVAILABLE"' >/dev/null ||
  fail "Auth outage did not report UPSTREAM_UNAVAILABLE"
printf '%s\n' "${RESPONSE_HEADERS}" | grep -Eqi '^retry-after: 5$' ||
  fail "Auth outage response has no Retry-After"
! printf '%s\n' "${RESPONSE_HEADERS}" | grep -qi '^www-authenticate:' ||
  fail "Auth outage response challenged the token"
start_auth_container || fail "Auth did not recover after the outage probe"
agent_get "profile"
assert_status "200" "agent request after Auth recovers"

echo "[agent-api-test] verifying agent credentials cannot use app write surfaces"
WRITE_GYM="agent-api-${RUN_TAG}-write-probe"
app_public_request POST "gyms" "${AGENT_ACCESS_TOKEN}" \
  "$(jq -nc --arg id "${WRITE_GYM}" --argjson now "${NOW_MS}" \
    '{id:$id,name:"Agent write probe",created_at:$now,updated_at:$now,client_updated_at_ms:$now}')"
assert_non_2xx "agent PostgREST insert"
WRITE_COUNT="$(run_psql "
  select count(*) from app_public.gyms
  where owner_user_id = '${USER_A_UUID}'::uuid and id = '${WRITE_GYM}';
")"
[[ "${WRITE_COUNT}" == "0" ]] || fail "agent credential created a gym"

RPC_WRITE_GYM="agent-api-${RUN_TAG}-rpc-write-probe"
app_public_request POST "rpc/sync_push" "${AGENT_ACCESS_TOKEN}" \
  "$(jq -nc --arg id "${RPC_WRITE_GYM}" --argjson now "${NOW_MS}" \
    '{entities:[{
      type:"gyms",
      id:$id,
      client_updated_at_ms:$now,
      fields:{name:"RPC agent write probe",created_at:$now,updated_at:$now,deleted_at:null}
    }]}')"
assert_non_2xx "agent sync_push RPC"
RPC_WRITE_COUNT="$(run_psql "
  select count(*) from app_public.gyms
  where owner_user_id = '${USER_A_UUID}'::uuid and id = '${RPC_WRITE_GYM}';
")"
[[ "${RPC_WRITE_COUNT}" == "0" ]] || fail "agent credential wrote through sync_push"

app_public_request POST "rpc/dev_wipe_my_data" "${AGENT_ACCESS_TOKEN}" '{}'
assert_non_2xx "agent developer wipe RPC"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq -r '.message')" == *"AGENT_FORBIDDEN"* ]] ||
  fail "agent developer wipe RPC did not hit the explicit OAuth-client guard"
WIPE_PROBE_COUNT="$(run_psql "
  select
    (select count(*) from app_public.gyms
      where owner_user_id = '${USER_A_UUID}'::uuid and id = '${GYM_A}')
    + (select count(*) from app_public.exercise_definitions
      where owner_user_id = '${USER_A_UUID}'::uuid and id = '${EXERCISE_A}');
")"
[[ "${WIPE_PROBE_COUNT}" == "2" ]] ||
  fail "agent developer wipe RPC removed owned training rows"

request POST "${AGENT_API_BASE}/profile" "${AGENT_ACCESS_TOKEN}" "" '{}'
assert_status "405" "agent API write method"

app_public_request GET "exercise_definitions?select=id" "${AGENT_ACCESS_TOKEN}"
assert_status "200" "agent direct table read denial"
[[ "$(printf '%s' "${RESPONSE_BODY}" | jq 'length')" == "0" ]] ||
  fail "agent credential bypassed the dedicated API read boundary"

# shellcheck source=lib/agent-injury-contract.sh
source "${SUPABASE_DIR}/tests/lib/agent-injury-contract.sh"

echo "[agent-api-test] letting the per-minute request windows reset before the workout block"
# The targets, credential and injury sections spend the function's
# 120-per-minute read window; on a warm runtime (after another lane) they land
# inside one window, and the workout block's reads then get RATE_LIMITED.
sleep 61
# shellcheck source=lib/agent-workout-contract.sh
source "${SUPABASE_DIR}/tests/lib/agent-workout-contract.sh"

echo "[agent-api-test] letting the per-minute request windows reset before the group predictions block"
sleep 61
# shellcheck source=lib/agent-group-prediction-contract.sh
source "${SUPABASE_DIR}/tests/lib/agent-group-prediction-contract.sh"

echo "[agent-api-test] verifying metadata-only audit records"
AUDIT_COUNT="$(run_psql "
  select count(*) from public.agent_access_audit
  where owner_user_id = '${USER_A_UUID}'::uuid
    and oauth_client_id = '${AGENT_CLIENT_ID}';
")"
[[ "${AUDIT_COUNT}" -ge 8 ]] || fail "agent API access was not audited"
AUDIT_SHAPE="$(run_psql "
  select count(*) from information_schema.columns
  where table_schema = 'public' and table_name = 'agent_access_audit'
    and column_name in ('access_token','refresh_token','request_payload','response_payload','notes');
")"
[[ "${AUDIT_SHAPE}" == "0" ]] || fail "audit schema contains prohibited payload/token columns"

echo "[agent-api-test] revoking the grant and proving the credential stops working"
request DELETE \
  "${API_URL}/auth/v1/user/oauth/grants?client_id=${AGENT_CLIENT_ID}" \
  "${APP_ACCESS_TOKEN}" "${ANON_KEY}"
assert_status "204" "OAuth grant revocation"
agent_get "profile"
assert_status "401" "revoked agent access"
agent_get "workouts/active"
assert_status "401" "revoked workout access"

request POST "${API_URL}/auth/v1/token?grant_type=refresh_token" \
  "${ANON_KEY}" "${ANON_KEY}" \
  "$(jq -nc --arg refresh_token "${AGENT_REFRESH_TOKEN}" '{refresh_token:$refresh_token}')"
assert_non_2xx "revoked refresh token"

COMPLETED=1
echo "[agent-api-test] PASS"
