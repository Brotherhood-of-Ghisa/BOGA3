#!/usr/bin/env bash
# Real sync intake, start admission, completion summaries pushed by the write
# that makes their session caught up,
# a publisher that writes no notification rows, and encrypted local-sink lifecycle.
set -eEuo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SUPABASE_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
source "${SUPABASE_DIR}/scripts/_common.sh"
LANE_LABEL=notification-workout-events
FIXTURE_EMAIL_PREFIX=notification-workouts
source "${SUPABASE_DIR}/tests/lib/groups-fixtures.sh"
fail() { echo "[${LANE_LABEL}] FAIL: $* (HTTP ${STATUS})" >&2; exit 1; }
load_supabase_status_env
DB_CONTAINER="$(resolve_db_container)"
RUN_TAG="$(date +%s)-$$-${RANDOM}"
PASSWORD="WorkoutContract!${RUN_TAG}"
UUID_RE='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
RUN_USER_IDS=()
GROUP_IDS=()
RACE_DIR=""
HOLDER_PID=""
HANDOFF_PID=""
psql_session_start
EPOCH_AT="$(run_psql 'select started_at from app_public.notification_workout_epoch;')"
KICK_URL="$(run_psql "select coalesce(app_public.group_eval_config('group_eval_url'),'');")"
SWEEP_ACTIVE="$(run_psql "select active::text from cron.job where jobname='group-eval-sweep';")"
EVAL_SECRET="$(run_psql "select app_public.group_eval_config('group_eval_secret');")"
cleanup() {
  if [[ -n "${HOLDER_PID}" ]]; then
    printf 'rollback;\n\\q\n' >&9 || true
    exec 9>&- 10<&-
    wait "${HOLDER_PID}" || true
  fi
  [[ -z "${HANDOFF_PID}" ]] || wait "${HANDOFF_PID}" || true
  [[ -z "${RACE_DIR}" ]] || rm -rf "${RACE_DIR}"
  run_psql_once "alter table app_public.notification_workout_moments drop constraint if exists notification_test_intake;
    alter table app_public.group_session_shares drop constraint if exists notification_test_share;
    update app_public.notification_workout_epoch set started_at='${EPOCH_AT}';
    select app_public.group_eval_set_url('${KICK_URL}');
    select cron.alter_job(jobid,active:=${SWEEP_ACTIVE}) from cron.job where jobname='group-eval-sweep';
    delete from app_public.notification_config;" >/dev/null
  for gid in "${GROUP_IDS[@]}"; do run_psql_once "delete from app_public.groups where id='${gid}';" >/dev/null; done
  for uid in "${RUN_USER_IDS[@]}"; do run_psql_once "delete from public.app_logs where user_id='${uid}'; delete from auth.users where id='${uid}';" >/dev/null; done
  psql_session_stop
}
COMPLETED=0
cleanup_on_exit() {
  local status=$?
  trap - EXIT
  if [[ ${status} -eq 0 && ${COMPLETED} -ne 1 ]]; then status=1; fi
  if ! cleanup; then status=1; fi
  exit "${status}"
}
trap cleanup_on_exit EXIT
trap 'echo "[${LANE_LABEL}] command failed at line ${LINENO}" >&2' ERR
assert_sql() { [[ "$(run_psql "$2")" == t ]] || fail "$1"; }
# admit: admit queued moments as the worker's first step does; a completion
# nothing holds is marked ready.
admit() { run_psql "select app_public.notification_admit_moments(20);" >/dev/null; }
drain_eval() { eval_drain; expect_ok 'comparison evaluator'; }
drain_worker() {
  http_call -X POST -H "apikey: ${SERVICE_ROLE_KEY}" -H 'Content-Type: application/json' --data '{}' "${API_URL}/functions/v1/notification-worker"
  expect_ok 'local notification worker'
}
prepare_outcome() {
  rpc "${SERVICE_ROLE_KEY}" notification_workout_prepare '{"p_limit":20}'; expect_ok 'prepare source outcomes'
  check 'worker jobs omit private source baselines and controls' '[..|objects|(has("baseline_scores") or has("baselineScores") or has("admission_scores") or has("admissionScores") or has("source_controls") or has("sourceControls"))]|any|not'
  TARGETS="$(jq --arg u "$1" --arg s "$2" '.jobs[]|select(.member_user_id==$u and .session_id==$s)' <<<"${BODY}")"
  if [[ -z "${TARGETS}" ]]; then
    run_psql "select jsonb_build_object('eligible',w.eligible,'completion',w.completion_at,'enqueued_generation',w.enqueued_generation,
      'ready_at',w.ready_at,'held',app_public.notification_workout_held(w.member_user_id,w.session_id),
      'ready',app_public.notification_workout_ready(w.member_user_id,w.session_id))
      from app_public.notification_workouts w where w.member_user_id='$1' and w.session_id='$2';" >&2
    fail "ready workout missing from prepare: $2"
  fi
  COUNTS="$(node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --input-type=module -e '
    const { summaryContributions } = await import(process.argv[2]);
    const job=JSON.parse(process.argv[1]); process.stdout.write(JSON.stringify(summaryContributions(job.targets,job.member_user_id)));
  ' "${TARGETS}" "${SUPABASE_DIR}/../apps/mobile/src/notifications/workout-events.ts")"
  GEN="$(jq -r '.generation' <<<"${TARGETS}")"
}
enqueue_outcome() {
  rpc "${SERVICE_ROLE_KEY}" notification_workout_enqueue "$(jq -nc --arg m "$1" --arg s "$2" --argjson g "${GEN}" --argjson c "${COUNTS}" \
    '{p_member:$m,p_session:$s,p_generation:$g,p_contributions:$c}')"
  expect_ok 'enqueue final counts'; [[ "${BODY}" == true ]] || fail 'ready generation rejected'
}
run_psql "select app_public.group_eval_set_url('');
  select cron.alter_job(jobid,active:=false) from cron.job where jobname='group-eval-sweep';
  update app_public.notification_workout_epoch set started_at=now()-interval '2 hours';" >/dev/null
provision A recipient
provision B lifter
provision C leader
provision D middle
for label in A B C D; do uid_var="${label}_UID"; set_username "${!uid_var}" "Member${label}"; done
NOW_MS="$(node -e 'process.stdout.write(String(Date.now()))')"
CUAM="${NOW_MS}"
G1=""; G2=""; X1=""; X2=""
for number in 1 2; do
  rpc "${A_TOKEN}" group_create "{\"p_name\":\"Workout group ${number}\",\"p_description\":\"\"}"; expect_ok 'create overlap group'
  gid="$(jq -r '.group_id' <<<"${BODY}")"; GROUP_IDS+=("${gid}")
  run_psql "insert into app_public.group_memberships(group_id,user_id,role,joined_at) values
    ('${gid}','${B_UID}','member',now()-interval '3 days'),('${gid}','${C_UID}','member',now()-interval '3 days'),
    ('${gid}','${D_UID}','member',now()-interval '3 days');" >/dev/null
  rpc "${A_TOKEN}" group_competition_exercise_create "$(jq -nc --arg g "${gid}" \
    '{p_group_id:$g,p_name:"Bench",p_load_input_mode:"total_load",p_bodyweight_contribution:0,p_default_metric:"e1rm"}')"
  expect_ok 'create comparison'; exercise="$(jq -r '.exercise.group_exercise_id' <<<"${BODY}")"
  if [[ ${number} == 1 ]]; then G1="${gid}"; X1="${exercise}"; else G2="${gid}"; X2="${exercise}"; fi
done
for label in B C D; do
  token_var="${label}_TOKEN"; uid_var="${label}_UID"; uid="${!uid_var}"
  def="def-${label}-${RUN_TAG}"; session="baseline-${label}-${RUN_TAG}"; block="block-${label}-${RUN_TAG}"; set_id="set-${label}-${RUN_TAG}"
  case "${label}" in B) weight=100;; C) weight=200;; D) weight=120;; esac
  next_cuam
  push "${!token_var}" 'shared baseline graph' "$(e_def "${def}" Bench "${CUAM}")" \
    "$(e_link "${def}" "${G1}" "${X1}" "${CUAM}")" "$(e_link "${def}" "${G2}" "${X2}" "${CUAM}")" \
    "$(e_session "${session}" "$((NOW_MS-18000000))" completed "$((NOW_MS-14400000))" 3600 null "${CUAM}")" \
    "$(e_se "${block}" "${session}" "${def}" 0 Bench "${CUAM}")" "$(e_set "${set_id}" "${block}" 0 "${weight}" 1 '' "${CUAM}")"
done
drain_eval
assert_sql 'pre-cutover completed history never replays' "select not exists(select 1 from app_public.notification_intents
  where lifter_user_id in('${B_UID}','${C_UID}','${D_UID}') and session_id like 'baseline-%-${RUN_TAG}');"
run_psql "insert into app_public.notification_config(environment,project_id,bundle_id,sending_enabled,provider)
  values('local','3c00cd23-0946-4eb6-bbf0-4542879cd314','com.phano.boga3.dev',false,'local');" >/dev/null
INSTALL_ID="$(node -e 'process.stdout.write(require("node:crypto").randomUUID())')"
CAPABILITY="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64"))')"
KEY="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64"))')"
rpc "${A_TOKEN}" notification_register "$(jq -nc --arg i "${INSTALL_ID}" --arg c "${CAPABILITY}" --arg k "${KEY}" \
  '{p_installation_id:$i,p_capability:$c,p_encryption_key:$k,p_token:"LocalPushToken[ok]",p_environment:"local",
    p_project_id:"3c00cd23-0946-4eb6-bbf0-4542879cd314",p_bundle_id:"com.phano.boga3.dev",p_permission:true,p_opted_in:true}')"
expect_ok 'register local recipient'
# Rollback isolates scheduling from other fixtures and prevents real pg_net dispatch.
CUTOVER_SEED_SQL="$(sed -n '/^insert into app_public.notification_moment_queue/,/;/p' "${SUPABASE_DIR}/migrations/20261022201529_notification_moment_admission.sql")"
run_psql "begin;
  truncate app_public.notification_moment_queue,app_public.notification_workout_moments,
    app_public.notification_workouts,app_public.notification_intents cascade;
  update app_public.notification_workout_epoch set started_at=now()-interval '26 hours';
  set local request.jwt.claims='{\"sub\":\"${B_UID}\",\"role\":\"authenticated\"}';
  insert into app_public.sessions(owner_user_id,id,status,started_at,created_at,updated_at,client_updated_at_ms)
    values('${B_UID}','cutover-scheduling-${RUN_TAG}','active',floor(extract(epoch from now()-interval '23 hours 50 minutes')*1000),1,1,1);
  select app_public.notification_track_workout('${B_UID}','cutover-scheduling-${RUN_TAG}');
  update app_public.sessions set status='completed',completed_at=floor(extract(epoch from now()+interval '30 minutes')*1000)
    where owner_user_id='${B_UID}' and id='cutover-scheduling-${RUN_TAG}';
  delete from app_public.notification_moment_queue;
  ${CUTOVER_SEED_SQL}
  do \$\$ begin
    if not exists(select 1 from app_public.notification_moment_queue where session_id='cutover-scheduling-${RUN_TAG}'
      and available_at<=now()) then raise exception 'cutover postponed an expiring start behind a future completion'; end if;
    perform app_public.notification_admit_moments(20);
    if not exists(select 1 from app_public.notification_intents where lifter_user_id='${B_UID}'
      and session_id='cutover-scheduling-${RUN_TAG}' and kind='start'
      and expires_at>now() and expires_at<now()+interval '11 minutes') then
      raise exception 'cutover lost the captured start or renewed its deadline'; end if;
  end \$\$;
  rollback;" >/dev/null
pass 'cutover admits an expiring start before its future completion'
run_psql "begin;
  truncate app_public.notification_moment_queue,app_public.notification_workout_moments,
    app_public.notification_workouts,app_public.notification_intents cascade;
  delete from vault.secrets where name in ('notification_worker_url','notification_worker_key');
  select vault.create_secret('http://127.0.0.1:9/functions/v1/notification-worker','notification_worker_url');
  select vault.create_secret('fixture-only','notification_worker_key');
  set local request.jwt.claims='{\"sub\":\"${B_UID}\",\"role\":\"authenticated\"}';
  set local boga.notification_kicked='false';
  insert into app_public.sessions(owner_user_id,id,status,started_at,created_at,updated_at,client_updated_at_ms)
    values('${B_UID}','future-kick-${RUN_TAG}','active',floor(extract(epoch from now()+interval '30 minutes')*1000),1,1,1);
  do \$\$ declare requests bigint; begin
    if app_public.notification_work_pending() or current_setting('boga.notification_kicked')='true' then
      raise exception 'future-only intake consumed the transaction kick'; end if;
    select count(*) into requests from net.http_request_queue;
    insert into app_public.sessions(owner_user_id,id,status,started_at,created_at,updated_at,client_updated_at_ms)
      values('${B_UID}','due-kick-${RUN_TAG}','active',floor(extract(epoch from now())*1000),1,1,1);
    if current_setting('boga.notification_kicked')<>'true' or (select count(*) from net.http_request_queue)<>requests+1 then
      raise exception 'due second row did not dispatch'; end if;
    perform app_public.notification_kick_once();
    if (select count(*) from net.http_request_queue)<>requests+1 then raise exception 'transaction dispatched twice'; end if;
  end \$\$;
  rollback;" >/dev/null
pass 'future then due intake dispatches exactly once in one transaction'
HISTORY_ENTITIES=()
for number in {1..200}; do
  next_cuam
  HISTORY_ENTITIES+=("$(e_session "old-admission-${number}-${RUN_TAG}" "$((NOW_MS-180000000))" completed "$((NOW_MS-172800000))" 7200 null "${CUAM}")")
done
push "${B_TOKEN}" '200 expired historical sessions' "${HISTORY_ENTITIES[@]}"
assert_sql 'expired history preserves moments without filling the admission queue' "select count(*)=200
  and not exists(select 1 from app_public.notification_moment_queue where session_id like 'old-admission-%-${RUN_TAG}')
  from app_public.notification_workout_moments where member_user_id='${B_UID}' and session_id like 'old-admission-%-${RUN_TAG}';"
next_cuam
push "${B_TOKEN}" 'live start behind historical batch' "$(e_session "history-live-${RUN_TAG}" "${NOW_MS}" active null null null "${CUAM}")"
run_psql 'select app_public.notification_admit_moments(20);' >/dev/null
assert_sql 'one admission pass reaches the live start after historical intake' "select exists(select 1 from app_public.notification_intents
  where lifter_user_id='${B_UID}' and recipient_user_id='${A_UID}' and session_id='history-live-${RUN_TAG}' and kind='start')
  and not exists(select 1 from app_public.notification_moment_queue where member_user_id='${B_UID}' and session_id='history-live-${RUN_TAG}');"
pass '200 expired sessions preserve moments without delaying a live start'
# The upload also queues group evaluation; keep that bulk fixture out of later readiness probes.
run_psql "delete from app_public.notification_intents where lifter_user_id='${B_UID}' and session_id='history-live-${RUN_TAG}';
  delete from app_public.group_eval_queue where member_user_id='${B_UID}'
    and (session_id like 'old-admission-%-${RUN_TAG}' or session_id='history-live-${RUN_TAG}');
  delete from app_public.sessions where owner_user_id='${B_UID}'
    and (id like 'old-admission-%-${RUN_TAG}' or id='history-live-${RUN_TAG}');" >/dev/null
DELAYED_INSTALL="$(node -e 'process.stdout.write(require("node:crypto").randomUUID())')"
DELAYED_CAPABILITY="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64"))')"
DELAYED_KEY="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64"))')"
rpc "${A_TOKEN}" notification_register "$(jq -nc --arg i "${DELAYED_INSTALL}" --arg c "${DELAYED_CAPABILITY}" --arg k "${DELAYED_KEY}" \
  '{p_installation_id:$i,p_capability:$c,p_encryption_key:$k,p_token:"LocalPushToken[delayed-second]",p_environment:"local",
    p_project_id:"3c00cd23-0946-4eb6-bbf0-4542879cd314",p_bundle_id:"com.phano.boga3.dev",p_permission:true,p_opted_in:true}')"
expect_ok 'register temporary delayed-admission installation'; DELAYED_BINDING="$(jq -er '.binding_id' <<<"${BODY}")"
# Both uploads commit before any admission; the immutable active moment must still produce its start.
DELAYED="delayed-recovery-${RUN_TAG}"
next_cuam
push "${B_TOKEN}" 'capture active upload without admitting its producer' "$(e_session "${DELAYED}" "${NOW_MS}" active null null null "${CUAM}")"
assert_sql 'active upload captures its start before any workout ledger exists' "select exists(select 1 from app_public.notification_workout_moments
  where member_user_id='${B_UID}' and session_id='${DELAYED}' and kind='start' and event_at=to_timestamp(${NOW_MS}/1000.0))
  and not exists(select 1 from app_public.notification_workouts where member_user_id='${B_UID}' and session_id='${DELAYED}')
  and not exists(select 1 from app_public.notification_intents where lifter_user_id='${B_UID}' and session_id='${DELAYED}');"
next_cuam
push "${B_TOKEN}" 'complete before first admission or evaluation' "$(e_session "${DELAYED}" "${NOW_MS}" completed "$((NOW_MS+1000))" 1 null "${CUAM}")"
assert_sql 'completed upload still has no producer ledger and retains both original moments' "select
  not exists(select 1 from app_public.notification_workouts where member_user_id='${B_UID}' and session_id='${DELAYED}')
  and (select count(*)=2 from app_public.notification_workout_moments where member_user_id='${B_UID}' and session_id='${DELAYED}');"
drain_eval
admit
# An already-applied producer could have persisted can_start=false before admission; the original moment repairs it.
run_psql "update app_public.notification_workouts set can_start=false where member_user_id='${B_UID}' and session_id='${DELAYED}';
  insert into app_public.notification_moment_queue(member_user_id,session_id) values('${B_UID}','${DELAYED}') on conflict do nothing;" >/dev/null
prepare_outcome "${B_UID}" "${DELAYED}"; enqueue_outcome "${B_UID}" "${DELAYED}"
assert_sql 'admission repairs old can_start from the immutable original active moment' "select can_start from app_public.notification_workouts
  where member_user_id='${B_UID}' and session_id='${DELAYED}';"
assert_sql 'first admission produces two overlap-deduplicated logical alerts with original expiry' "select count(*)=2
  and count(distinct kind)=2 and bool_and(expires_at=event_at+interval '24 hours')
  and bool_and(event_at=case kind when 'start' then to_timestamp(${NOW_MS}/1000.0) else to_timestamp($((NOW_MS+1000))/1000.0) end)
  from app_public.notification_intents where recipient_user_id='${A_UID}' and lifter_user_id='${B_UID}' and session_id='${DELAYED}';"
DELAYED_START="$(run_psql "select id from app_public.notification_intents where recipient_user_id='${A_UID}' and session_id='${DELAYED}' and kind='start';")"
DELAYED_COMPLETION="$(run_psql "select id from app_public.notification_intents where recipient_user_id='${A_UID}' and session_id='${DELAYED}' and kind='completion';")"
DELAYED_START_DELIVERY="$(run_psql "select id from app_public.notification_deliveries where intent_id=${DELAYED_START} and installation_id='${INSTALL_ID}';")"
DELAYED_COMPLETION_DELIVERY="$(run_psql "select id from app_public.notification_deliveries where intent_id=${DELAYED_COMPLETION} and installation_id='${INSTALL_ID}';")"
DELAYED_SECOND_START="$(run_psql "select id from app_public.notification_deliveries where intent_id=${DELAYED_START} and installation_id='${DELAYED_INSTALL}';")"
rpc "${SERVICE_ROLE_KEY}" notification_projection "{\"p_intent_id\":${DELAYED_START}}"; expect_ok 'captured start projects after raw completion'
check 'delayed start keeps activity copy and overlap projection' '.kind=="start" and .heading=="Started a workout at a secret location" and .identity=="MemberB · 2 groups" and .bestCount==0 and .rankCount==0'
run_psql 'update app_public.notification_config set sending_enabled=true;' >/dev/null
for held_state in pending retry disabled; do
  run_psql "update app_public.notification_deliveries set state='${held_state}',available_at=now()+interval '1 hour',claim_id=null,lease_until=null
      where intent_id=${DELAYED_START};
    update app_public.notification_deliveries set available_at=now()+interval '1 hour' where intent_id=${DELAYED_COMPLETION};
    update app_public.notification_deliveries set available_at=now() where id=${DELAYED_COMPLETION_DELIVERY};" >/dev/null
  rpc "${SERVICE_ROLE_KEY}" notification_claim '{}'; expect_ok 'claim completion before its captured start'
  DELAYED_JOB="$(jq --argjson id "${DELAYED_COMPLETION_DELIVERY}" '.jobs[]|select(.id==$id)' <<<"${BODY}")"
  [[ -n "${DELAYED_JOB}" ]] || fail 'delayed completion was not claimed'
  rpc "${SERVICE_ROLE_KEY}" notification_begin_send "$(jq '{p_delivery_id:.id,p_claim_id:.claim_id,p_generation:.generation}' <<<"${DELAYED_JOB}")"
  expect_ok 'completion waits for captured start'; [[ "${BODY}" == null ]] || fail 'completion overtook its unsent captured start'
  assert_sql 'completion defers without cancelling its captured start' "select state='${held_state}' from app_public.notification_deliveries
    where id=${DELAYED_START_DELIVERY};"
done
run_psql "update app_public.notification_deliveries set state='pending',available_at=now() where intent_id=${DELAYED_START};
  update app_public.notification_deliveries set available_at=now() where id=${DELAYED_COMPLETION_DELIVERY};" >/dev/null
rpc "${SERVICE_ROLE_KEY}" notification_claim '{}'; expect_ok 'claim both delayed alerts concurrently'
DELAYED_START_JOB="$(jq --argjson id "${DELAYED_START_DELIVERY}" '.jobs[]|select(.id==$id)' <<<"${BODY}")"
DELAYED_JOB="$(jq --argjson id "${DELAYED_COMPLETION_DELIVERY}" '.jobs[]|select(.id==$id)' <<<"${BODY}")"
[[ -n "${DELAYED_START_JOB}" && -n "${DELAYED_JOB}" ]] || fail 'both delayed alerts were not leased'
rpc "${SERVICE_ROLE_KEY}" notification_begin_send "$(jq '{p_delivery_id:.id,p_claim_id:.claim_id,p_generation:.generation}' <<<"${DELAYED_JOB}")"
expect_ok 'completion waits for already leased start'; [[ "${BODY}" == null ]] || fail 'completion cancelled a concurrently leased start'
assert_sql 'leased captured start retains its claim' "select state='leased' and claim_id='$(jq -r '.claim_id' <<<"${DELAYED_START_JOB}")'
  from app_public.notification_deliveries where id=${DELAYED_START_DELIVERY};"
assert_sql 'both installation starts survive the completion-first leased probe' "select count(*)=2 and bool_and(state='leased')
  from app_public.notification_deliveries where intent_id=${DELAYED_START};"
# Release the probe's lease so the actual encrypted worker can send the start to the local sink.
run_psql "update app_public.notification_deliveries set state='pending',available_at=now()+interval '1 hour',claim_id=null,lease_until=null where intent_id=${DELAYED_START};
  update app_public.notification_deliveries set available_at=now() where id=${DELAYED_START_DELIVERY};
  update app_public.notification_deliveries set available_at=now()+interval '1 hour' where intent_id=${DELAYED_COMPLETION};" >/dev/null
drain_worker
check 'actual local sink accepts delayed start first' '.outcomes.ticket==1'
assert_sql 'delayed start has a real local ticket before completion' "select state='ticket' and provider='local' and ticket_id like 'local:ok:%'
  from app_public.notification_deliveries where id=${DELAYED_START_DELIVERY};"
run_psql "update app_public.notification_deliveries set available_at=now() where id=${DELAYED_COMPLETION_DELIVERY};" >/dev/null
rpc "${SERVICE_ROLE_KEY}" notification_claim '{}'; expect_ok 'claim completion after only its own installation start settles'
DELAYED_JOB="$(jq --argjson id "${DELAYED_COMPLETION_DELIVERY}" '.jobs[]|select(.id==$id)' <<<"${BODY}")"
[[ -n "${DELAYED_JOB}" ]] || fail 'sibling-start completion probe was not claimed'
rpc "${SERVICE_ROLE_KEY}" notification_begin_send "$(jq '{p_delivery_id:.id,p_claim_id:.claim_id,p_generation:.generation}' <<<"${DELAYED_JOB}")"
expect_ok 'completion waits for other live installation start'; [[ "${BODY}" == null ]] || fail 'completion cancelled the sibling installation pending start'
assert_sql 'sibling pending start survives after the first installation has a ticket' "select state='pending' from app_public.notification_deliveries
  where id=${DELAYED_SECOND_START};"
run_psql "update app_public.notification_deliveries set available_at=now()+interval '1 hour' where intent_id=${DELAYED_COMPLETION};
  update app_public.notification_deliveries set available_at=now() where id=${DELAYED_SECOND_START};" >/dev/null
drain_worker
check 'actual local sink accepts sibling start before either completion' '.outcomes.ticket==1'
assert_sql 'both installation starts settle before any completion handoff' "select count(*)=2 and bool_and(state='ticket')
  from app_public.notification_deliveries where intent_id=${DELAYED_START};"
run_psql "update app_public.notification_deliveries set available_at=now() where intent_id=${DELAYED_COMPLETION};" >/dev/null
drain_worker
check 'actual local sink accepts both delayed completions after both starts' '.outcomes.ticket==2'
assert_sql 'both delayed alerts reach each installation once and keep original deadlines' "select count(*)=4 and count(distinct d.installation_id)=2 and bool_and(d.state='ticket'
  and d.provider='local' and d.ticket_id like 'local:ok:%' and d.attempts=1 and n.expires_at=n.event_at+interval '24 hours')
  from app_public.notification_deliveries d join app_public.notification_intents n on n.id=d.intent_id
  where n.recipient_user_id='${A_UID}' and n.lifter_user_id='${B_UID}' and n.session_id='${DELAYED}';"
drain_worker; check 'accepted delayed alerts never replay' '.claimed==0'
rpc "${A_TOKEN}" notification_unregister "$(jq -nc --arg i "${DELAYED_INSTALL}" --arg b "${DELAYED_BINDING}" '{p_installation_id:$i,p_binding_id:$b}')"
expect_ok 'unregister temporary delayed-admission installation'
assert_sql 'downstream fixture retains only its original active installation' "select count(*)=1 from app_public.notification_installations
  where user_id='${A_UID}' and active and permission and opted_in;"
next_cuam
push "${B_TOKEN}" 'delete admitted completed source' "$(e_session "${DELAYED}" "${NOW_MS}" completed "$((NOW_MS+1000))" 1 "${NOW_MS}" "${CUAM}")"
for intent_id in "${DELAYED_START}" "${DELAYED_COMPLETION}"; do
  rpc "${SERVICE_ROLE_KEY}" notification_projection "{\"p_intent_id\":${intent_id}}"; expect_ok 'deleted source projection'
  [[ "${BODY}" == null ]] || fail 'deleted source projected a captured activity alert'
done
run_psql "select app_public.notification_start_workout('${B_UID}','${DELAYED}');" >/dev/null
rpc "${SERVICE_ROLE_KEY}" notification_workout_enqueue "$(jq -nc --arg m "${B_UID}" --arg s "${DELAYED}" --argjson g "${GEN}" \
  '{p_member:$m,p_session:$s,p_generation:$g,p_contributions:[]}')"; expect_ok 'deleted source producer adds no completion'
assert_sql 'deleted source producer retains only the two existing identities' "select count(*)=2 from app_public.notification_intents
  where recipient_user_id='${A_UID}' and lifter_user_id='${B_UID}' and session_id='${DELAYED}';"
# An expired captured start never renews its clock or delays a newly completed source.
EXPIRED_START="expired-start-${RUN_TAG}"; EXPIRED_START_MS="$((NOW_MS-90000000))"
EXPIRY_EPOCH="$(run_psql 'select started_at from app_public.notification_workout_epoch;')"
run_psql "update app_public.notification_workout_epoch set started_at=now()-interval '26 hours';" >/dev/null
next_cuam
push "${B_TOKEN}" 'capture already expired active start' "$(e_session "${EXPIRED_START}" "${EXPIRED_START_MS}" active null null null "${CUAM}")" \
  "$(e_se "${EXPIRED_START}-hidden" "${EXPIRED_START}" "def-B-${RUN_TAG}" 0 Private "${CUAM}" | jq -c '.fields.exclude_from_groups=true')" \
  "$(e_set "${EXPIRED_START}-secret" "${EXPIRED_START}-hidden" 0 345 12 '' "${CUAM}" null rir_0)"
assert_sql 'private-only workout produces no achievement targets' "select not exists(select 1
  from app_public.notification_summary_targets('${B_UID}','${EXPIRED_START}'));"
next_cuam
push "${B_TOKEN}" 'fresh completion follows the expired original start' "$(e_session "${EXPIRED_START}" "${EXPIRED_START_MS}" completed "${NOW_MS}" 90000 null "${CUAM}")"
drain_eval
admit
prepare_outcome "${B_UID}" "${EXPIRED_START}"; enqueue_outcome "${B_UID}" "${EXPIRED_START}"
assert_sql 'expired original start is unchanged and produces no renewed start alert' "select w.start_at=to_timestamp(${EXPIRED_START_MS}/1000.0)
  and m.event_at=w.start_at and w.start_at>=(select started_at from app_public.notification_workout_epoch)
  and w.can_start and w.start_at+interval '24 hours'<=now()
  and not app_public.notification_start_ready(w.member_user_id,w.session_id,w.start_at)
  and not exists(select 1 from app_public.notification_intents n where n.lifter_user_id=w.member_user_id and n.session_id=w.session_id and n.kind='start')
  from app_public.notification_workouts w join app_public.notification_workout_moments m
    on m.member_user_id=w.member_user_id and m.session_id=w.session_id and m.kind='start'
  where w.member_user_id='${B_UID}' and w.session_id='${EXPIRED_START}';"
drain_worker
assert_sql 'fresh completion reaches the local sink without its expired start' "select count(*)=1 and bool_and(n.kind='completion'
  and n.event_at=to_timestamp(${NOW_MS}/1000.0) and n.expires_at=to_timestamp(${NOW_MS}/1000.0)+interval '24 hours'
  and d.state='ticket' and d.provider='local' and d.ticket_id like 'local:ok:%')
  from app_public.notification_intents n join app_public.notification_deliveries d on d.intent_id=n.id
  where n.recipient_user_id='${A_UID}' and n.lifter_user_id='${B_UID}' and n.session_id='${EXPIRED_START}';"
EXPIRED_AUTOSAVE="expired-autosave-${RUN_TAG}"
next_cuam; EXPIRED_AUTOSAVE_CREATED="${CUAM}"
push "${B_TOKEN}" 'expired original moment before a newer raw autosave' "$(e_session "${EXPIRED_AUTOSAVE}" "${EXPIRED_START_MS}" active null null null "${CUAM}")"
next_cuam
push "${B_TOKEN}" 'new raw start cannot renew expired captured timing' \
  "$(e_session "${EXPIRED_AUTOSAVE}" "${NOW_MS}" active null null null "${CUAM}" | jq --argjson c "${EXPIRED_AUTOSAVE_CREATED}" '.fields.created_at=$c')"
rpc "${SERVICE_ROLE_KEY}" notification_admit_moments '{"p_limit":20}'; [[ "${STATUS}" == 204 && -z "${BODY}" ]] || fail 'expired-timing admission expected HTTP 204 with no body'
assert_sql 'newer raw timestamp never queues or renews its expired original event' "select s.started_at=${NOW_MS}
  and m.event_at=to_timestamp(${EXPIRED_START_MS}/1000.0)
  and not exists(select 1 from app_public.notification_workouts where member_user_id=m.member_user_id and session_id=m.session_id)
  and not exists(select 1 from app_public.notification_moment_queue where member_user_id=m.member_user_id and session_id=m.session_id)
  and not exists(select 1 from app_public.notification_intents where lifter_user_id=m.member_user_id and session_id=m.session_id)
  from app_public.sessions s join app_public.notification_workout_moments m
    on m.member_user_id=s.owner_user_id and m.session_id=s.id and m.kind='start'
  where s.owner_user_id='${B_UID}' and s.id='${EXPIRED_AUTOSAVE}';"
next_cuam
push "${B_TOKEN}" 'delete expired autosave control' \
  "$(e_session "${EXPIRED_AUTOSAVE}" "${NOW_MS}" active null null "${NOW_MS}" "${CUAM}" | jq --argjson c "${EXPIRED_AUTOSAVE_CREATED}" '.fields.created_at=$c')"
run_psql "update app_public.notification_workout_epoch set started_at='${EXPIRY_EPOCH}';" >/dev/null
# Admission follows a fresh captured moment even after a higher-LWW raw timestamp moves outside the window.
BACKDATED="backdated-recovery-${RUN_TAG}"
next_cuam; BACKDATED_CREATED="${CUAM}"
push "${B_TOKEN}" 'capture fresh active start before raw backdating' "$(e_session "${BACKDATED}" "${NOW_MS}" active null null null "${CUAM}")"
next_cuam
push "${B_TOKEN}" 'higher-LWW active autosave backdates raw start beyond one day' \
  "$(e_session "${BACKDATED}" "${EXPIRED_START_MS}" active null null null "${CUAM}" | jq --argjson c "${BACKDATED_CREATED}" '.fields.created_at=$c')"
assert_sql 'backdated active source still has its recent original moment and no ledger' "select s.status='active' and s.started_at=${EXPIRED_START_MS}
  and s.client_updated_at_ms=${CUAM} and m.event_at=to_timestamp(${NOW_MS}/1000.0)
  and not exists(select 1 from app_public.notification_workouts w where w.member_user_id=s.owner_user_id and w.session_id=s.id)
  and not exists(select 1 from app_public.notification_intents n where n.lifter_user_id=s.owner_user_id and n.session_id=s.id)
  from app_public.sessions s join app_public.notification_workout_moments m
    on m.member_user_id=s.owner_user_id and m.session_id=s.id and m.kind='start'
  where s.owner_user_id='${B_UID}' and s.id='${BACKDATED}';"
rpc "${SERVICE_ROLE_KEY}" notification_admit_moments '{"p_limit":20}'; [[ "${STATUS}" == 204 && -z "${BODY}" ]] || fail 'captured-time admission expected HTTP 204 with no body'
assert_sql 'captured timing creates one start with its original deadline across overlapping groups' "select count(*)=1 and bool_and(kind='start'
  and event_at=to_timestamp(${NOW_MS}/1000.0) and expires_at=to_timestamp(${NOW_MS}/1000.0)+interval '24 hours')
  from app_public.notification_intents where recipient_user_id='${A_UID}' and lifter_user_id='${B_UID}' and session_id='${BACKDATED}';"
drain_worker; check 'actual local sink accepts admitted backdated source' '.outcomes.ticket==1'
next_cuam
push "${B_TOKEN}" 'repeat backdated autosave after accepted admitted start' \
  "$(e_session "${BACKDATED}" "${EXPIRED_START_MS}" active null null null "${CUAM}" | jq --argjson c "${BACKDATED_CREATED}" '.fields.created_at=$c')"
# An autosave appends no moment; queue the source again, as the cutover seed or a duplicate append would.
run_psql "insert into app_public.notification_moment_queue(member_user_id,session_id) values('${B_UID}','${BACKDATED}');" >/dev/null
rpc "${SERVICE_ROLE_KEY}" notification_admit_moments '{"p_limit":20}'; [[ "${STATUS}" == 204 && -z "${BODY}" ]] || fail 'repeat admission expected HTTP 204 with no body'
drain_worker; check 'backdated autosave and admission never replay the accepted start' '.claimed==0'
assert_sql 'backdated source retains one real local ticket and its immutable original clock' "select count(*)=1 and bool_and(n.kind='start'
  and n.event_at=to_timestamp(${NOW_MS}/1000.0) and n.expires_at=to_timestamp(${NOW_MS}/1000.0)+interval '24 hours'
  and d.state='ticket' and d.provider='local' and d.ticket_id like 'local:ok:%' and d.attempts=1)
  from app_public.notification_intents n join app_public.notification_deliveries d on d.intent_id=n.id
  where n.recipient_user_id='${A_UID}' and n.lifter_user_id='${B_UID}' and n.session_id='${BACKDATED}';"
BACKDATED_INTENT="$(run_psql "select id from app_public.notification_intents where recipient_user_id='${A_UID}' and session_id='${BACKDATED}' and kind='start';")"
BACKDATED_RECOVERY_AT="$(run_psql "select updated_at from app_public.notification_workouts where member_user_id='${B_UID}' and session_id='${BACKDATED}';")"
next_cuam
push "${B_TOKEN}" 'delete backdated source whose captured moment remains fresh' \
  "$(e_session "${BACKDATED}" "${EXPIRED_START_MS}" active null null "${NOW_MS}" "${CUAM}" | jq --argjson c "${BACKDATED_CREATED}" '.fields.created_at=$c')"
run_psql "insert into app_public.notification_moment_queue(member_user_id,session_id) values('${B_UID}','${BACKDATED}');" >/dev/null
rpc "${SERVICE_ROLE_KEY}" notification_admit_moments '{"p_limit":20}'; [[ "${STATUS}" == 204 && -z "${BODY}" ]] || fail 'deleted-source admission expected HTTP 204 with no body'
rpc "${SERVICE_ROLE_KEY}" notification_projection "{\"p_intent_id\":${BACKDATED_INTENT}}"; expect_ok 'deleted captured-start projection'
[[ "${BODY}" == null ]] || fail 'deleted backdated source projected its captured start'
assert_sql 'deleted source is excluded from admission and retains one immutable identity' "select updated_at='${BACKDATED_RECOVERY_AT}'
  and not exists(select 1 from app_public.notification_moment_queue where member_user_id='${B_UID}' and session_id='${BACKDATED}')
  and (select count(*)=1 from app_public.notification_intents where recipient_user_id='${A_UID}' and lifter_user_id='${B_UID}' and session_id='${BACKDATED}')
  from app_public.notification_workouts where member_user_id='${B_UID}' and session_id='${BACKDATED}';"
run_psql 'update app_public.notification_config set sending_enabled=false;' >/dev/null
SESSION="fresh-${RUN_TAG}"; BLOCK="fresh-block-${RUN_TAG}"; SET="fresh-set-${RUN_TAG}"
next_cuam
push "${B_TOKEN}" 'active session' "$(e_session "${SESSION}" "${NOW_MS}" active null null null "${CUAM}")"
run_psql 'select app_public.notification_admit_moments(20);' >/dev/null
assert_sql 'overlap creates one recipient start and excludes lifter' "select count(*)=1 from app_public.notification_intents
  where recipient_user_id='${A_UID}' and lifter_user_id='${B_UID}' and session_id='${SESSION}' and kind='start';"
run_psql 'update app_public.notification_config set sending_enabled=true;' >/dev/null
drain_worker
assert_sql 'sink accepts one start' "select count(*)=1 from app_public.notification_deliveries d join app_public.notification_intents n on n.id=d.intent_id
  where n.recipient_user_id='${A_UID}' and n.session_id='${SESSION}' and n.kind='start' and d.state='ticket';"
# The publisher writes the board and no notification row: the active workout's ledger entry stays as admission left it.
LEDGER_BEFORE="$(run_psql "select to_jsonb(w) from app_public.notification_workouts w where member_user_id='${B_UID}' and session_id='${SESSION}';")"
next_cuam
push "${B_TOKEN}" 'performed graph' "$(e_se "${BLOCK}" "${SESSION}" "def-B-${RUN_TAG}" 0 Bench "${CUAM}")" \
  "$(e_set "${SET}" "${BLOCK}" 0 150 1 '' "${CUAM}")"
drain_eval
assert_sql 'publication writes the board and leaves the workout ledger untouched' "select value=150 and (select to_jsonb(w)
    from app_public.notification_workouts w where member_user_id='${B_UID}' and session_id='${SESSION}') is not distinct from nullif('${LEDGER_BEFORE}','')::jsonb
  from app_public.group_metric_board_entries
  where group_exercise_id='${X1}' and member_user_id='${B_UID}' and metric='e1rm' and not certified;"
next_cuam
push "${B_TOKEN}" 'complete the performed graph' "$(e_session "${SESSION}" "${NOW_MS}" completed "$((NOW_MS+60000))" 60 null "${CUAM}")"
drain_worker
assert_sql 'the finish queued its own evaluation, which holds the summary' "select not app_public.notification_workout_ready('${B_UID}','${SESSION}')
  and app_public.notification_workout_held('${B_UID}','${SESSION}')
  and not exists(select 1 from app_public.notification_intents where lifter_user_id='${B_UID}' and session_id='${SESSION}' and kind='completion');"
# A dated agent entry holds the summary until it releases control; the release
# queues its admission again, which marks it ready.
run_psql "begin; set local request.jwt.claim.sub='${B_UID}'; set local boga.exercise_merge_internal='on'; set local boga.workout_control_write='on';
  update app_public.sessions set logging_client_id='dated-entry-probe',logging_granted_at=now()::text
    where owner_user_id='${B_UID}' and id='${SESSION}'; commit;" >/dev/null
drain_eval
admit
assert_sql 'an evaluated agent-controlled workout is not ready' "select ready_at is null and not app_public.notification_workout_held(member_user_id,session_id)
  from app_public.notification_workouts where member_user_id='${B_UID}' and session_id='${SESSION}';"
run_psql "begin; set local request.jwt.claim.sub='${B_UID}'; set local boga.exercise_merge_internal='on'; set local boga.workout_control_write='on';
  update app_public.sessions set logging_client_id=null,logging_granted_at=null
    where owner_user_id='${B_UID}' and id='${SESSION}'; commit;" >/dev/null
assert_sql 'the release queues its source for admission' "select exists(select 1 from app_public.notification_moment_queue
  where member_user_id='${B_UID}' and session_id='${SESSION}');"
admit
assert_sql 'the release made the summary ready' "select app_public.notification_workout_ready('${B_UID}','${SESSION}');"
pass 'an agent API workout is ready on its control release'
# Presentation-only comparison changes do not hold the summary.
run_psql "update app_public.group_exercises set name='Renamed bench',default_metric='volume' where id='${X1}';
  update app_public.groups set name='Current group name' where id='${G1}';" >/dev/null
assert_sql 'name/default-tab metadata preserves readiness' "select app_public.notification_workout_ready('${B_UID}','${SESSION}');"
run_psql "update app_public.group_exercises set default_metric='e1rm' where id='${X1}';" >/dev/null
# Built once: a reopened workout defers its claimed summary; completed again, it sends the summary it was built with.
prepare_outcome "${B_UID}" "${SESSION}"
jq -e 'length==2 and all(.[];.best_count==2 and .rank_count==4)' <<<"${COUNTS}" >/dev/null || fail "summary counts: ${COUNTS}"
enqueue_outcome "${B_UID}" "${SESSION}"
rpc "${SERVICE_ROLE_KEY}" notification_claim '{}'; expect_ok 'claim summary'
JOB="$(jq '.jobs[0]' <<<"${BODY}")"
next_cuam
push "${B_TOKEN}" 'reopen after the summary was built' "$(e_session "${SESSION}" "${NOW_MS}" active null null null "${CUAM}")"
rpc "${SERVICE_ROLE_KEY}" notification_begin_send "$(jq '{p_delivery_id:.id,p_claim_id:.claim_id,p_generation:.generation}' <<<"${JOB}")"
expect_ok 'deferred summary'; [[ "${BODY}" == null ]] || fail 'reopened workout reached provider handoff'
assert_sql 'reopened summary retries rather than cancelling' "select state='retry' from app_public.notification_deliveries where id=$(jq -r '.id' <<<"${JOB}");"
next_cuam
push "${B_TOKEN}" 'late set and completion again' "$(e_set "${SET}" "${BLOCK}" 0 151 1 '' "${CUAM}")" \
  "$(e_session "${SESSION}" "${NOW_MS}" completed "$((NOW_MS+60000))" 60 null "${CUAM}")"
drain_eval
rpc "${SERVICE_ROLE_KEY}" notification_workout_prepare '{"p_limit":20}'; expect_ok 'prepare after the summary was built'
check 'a built summary is never built again' '[.jobs[]|select(.session_id==$s)]|length==0' --arg s "${SESSION}"
run_psql "update app_public.notification_deliveries set available_at=now() where id=$(jq -r '.id' <<<"${JOB}");" >/dev/null
drain_worker
assert_sql 'one accepted completion across overlapping groups' "select count(*)=1 from app_public.notification_deliveries d join app_public.notification_intents n on n.id=d.intent_id
  where n.recipient_user_id='${A_UID}' and n.session_id='${SESSION}' and n.kind='completion' and d.state='ticket';"
INTENT="$(run_psql "select id from app_public.notification_intents where recipient_user_id='${A_UID}' and session_id='${SESSION}' and kind='completion';")"
rpc "${SERVICE_ROLE_KEY}" notification_projection "{\"p_intent_id\":${INTENT}}"; expect_ok 'narrow authorized projection'
check 'both-metric bests and place changes across both groups' '.bestCount==4 and .rankCount==8 and (.identity|contains("2 groups"))'
check 'no privileged source fields or extra section route' 'has("weight_value")|not'
rpc "${A_TOKEN}" notification_group_mute "{\"p_group_id\":\"${G2}\",\"p_muted\":true}"; expect_ok 'mute overlap group'
rpc "${SERVICE_ROLE_KEY}" notification_projection "{\"p_intent_id\":${INTENT}}"; expect_ok 'muted projection'
check 'one group contributes without silencing the other' '.bestCount==2 and .rankCount==4 and .identity=="MemberB · Current group name"'
# A completed upload skips start. Passed again by another workout before it is sent, it holds the place its previous best held.
run_psql 'update app_public.notification_config set sending_enabled=false;' >/dev/null
next_cuam
push "${D_TOKEN}" 'prepare third-place baseline' "$(e_set "set-D-${RUN_TAG}" "block-D-${RUN_TAG}" 0 180 1 '' "${CUAM}")"
drain_eval
OFFLINE="offline-${RUN_TAG}"; OFFLINE_BLOCK="offline-block-${RUN_TAG}"; OFFLINE_SET="offline-set-${RUN_TAG}"
next_cuam
push "${B_TOKEN}" 'completed first upload' \
  "$(e_session "${OFFLINE}" "$((NOW_MS+70000))" completed "$((NOW_MS+80000))" 10 null "${CUAM}")" \
  "$(e_se "${OFFLINE_BLOCK}" "${OFFLINE}" "def-B-${RUN_TAG}" 0 Bench "${CUAM}")" \
  "$(e_set "${OFFLINE_SET}" "${OFFLINE_BLOCK}" 0 190 1 '' "${CUAM}")"
drain_eval
assert_sql 'offline lifter reaches second place' "select value=190 from app_public.group_metric_board_entries
  where group_exercise_id='${X1}' and member_user_id='${B_UID}' and metric='e1rm' and not certified;"
next_cuam
push "${D_TOKEN}" 'peer workout returns original rank' \
  "$(e_session "peer-${RUN_TAG}" "$((NOW_MS+90000))" completed "$((NOW_MS+100000))" 10 null "${CUAM}")" \
  "$(e_se "peer-block-${RUN_TAG}" "peer-${RUN_TAG}" "def-D-${RUN_TAG}" 0 Bench "${CUAM}")" \
  "$(e_set "peer-set-${RUN_TAG}" "peer-block-${RUN_TAG}" 0 195 1 '' "${CUAM}")"
drain_eval
admit
prepare_outcome "${B_UID}" "${OFFLINE}"
jq -e 'length==2 and all(.[];.best_count==2 and .rank_count==0)' <<<"${COUNTS}" >/dev/null || fail "place already lost again counted as a change: ${COUNTS}"
enqueue_outcome "${B_UID}" "${OFFLINE}"
enqueue_outcome "${B_UID}" "${OFFLINE}"
assert_sql 'completed first upload has exactly one completion and no start' "select count(*)=1 and bool_and(kind='completion')
  from app_public.notification_intents where recipient_user_id='${A_UID}' and lifter_user_id='${B_UID}' and session_id='${OFFLINE}';"
OFFLINE_DEADLINE="$(run_psql "select expires_at from app_public.notification_intents where recipient_user_id='${A_UID}' and session_id='${OFFLINE}';")"
next_cuam
push "${B_TOKEN}" 'reopen same workout' "$(e_session "${OFFLINE}" "$((NOW_MS+70000))" active null null null "${CUAM}")"
run_psql 'select app_public.notification_admit_moments(20);' >/dev/null
next_cuam
push "${B_TOKEN}" 'complete reopened workout' "$(e_session "${OFFLINE}" "$((NOW_MS+70000))" completed "$((NOW_MS+110000))" 40 null "${CUAM}")"
drain_eval
admit
rpc "${SERVICE_ROLE_KEY}" notification_workout_prepare '{"p_limit":20}'; expect_ok 'prepare after recompletion'
check 'a recompleted workout keeps its one summary' '[.jobs[]|select(.session_id==$s)]|length==0' --arg s "${OFFLINE}"
assert_sql 'recompletion preserves the logical identity and original expiry' "select count(*)=1 and bool_and(expires_at='${OFFLINE_DEADLINE}'::timestamptz)
  and bool_and(kind='completion') from app_public.notification_intents where recipient_user_id='${A_UID}' and session_id='${OFFLINE}';"
run_psql "update app_public.notification_workouts set completion_at=now()-interval '24 hours' where member_user_id='${B_UID}' and session_id='${OFFLINE}';
  select app_public.notification_prune();" >/dev/null
assert_sql 'expired producer retains only its no-replay identity' "select not eligible and contributions='[]'::jsonb
  and not exists(select 1 from app_public.notification_workout_moments m where m.member_user_id=w.member_user_id and m.session_id=w.session_id)
  and not app_public.notification_prune_due()
  from app_public.notification_workouts w where member_user_id='${B_UID}' and session_id='${OFFLINE}';"
# First publication is silent in the activity feed, but a first entry below first place is a best and takes a place.
rpc "${A_TOKEN}" group_create '{"p_name":"Cold publication","p_description":""}'; expect_ok 'create cold group'
COLD_GROUP="$(jq -r '.group_id' <<<"${BODY}")"; GROUP_IDS+=("${COLD_GROUP}")
run_psql "insert into app_public.group_memberships(group_id,user_id,role,joined_at) values
  ('${COLD_GROUP}','${B_UID}','member',now()-interval '3 days'),('${COLD_GROUP}','${C_UID}','member',now()-interval '3 days');" >/dev/null
rpc "${A_TOKEN}" group_competition_exercise_create "$(jq -nc --arg g "${COLD_GROUP}" \
  '{p_group_id:$g,p_name:"Cold bench",p_load_input_mode:"total_load",p_bodyweight_contribution:0,p_default_metric:"e1rm"}')"
expect_ok 'create comparison'; COLD_EXERCISE="$(jq -r '.exercise.group_exercise_id' <<<"${BODY}")"
for label in B C; do
  token_var="${label}_TOKEN"; next_cuam
  push "${!token_var}" 'cold link' "$(e_def "cold-def-${label}-${RUN_TAG}" Bench "${CUAM}")" \
    "$(e_link "cold-def-${label}-${RUN_TAG}" "${COLD_GROUP}" "${COLD_EXERCISE}" "${CUAM}")"
done
next_cuam
push "${B_TOKEN}" 'inert foreign-group link cannot target an unrelated comparison' \
  "$(e_link "cold-def-B-${RUN_TAG}" "${G2}" "${X1}" "${CUAM}")"
next_cuam
push "${C_TOKEN}" 'cold leader history' \
  "$(e_session "cold-leader-${RUN_TAG}" "$((NOW_MS-18000000))" completed "$((NOW_MS-14400000))" 3600 null "${CUAM}")" \
  "$(e_se "cold-leader-block-${RUN_TAG}" "cold-leader-${RUN_TAG}" "cold-def-C-${RUN_TAG}" 0 Bench "${CUAM}")" \
  "$(e_set "cold-leader-set-${RUN_TAG}" "cold-leader-block-${RUN_TAG}" 0 200 1 '' "${CUAM}")"
COLD_OLD_REV="$(run_psql "select rules_revision from app_public.group_exercises where id='${COLD_EXERCISE}';")"
rpc "${A_TOKEN}" group_competition_exercise_update "$(jq -nc --arg g "${COLD_GROUP}" --arg x "${COLD_EXERCISE}" --argjson r "${COLD_OLD_REV}" \
  '{p_group_id:$g,p_exercise_id:$x,p_expected_revision:$r,p_name:"Cold bench",p_load_input_mode:"per_side_load",p_bodyweight_contribution:0,p_default_metric:"e1rm"}')"
expect_ok 'create unpublished rebuilt revision'
assert_sql 'rebuilt revision has not been published' "select r.published_at is null from app_public.group_rule_revisions r
  join app_public.group_exercises x on x.id=r.group_exercise_id and x.rules_revision=r.revision where x.id='${COLD_EXERCISE}';"
COLD_SESSION="cold-fresh-${RUN_TAG}"; COLD_BLOCK="cold-fresh-block-${RUN_TAG}"; COLD_SET="cold-fresh-set-${RUN_TAG}"
next_cuam
push "${B_TOKEN}" 'cold fresh own best' \
  "$(e_session "${COLD_SESSION}" "$((NOW_MS+120000))" active null null null "${CUAM}")" \
  "$(e_se "${COLD_BLOCK}" "${COLD_SESSION}" "cold-def-B-${RUN_TAG}" 0 Bench "${CUAM}")" \
  "$(e_set "${COLD_SET}" "${COLD_BLOCK}" 0 150 1 '' "${CUAM}")"
run_psql 'select app_public.notification_admit_moments(20);' >/dev/null
next_cuam
push "${B_TOKEN}" 'complete before rebuilt revision publishes' \
  "$(e_session "${COLD_SESSION}" "$((NOW_MS+120000))" completed "$((NOW_MS+130000))" 10 null "${CUAM}")"
drain_eval
admit
assert_sql 'unlinked shared evaluator inputs never expand the summary targets' "select count(*)=1
  and bool_and(group_id='${COLD_GROUP}' and group_exercise_id='${COLD_EXERCISE}')
  from app_public.notification_summary_targets('${B_UID}','${COLD_SESSION}');"
assert_sql 'cold board own best is below first without a record event' "select value=75 and not exists(select 1 from app_public.group_events
  where group_exercise_id='${COLD_EXERCISE}' and member_user_id='${B_UID}' and session_id='${COLD_SESSION}' and kind='record')
  from app_public.group_metric_board_entries where group_exercise_id='${COLD_EXERCISE}' and member_user_id='${B_UID}' and metric='e1rm' and not certified;"
prepare_outcome "${B_UID}" "${COLD_SESSION}"
jq -e --arg g "${COLD_GROUP}" 'map(select(.group_id==$g))==[{group_id:$g,best_count:2,rank_count:2}]' <<<"${COUNTS}" >/dev/null || fail 'cold own best was omitted'
enqueue_outcome "${B_UID}" "${COLD_SESSION}"
# Two installations share one summary; a newer graph after it was built never rebuilds it.
INSTALL_TWO="$(node -e 'process.stdout.write(require("node:crypto").randomUUID())')"
CAPABILITY_TWO="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64"))')"
KEY_TWO="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64"))')"
rpc "${A_TOKEN}" notification_register "$(jq -nc --arg i "${INSTALL_TWO}" --arg c "${CAPABILITY_TWO}" --arg k "${KEY_TWO}" \
  '{p_installation_id:$i,p_capability:$c,p_encryption_key:$k,p_token:"LocalPushToken[second]",p_environment:"local",
    p_project_id:"3c00cd23-0946-4eb6-bbf0-4542879cd314",p_bundle_id:"com.phano.boga3.dev",p_permission:true,p_opted_in:true}')"
expect_ok 'register second local installation'
run_psql 'update app_public.notification_config set sending_enabled=true;' >/dev/null
DUAL="dual-retry-${RUN_TAG}"
next_cuam
push "${B_TOKEN}" 'two-installation completed graph' "$(e_session "${DUAL}" "${NOW_MS}" completed "$((NOW_MS+1000))" 1 null "${CUAM}")"
drain_eval
admit
assert_sql 'empty workout ignores unrelated historical comparison state' "select not exists(select 1
    from app_public.notification_summary_targets('${B_UID}','${DUAL}'))
  and app_public.notification_workout_ready('${B_UID}','${DUAL}');"
prepare_outcome "${B_UID}" "${DUAL}"; enqueue_outcome "${B_UID}" "${DUAL}"
jq -e '.targets==[]' <<<"${TARGETS}" >/dev/null || fail 'empty workout prepared unrelated comparison targets'
OLD_GEN="${GEN}"
DUAL_INTENT="$(run_psql "select id from app_public.notification_intents where recipient_user_id='${A_UID}' and session_id='${DUAL}' and kind='completion';")"
FIRST_DELIVERY="$(run_psql "select id from app_public.notification_deliveries where intent_id=${DUAL_INTENT} and installation_id='${INSTALL_ID}';")"
run_psql "update app_public.notification_deliveries set available_at=now()+interval '1 hour'
  where intent_id=${DUAL_INTENT} and installation_id='${INSTALL_TWO}';" >/dev/null
rpc "${SERVICE_ROLE_KEY}" notification_claim '{"p_limit":20}'; expect_ok 'claim first installation'
DUAL_JOB="$(jq --argjson id "${FIRST_DELIVERY}" '.jobs[]|select(.id==$id)' <<<"${BODY}")"
[[ -n "${DUAL_JOB}" ]] || fail 'first installation not claimed'
rpc "${SERVICE_ROLE_KEY}" notification_begin_send "$(jq '{p_delivery_id:.id,p_claim_id:.claim_id,p_generation:.generation}' <<<"${DUAL_JOB}")"
expect_ok 'first installation provider handoff'; [[ "${BODY}" != null ]] || fail 'ready installation handoff deferred'
rpc "${SERVICE_ROLE_KEY}" notification_send_result "$(jq '{p_delivery_id:.id,p_claim_id:.claim_id,p_outcome:"retry",p_code:"RATE_LIMIT"}' <<<"${DUAL_JOB}")"
expect_ok 'explicit rate-limit rejection'; [[ "${BODY}" == true ]] || fail 'handoff rejection not recorded'
next_cuam
push "${B_TOKEN}" 'newer two-installation graph' "$(e_session "${DUAL}" "${NOW_MS}" completed "$((NOW_MS+1000))" 2 null "${CUAM}")"
drain_eval
admit
rpc "${SERVICE_ROLE_KEY}" notification_workout_prepare '{"p_limit":20}'; expect_ok 'prepare after a newer graph'
check 'a newer graph never rebuilds a built summary' '[.jobs[]|select(.session_id==$s)]|length==0' --arg s "${DUAL}"
assert_sql 'both installations keep the summary as built' "select n.generation=${OLD_GEN} and n.workout_generation=${OLD_GEN}
  and (select count(*)=2 from app_public.notification_deliveries d where d.intent_id=n.id)
  from app_public.notification_intents n where id=${DUAL_INTENT};"
run_psql 'update app_public.notification_config set sending_enabled=false;' >/dev/null
# Missing original moments fail closed; a missed share loses its alert, never repaired.
run_psql 'alter table app_public.notification_workout_moments add constraint notification_test_intake check(false) not valid;
  alter table app_public.group_session_shares add constraint notification_test_share check(false) not valid;' >/dev/null
next_cuam
push "${B_TOKEN}" 'failed intake keeps private sync' "$(e_session "dual-retry-${RUN_TAG}" "${NOW_MS}" completed "$((NOW_MS+1000))" 3 null "${CUAM}")"
next_cuam
push "${B_TOKEN}" 'fault isolated from private sync' "$(e_session "recovery-${RUN_TAG}" "${NOW_MS}" active null null null "${CUAM}")"
LOST_COMPLETION="lost-completion-${RUN_TAG}"
next_cuam
push "${B_TOKEN}" 'failed capture of old first completion' \
  "$(e_session "${LOST_COMPLETION}" "$((NOW_MS-90001000))" completed "$((NOW_MS-90000000))" 1 null "${CUAM}")"
run_psql 'alter table app_public.notification_workout_moments drop constraint notification_test_intake;
  alter table app_public.group_session_shares drop constraint notification_test_share;
  select app_public.notification_admit_moments(20);' >/dev/null
assert_sql 'missing start timing does not manufacture an admitted alert' "select exists(select 1 from app_public.sessions
  where owner_user_id='${B_UID}' and id='recovery-${RUN_TAG}' and status='active') and not exists(select 1 from app_public.notification_intents
  where lifter_user_id='${B_UID}' and session_id='recovery-${RUN_TAG}');"
next_cuam
push "${B_TOKEN}" 'forfeit missed start on later autosave' "$(e_session "recovery-${RUN_TAG}" "${NOW_MS}" active null null null "${CUAM}")"
assert_sql 'missed start stays an immutable forfeited moment' "select event_at is null from app_public.notification_workout_moments
  where member_user_id='${B_UID}' and session_id='recovery-${RUN_TAG}' and kind='start';"
rpc "${SERVICE_ROLE_KEY}" notification_admit_moments '{"p_limit":20}'; [[ "${STATUS}" == 204 && -z "${BODY}" ]] || fail 'forfeited-source admission expected HTTP 204 with no body'
assert_sql 'recent raw fallback never queues a null forfeited start' "select m.event_at is null
  and not exists(select 1 from app_public.notification_moment_queue where member_user_id=m.member_user_id and session_id=m.session_id)
  and not exists(select 1 from app_public.notification_intents where lifter_user_id=m.member_user_id and session_id=m.session_id)
  from app_public.notification_workout_moments m
  where m.member_user_id='${B_UID}' and m.session_id='recovery-${RUN_TAG}' and m.kind='start';"
next_cuam
push "${B_TOKEN}" 'reopen workout whose first completion capture failed' \
  "$(e_session "${LOST_COMPLETION}" "$((NOW_MS-90001000))" active null null null "${CUAM}")"
next_cuam
push "${B_TOKEN}" 'later completion cannot replace missing original timing' \
  "$(e_session "${LOST_COMPLETION}" "$((NOW_MS-90001000))" completed "$((NOW_MS+1000))" 90002 null "${CUAM}")"
run_psql 'select app_public.notification_admit_moments(20);' >/dev/null
assert_sql 'lost first completion never produces a current replay' "select event_at is null
  and not exists(select 1 from app_public.notification_intents where lifter_user_id='${B_UID}' and session_id='${LOST_COMPLETION}')
  from app_public.notification_workout_moments where member_user_id='${B_UID}' and session_id='${LOST_COMPLETION}' and kind='completion';"
MISSED_SHARE="missed-share-${RUN_TAG}"
run_psql 'alter table app_public.group_session_shares add constraint notification_test_share check(false) not valid;' >/dev/null
next_cuam
push "${B_TOKEN}" 'missed share keeps private sync' "$(e_session "${MISSED_SHARE}" "${NOW_MS}" active null null null "${CUAM}")"
run_psql 'alter table app_public.group_session_shares drop constraint notification_test_share;
  select app_public.notification_admit_moments(20);' >/dev/null
# Nothing repairs a failed trigger later: that start alert is lost, and admission keeps nothing to retry.
assert_sql 'missed share loses only its start alert' "select exists(select 1 from app_public.notification_workout_moments
    where member_user_id='${B_UID}' and session_id='${MISSED_SHARE}' and kind='start' and event_at is not null)
  and not exists(select 1 from app_public.notification_intents where lifter_user_id='${B_UID}' and session_id='${MISSED_SHARE}')
  and not exists(select 1 from app_public.notification_moment_queue where member_user_id='${B_UID}' and session_id='${MISSED_SHARE}');"
run_psql 'select app_public.notification_admit_moments(20);' >/dev/null
assert_sql 'a later admission pass never repairs the missed share' "select not exists(select 1 from app_public.group_session_shares
    where member_user_id='${B_UID}' and session_id='${MISSED_SHARE}')
  and not exists(select 1 from app_public.notification_intents where lifter_user_id='${B_UID}' and session_id='${MISSED_SHARE}');"
# The start moment queues its source once; descendant writes queue nothing; a plain worker run admits it.
WORKER_START="worker-start-${RUN_TAG}"
next_cuam
push "${B_TOKEN}" 'start queued for the worker' "$(e_session "${WORKER_START}" "${NOW_MS}" active null null null "${CUAM}")"
next_cuam
push "${B_TOKEN}" 'set during the queued workout' "$(e_se "${WORKER_START}-block" "${WORKER_START}" "def-B-${RUN_TAG}" 0 Bench "${CUAM}")" \
  "$(e_set "${WORKER_START}-set" "${WORKER_START}-block" 0 100 1 '' "${CUAM}")"
assert_sql 'a start moment queues its source once, sets queue nothing' "select count(*)=1 from app_public.notification_moment_queue
  where member_user_id='${B_UID}' and session_id='${WORKER_START}';"
drain_worker
assert_sql 'one worker run admits the queued start and forgets it' "select exists(select 1 from app_public.notification_intents
    where recipient_user_id='${A_UID}' and lifter_user_id='${B_UID}' and session_id='${WORKER_START}' and kind='start')
  and not exists(select 1 from app_public.notification_moment_queue where member_user_id='${B_UID}' and session_id='${WORKER_START}');"
# A device clock more than 5 minutes fast: the start waits in the queue until it is admissible.
AHEAD_START="ahead-start-${RUN_TAG}"
next_cuam
push "${B_TOKEN}" 'start from a fast device clock' "$(e_session "${AHEAD_START}" "$((NOW_MS+1800000))" active null null null "${CUAM}")"
run_psql 'select app_public.notification_admit_moments(20);' >/dev/null
assert_sql 'a future start stays queued until five minutes before it, unsent' "select count(*)=1
    and bool_and(q.available_at=to_timestamp(${NOW_MS}/1000.0)+interval '25 minutes')
    and not exists(select 1 from app_public.notification_intents where lifter_user_id='${B_UID}' and session_id='${AHEAD_START}')
  from app_public.notification_moment_queue q where q.member_user_id='${B_UID}' and q.session_id='${AHEAD_START}';"
# Admission uses the clock after waiting for the group fence, not the transaction-start clock.
run_psql "update app_public.notification_config set sending_enabled=true;
  update app_public.notification_deliveries set state='pending',available_at=now() where id=${FIRST_DELIVERY};" >/dev/null
rpc "${SERVICE_ROLE_KEY}" notification_claim '{"p_limit":20}'; expect_ok 'claim lease-expiry probe'
LEASE_JOB="$(jq --argjson id "${FIRST_DELIVERY}" '.jobs[]|select(.id==$id)' <<<"${BODY}")"
[[ -n "${LEASE_JOB}" ]] || fail 'lease-expiry delivery missing'
RACE_DIR="$(mktemp -d)"
mkfifo "${RACE_DIR}/in" "${RACE_DIR}/out"
docker exec -i "${DB_CONTAINER}" psql -X -U postgres -d postgres -Atq -v ON_ERROR_STOP=1 \
  <"${RACE_DIR}/in" >"${RACE_DIR}/out" &
HOLDER_PID=$!
exec 9>"${RACE_DIR}/in" 10<"${RACE_DIR}/out"
printf 'begin; select id from app_public.groups where id=\047%s\047 for update;\n\\echo held\n' "${G1}" >&9
while IFS= read -r line <&10; do [[ "${line}" != held ]] || break; done
[[ "${line}" == held ]] || fail 'group fence holder did not acknowledge its lock'
(
  trap - EXIT
  rpc "${SERVICE_ROLE_KEY}" notification_begin_send "$(jq '{p_delivery_id:.id,p_claim_id:.claim_id,p_generation:.generation}' <<<"${LEASE_JOB}")"
  printf '%s\n%s\n' "${STATUS}" "${BODY}" >"${RACE_DIR}/result"
) &
HANDOFF_PID=$!
BARRIER_DEADLINE=$((SECONDS+8))
while [[ "$(run_psql "select exists(select 1 from pg_stat_activity where pid<>pg_backend_pid() and state='active'
  and wait_event_type='Lock' and query like '%notification_begin_send%');")" != t ]]; do
  [[ ${SECONDS} -lt ${BARRIER_DEADLINE} ]] || fail 'handoff did not reach held group fence'
done
run_psql "update app_public.notification_deliveries set lease_until=clock_timestamp()+interval '150 milliseconds' where id=${FIRST_DELIVERY};" >/dev/null
while [[ "$(run_psql "select clock_timestamp()>lease_until+interval '100 milliseconds' from app_public.notification_deliveries where id=${FIRST_DELIVERY};")" != t ]]; do
  [[ ${SECONDS} -lt ${BARRIER_DEADLINE} ]] || fail 'claim did not reach expiry boundary'
done
printf 'rollback;\n\\q\n' >&9
exec 9>&- 10<&-
wait "${HOLDER_PID}"; HOLDER_PID=""
wait "${HANDOFF_PID}"; HANDOFF_PID=""
[[ "$(cat "${RACE_DIR}/result")" == $'200\nnull' ]] || fail 'expired claim reached provider after lock wait'
assert_sql 'wait-expired lease never enters sending' "select state<>'sending' from app_public.notification_deliveries where id=${FIRST_DELIVERY};"
rpc "${SERVICE_ROLE_KEY}" notification_claim '{"p_limit":20}'; expect_ok 'reclaim expired probe'
LEASE_JOB="$(jq --argjson id "${FIRST_DELIVERY}" '.jobs[]|select(.id==$id)' <<<"${BODY}")"
[[ -n "${LEASE_JOB}" ]] || fail 'expired probe not reclaimed'
HANDOFF_START="$(run_psql 'select clock_timestamp();')"
rpc "${SERVICE_ROLE_KEY}" notification_begin_send "$(jq '{p_delivery_id:.id,p_claim_id:.claim_id,p_generation:.generation}' <<<"${LEASE_JOB}")"
expect_ok 'fresh probe handoff'; [[ "${BODY}" != null ]] || fail 'fresh probe unexpectedly rejected'
assert_sql 'fresh provider handoff receives a full lease' "select state='sending' and lease_until>='${HANDOFF_START}'::timestamptz+interval '59 seconds'
  from app_public.notification_deliveries where id=${FIRST_DELIVERY};"
run_psql 'update app_public.notification_config set sending_enabled=false;' >/dev/null
# Summaries are pushed: the write that makes a session caught up marks it
# ready, and one worker run sends it. Nothing waits for a due time or reruns.
upload() { # <session> <start offset ms> <weight> [definition]: a completed workout of B uploaded whole
  next_cuam
  push "${B_TOKEN}" "completed upload $1" "$(e_session "$1" "$((NOW_MS+$2))" completed "$((NOW_MS+$2+10000))" 10 null "${CUAM}")" \
    "$(e_se "$1-block" "$1" "${4:-def-B-${RUN_TAG}}" 0 Bench "${CUAM}")" "$(e_set "$1-set" "$1-block" 0 "$3" 1 '' "${CUAM}")"
}
workout_is() { # <session> <ready> <sent>
  assert_sql "$4" "select (ready_at is not null)=$2 and (enqueued_generation>0)=$3
    and exists(select 1 from app_public.notification_intents n where n.recipient_user_id='${A_UID}' and n.lifter_user_id='${B_UID}'
      and n.session_id='$1' and n.kind='completion')=$3
    from app_public.notification_workouts where member_user_id='${B_UID}' and session_id='$1';"
}
one_run() { drain_worker; check 'a worker run schedules nothing' 'has("rerun_in_ms")|not'; }
# Online finish: sets synced as they were logged and evaluated; once the
# finish's own evaluation has drained, its admission finds nothing queued.
ONLINE="online-finish-${RUN_TAG}"
next_cuam
push "${B_TOKEN}" 'online workout' "$(e_session "${ONLINE}" "$((NOW_MS+200000))" active null null null "${CUAM}")" \
  "$(e_se "${ONLINE}-block" "${ONLINE}" "def-B-${RUN_TAG}" 0 Bench "${CUAM}")" "$(e_set "${ONLINE}-set" "${ONLINE}-block" 0 100 1 '' "${CUAM}")"
drain_eval; one_run
next_cuam
push "${B_TOKEN}" 'online finish' "$(e_session "${ONLINE}" "$((NOW_MS+200000))" completed "$((NOW_MS+210000))" 10 null "${CUAM}")"
drain_eval
workout_is "${ONLINE}" false false 'an online finish is not ready before its admission'
one_run
workout_is "${ONLINE}" true true 'an online finish is sent by the run its completion kicked'
pass 'online finish: admission marks the summary ready and the same run sends it'
# Offline upload: admitted while its evaluation is queued; the publication
# that drains the last job holding its sets marks it ready.
OFFLINE_PUSH="offline-push-${RUN_TAG}"
upload "${OFFLINE_PUSH}" 220000 100
one_run
workout_is "${OFFLINE_PUSH}" false false 'an upload held by its queued evaluation is not ready'
drain_eval
workout_is "${OFFLINE_PUSH}" true false 'the publication that drained its last job marked it ready'
one_run
workout_is "${OFFLINE_PUSH}" true true 'one worker run sends the summary the publication released'
pass 'offline upload: the draining publication releases the summary'
# A set reaching the server after readiness is evaluated as usual and never
# revises the summary.
SENT_COUNTS="$(run_psql "select contributions from app_public.notification_workouts where member_user_id='${B_UID}' and session_id='${OFFLINE_PUSH}';")"
next_cuam
push "${B_TOKEN}" 'late set after the summary' "$(e_set "${OFFLINE_PUSH}-late" "${OFFLINE_PUSH}-block" 1 250 1 '' "${CUAM}")"
drain_eval; one_run
assert_sql 'the late set is scored' "select exists(select 1 from app_public.group_metric_board_entries where group_exercise_id='${X1}'
  and member_user_id='${B_UID}' and set_id='${OFFLINE_PUSH}-late' and metric='e1rm' and not certified);"
assert_sql 'the late set never revises the summary' "select w.contributions='${SENT_COUNTS}'::jsonb and w.enqueued_generation=w.generation
  and (select count(*)=1 from app_public.notification_intents n where n.recipient_user_id='${A_UID}' and n.session_id=w.session_id)
  from app_public.notification_workouts w where w.member_user_id='${B_UID}' and w.session_id='${OFFLINE_PUSH}';"
pass 'a set after readiness never revises the summary'
# A teammate still logging the same group exercise never delays it: their
# session job and a comparison job naming only them hold nothing of B's.
TEAMMATE="teammate-${RUN_TAG}"
upload "${TEAMMATE}" 230000 100
drain_eval
next_cuam
push "${C_TOKEN}" 'teammate still logging' "$(e_session "teammate-live-${RUN_TAG}" "$((NOW_MS+230000))" active null null null "${CUAM}")" \
  "$(e_se "teammate-live-block-${RUN_TAG}" "teammate-live-${RUN_TAG}" "def-C-${RUN_TAG}" 0 Bench "${CUAM}")" \
  "$(e_set "teammate-live-set-${RUN_TAG}" "teammate-live-block-${RUN_TAG}" 0 120 1 '' "${CUAM}")"
run_psql "select app_public.group_metric_eval_enqueue('${G1}','${X1}','set','${C_UID}',array['teammate-live-set-${RUN_TAG}']);" >/dev/null
assert_sql 'the teammate jobs are queued' "select exists(select 1 from app_public.group_eval_queue where member_user_id='${C_UID}')
  and exists(select 1 from app_public.group_metric_eval_queue q join app_public.group_metric_eval_delta d on d.job_id=q.id
    where q.group_exercise_id='${X1}' and d.member_user_id='${C_UID}')
  and not exists(select 1 from app_public.group_metric_eval_delta d join app_public.group_metric_eval_queue q on q.id=d.job_id
    where q.group_exercise_id='${X1}' and d.member_user_id='${B_UID}');"
one_run
workout_is "${TEAMMATE}" true true 'a teammate still logging the same exercise does not delay the summary'
drain_eval
pass 'a teammate job never delays a summary'
# A parked job counts as drained: the summary goes out with what is scored.
PARKED="parked-${RUN_TAG}"
upload "${PARKED}" 240000 100
one_run
workout_is "${PARKED}" false false 'an upload held by its queued evaluation is not ready'
run_psql "update app_public.group_eval_queue set attempts=app_public.group_eval_max_attempts()-1
    where kind='session' and member_user_id='${B_UID}' and session_id='${PARKED}';
  select app_public.group_eval_fail(id,'XX000') from app_public.group_eval_queue
    where kind='session' and member_user_id='${B_UID}' and session_id='${PARKED}';" >/dev/null
assert_sql 'the job parked' "select available_at='infinity' from app_public.group_eval_queue
  where kind='session' and member_user_id='${B_UID}' and session_id='${PARKED}';"
workout_is "${PARKED}" true false 'the park released the summary'
one_run
workout_is "${PARKED}" true true 'the released summary is sent'
assert_sql 'it carries what is scored: the unscored set counts nothing' "select coalesce(bool_and((c->>'best_count')::int=0),true)
  from app_public.notification_workouts w cross join jsonb_array_elements(w.contributions) c
  where w.member_user_id='${B_UID}' and w.session_id='${PARKED}';"
run_psql "delete from app_public.group_eval_queue where member_user_id='${B_UID}' and session_id='${PARKED}';" >/dev/null
pass 'a parked job releases the summary with what is scored'
# Its own evaluation as the last holder: a shared workout whose blocks link no
# comparison is held only by its session job, whose completion marks it.
UNLINKED_DEF="unlinked-def-B-${RUN_TAG}"
next_cuam
push "${B_TOKEN}" 'an exercise linked to no comparison' "$(e_def "${UNLINKED_DEF}" Curl "${CUAM}")"
UNLINKED="unlinked-${RUN_TAG}"
upload "${UNLINKED}" 245000 20 "${UNLINKED_DEF}"
one_run
workout_is "${UNLINKED}" false false 'a workout held by its own queued evaluation is not ready'
drain_eval
workout_is "${UNLINKED}" true false 'its completed evaluation marked it ready'
one_run
workout_is "${UNLINKED}" true true 'one worker run sends it'
# The race: the completion's admission is still open (it holds the source
# lock and saw the queued evaluation) while that evaluation completes. The
# evaluation's mark waits for the admission and sees what it committed.
RACE="race-${RUN_TAG}"
upload "${RACE}" 247000 20 "${UNLINKED_DEF}"
run_psql_once "begin;
  select app_public.notification_admit_moments(20);
  select pg_sleep(5);
  commit;" >/dev/null &
ADMISSION=$!
for _ in $(seq 100); do
  [[ "$(run_psql "select exists(select 1 from pg_stat_activity where query like 'select pg_sleep(5)%' and state='active');")" == t ]] && break
  sleep 0.1
done
assert_sql 'the open admission tracked nothing visible yet' "select not exists(select 1 from app_public.notification_workouts
  where member_user_id='${B_UID}' and session_id='${RACE}');"
drain_eval
wait "${ADMISSION}"
workout_is "${RACE}" true false 'an evaluation completing during an open admission still marked it'
one_run
workout_is "${RACE}" true true 'and a run sends it'
pass 'a completed evaluation releases a summary it alone held, even while its admission is open'
# The hourly sweep is the backstop: a caught-up workout a lost kick left
# unmarked is marked by the sweep, and the run it starts sends it.
MISSED="missed-kick-${RUN_TAG}"
upload "${MISSED}" 250000 100
one_run
run_psql "delete from app_public.group_eval_queue where member_user_id='${B_UID}' and session_id='${MISSED}';" >/dev/null
workout_is "${MISSED}" false false 'a drain whose mark was lost leaves it unmarked'
run_psql 'select app_public.notification_sweep();' >/dev/null
workout_is "${MISSED}" true false 'the sweep marks the caught-up workout'
one_run
workout_is "${MISSED}" true true 'and a run sends it'
pass 'the sweep marks a caught-up workout that missed its kick'
# A publication builds its source graph once and writes no notification row.
# A source moved after that graph was built still publishes, and the job it
# requeued evaluates the move next.
PUBLISH_SAMPLES="$(docker exec -i "${DB_CONTAINER}" psql -X -U postgres -d postgres -Atq -v ON_ERROR_STOP=1 -f - \
  <"${SUPABASE_DIR}/tests/group-metric-publish-benchmark.sql" | grep '^\[')" || fail 'publish benchmark fixture failed'
jq -e 'length==5 and all(.[];.graph_calls==1 and .notification_writes==0 and .completed==true and .rejected==null)
  and .[3].step=="source_moved" and .[3].requeued==true and all(.[0:3][],.[4];.requeued==false)
  and .[4].step=="disclosure"' <<<"${PUBLISH_SAMPLES}" >/dev/null ||
  fail "publish graph reuse or notification-free publication regressed: ${PUBLISH_SAMPLES}"
# With nobody training, a sweep writes nothing and calls no worker, and worker
# preparation reads the same few pages however many workouts, sessions and
# accepted pushes exist. With 32 workouts held unready, the sweep's readiness
# backstop marks none and reads the same pages however much history exists.
IDLE_SAMPLES="$(docker exec -i "${DB_CONTAINER}" psql -X -U postgres -d postgres -Atq -v ON_ERROR_STOP=1 -f - \
  <"${SUPABASE_DIR}/tests/notification-idle-benchmark.sql" | grep '^\[')" || fail 'idle benchmark fixture failed'
jq -e 'length==11 and all(.[0:8][];.rows_written==0 and .ready_calls==0 and .graph_calls==0 and .worker_posts==0 and .temp_pages==0)
  and all(.[]|select(.step=="prepare");.pages<=20) and all(.[]|select(.step=="sweep" or .step=="receipts_sweep");.pages<=1000)
  and .[4].sessions>2*.[2].sessions and .[4].pages<=.[2].pages*1.25
  and ([.[]|select(.step=="receipts_sweep")]|length==2 and .[1].pages<=.[0].pages+5) and .[8].worker_posts==1
  and all(.[9:][];.step=="backstop_sweep" and .recent==32 and .rows_written==.worker_posts and .temp_pages==0 and .pages<=1000)
  and .[10].sessions>1.5*.[9].sessions and .[10].pages<=.[9].pages+5' <<<"${IDLE_SAMPLES}" >/dev/null ||
  fail "idle notification background regressed: ${IDLE_SAMPLES}"
printf '[notification-workout-events] idle benchmark (server-wide WAL is diagnostic): %s\n' "${IDLE_SAMPLES}"
rpc "${SERVICE_ROLE_KEY}" notification_projection "{\"p_intent_id\":${INTENT}}"; expect_ok 'public preview at the end of the suite'
check 'public preview omits private source baselines and controls' '[..|objects|(has("baseline_scores") or has("baselineScores") or has("admission_scores") or has("admissionScores") or has("source_controls") or has("sourceControls"))]|any|not'
assert_sql 'forfeited start remains absent after later admission and worker preparation' "select not exists(select 1 from app_public.notification_intents
  where lifter_user_id='${B_UID}' and session_id='recovery-${RUN_TAG}');"
assert_sql 'diagnostic is sanitized' "select exists(select 1 from public.app_logs where event='notification.intake_failed'
  and user_id='${B_UID}' and context? 'sqlstate' and not context? 'error');"
COMPLETED=1
pass 'start admission, pushed summaries, notification-free publication, overlap, ownership, expiry, sink and admission contracts'
