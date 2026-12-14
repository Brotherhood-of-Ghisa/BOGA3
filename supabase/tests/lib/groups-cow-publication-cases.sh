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
  # The new shared-score path still gives tied members the same place and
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
  run_psql "update app_public.group_cows set available_at=clock_timestamp() where id='${id}';" >/dev/null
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
