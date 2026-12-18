#!/usr/bin/env bash
# Real uploads and the shared Edge scorer; only the test moves the fixture's window.
run_cow_publication_cases() {
  local g e c invite started baseline_ms weekly_ms next_week owner_def member_def member_id token name args normalized old_header
  local saved deadline secret cursor
  echo '[groups-contract] CoW publication, elected bodyweight units and final history'
  rpc "${OWNER_TOKEN}" group_create "$(jq -nc --arg n "CoW publication ${RUN_TAG}" '{p_name:$n,p_description:null,p_time_zone:"UTC"}')"
  expect_ok 'create CoW publication group'; g="$(jq -r '.group_id' <<<"${BODY}")"
  rpc "${OWNER_TOKEN}" group_invite_get "$(jq -nc --arg g "${g}" '{p_group_id:$g}')"; invite="$(jq -r '.code' <<<"${BODY}")"
  rpc "${MEMBER_TOKEN}" group_join "$(jq -nc --arg c "${invite}" '{p_code:$c}')"; expect_ok 'publication member joins'
  rpc "${OWNER_TOKEN}" group_update "$(jq -nc --arg g "${g}" --arg n "CoW publication ${RUN_TAG}" '{p_group_id:$g,p_name:$n,p_description:null,p_bodyweight_calculations_enabled:true}')"
  expect_ok 'elect group bodyweight scoring'
  rpc "${OWNER_TOKEN}" group_competition_exercise_create "$(b_gx_create "${g}" 'CoW elected comparison' total_load | jq '.p_bodyweight_contribution=1')"
  expect_ok 'create elected comparison'; e="$(jq -r '.exercise.group_exercise_id' <<<"${BODY}")"
  baseline_ms="$(run_psql 'select floor(extract(epoch from clock_timestamp())*1000)::bigint;')"
  owner_def="cow-pub-owner-${RUN_TAG}"; member_def="cow-pub-member-${RUN_TAG}"
  for member_id in "${OWNER_UID}" "${MEMBER_UID}"; do
    normalized=80; [[ "${member_id}" == "${OWNER_UID}" ]] || normalized=100
    run_psql "begin; select set_config('request.jwt.claims',jsonb_build_object('sub','${member_id}','role','authenticated')::text,true);
      insert into app_public.body_weight_measurements(owner_user_id,id,weight_kg,measured_at,created_at,updated_at,client_updated_at_ms)
      values('${member_id}','cow-pub-reading-${RUN_TAG}',${normalized},${baseline_ms}-1,${baseline_ms},${baseline_ms},${baseline_ms}); commit;" >/dev/null
  done
  next_cuam
  push "${OWNER_TOKEN}" 'owner pre-week shared baseline' "$(e_def "${owner_def}" Owner "${CUAM}")" \
    "$(e_session "cow-pub-ob-${RUN_TAG}" "${baseline_ms}" completed "$((baseline_ms+1))" 1 null "${CUAM}")" \
    "$(e_se "cow-pub-oblock-${RUN_TAG}" "cow-pub-ob-${RUN_TAG}" "${owner_def}" 0 Owner "${CUAM}" null)" \
    "$(e_set "cow-pub-obase-${RUN_TAG}" "cow-pub-oblock-${RUN_TAG}" 0 20 1 '' "${CUAM}" null)" \
    "$(e_link "${owner_def}" "${g}" "${e}" "${CUAM}")"
  next_cuam
  push "${MEMBER_TOKEN}" 'member pre-week shared baseline' "$(e_def "${member_def}" Member "${CUAM}")" \
    "$(e_session "cow-pub-mb-${RUN_TAG}" "${baseline_ms}" completed "$((baseline_ms+1))" 1 null "${CUAM}")" \
    "$(e_se "cow-pub-mblock-${RUN_TAG}" "cow-pub-mb-${RUN_TAG}" "${member_def}" 0 Member "${CUAM}" null)" \
    "$(e_set "cow-pub-mbase-${RUN_TAG}" "cow-pub-mblock-${RUN_TAG}" 0 50 1 '' "${CUAM}" null)" \
    "$(e_link "${member_def}" "${g}" "${e}" "${CUAM}")"
  rpc "${OWNER_TOKEN}" group_cow_calendar_get "$(jq -nc --arg g "${g}" '{p_group_id:$g}')"; next_week="$(jq -r '.next_week_start' <<<"${BODY}")"
  c="$(node -e 'process.stdout.write(require("node:crypto").randomUUID())')"
  GROUP_SHARED_PLACES=1 rpc "${OWNER_TOKEN}" group_cow_create "$(jq -nc --arg g "${g}" --arg e "${e}" --arg c "${c}" --arg w "${next_week}" \
    '{p_group_id:$g,p_cow_id:$c,p_group_exercise_id:$e,p_metrics:["e1rm","improvement","volume"],p_calendar_revision:1,p_week_start:$w}')"
  expect_ok 'schedule publication fixture'
  run_psql "update app_public.group_cows set starts_at=clock_timestamp()+interval '100 milliseconds',
    ends_at=clock_timestamp()+interval '7 days',available_at=clock_timestamp(),week_start=app_public.group_cow_week('UTC',clock_timestamp()) where id='${c}';
    do \$edge\$ begin while clock_timestamp()<(select starts_at from app_public.group_cows where id='${c}') loop perform pg_sleep(0.01); end loop; end \$edge\$;" >/dev/null
  secret="$(run_psql "select app_public.group_eval_config('group_eval_secret');")"
  eval_drain "${secret}"; expect_ok 'freeze the pre-week scores on start'
  [[ "$(run_psql "select count(*) from app_public.group_cow_participants
    where cow_id='${c}' and baseline_e1rm is not null;")" == 2 ]] || fail 'both baselines were not frozen'
  weekly_ms="$(run_psql 'select ceil(extract(epoch from clock_timestamp())*1000)::bigint;')"
  next_cuam
  push "${OWNER_TOKEN}" 'two owner weekly contributions' "$(e_session "cow-pub-ow-${RUN_TAG}" "${weekly_ms}" completed "$((weekly_ms+1))" 1 null "${CUAM}")" \
    "$(e_se "cow-pub-owblock-${RUN_TAG}" "cow-pub-ow-${RUN_TAG}" "${owner_def}" 0 Owner "${CUAM}" null)" \
    "$(e_set "cow-pub-o1-${RUN_TAG}" "cow-pub-owblock-${RUN_TAG}" 0 40 1 '' "${CUAM}" null)" \
    "$(e_set "cow-pub-o2-${RUN_TAG}" "cow-pub-owblock-${RUN_TAG}" 1 0 2 '' "${CUAM}" null)" \
    "$(e_set "cow-pub-warmup-${RUN_TAG}" "cow-pub-owblock-${RUN_TAG}" 2 999 1 '' "${CUAM}" null warm_up)"
  next_cuam
  push "${MEMBER_TOKEN}" 'two member weekly contributions' "$(e_session "cow-pub-mw-${RUN_TAG}" "${weekly_ms}" completed "$((weekly_ms+1))" 1 null "${CUAM}")" \
    "$(e_se "cow-pub-mwblock-${RUN_TAG}" "cow-pub-mw-${RUN_TAG}" "${member_def}" 0 Member "${CUAM}" null)" \
    "$(e_set "cow-pub-m1-${RUN_TAG}" "cow-pub-mwblock-${RUN_TAG}" 0 60 1 '' "${CUAM}" null)" \
    "$(e_set "cow-pub-m2-${RUN_TAG}" "cow-pub-mwblock-${RUN_TAG}" 1 0 1 '' "${CUAM}" null)"
  secret="$(run_psql "select app_public.group_eval_config('group_eval_secret');")"
  eval_drain "${secret}"; expect_ok 'real CoW worker drains'
  [[ "$(run_psql "select coalesce(last_error,'ok') from app_public.group_cows where id='${c}';")" == ok ]] || fail 'CoW publication worker failed'
  rpc "${MEMBER_TOKEN}" group_cow_results "$(jq -nc --arg g "${g}" --arg c "${c}" '{p_group_id:$g,p_cow_id:$c,p_metric:"volume"}')"
  expect_ok 'member reads normalized CoW volume'
  check 'group-elected volume sums distinct sets and excludes warmup' '.state=="ready" and .normalized==true and .rankings[0].unit=="percent_bw_reps" and [.rankings[0].entries[].value]==[350,260]'
  check 'owner wins Volume independently' '.rankings[0].entries[0].member.user_id==$u' --arg u "${OWNER_UID}"
  rpc "${OWNER_TOKEN}" group_cow_results "$(jq -nc --arg g "${g}" --arg c "${c}" '{p_group_id:$g,p_cow_id:$c,p_metric:"e1rm"}')"
  check 'bodyweight 1RM uses the normal group units' '.rankings[0].unit=="percent_bw" and [.rankings[0].entries[].value]==[160,150]'
  check 'legacy CoW rows keep their exact shape' 'all(.rankings[0].entries[];has("added_e1rm_percent_bw")|not)'
  GROUP_ADDED_LOAD_DISPLAY=1 rpc "${OWNER_TOKEN}" group_cow_results "$(jq -nc --arg g "${g}" --arg c "${c}" '{p_group_id:$g,p_cow_id:$c,p_metric:"e1rm"}')"
  expect_ok 'added CoW display'
  check 'added CoW display preserves order and stored total values' \
    '[.rankings[0].entries[].value]==[160,150] and [.rankings[0].entries[].added_e1rm_percent_bw]==[60,50]'
  check 'member wins 1RM independently' '.rankings[0].entries[0].member.user_id==$u' --arg u "${MEMBER_UID}"
  rpc "${OWNER_TOKEN}" group_cow_results "$(jq -nc --arg g "${g}" --arg c "${c}" '{p_group_id:$g,p_cow_id:$c,p_metric:"improvement"}')"
  check 'improvement compares normalized baseline and weekly 1RM' '.rankings[0].unit=="percent" and (.rankings[0].entries[0].value-20|fabs)<0.000000001 and .rankings[0].entries[0].member.user_id==$u' --arg u "${OWNER_UID}"
  rpc "${OWNER_TOKEN}" group_cow_summary "$(jq -nc --arg g "${g}" '{p_group_id:$g}')"
  check 'Today serves all independent top-three metrics under one CoW and valid boundary' '.selection=="current" and .result.cow.cow_id==$c and (.result.rankings|length)==3 and .valid_until_us>.observed_at_us' --arg c "${c}"
  for name in group_cow_results group_cow_summary group_cow_previous_summary; do
    args="$(jq -nc --arg g "${g}" --arg c "${c}" '{p_group_id:$g,p_cow_id:$c,p_metric:"volume"}')"
    [[ "${name}" == group_cow_results ]] || args="$(jq -nc --arg g "${g}" '{p_group_id:$g}')"
    old_header="${GROUP_CONTRACT_HEADER}"; GROUP_CONTRACT_HEADER='x-boga-group-contract: 3'
    rpc "${OWNER_TOKEN}" "${name}" "${args}"; expect_error UPDATE_REQUIRED 'old CoW result protocol'; GROUP_CONTRACT_HEADER="${old_header}"
    rpc "${ANON_KEY}" "${name}" "${args}"; expect_error AUTH_REQUIRED 'anonymous CoW results'
    token="$(mint_token "${OWNER_TOKEN}" cow-results)"; rpc "${token}" "${name}" "${args}"; expect_error AGENT_FORBIDDEN 'OAuth CoW results'
    rpc "${OUTSIDER_TOKEN}" "${name}" "${args}"; expect_error NOT_FOUND 'outsider CoW results'; saved="${BODY}"
    rpc "${OUTSIDER_TOKEN}" "${name}" "$(jq --arg g "${MISSING_GROUP}" '.p_group_id=$g' <<<"${args}")"
    [[ "${BODY}" == "${saved}" ]] || fail 'CoW result existence leaked'
  done
  assert_cow_legacy_projection_parity "${c}"
  assert_cow_projection_boundaries "${c}"
  assert_cow_published_overflow "${g}" "${c}" "${secret}"

  # The shared-score path still gives tied members the same place and
  # invalidates a live cursor when a published correction changes its result.
  args="$(jq -nc --arg g "${g}" --arg c "${c}" '{p_group_id:$g,p_cow_id:$c,p_metric:"e1rm",p_limit:1}')"
  GROUP_SHARED_PLACES=1 rpc "${OWNER_TOKEN}" group_cow_results "${args}"
  cursor="$(jq -er '.rankings[0].next_cursor' <<<"${BODY}")"
  next_cuam
  push "${OWNER_TOKEN}" 'same full-precision score on the shared comparison' \
    "$(e_set "cow-pub-o1-${RUN_TAG}" "cow-pub-owblock-${RUN_TAG}" 0 48 1 '' "${CUAM}" null)"
  eval_drain "${secret}"; expect_ok 'publish CoW tie via the comparison'
  GROUP_SHARED_PLACES=1 rpc "${OWNER_TOKEN}" group_cow_results "$(jq --arg c "${cursor}" '.p_before=$c' <<<"${args}")"
  expect_error CONFLICT 'stale live publication cursor'
  GROUP_SHARED_PLACES=1 rpc "${OWNER_TOKEN}" group_cow_results "$(jq '.p_limit=20' <<<"${args}")"
  check 'live tied scores share the first place' '[.rankings[0].entries[]|[.rank,.value]]==[[1,160],[1,160]]'

  # No app read finalizes it: the existing scheduled sweep invokes the worker.
  run_psql "update app_public.group_cows set ends_at=clock_timestamp()+interval '100 milliseconds',
    week_start=app_public.group_cow_week('UTC',clock_timestamp())-7,available_at=clock_timestamp() where id='${c}';
    do \$edge\$ begin while clock_timestamp()<(select ends_at from app_public.group_cows where id='${c}') loop perform pg_sleep(0.01); end loop; end \$edge\$;
    select app_public.group_eval_sweep();" >/dev/null
  deadline=$((SECONDS+25))
  until [[ "$(run_psql "select finalized_at is not null from app_public.group_cows where id='${c}';")" == t ]]; do
    [[ ${SECONDS} -lt ${deadline} ]] || fail "automatic CoW finalization failed: $(run_psql "select coalesce(last_error,'not claimed') from app_public.group_cows where id='${c}';")"
    sleep 0.1
  done
  saved="$(run_psql "select final_rankings::text from app_public.group_cows where id='${c}';")"
  assert_cow_final_shared_places "${g}" "${c}"
  next_cuam
  push "${OWNER_TOKEN}" 'post-cutoff edit cannot rerank final' "$(e_set "cow-pub-o1-${RUN_TAG}" "cow-pub-owblock-${RUN_TAG}" 0 1 1 '' "${CUAM}" null)"
  eval_drain "${secret}"; expect_ok 'worker after cutoff edit'
  [[ "$(run_psql "select final_rankings::text from app_public.group_cows where id='${c}';")" == "${saved}" ]] || fail 'stored final reranked'
  [[ "$(run_psql "begin;
    set local request.headers='{\"x-boga-group-added-load\":\"1\"}';
    update app_public.group_exercises set bodyweight_contribution=0.7 where id='${e}';
    select bool_and((row_json->>'added_e1rm_percent_bw')::numeric=(row_json->>'value')::numeric-100)
    from app_public.group_cows c cross join lateral app_public.group_cow_result_rows(c,'e1rm') r where c.id='${c}';
    rollback;")" == t ]] || fail 'frozen CoW display read the current contribution'
  rpc "${OWNER_TOKEN}" group_cow_summary "$(jq -nc --arg g "${g}" '{p_group_id:$g}')"
  check 'exactly last-week stored final is the fallback' '.selection=="previous_final" and .result.cow.state=="final" and .result.state=="ready"'
  run_cow_previous_summary_cases "${g}" "${c}"
  run_cow_scored_cutoff_cases "${g}" "${c}" "${secret}"
  run_cow_stream_final_cases "${g}" "${c}" "${secret}"
  assert_cow_upload_across_end "${c}" "${secret}"
  assert_cow_upload_waiting_for_account "${c}" "${secret}"
  pass 'CoW elected %BW units, normalized improvement, automatic finalization, frozen results and authorization'
}

# Copy the definition and context, never a live ranking. The worker binds
# the test window and reads the same published set scores as the original.
cow_worker_fixture() {
  local template="$1" id="$2" offset="$3"
  run_psql "begin; set local session_replication_role=replica;
    insert into app_public.group_cows select (jsonb_populate_record(null::app_public.group_cows,to_jsonb(c)||
      jsonb_build_object('id','${id}','week_start',c.week_start-(${offset}),'start_context',null,'start_high_water',null,
        'end_high_water',null,'baseline_frozen_at',null,'context_changed_at',null,'finalized_at',null,
        'final_outcome',null,'final_rankings',null,'published_at',null,'published_generation',null,
        'live_rankings',null,'publication_id',null,'attempts',0,'last_error',null,'available_at',clock_timestamp()+interval '1 day'))).*
      from app_public.group_cows c where id='${template}';
    insert into app_public.group_cow_contexts(cow_id,received_at,source_xid,context)
      select '${id}',starts_at-interval '1 second',0,start_context from app_public.group_cows where id='${template}';
    commit;" >/dev/null
}

cow_run() {
  local id="$1" secret="$2"
  run_psql "update app_public.group_cows set available_at=clock_timestamp() where id='${id}' and finalized_at is null;" >/dev/null
  eval_drain "${secret}"; expect_ok 'advance score-backed CoW'
}

run_cow_scored_cutoff_cases() {
  local group="$1" template="$2" secret="$3" id term
  id="$(node -e 'process.stdout.write(require("node:crypto").randomUUID())')"
  cow_worker_fixture "${template}" "${id}" 44
  cow_run "${id}" "${secret}"
  [[ "$(run_psql "select final_outcome from app_public.group_cows where id='${id}';")" == ready ]] ||
    fail 'delayed score-backed cutoff did not finalize'
  [[ "$(run_psql "select not exists(select 1 from app_public.group_cow_source_refs
      where cow_id='${id}' and set_id='cow-pub-o1-${RUN_TAG}');")" == t ]] ||
    fail 'post-cutoff correction entered delayed final'
  [[ "$(run_psql "select count(*) from app_public.group_cow_participants where cow_id='${id}';")" == 2 ]] ||
    fail 'delayed roster differed from the starting roster'

  term="$(node -e 'process.stdout.write(require("node:crypto").randomUUID())')"
  cow_worker_fixture "${template}" "${term}" 45
  run_psql "insert into app_public.group_cow_contexts(cow_id,received_at,source_xid,context)
    select id,starts_at+interval '1 microsecond',0,'{}'::jsonb from app_public.group_cows where id='${term}';" >/dev/null
  cow_run "${term}" "${secret}"
  [[ "$(run_psql "select final_outcome from app_public.group_cows where id='${term}';")" == unavailable ]] ||
    fail 'in-week context change did not make the final unavailable'
  pass 'delayed close, post-cutoff edit, start roster and context unavailable'
}

assert_cow_upload_across_end() {
  local template="$1" secret="$2" id name set_id upload upload_pid upload_log attempts deadline
  id="$(node -e 'process.stdout.write(require("node:crypto").randomUUID())')"
  cow_worker_fixture "${template}" "${id}" 46
  run_psql "update app_public.group_cows set ends_at=clock_timestamp()+interval '1 hour' where id='${id}';" >/dev/null
  cow_run "${id}" "${secret}"
  set_id="cow-pub-crossing-${RUN_TAG}"
  name="cow-boundary-${RUN_TAG}"
  next_cuam
  upload="$(jq -cn --argjson set "$(e_set "${set_id}" "cow-pub-owblock-${RUN_TAG}" 4 300 1 '' "${CUAM}" null)" '[$set]')"
  upload_log="$(mktemp)"
  run_psql "update app_public.group_cows set ends_at=clock_timestamp()+interval '5 seconds' where id='${id}';" >/dev/null
  run_psql_once "set application_name='${name}'; begin;
    set local request.jwt.claims='{\"sub\":\"${OWNER_UID}\",\"role\":\"authenticated\"}';
    set local request.headers='{\"x-boga-sync-protocol\":\"${BOGA_TEST_SYNC_PROTOCOL:-8}\"}';
    set local role authenticated;
    select app_public.sync_push(\$data\$${upload}\$data\$);
    reset role;
    select pg_sleep(greatest(0,extract(epoch from ends_at-clock_timestamp()))+3)
      from app_public.group_cows where id='${id}';
    commit;" >"${upload_log}" 2>&1 & upload_pid=$!

  for ((attempts=0; attempts<100; attempts++)); do
    [[ "$(run_psql "select exists(select 1 from pg_stat_activity where application_name='${name}' and wait_event='PgSleep');")" == t ]] && break
    sleep 0.05
  done
  if ((attempts==100)); then
    wait "${upload_pid}" || cat "${upload_log}"
    fail 'cutoff fixture upload did not reach its commit delay'
  fi
  run_psql "select pg_sleep(greatest(0,extract(epoch from ends_at-clock_timestamp()))+0.05)
    from app_public.group_cows where id='${id}';" >/dev/null
  [[ "$(run_psql "select app_public.group_cow_advance_one(c,clock_timestamp()) from app_public.group_cows c where c.id='${id}';")" == deferred ]] ||
    fail 'CoW closed while a timely upload was in progress'
  if ! wait "${upload_pid}"; then cat "${upload_log}"; fail 'cutoff fixture upload failed'; fi
  rm -f "${upload_log}"
  # The session/comparison jobs may still be debouncing or claimed by a kick.
  deadline=$((SECONDS+25))
  until [[ "$(run_psql "select finalized_at is not null from app_public.group_cows where id='${id}';")" == t ]]; do
    [[ ${SECONDS} -lt ${deadline} ]] || fail 'timely upload did not reach a finalized CoW after commit'
    cow_run "${id}" "${secret}"
    sleep 0.1
  done
  [[ "$(run_psql "select exists(select 1 from app_public.group_cow_source_refs
    where cow_id='${id}' and set_id='${set_id}' and metric='e1rm');")" == t ]] ||
    fail 'an upload received before end was missing after it committed'
  pass 'CoW waits for in-flight sync and publishes its timely upload'
}

assert_cow_upload_waiting_for_account() {
  local template="$1" secret="$2" id holder writer lock_pid upload_pid set_id upload deadline
  id="$(node -e 'process.stdout.write(require("node:crypto").randomUUID())')"
  cow_worker_fixture "${template}" "${id}" 47
  run_psql "update app_public.group_cows set ends_at=clock_timestamp()+interval '1 hour' where id='${id}';" >/dev/null
  cow_run "${id}" "${secret}"
  holder="cow-account-lock-${RUN_TAG}"
  writer="cow-waiting-upload-${RUN_TAG}"
  set_id="cow-pub-waiting-${RUN_TAG}"
  next_cuam
  upload="$(jq -cn --argjson set "$(e_set "${set_id}" "cow-pub-owblock-${RUN_TAG}" 5 400 1 '' "${CUAM}" null)" '[$set]')"
  run_psql "update app_public.group_cows set ends_at=clock_timestamp()+interval '6 seconds' where id='${id}';" >/dev/null
  run_psql_once "set application_name='${holder}'; begin;
    select pg_advisory_xact_lock(hashtextextended('exercise-merge:${OWNER_UID}',0));
    select pg_sleep(greatest(0,extract(epoch from ends_at-clock_timestamp()))+0.5)
      from app_public.group_cows where id='${id}';
    commit;" >/dev/null & lock_pid=$!
  deadline=$((SECONDS+10))
  until [[ "$(run_psql "select exists(select 1 from pg_stat_activity where application_name='${holder}' and wait_event='PgSleep');")" == t ]]; do
    [[ ${SECONDS} -lt ${deadline} ]] || fail 'account lock fixture did not start'
    sleep 0.05
  done
  run_psql_once "set application_name='${writer}'; begin;
    set local request.jwt.claims='{\"sub\":\"${OWNER_UID}\",\"role\":\"authenticated\"}';
    set local request.headers='{\"x-boga-sync-protocol\":\"${BOGA_TEST_SYNC_PROTOCOL:-8}\"}';
    set local role authenticated;
    select app_public.sync_push(\$data\$${upload}\$data\$);
    commit;" >/dev/null & upload_pid=$!
  deadline=$((SECONDS+5))
  until [[ "$(run_psql "select exists(select 1 from pg_stat_activity a cross join app_public.group_cows c
      where c.id='${id}' and a.application_name='${writer}' and a.wait_event='advisory' and a.xact_start<c.ends_at);")" == t ]]; do
    [[ ${SECONDS} -lt ${deadline} ]] || fail 'upload was not waiting for its account before cutoff'
    sleep 0.05
  done
  wait "${lock_pid}"
  wait "${upload_pid}"
  [[ "$(run_psql "select es.server_received_at>=c.ends_at from app_public.exercise_sets es cross join app_public.group_cows c
    where c.id='${id}' and es.owner_user_id='${OWNER_UID}' and es.id='${set_id}';")" == t ]] ||
    fail 'the queued upload did not receive its server timestamp after cutoff'
  deadline=$((SECONDS+25))
  until [[ "$(run_psql "select finalized_at is not null from app_public.group_cows where id='${id}';")" == t ]]; do
    [[ ${SECONDS} -lt ${deadline} ]] || fail 'CoW did not finalize after the late receipt'
    cow_run "${id}" "${secret}"
    sleep 0.1
  done
  [[ "$(run_psql "select final_outcome='ready' and not exists(select 1 from app_public.group_cow_source_refs
    where cow_id=c.id and set_id='${set_id}') from app_public.group_cows c where c.id='${id}';")" == t ]] ||
    fail 'an upload received after cutoff entered the ready final'
  pass 'CoW excludes an upload that waits for the account lock across cutoff'
}

assert_cow_legacy_projection_parity() {
  local id="$1" legacy actual projection
  # Use the old evaluator on the independent raw fixture inputs above.
  # Do not populate its graph from scores published by the new worker.
  legacy="$(node --input-type=module - "${OWNER_UID}" "${MEMBER_UID}" <<'JS'
import { COW_SCORER_VERSION, evaluateCoWGraph } from './apps/mobile/src/groups/cow-evaluation.ts';

const [owner, member] = process.argv.slice(2);
const makeSet = ([memberId, bodyweight, weight, reps, baseline], index) => ({
  memberId, setId: String(index), version: index + 1, contextKey: 'fixture',
  receivedAtUs: baseline ? 950_000 : 1_100_000 + index,
  input: {
    session_started_at_ms: baseline ? 900 : 1100,
    completed: true, shared: true, eligible: true,
    weight_value: String(weight), reps_value: String(reps), performance_status: null, set_type: null,
    source_load_input_mode: 'total_load', exercise_definition_id: 'lift',
    body_weight_context: { body_weight_kg: bodyweight, body_weight_source: 'reading',
      body_weight_measurement_id: memberId, body_weight_measured_at: 1 },
  },
});
const result = evaluateCoWGraph({
  cowId: 'cow', groupId: 'group', revision: 1, sourceToken: 'fixture',
  window: { startUs: 1_000_000, endUs: 2_000_000, readBeforeUs: 2_000_000,
    context: { key: 'fixture', normalized: true }, contextChangedAtUs: null },
  context: { load_input_mode: 'total_load', bodyweight_calculations_enabled: true,
    bodyweight_contribution: 1, scorer_version: COW_SCORER_VERSION },
  metrics: ['e1rm', 'improvement', 'volume'],
  participants: [owner, member].map(memberId => ({ memberId, endedAtUs: null })),
  sources: [
    [owner, 80, 20, 1, true], [member, 100, 50, 1, true],
    [owner, 80, 40, 1, false], [owner, 80, 0, 2, false],
    [member, 100, 60, 1, false], [member, 100, 0, 1, false],
  ].map(makeSet),
});
console.log(JSON.stringify(result.rankings));
JS
)"
  projection='map({metric,unit,unavailableMemberIds,entries:(.entries|map({rank,memberId,value}))})'
  actual="$(run_psql "select app_public.group_cow_score_rankings(c) from app_public.group_cows c where c.id='${id}';")"
  [[ "$(jq -cS "${projection}" <<<"${actual}")" == "$(jq -cS "${projection}" <<<"${legacy}")" ]] ||
    fail 'live shared projection disagrees with the old evaluator on the cutover fixture'
  pass 'legacy and shared evaluators agree on the equivalent live multi-member week'
}

assert_cow_projection_boundaries() {
  local id="$1"
  # The new worker has already drained this comparison. A fresh queue row
  # still needs an exception-aware worker while the challenge is unfinished.
  run_psql "begin;
    do \$worker\$ declare q app_public.group_metric_eval_queue; c app_public.group_cows;
    begin
      select * into strict c from app_public.group_cows where id='${id}';
      perform app_public.group_metric_eval_enqueue(c.group_id,c.group_exercise_id,'rules');
      update app_public.group_metric_eval_queue set claim_id=gen_random_uuid(),claimed_until=clock_timestamp()+interval '2 minutes'
        where group_exercise_id=c.group_exercise_id returning * into strict q;
      perform app_public.group_metric_eval_publish(q.id,q.generation,q.claim_id,'{}'::jsonb);
      if not exists(select 1 from app_public.group_metric_eval_queue pending
        where pending.id=q.id and pending.claim_id is null and pending.available_at>clock_timestamp()) then
        raise exception 'An obsolete worker consumed the replacement CoW job';
      end if;
    end \$worker\$; rollback;" >/dev/null

  [[ "$(run_psql "begin;
    insert into app_public.group_memberships(group_id,user_id,role)
      select group_id,'${OUTSIDER_UID}','member' from app_public.group_cows where id='${id}';
    set constraints app_public.group_cow_membership_clock immediate;
    update app_public.group_memberships set ended_at=now(),end_reason='left'
      where group_id=(select group_id from app_public.group_cows where id='${id}') and user_id='${OUTSIDER_UID}';
    select cow_joined_at>joined_at and cow_ended_at>cow_joined_at from app_public.group_memberships
      where group_id=(select group_id from app_public.group_cows where id='${id}') and user_id='${OUTSIDER_UID}'; rollback;")" == t ]] ||
    fail 'CoW membership receipts used the transaction start instead of the membership edges'

  [[ "$(run_psql "begin;
    do \$queue\$ begin
      perform app_public.group_metric_eval_enqueue(c.group_id,c.group_exercise_id,'rules')
        from app_public.group_cows c where c.id='${id}';
    end \$queue\$;
    select app_public.group_cow_scores_pending(c) from app_public.group_cows c where c.id='${id}';
    update app_public.group_metric_eval_queue q set available_at='infinity'
      from app_public.group_cows c where c.id='${id}' and q.group_exercise_id=c.group_exercise_id;
    select not app_public.group_cow_scores_pending(c) from app_public.group_cows c where c.id='${id}'; rollback;")" == $'t\nt' ]] ||
    fail 'only live evaluator work should defer CoW finalization'

  [[ "$(run_psql "begin;
    update app_public.group_cows set ends_at=clock_timestamp()+interval '30 milliseconds' where id='${id}';
    update app_public.group_exercises set archived_at=clock_timestamp()
      where id=(select group_exercise_id from app_public.group_cows where id='${id}');
    do \$end\$ begin
      perform pg_sleep(greatest(0,extract(epoch from ends_at-clock_timestamp()))+0.01)
        from app_public.group_cows where id='${id}';
    end \$end\$;
    set constraints app_public.group_cow_context_exercise immediate;
    select app_public.group_cow_score_state(c)='ready' from app_public.group_cows c where c.id='${id}'; rollback;")" == t ]] ||
    fail 'an archive accepted after cutoff invalidated the previous context'

  [[ "$(run_psql "begin;
    update app_public.group_eval_rules_state set rules_version=rules_version+1 where singleton;
    set constraints app_public.group_cow_context_scorer immediate;
    select app_public.group_cow_score_state(c)='unavailable' from app_public.group_cows c where c.id='${id}'; rollback;")" == t ]] ||
    fail 'a scorer change during the week did not invalidate the pinned context'

  [[ "$(run_psql "begin; set local session_replication_role=replica;
    update app_public.group_metric_set_scores s set scorer_version=s.scorer_version+1
      from app_public.group_cows c where c.id='${id}' and s.group_exercise_id=c.group_exercise_id
        and s.member_user_id='${OWNER_UID}';
    select not exists(select 1 from app_public.group_cow_scored_sets(c,false) r where r.member_id='${OWNER_UID}')
      from app_public.group_cows c where c.id='${id}'; rollback;")" == t ]] ||
    fail 'a replacement scorer supplied results under an old pin'

  [[ "$(run_psql "begin; set local session_replication_role=replica;
    update app_public.exercise_definitions d set server_received_at=c.ends_at+interval '1 second'
      from app_public.group_cows c where c.id='${id}' and d.owner_user_id='${OWNER_UID}' and d.id='cow-pub-owner-${RUN_TAG}';
    select not exists(select 1 from app_public.group_cow_scored_sets(c,false) r where r.member_id='${OWNER_UID}')
      and not exists(select 1 from app_public.group_cow_scored_sets(c,true) r where r.member_id='${OWNER_UID}')
      from app_public.group_cows c where c.id='${id}'; rollback;")" == t ]] ||
    fail 'a late exercise definition entered the pinned week or baseline'

  # Hold the selected graph while the underlying reading changes. Binding
  # keeps the receipt captured with that graph's inputs.
  run_psql "begin; set local session_replication_role=replica;
    do \$reading\$ declare c app_public.group_cows; original_receipt timestamptz; graph jsonb;
    begin
      select * into strict c from app_public.group_cows where id='${id}';
      select server_received_at into strict original_receipt from app_public.body_weight_measurements
        where owner_user_id='${OWNER_UID}' and id='cow-pub-reading-${RUN_TAG}';
      delete from app_public.group_set_body_weight_bindings
        where member_user_id='${OWNER_UID}' and set_id='cow-pub-o1-${RUN_TAG}';
      graph:=app_public.group_metric_eval_binding_graph(c.group_id,c.group_exercise_id);
      update app_public.body_weight_measurements set server_received_at=c.ends_at+interval '1 second',weight_kg=81
        where owner_user_id='${OWNER_UID}' and id='cow-pub-reading-${RUN_TAG}';
      perform app_public.group_set_body_weight_bind(graph);
      if not exists(select 1 from app_public.group_set_body_weight_bindings
        where member_user_id='${OWNER_UID}' and set_id='cow-pub-o1-${RUN_TAG}' and reading_received_at=original_receipt) then
        raise exception 'Binding took the newer receipt instead of the selected graph receipt';
      end if;
    end \$reading\$; rollback;" >/dev/null

  [[ "$(run_psql "begin; set local session_replication_role=replica;
    update app_public.body_weight_measurements r set server_received_at=c.ends_at+interval '1 second'
      from app_public.group_cows c where c.id='${id}' and r.owner_user_id='${OWNER_UID}' and r.id='cow-pub-reading-${RUN_TAG}';
    select exists(select 1 from app_public.group_cow_scored_sets(c,false) r where r.member_id='${OWNER_UID}')
      from app_public.group_cows c where c.id='${id}'; rollback;")" == t ]] ||
    fail 'editing a reading changed the receipt of an already bound score'

  [[ "$(run_psql "begin; set local session_replication_role=replica;
    update app_public.body_weight_measurements r set server_received_at=c.ends_at+interval '1 second'
      from app_public.group_cows c where c.id='${id}' and r.owner_user_id='${OWNER_UID}' and r.id='cow-pub-reading-${RUN_TAG}';
    update app_public.group_set_body_weight_bindings b set bound_at=c.ends_at-interval '1 second',reading_received_at=c.ends_at+interval '2 seconds'
      from app_public.group_cows c where c.id='${id}' and b.member_user_id='${OWNER_UID}'
        and b.set_id in ('cow-pub-o1-${RUN_TAG}','cow-pub-o2-${RUN_TAG}','cow-pub-obase-${RUN_TAG}');
    select not exists(select 1 from app_public.group_cow_scored_sets(c,false) r where r.member_id='${OWNER_UID}')
      and not exists(select 1 from app_public.group_cow_scored_sets(c,true) r where r.member_id='${OWNER_UID}')
      from app_public.group_cows c where c.id='${id}'; rollback;")" == t ]] ||
    fail 'a newly bound late reading entered a weekly score or baseline'

  [[ "$(run_psql "begin;
    update app_public.group_metric_set_scores s set value=case
      when s.set_id='cow-pub-o1-${RUN_TAG}' then 1
      when s.set_id='cow-pub-o2-${RUN_TAG}' then 0.30000000000000004
      else 0.65 end
      from app_public.group_cows c where c.id='${id}' and s.group_exercise_id=c.group_exercise_id
        and s.metric='volume' and s.set_id in ('cow-pub-o1-${RUN_TAG}','cow-pub-o2-${RUN_TAG}',
          'cow-pub-m1-${RUN_TAG}','cow-pub-m2-${RUN_TAG}');
    with live as materialized (
      select app_public.group_cow_score_rankings(c) as rankings from app_public.group_cows c where id='${id}'
    ), final as (
      select app_public.group_cow_store_rankings('${id}',rankings) as rankings from live
    )
    select jsonb_path_query_array(live.rankings, '\$[*] ? (@.metric == \"volume\").entries[*].rank')='[1,1]'::jsonb
      and jsonb_path_query_array(live.rankings, '\$[*] ? (@.metric == \"volume\").entries[*].rank')
        =jsonb_path_query_array(final.rankings, '\$[*] ? (@.metric == \"volume\").entries[*].rank')
      from live,final; rollback;")" == t ]] || fail 'decimal Volume ties changed at publication'
}

# A pg_net kick can claim the upload before our explicit drain. Its HTTP
# response says nothing about another worker's pending publication. Wait for
# this challenge's work only, then check the exact result once.
wait_for_cow_publication() {
  local id="$1" deadline=$((SECONDS + 25)) pending
  while (( SECONDS < deadline )); do
    pending="$(run_psql "select app_public.group_cow_scores_pending(c)
      from app_public.group_cows c where c.id='${id}';")" || fail 'CoW publication check failed'
    case "${pending}" in
      f) return 0 ;;
      t) sleep 0.1 ;;
      *) fail 'missing CoW publication state' ;;
    esac
  done
  fail 'CoW score publication still pending after worker drain'
}

assert_cow_published_overflow() {
  local group="$1" id="$2" secret="$3" large args
  large="$(printf '1%0307d' 0)"
  next_cuam
  push "${OWNER_TOKEN}" 'large working set whose 1RM overflows' \
    "$(e_set "cow-pub-o1-${RUN_TAG}" "cow-pub-owblock-${RUN_TAG}" 0 "${large}" 2 '' "${CUAM}" null)"
  eval_drain "${secret}"; expect_ok 'worker publishes the arithmetic exception'
  wait_for_cow_publication "${id}"
  args="$(jq -nc --arg g "${group}" --arg c "${id}" '{p_group_id:$g,p_cow_id:$c,p_metric:"e1rm"}')"
  rpc "${OWNER_TOKEN}" group_cow_results "${args}"
  check 'only the affected lifter has unavailable 1RM' 'any(.rankings[0].entries[];.member.user_id==$u and .state=="unavailable")' --arg u "${OWNER_UID}"
  rpc "${OWNER_TOKEN}" group_cow_results "$(jq '.p_metric="volume"' <<<"${args}")"
  check 'the finite Volume still contributes' 'any(.rankings[0].entries[];.member.user_id==$u and .value>1e307)' --arg u "${OWNER_UID}"
  # Scope the delta to another set of the same member, excluding any held
  # scoreboard candidates that the dispatcher could otherwise add to it.
  [[ "$(run_psql "begin;
    do \$partial\$ declare c app_public.group_cows; graph jsonb; items jsonb;
    begin
      select * into strict c from app_public.group_cows where id='${id}';
      graph:=app_public.group_metric_eval_source_graph(c.group_id,c.group_exercise_id);
      select jsonb_agg(r) into strict items from jsonb_array_elements(graph->'sets') r
        where r->>'member_user_id'='${OWNER_UID}' and r->>'set_id'='cow-pub-o2-${RUN_TAG}';
      if items is null then raise exception 'The scoped delta requires a different set of the same member'; end if;
      graph:=graph||jsonb_build_object('sets',items,'delta',jsonb_build_object('members','[]'::jsonb,
        'sets',jsonb_build_array(jsonb_build_object('member_user_id','${OWNER_UID}','set_id','cow-pub-o2-${RUN_TAG}'))));
      perform app_public.group_metric_publish_score_exceptions(graph,'[]'::jsonb,9);
    end \$partial\$;
    select exists(select 1 from app_public.group_metric_set_score_exceptions x join app_public.group_cows c
      on c.group_exercise_id=x.group_exercise_id where c.id='${id}' and x.member_user_id='${OWNER_UID}'
        and x.set_id='cow-pub-o1-${RUN_TAG}' and x.metric='e1rm'); rollback;")" == t ]] ||
    fail 'a delta for a different set cleared the untouched 1RM exception'
  next_cuam
  push "${OWNER_TOKEN}" 'return the corrected set to ordinary range' \
    "$(e_set "cow-pub-o1-${RUN_TAG}" "cow-pub-owblock-${RUN_TAG}" 0 40 1 '' "${CUAM}" null)"
  eval_drain "${secret}"; expect_ok 'ordinary publication clears the arithmetic exception'
  wait_for_cow_publication "${id}"
  rpc "${OWNER_TOKEN}" group_cow_results "${args}"
  check 'the corrected set restores available 1RM' \
    'any(.rankings[0].entries[];.member.user_id==$u and .value==150)' --arg u "${OWNER_UID}"
}

assert_cow_final_shared_places() {
  local group="$1" id="$2" args first cursor
  args="$(jq -nc --arg g "${group}" --arg c "${id}" '{p_group_id:$g,p_cow_id:$c,p_metric:"e1rm"}')"
  GROUP_SHARED_PLACES=1 rpc "${OWNER_TOKEN}" group_cow_results "${args}"
  expect_ok 'tie-aware final CoW'
  check 'the final retains the shared place' '[.rankings[0].entries[].rank]==[1,1]'
  rpc "${OWNER_TOKEN}" group_cow_results "${args}"
  check 'older app still reads distinct places' '[.rankings[0].entries[].rank]==[1,2]'
  GROUP_SHARED_PLACES=1 rpc "${OWNER_TOKEN}" group_cow_results "$(jq '.p_limit=1' <<<"${args}")"
  first="$(jq -r '.rankings[0].entries[0].member.user_id' <<<"${BODY}")"
  cursor="$(jq -r '.rankings[0].next_cursor' <<<"${BODY}")"
  args="$(jq --arg c "${cursor}" '.p_before=$c | .p_limit=1' <<<"${args}")"
  GROUP_SHARED_PLACES=1 rpc "${OWNER_TOKEN}" group_cow_results "${args}"
  expect_ok 'tie-aware second page'
  check 'the other joint winner is still first' \
    '.rankings[0].entries[0].rank==1 and .rankings[0].entries[0].member.user_id!=$u and .rankings[0].next_cursor==null' --arg u "${first}"
  rpc "${OWNER_TOKEN}" group_cow_results "${args}"
  expect_error VALIDATION 'older app cannot page a tie-aware cursor'
  args="$(jq -nc --arg g "${group}" '{p_group_id:$g,p_limit:50}')"
  GROUP_SHARED_PLACES=1 rpc "${OWNER_TOKEN}" group_competition_stream_v5 "${args}"
  expect_ok 'joint winners in the CoW stream'
  check 'stream lists both first places' \
    '[.items[] | select(.kind=="cow" and .event=="results" and .definition.cow_id==$c) |
      .result.rankings[] | select(.metric=="e1rm") | .entries[].rank]==[1,1]' --arg c "${id}"
  rpc "${OWNER_TOKEN}" group_competition_stream_v5 "${args}"
  check 'older app stream still gets one winner' \
    '[.items[] | select(.kind=="cow" and .event=="results" and .definition.cow_id==$c) |
      .result.rankings[] | select(.metric=="e1rm") | .entries[].rank]==[1]' --arg c "${id}"
  [[ "$(run_psql "begin;
    update app_public.group_exercises set bodyweight_contribution=0
      where id=(select group_exercise_id from app_public.group_cows where id='${id}');
    set local request.jwt.claims='{\"sub\":\"${MEMBER_UID}\",\"role\":\"authenticated\"}';
    update app_public.exercise_group_links set deleted_at=client_updated_at_ms
      where group_id='${group}' and owner_user_id='${MEMBER_UID}';
    update app_public.exercise_definitions set bodyweight_contribution=1
      where id='cow-pub-member-${RUN_TAG}' and owner_user_id='${MEMBER_UID}';
    set local request.headers='{\"x-boga-group-shared-places\":\"1\"}';
    select not app_public.group_competition_redacts_exercise(array['${group}'::uuid],'${OWNER_UID}','cow-pub-owner-${RUN_TAG}')
      and app_public.group_competition_redacts_exercise(array['${group}'::uuid],'${MEMBER_UID}','cow-pub-member-${RUN_TAG}')
      and count(*)=2 and bool_and(r.ordinal=1 and r.row_json->>'state'='unavailable' and r.row_json->>'value' is null)
      from app_public.group_cows c
      cross join lateral app_public.group_cow_result_rows(
        jsonb_populate_record(c,jsonb_build_object('start_context',jsonb_set(c.start_context,'{normalized}','false'))),'e1rm') r
      where c.id='${id}';
    rollback;")" == t ]] || fail 'joint place disclosed a suppressed peer score'

}

# Reader-only fixtures retain the real scorer's final rows; only identity/window and publication state move.
run_cow_previous_summary_cases() {
  local g="$1" c="$2" current
  current="$(node -e 'process.stdout.write(require("node:crypto").randomUUID())')"
  cow_worker_fixture "${c}" "${current}" -7
  run_psql "update app_public.group_cows set starts_at=clock_timestamp(),ends_at=clock_timestamp()+interval '1 day',
    available_at=clock_timestamp()+interval '1 day' where id='${current}';" >/dev/null
  rpc "${OWNER_TOKEN}" group_cow_summary "$(jq -nc --arg g "${g}" '{p_group_id:$g}')"
  check 'legacy summary still selects this week' '.selection=="current" and .result.cow.cow_id==$c' --arg c "${current}"
  rpc "${OWNER_TOKEN}" group_cow_previous_summary "$(jq -nc --arg g "${g}" '{p_group_id:$g}')"
  check 'last week is available while a current CoW exists' '.selection=="previous" and .result.cow.cow_id==$c and
    .result.cow.state=="final" and .result.state=="ready" and (.result.rankings|length)==3 and .valid_until_us>.observed_at_us' --arg c "${c}"
  # Each read-only state probe rolls back in the same connection; the scored final never changes.
  local state patch
  for state in pending unavailable older cancelled; do
    case "${state}" in
      pending) patch="finalized_at=null,final_outcome=null,final_rankings=null,published_generation=null" ;;
      unavailable) patch="final_outcome='unavailable',final_rankings='[]'::jsonb" ;;
      older) patch="week_start=week_start-7" ;;
      cancelled) patch="cancelled_at=clock_timestamp()" ;;
    esac
    BODY="$(run_psql "begin; set local session_replication_role=replica;
      update app_public.group_cows set ${patch} where id='${c}';
      do \$claims\$ begin
        perform set_config('request.jwt.claims',jsonb_build_object('sub','${OWNER_UID}','role','authenticated')::text,true);
        perform set_config('request.headers','{\"x-boga-group-contract\":\"4\",\"x-boga-group-set-metrics\":\"1\"}',true);
      end \$claims\$;
      select app_public.group_cow_previous_summary('${g}'); rollback;")"
    case "${state}" in
      pending) check 'a pending close is not absence or a winner' '.selection=="previous" and .result.cow.state=="finalizing" and
        .result.state=="pending" and ([.result.rankings[].entries[]]|length)==0' ;;
      unavailable) check 'an unavailable final remains distinct' '.selection=="previous" and .result.cow.state=="unavailable" and .result.state=="unavailable"' ;;
      older) check 'older final is not substituted for last week' '.selection=="none" and .result==null' ;;
      cancelled) check 'cancelled previous challenge is absent' '.selection=="none" and .result==null' ;;
    esac
  done
  run_psql "delete from app_public.group_cows where id='${current}';" >/dev/null
  pass 'independent last-week read, state distinctions and exact previous-week selection'
}
