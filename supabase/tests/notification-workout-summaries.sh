#!/usr/bin/env bash
# Completion summaries built at send time from the current boards: bests
# against the stored previous best, place changes, ties, overlapping groups,
# Incognito, disclosure and Seconds, and the quiet period and evaluation waits.
set -eEuo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SUPABASE_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
source "${SUPABASE_DIR}/scripts/_common.sh"
LANE_LABEL=notification-workout-summaries
FIXTURE_EMAIL_PREFIX=notification-summaries
source "${SUPABASE_DIR}/tests/lib/groups-fixtures.sh"
load_supabase_status_env
DB_CONTAINER="$(resolve_db_container)"
RUN_TAG="$(date +%s)-$$-${RANDOM}"
PASSWORD="SummaryContract!${RUN_TAG}"
UUID_RE='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
RUN_USER_IDS=()
GROUP_IDS=()
psql_session_start
EPOCH_AT="$(run_psql 'select started_at from app_public.notification_workout_epoch;')"
KICK_URL="$(run_psql "select coalesce(app_public.group_eval_config('group_eval_url'),'');")"
SWEEP_ACTIVE="$(run_psql "select active::text from cron.job where jobname='group-eval-sweep';")"
EVAL_SECRET="$(run_psql "select app_public.group_eval_config('group_eval_secret');")"
cleanup() {
  run_psql_once "update app_public.notification_workout_epoch set started_at='${EPOCH_AT}';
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
drain_eval() { eval_drain; expect_ok 'comparison evaluator'; }
drain_worker() {
  http_call -X POST -H "apikey: ${SERVICE_ROLE_KEY}" -H 'Content-Type: application/json' --data '{}' "${API_URL}/functions/v1/notification-worker"
  expect_ok 'local notification worker'
}
# settle_quiet <session>: move the lifter's last write of the session three
# minutes back, past the quiet period, and admit queued moments as the worker
# does first. Triggers would re-stamp the write, so they are off for it.
settle_quiet() {
  run_psql "select app_public.notification_admit_moments(20);" >/dev/null
  run_psql "begin; set local session_replication_role=replica;
    update app_public.sessions set server_received_at=now()-interval '3 minutes' where owner_user_id='${L_UID}' and id='$1';
    update app_public.session_exercises set server_received_at=now()-interval '3 minutes' where owner_user_id='${L_UID}' and session_id='$1';
    update app_public.exercise_sets es set server_received_at=now()-interval '3 minutes' from app_public.session_exercises se
      where se.owner_user_id='${L_UID}' and se.session_id='$1' and es.owner_user_id=se.owner_user_id and es.session_exercise_id=se.id;
    commit;" >/dev/null
}
# workout <session> <start-offset-ms> <block-def> <set-weights...>: one completed
# workout of the lifter, pushed whole (no start alert), one rep per set.
workout() {
  local session="$1" start=$((NOW_MS+$2)) def="$3"; shift 3
  local -a entities=() ; local order=0
  next_cuam
  entities+=("$(e_session "${session}" "${start}" completed "$((start+60000))" 60 null "${CUAM}")")
  entities+=("$(e_se "${session}-block" "${session}" "${def}" 0 Bench "${CUAM}")")
  for weight in "$@"; do
    entities+=("$(e_set "${session}-set-${order}" "${session}-block" "${order}" "${weight}" 1 '' "${CUAM}")"); order=$((order+1))
  done
  push "${L_TOKEN}" "workout ${session}" "${entities[@]}"
}
# summarize <session>: evaluate, let the quiet period pass, run the real worker.
summarize() { drain_eval; settle_quiet "$1"; drain_worker; }
# expect_counts <session> <G1 best> <G1 rank> <G2 best> <G2 rank>: the summary as built.
expect_counts() {
  local actual
  actual="$(run_psql "select coalesce(jsonb_agg(jsonb_build_array(c->>'group_id',(c->>'best_count')::int,(c->>'rank_count')::int)
      order by case c->>'group_id' when '${G1}' then 1 else 2 end),'[]'::jsonb)
    from app_public.notification_workouts w cross join jsonb_array_elements(w.contributions) c
    where w.member_user_id='${L_UID}' and w.session_id='$1' and w.enqueued_generation>0;")"
  [[ "${actual}" == "[[\"${G1}\", $2, $3], [\"${G2}\", $4, $5]]" ]] ||
    fail "$1 summary counts: expected G1 $2/$3 and G2 $4/$5, got ${actual}"
}
entry() {
  run_psql "select jsonb_build_object('value',value,'previous',previous_value,'session',session_id)
    from app_public.group_metric_board_entries where group_exercise_id='$1' and member_user_id='${L_UID}' and metric='e1rm' and not certified;"
}

run_psql "select app_public.group_eval_set_url('');
  select cron.alter_job(jobid,active:=false) from cron.job where jobname='group-eval-sweep';
  update app_public.notification_workout_epoch set started_at=now()-interval '2 hours';" >/dev/null
provision R recipient
provision L lifter
provision P leader
provision Q chaser
for label in R L P Q; do uid_var="${label}_UID"; set_username "${!uid_var}" "Member${label}"; done
NOW_MS="$(node -e 'process.stdout.write(String(Date.now()))')"
CUAM="${NOW_MS}"
G1=""; G2=""; X1=""; X2=""
for number in 1 2; do
  rpc "${R_TOKEN}" group_create "{\"p_name\":\"Summary group ${number}\",\"p_description\":\"\"}"; expect_ok 'create group'
  gid="$(jq -r '.group_id' <<<"${BODY}")"; GROUP_IDS+=("${gid}")
  run_psql "insert into app_public.group_memberships(group_id,user_id,role,joined_at) values
    ('${gid}','${L_UID}','member',now()-interval '3 days'),('${gid}','${P_UID}','member',now()-interval '3 days'),
    ('${gid}','${Q_UID}','member',now()-interval '3 days');" >/dev/null
  rpc "${R_TOKEN}" group_competition_exercise_create "$(jq -nc --arg g "${gid}" \
    '{p_group_id:$g,p_name:"Bench",p_load_input_mode:"total_load",p_bodyweight_contribution:0,p_default_metric:"e1rm"}')"
  expect_ok 'create comparison'; exercise="$(jq -r '.exercise.group_exercise_id' <<<"${BODY}")"
  if [[ ${number} == 1 ]]; then G1="${gid}"; X1="${exercise}"; else G2="${gid}"; X2="${exercise}"; fi
done
DEF="def-L-${RUN_TAG}"
for label in L P Q; do
  token_var="${label}_TOKEN"
  def="def-${label}-${RUN_TAG}"; session="baseline-${label}-${RUN_TAG}"
  case "${label}" in L) weight=100;; P) weight=120;; Q) weight=110;; esac
  next_cuam
  push "${!token_var}" 'baseline in both groups' "$(e_def "${def}" Bench "${CUAM}")" \
    "$(e_link "${def}" "${G1}" "${X1}" "${CUAM}")" "$(e_link "${def}" "${G2}" "${X2}" "${CUAM}")" \
    "$(e_session "${session}" "$((NOW_MS-18000000))" completed "$((NOW_MS-14400000))" 3600 null "${CUAM}")" \
    "$(e_se "${session}-block" "${session}" "${def}" 0 Bench "${CUAM}")" "$(e_set "${session}-set" "${session}-block" 0 "${weight}" 1 '' "${CUAM}")"
done
drain_eval
run_psql "insert into app_public.notification_config(environment,project_id,bundle_id,sending_enabled,provider)
  values('local','3c00cd23-0946-4eb6-bbf0-4542879cd314','com.phano.boga3.dev',true,'local');" >/dev/null
rpc "${R_TOKEN}" notification_register "$(jq -nc --arg i "$(node -e 'process.stdout.write(require("node:crypto").randomUUID())')" \
  --arg c "$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64"))')" \
  --arg k "$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64"))')" \
  '{p_installation_id:$i,p_capability:$c,p_encryption_key:$k,p_token:"LocalPushToken[ok]",p_environment:"local",
    p_project_id:"3c00cd23-0946-4eb6-bbf0-4542879cd314",p_bundle_id:"com.phano.boga3.dev",p_permission:true,p_opted_in:true}')"
expect_ok 'register recipient'
assert_sql 'the boards start with leader 120, chaser 110 and lifter 100 in both groups' "select count(*)=6 from app_public.group_metric_board_entries
  where group_exercise_id in('${X1}','${X2}') and metric='e1rm' and not certified and previous_value is null
    and value=case member_user_id when '${P_UID}' then 120 when '${Q_UID}' then 110 when '${L_UID}' then 100 end;"

# Quiet period: no summary until two minutes pass with no writes.
W1="w1-${RUN_TAG}"
workout "${W1}" 1000 "${DEF}" 115
drain_eval
drain_worker
assert_sql 'no summary inside the quiet period' "select not exists(select 1 from app_public.notification_intents
  where lifter_user_id='${L_UID}' and session_id='${W1}' and kind='completion');"
pass 'a completed workout waits out its quiet period'
# A queued session evaluation, then a queued board evaluation, each holds it.
settle_quiet "${W1}"
run_psql "select app_public.group_eval_enqueue_session('${L_UID}','${W1}','set',array['${DEF}']);" >/dev/null
drain_worker
assert_sql 'no summary while the session evaluation is queued' "select enqueued_generation=0 from app_public.notification_workouts
  where member_user_id='${L_UID}' and session_id='${W1}';"
drain_eval
run_psql "select app_public.group_metric_eval_enqueue('${G2}','${X2}','set');" >/dev/null
drain_worker
assert_sql 'no summary while a board evaluation of a target is queued' "select enqueued_generation=0 from app_public.notification_workouts
  where member_user_id='${L_UID}' and session_id='${W1}';"
pass 'a queued evaluation holds the summary'
# The rerun is scheduled only when the worker URL is configured, two minutes
# after the last write, one hop (60 s) at a time, and at most one at once.
run_psql "begin;
  select vault.create_secret('http://127.0.0.1:9/summary-probe','notification_worker_url');
  set local session_replication_role=replica;
  update app_public.sessions set server_received_at=now()-interval '30 seconds' where owner_user_id='${L_UID}' and id='${W1}';
  update app_public.group_metric_eval_queue set available_at=now()+interval '11 minutes',claimed_until=null where group_exercise_id='${X2}';
  do \$\$ declare answer jsonb:=app_public.notification_workout_prepare(20);
    rerun_at timestamptz; begin
    if answer->'rerun_at'<>'null'::jsonb then
      raise exception 'a summary held past ten minutes scheduled a rerun: %',answer; end if;
    update app_public.group_metric_eval_queue set available_at=now()+interval '5 minutes' where group_exercise_id='${X2}';
    rerun_at:=app_public.notification_workout_prepare(20)->>'rerun_at';
    if rerun_at is distinct from now()+interval '60 seconds' then
      raise exception 'a held summary did not wait one hop: %',rerun_at; end if;
    answer:=app_public.notification_workout_prepare(20);
    if answer->'rerun_at'<>'null'::jsonb then
      raise exception 'a second kick scheduled a second rerun: %',answer; end if;
    delete from app_public.group_metric_eval_queue where group_exercise_id='${X2}';
    update app_public.sessions set server_received_at=now()-interval '115 seconds' where owner_user_id='${L_UID}' and id='${W1}';
    rerun_at:=app_public.notification_workout_prepare(20)->>'rerun_at';
    if rerun_at is distinct from now()+interval '6 seconds' then
      raise exception 'a sooner summary did not move the rerun to two minutes after the last write: %',rerun_at; end if;
    update app_public.notification_rerun set wake_at=now()-interval '1 second';
    update app_public.sessions set server_received_at=now()-interval '30 seconds' where owner_user_id='${L_UID}' and id='${W1}';
    rerun_at:=app_public.notification_workout_prepare(20)->>'rerun_at';
    if rerun_at is distinct from now()+interval '60 seconds' then
      raise exception 'the rerun that woke did not claim the next: %',rerun_at; end if;
  end \$\$;
  rollback;" >/dev/null
assert_sql 'without a worker URL no rerun is scheduled' "select app_public.notification_workout_prepare(20)->'rerun_at'='null'::jsonb;"
# An agent's release of a finished workout kicks the worker, and a summary due
# soon with no rerun waiting is work until a run claims one.
run_psql "begin;
  select vault.create_secret('http://127.0.0.1:9/summary-probe','notification_worker_url');
  select vault.create_secret('summary-probe-key','notification_worker_key');
  set local session_replication_role=replica;
  update app_public.sessions set server_received_at=now()-interval '30 seconds',logging_client_id='summary-probe-agent'
    where owner_user_id='${L_UID}' and id='${W1}';
  delete from app_public.group_metric_eval_queue where group_exercise_id='${X2}';
  set local session_replication_role=origin;
  -- The release as the control action writes it: the owner's request, control writes allowed.
  select set_config('request.jwt.claims',jsonb_build_object('sub','${L_UID}','role','authenticated')::text,true),
    set_config('boga.workout_control_write','on',true);
  do \$\$ declare kicks bigint; begin
    if app_public.notification_work_pending() then raise exception 'a workout under agent control woke the worker'; end if;
    select count(*) into kicks from net.http_request_queue;
    update app_public.sessions set logging_client_id=null where owner_user_id='${L_UID}' and id='${W1}';
    if (select count(*) from net.http_request_queue)<>kicks+1 then
      raise exception 'releasing a finished workout did not kick the worker'; end if;
    if not app_public.notification_work_pending() then raise exception 'a summary due soon with no rerun waiting is not work'; end if;
    if app_public.notification_workout_prepare(20)->'rerun_at'='null'::jsonb then raise exception 'the kicked run claimed no rerun'; end if;
    if app_public.notification_work_pending() then raise exception 'a claimed rerun still wakes the worker'; end if;
  end \$\$;
  rollback;" >/dev/null
pass 'the worker reruns when the quiet period ends'
# A completed comparison publication wakes the worker while a shared summary
# in its group is unsent, so a summary that publication held leaves without
# waiting for the sweep. Each case publishes G2's board in its own rolled-back
# transaction and counts the requests to the worker URL. A case expecting none
# first proves the worker has work, so the publisher's own check decides it.
publish_kicks() {
  run_psql "begin;
    select vault.create_secret('http://127.0.0.1:9/publish-probe','notification_worker_url');
    select vault.create_secret('publish-probe-key','notification_worker_key');
    delete from app_public.notification_rerun;
    $2
    do \$\$ declare job app_public.group_metric_eval_queue; graph jsonb; evaluation jsonb; result jsonb; kicks bigint; begin
      perform app_public.group_metric_eval_enqueue('${G2}','${X2}','set');
      update app_public.group_metric_eval_queue set claim_id=gen_random_uuid(),claimed_until=now()+interval '5 minutes'
        where group_exercise_id='${X2}' returning * into strict job;
      graph:=app_public.group_metric_eval_source_graph(job.group_id,job.group_exercise_id);
      select jsonb_build_object('contract_version',graph->'contract_version','source_token',graph->'source_token',
          'rules_revision',graph->'rules'->>'rules_revision','group_id',graph->>'group_id','group_exercise_id',graph->>'group_exercise_id',
          'scores',coalesce(jsonb_agg(jsonb_build_object('member_user_id',r->>'member_user_id','set_id',r->>'set_id',
            'session_id',r->>'session_id','session_exercise_id',r->>'session_exercise_id','exercise_definition_id',r->>'exercise_definition_id',
            'metric',m,'unit',app_public.group_competition_unit(m,(graph->'rules'->>'bodyweight_calculations_enabled')::boolean
              and (graph->'rules'->>'bodyweight_contribution')::double precision>0),
            'working',true,'value',100,'fingerprint',r->'fingerprints'->>m)),'[]'::jsonb))
        into evaluation from jsonb_array_elements(graph->'sets') r cross join unnest(array['volume','e1rm']) m where (r->>'live')::boolean;
      if $3=0 and not app_public.notification_work_pending() then raise exception 'no worker work to tell the probe apart'; end if;
      select count(*) into kicks from net.http_request_queue where url='http://127.0.0.1:9/publish-probe';
      result:=app_public.group_metric_eval_publish(job.id,job.generation,job.claim_id,evaluation);
      if not coalesce((result->>'completed')::boolean,false) then raise exception 'probe publication did not complete: %',result; end if;
      if (select count(*) from net.http_request_queue where url='http://127.0.0.1:9/publish-probe')-kicks<>$3 then
        raise exception '$1'; end if;
    end \$\$;
  rollback;" >/dev/null
}
publish_kicks 'a publication holding an unsent shared summary did not wake the worker' '' 1
publish_kicks 'a publication woke the worker for an enqueued summary' \
  "update app_public.notification_workouts set enqueued_generation=generation where member_user_id='${L_UID}' and session_id='${W1}';
    insert into app_public.notification_moment_queue(member_user_id,session_id) values('${L_UID}','publish-probe-moment');" 0
publish_kicks 'a publication woke the worker for a summary shared only to another group' \
  "delete from app_public.group_session_shares where group_id='${G2}' and member_user_id='${L_UID}' and session_id='${W1}';" 0
pass 'a completed publication wakes the worker only for an unsent summary shared to its group'

# Best and place up/down in two groups: 115 beats 100 and passes the chaser.
drain_eval
drain_worker
[[ "$(entry "${X1}")" == "{\"value\": 115, \"session\": \"${W1}\", \"previous\": 100}" ]] || fail "W1 entry: $(entry "${X1}")"
expect_counts "${W1}" 2 4 2 4
W1_INTENT="$(run_psql "select id from app_public.notification_intents where recipient_user_id='${R_UID}' and session_id='${W1}' and kind='completion';")"
rpc "${SERVICE_ROLE_KEY}" notification_projection "{\"p_intent_id\":${W1_INTENT}}"; expect_ok 'project W1 summary'
check 'one summary across both groups' '.kind=="completion" and .bestCount==4 and .rankCount==8 and (.identity|contains("2 groups"))'
assert_sql 'the summary reached the local sink once' "select count(*)=1 and bool_and(d.state='ticket') from app_public.notification_deliveries d
  where d.intent_id=${W1_INTENT};"
pass 'a best moves the lifter up and the member passed down, in each group'

# Tie: 120 is a best and shares first place; only the lifter moves. Equal to
# the lifter's own best is no best, and the earlier set keeps the entry. Both
# are ready at once: a batch that leaves one behind reruns the worker at once.
W2="w2-${RUN_TAG}"; W3="w3-${RUN_TAG}"
workout "${W2}" 2000 "${DEF}" 120
workout "${W3}" 3000 "${DEF}" 120
drain_eval; settle_quiet "${W2}"; settle_quiet "${W3}"
run_psql "begin;
  select vault.create_secret('http://127.0.0.1:9/summary-probe','notification_worker_url');
  do \$\$ declare answer jsonb:=app_public.notification_workout_prepare(1); begin
    if jsonb_array_length(answer->'jobs')<>1 or (answer->>'rerun_at')::timestamptz is distinct from now()+interval '1 second' then
      raise exception 'a full batch did not rerun the worker at once: %',answer; end if;
  end \$\$;
  rollback;" >/dev/null
drain_worker
expect_counts "${W2}" 2 2 2 2
expect_counts "${W3}" 0 0 0 0
pass 'a tie shares a place; equalling an own best is no best; a full batch reruns at once'

# Previous best kept across a second improvement in the same workout.
W4="w4-${RUN_TAG}"
workout "${W4}" 4000 "${DEF}" 125
drain_eval
next_cuam
push "${L_TOKEN}" 'second improvement in the same workout' "$(e_set "${W4}-set-1" "${W4}-block" 1 130 1 '' "${CUAM}")"
drain_eval
[[ "$(entry "${X1}")" == "{\"value\": 130, \"session\": \"${W4}\", \"previous\": 120}" ]] || fail "W4 entry: $(entry "${X1}")"
settle_quiet "${W4}"; drain_worker
# The 120 tie with the leader becomes a lead: only the leader moves.
expect_counts "${W4}" 2 2 2 2
pass 'the previous best survives a second improvement'

# Incognito: a private block earns no group credit and leaves the boards unchanged.
W5="w5-${RUN_TAG}"
next_cuam
push "${L_TOKEN}" 'Incognito workout' "$(e_session "${W5}" "$((NOW_MS+5000))" completed "$((NOW_MS+65000))" 60 null "${CUAM}")" \
  "$(e_se "${W5}-block" "${W5}" "${DEF}" 0 Bench "${CUAM}" | jq -c '.fields.exclude_from_groups=true')" \
  "$(e_set "${W5}-set-0" "${W5}-block" 0 200 1 '' "${CUAM}")"
summarize "${W5}"
assert_sql 'Incognito workout has no comparison in its summary' "select contributions='[]'::jsonb and enqueued_generation>0
  from app_public.notification_workouts where member_user_id='${L_UID}' and session_id='${W5}';"
[[ "$(entry "${X1}")" == "{\"value\": 130, \"session\": \"${W4}\", \"previous\": 120}" ]] || fail "Incognito changed the board: $(entry "${X1}")"
pass 'Incognito earns no best or place'

# Disclosure: a board that hides the lifter's row counts nothing in that group.
rpc "${R_TOKEN}" group_update "$(jq -nc --arg g "${G1}" '{p_group_id:$g,p_name:"Summary group 1",p_description:null,p_bodyweight_calculations_enabled:true}')"
expect_ok 'enable bodyweight calculations'
rpc "${R_TOKEN}" group_competition_exercise_create "$(jq -nc --arg g "${G1}" \
  '{p_group_id:$g,p_name:"Bodyweight bench",p_load_input_mode:"total_load",p_bodyweight_contribution:1,p_default_metric:"e1rm"}')"
expect_ok 'create normalized comparison'; XN="$(jq -r '.exercise.group_exercise_id' <<<"${BODY}")"
next_cuam
push "${L_TOKEN}" 'link to a normalized comparison' "$(e_link "${DEF}" "${G1}" "${XN}" "${CUAM}" null "normalized-link-${RUN_TAG}")"
drain_eval
assert_sql 'the lifter row is hidden on the ordinary board' "select app_public.group_competition_redacts_exercise(array['${G1}'::uuid],'${L_UID}','${DEF}')
  and not exists(select 1 from app_public.group_competition_board_rows('${G1}','${X1}',(select rules_revision from app_public.group_exercises where id='${X1}'),'e1rm',false)
    where member_user_id='${L_UID}');"
W6="w6-${RUN_TAG}"
workout "${W6}" 6000 "${DEF}" 140
summarize "${W6}"
assert_sql 'the normalized board holds no lifter entry without bodyweight' "select not exists(select 1 from app_public.group_metric_board_entries
  where group_exercise_id='${XN}' and member_user_id='${L_UID}');"
expect_counts "${W6}" 0 0 2 0
pass 'a hidden row counts nothing in its group'

# Freshness unchanged: a completion more than a day old is never summarized.
W7="w7-${RUN_TAG}"
next_cuam
push "${L_TOKEN}" 'day-old completion' "$(e_session "${W7}" "$((NOW_MS-93600000))" completed "$((NOW_MS-90000000))" 60 null "${CUAM}")" \
  "$(e_se "${W7}-block" "${W7}" "${DEF}" 0 Bench "${CUAM}")" "$(e_set "${W7}-set-0" "${W7}-block" 0 150 1 '' "${CUAM}")"
summarize "${W7}"
assert_sql 'a day-old completion has no summary' "select not exists(select 1 from app_public.notification_intents
  where lifter_user_id='${L_UID}' and session_id='${W7}');"
pass 'freshness is unchanged'

# Seconds: a Hold board counts duration bests and places and never shows a
# logged weight. The lifter holds 30 s past their 28 s and the chaser's 29 s.
rpc "${R_TOKEN}" group_create '{"p_name":"Hold summary","p_description":""}'; expect_ok 'create Hold group'
G3="$(jq -r '.group_id' <<<"${BODY}")"; GROUP_IDS+=("${G3}")
run_psql "insert into app_public.group_memberships(group_id,user_id,role,joined_at) values
    ('${G3}','${L_UID}','member',now()-interval '3 days'),('${G3}','${Q_UID}','member',now()-interval '3 days');
  update app_public.group_memberships set joined_at=now()-interval '3 days' where group_id='${G3}';" >/dev/null
rpc "${R_TOKEN}" group_update "$(jq -nc --arg g "${G3}" '{p_group_id:$g,p_name:"Hold summary",p_description:"",p_bodyweight_calculations_enabled:true}')"
expect_ok 'enable Hold disclosure policy'
http_call -X POST -H "apikey: ${ANON_KEY}" -H "Authorization: Bearer ${R_TOKEN}" \
  -H "${GROUP_CONTRACT_HEADER}" -H 'x-boga-group-seconds: 1' -H 'Content-Type: application/json' -H 'Content-Profile: app_public' \
  --data "$(jq -nc --arg g "${G3}" '{p_group_id:$g,p_name:"Plank",p_load_input_mode:"total_load",p_bodyweight_contribution:1,p_default_metric:"seconds"}')" \
  "${API_URL}/rest/v1/rpc/group_competition_exercise_create"
expect_ok 'create Seconds comparison'; X3="$(jq -r '.exercise.group_exercise_id' <<<"${BODY}")"
hold_set() { e_set "$1" "$2" 0 "$3" '' '' "${CUAM}" | jq --argjson d "$4" '.fields.recording_mode="hold" | .fields.duration_sec=$d'; }
for label in L Q; do
  token_var="${label}_TOKEN"; duration=28; weight=''
  [[ "${label}" != Q ]] || { duration=29; weight=24; }
  next_cuam
  push "${!token_var}" 'Hold baseline' \
    "$(e_def "hold-${label}-${RUN_TAG}" Plank "${CUAM}" total_load 1 | jq '.fields.recording_mode="hold"')" \
    "$(e_link "hold-${label}-${RUN_TAG}" "${G3}" "${X3}" "${CUAM}")" \
    "$(e_session "hold-base-${label}-${RUN_TAG}" "$((NOW_MS-18000000))" completed "$((NOW_MS-14400000))" 60 null "${CUAM}")" \
    "$(e_se "hold-base-${label}-block" "hold-base-${label}-${RUN_TAG}" "hold-${label}-${RUN_TAG}" 0 Plank "${CUAM}")" \
    "$(hold_set "hold-base-${label}-set" "hold-base-${label}-block" "${weight}" "${duration}")"
done
drain_eval
WH="wh-${RUN_TAG}"
next_cuam
push "${L_TOKEN}" '30 second Hold' "$(e_session "${WH}" "$((NOW_MS+9000))" completed "$((NOW_MS+69000))" 60 null "${CUAM}")" \
  "$(e_se "${WH}-block" "${WH}" "hold-L-${RUN_TAG}" 0 Plank "${CUAM}")" "$(hold_set "${WH}-set" "${WH}-block" '' 30)"
summarize "${WH}"
assert_sql 'the Hold board keeps durations and hides the logged weight' "select count(*)=2 and bool_and(
    row_json->'performance'->>'duration_sec' is not null and not(row_json->'performance' ? 'weight_value'))
  from app_public.group_competition_board_rows('${G3}','${X3}',(select rules_revision from app_public.group_exercises where id='${X3}'),'seconds',false);"
assert_sql 'the Hold summary counts one best and both places' "select contributions=jsonb_build_array(
    jsonb_build_object('group_id','${G3}','best_count',1,'rank_count',2))
  from app_public.notification_workouts where member_user_id='${L_UID}' and session_id='${WH}' and enqueued_generation>0;"
WH_INTENT="$(run_psql "select id from app_public.notification_intents where recipient_user_id='${R_UID}' and session_id='${WH}' and kind='completion';")"
rpc "${SERVICE_ROLE_KEY}" notification_projection "{\"p_intent_id\":${WH_INTENT}}"; expect_ok 'project the Hold summary'
check 'the Hold summary carries counts, not weight' '.kind=="completion" and .bestCount==1 and .rankCount==2 and (tostring|test("weight")|not)'
pass 'a Seconds summary counts duration achievements without disclosing weight'
COMPLETED=1
pass 'send-time summaries: bests, places, ties, overlap, Incognito, disclosure, Seconds, quiet period and evaluation waits'
