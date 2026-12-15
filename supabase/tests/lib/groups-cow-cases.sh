#!/usr/bin/env bash
# Sourced by groups-contract.sh after its existing assertions. Uses its users,
# psql session and cleanup; proves lifecycle, authorization and sync isolation.
run_cow_contract_cases() {
  local cg ce ci other first create_body next_week calendar_rev code invite token call name args result
  local old_header race_a race_b race_a_pid race_b_pid winner overlap_group overlap_exercise overlap_week overlap_id
  local started completed def sid se set snapshot
  echo "[groups-contract] CoW lifecycle and sync isolation"
  rpc "${OWNER_TOKEN}" group_create "$(b_create "CoW ${RUN_TAG}" "")"
  expect_ok "legacy two-argument group creation remains compatible"
  cg="$(jq -r '.group_id' <<<"${BODY}")"
  rpc "${OWNER_TOKEN}" group_cow_calendar_get "$(jq -nc --arg g "${cg}" '{p_group_id:$g}')"
  check "legacy calendar requires an explicit choice" '.time_zone == null and .revision == 1 and .next_week_start == null'
  rpc "${OWNER_TOKEN}" group_cow_calendar_set "$(jq -nc --arg g "${cg}" '{p_group_id:$g,p_expected_revision:1,p_time_zone:"Europe/London"}')"
  expect_ok "owner sets calendar"
  next_week="$(jq -r '.next_week_start' <<<"${BODY}")"
  calendar_rev="$(jq -r '.revision' <<<"${BODY}")"
  rpc "${OWNER_TOKEN}" group_cow_calendar_set "$(jq -nc --arg g "${cg}" '{p_group_id:$g,p_expected_revision:1,p_time_zone:"Europe/London"}')"
  check "calendar retry retains revision" '.revision == 2'
  rpc "${OWNER_TOKEN}" group_cow_calendar_set "$(jq -nc --arg g "${cg}" '{p_group_id:$g,p_expected_revision:1,p_time_zone:"UTC"}')"
  expect_error CONFLICT "stale calendar change"
  for code in 'GMT+3' 'EST' 'Area/Invented'; do
    rpc "${OWNER_TOKEN}" group_cow_calendar_set "$(jq -nc --arg g "${cg}" --arg z "${code}" '{p_group_id:$g,p_expected_revision:2,p_time_zone:$z}')"
    expect_error VALIDATION "IANA zone validation ${code}"
  done
  [[ "$(run_psql "select extract(epoch from upper(app_public.group_cow_bounds('Europe/London','2026-03-23'))-lower(app_public.group_cow_bounds('Europe/London','2026-03-23')))::bigint,
      extract(epoch from upper(app_public.group_cow_bounds('Europe/London','2026-10-19'))-lower(app_public.group_cow_bounds('Europe/London','2026-10-19')))::bigint;")" == '601200|608400' ]] || fail "CoW bounds must preserve both DST transitions"
  rpc "${OWNER_TOKEN}" group_invite_get "$(jq -nc --arg g "${cg}" '{p_group_id:$g}')"
  code="$(jq -r '.code' <<<"${BODY}")"
  invite="${code}"
  rpc "${ADMIN_TOKEN}" group_join "$(jq -nc --arg c "${invite}" '{p_code:$c}')"
  expect_ok "CoW admin joins"
  rpc "${MEMBER_TOKEN}" group_join "$(jq -nc --arg c "${invite}" '{p_code:$c}')"
  expect_ok "CoW member joins"
  rpc "${OWNER_TOKEN}" group_set_role "$(jq -nc --arg g "${cg}" --arg u "${ADMIN_UID}" '{p_group_id:$g,p_user_id:$u,p_role:"admin"}')"
  expect_ok "CoW admin role"
  rpc "${OWNER_TOKEN}" group_competition_exercise_create "$(b_gx_create "${cg}" 'CoW Bench' total_load)"
  expect_ok "CoW target"
  ce="$(jq -r '.exercise.group_exercise_id' <<<"${BODY}")"
  ci="$(node -e 'process.stdout.write(require("node:crypto").randomUUID())')"
  create_body="$(jq -nc --arg g "${cg}" --arg c "${ci}" --arg e "${ce}" --arg w "${next_week}" --argjson r "${calendar_rev}" \
    '{p_group_id:$g,p_cow_id:$c,p_group_exercise_id:$e,p_metrics:["e1rm","improvement","volume"],p_calendar_revision:$r,p_week_start:$w}')"
  rpc "${MEMBER_TOKEN}" group_cow_create "${create_body}"
  expect_error FORBIDDEN "member cannot schedule"
  for call in \
    "group_cow_calendar_get|$(jq -nc --arg g "${cg}" '{p_group_id:$g}')" \
    "group_cow_calendar_set|$(jq -nc --arg g "${cg}" '{p_group_id:$g,p_expected_revision:2,p_time_zone:"UTC"}')" \
    "group_cow_create|${create_body}" \
    "group_cow_update|$(jq -nc --arg g "${cg}" --arg c "${ci}" --arg e "${ce}" '{p_group_id:$g,p_cow_id:$c,p_expected_revision:1,p_group_exercise_id:$e,p_metrics:["volume"]}')" \
    "group_cow_cancel|$(jq -nc --arg g "${cg}" --arg c "${ci}" '{p_group_id:$g,p_cow_id:$c,p_expected_revision:1}')" \
    "group_cow_get|$(jq -nc --arg g "${cg}" --arg c "${ci}" '{p_group_id:$g,p_cow_id:$c}')" \
    "group_cow_list|$(jq -nc --arg g "${cg}" '{p_group_id:$g}')"; do
    name="${call%%|*}"; args="${call#*|}"
    old_header="${GROUP_CONTRACT_HEADER}"; GROUP_CONTRACT_HEADER='x-boga-group-contract: 3'
    rpc "${OWNER_TOKEN}" "${name}" "${args}"; expect_error UPDATE_REQUIRED "old protocol ${name}"
    GROUP_CONTRACT_HEADER="${old_header}"
    rpc "${ANON_KEY}" "${name}" "${args}"; expect_error AUTH_REQUIRED "anonymous ${name}"
    token="$(mint_token "${OWNER_TOKEN}" cow-probe)"
    rpc "${token}" "${name}" "${args}"; expect_error AGENT_FORBIDDEN "OAuth ${name}"
    rpc "${OUTSIDER_TOKEN}" "${name}" "${args}"; expect_error NOT_FOUND "outsider ${name}"
    result="${BODY}"
    rpc "${OUTSIDER_TOKEN}" "${name}" "$(jq --arg g "${MISSING_GROUP}" '.p_group_id=$g' <<<"${args}")"
    [[ "${BODY}" == "${result}" ]] || fail "outsider/nonexistent ${name} differ"
  done
  for code in '[]' '["e1rm","e1rm"]' '["weight"]' 'null'; do
    rpc "${OWNER_TOKEN}" group_cow_create "$(jq --argjson m "${code}" '.p_metrics=$m' <<<"${create_body}")"
    expect_error VALIDATION "invalid CoW metric ${code}"
  done
  rpc "${OWNER_TOKEN}" group_cow_create "$(jq '.p_week_start=null' <<<"${create_body}")"
  expect_error VALIDATION "missing/wrong next week"
  rpc "${OWNER_TOKEN}" group_cow_create "$(jq --arg e "${MISSING_GROUP}" '.p_group_exercise_id=$e' <<<"${create_body}")"
  expect_error VALIDATION "foreign comparison"
  rpc "${ADMIN_TOKEN}" group_cow_create "${create_body}"
  expect_ok "admin schedules next week"
  check "exact definition shape" '(.cow|keys|sort)==(["cow_id","group_id","group_exercise_id","week_start","time_zone","starts_at_us","ends_at_us","metrics","revision","state"]|sort) and .cow.state=="scheduled"'
  first="${BODY}"
  rpc "${OWNER_TOKEN}" group_cow_create "${create_body}"
  [[ "${BODY}" == "${first}" ]] || fail "create retry changed definition"
  other="$(node -e 'process.stdout.write(require("node:crypto").randomUUID())')"
  rpc "${OWNER_TOKEN}" group_cow_create "$(jq --arg c "${other}" '.p_cow_id=$c' <<<"${create_body}")"
  expect_error CONFLICT "duplicate group/week"
  rpc "${MEMBER_TOKEN}" group_cow_get "$(jq -nc --arg g "${cg}" --arg c "${ci}" '{p_group_id:$g,p_cow_id:$c}')"
  expect_ok "member reads definition"
  rpc "${OWNER_TOKEN}" group_cow_list "$(jq -nc --arg g "${cg}" '{p_group_id:$g,p_before:"bad"}')"
  expect_error VALIDATION "malformed cursor"
  rpc "${OWNER_TOKEN}" group_cow_update "$(jq -nc --arg g "${cg}" --arg c "${ci}" --arg e "${ce}" '{p_group_id:$g,p_cow_id:$c,p_expected_revision:1,p_group_exercise_id:$e,p_metrics:["volume"]}')"
  expect_ok "pre-start edit"
  check "revision advances" '.cow.revision==2 and .cow.metrics==["volume"]'
  rpc "${OWNER_TOKEN}" group_cow_update "$(jq -nc --arg g "${cg}" --arg c "${ci}" --arg e "${ce}" '{p_group_id:$g,p_cow_id:$c,p_expected_revision:1,p_group_exercise_id:$e,p_metrics:["volume"]}')"
  check "edit retry is idempotent" '.cow.revision==2'
  rpc "${OWNER_TOKEN}" group_cow_cancel "$(jq -nc --arg g "${cg}" --arg c "${ci}" '{p_group_id:$g,p_cow_id:$c,p_expected_revision:1}')"
  expect_error CONFLICT "stale cancellation"
  rpc "${OWNER_TOKEN}" group_cow_cancel "$(jq -nc --arg g "${cg}" --arg c "${ci}" '{p_group_id:$g,p_cow_id:$c,p_expected_revision:2}')"
  check "cancel preserves audit" '.cow.state=="cancelled" and .cow.revision==3'
  rpc "${OWNER_TOKEN}" group_cow_cancel "$(jq -nc --arg g "${cg}" --arg c "${ci}" '{p_group_id:$g,p_cow_id:$c,p_expected_revision:2}')"
  check "cancel retry retains revision" '.cow.revision==3'
  run_cow_stream_management_cases "${cg}" "${ci}"
  ci="${other}"; create_body="$(jq --arg c "${ci}" '.p_cow_id=$c' <<<"${create_body}")"
  other="$(node -e 'process.stdout.write(require("node:crypto").randomUUID())')"
  COW_TEST_LOG_DIR="$(mktemp -d)"; race_a="${COW_TEST_LOG_DIR}/owner"; race_b="${COW_TEST_LOG_DIR}/admin"
  (rpc "${OWNER_TOKEN}" group_cow_create "${create_body}"; printf '%s\n%s\n' "${STATUS}" "${BODY}") >"${race_a}" & race_a_pid=$!
  (rpc "${ADMIN_TOKEN}" group_cow_create "$(jq --arg c "${other}" '.p_cow_id=$c' <<<"${create_body}")"; printf '%s\n%s\n' "${STATUS}" "${BODY}") >"${race_b}" & race_b_pid=$!
  wait "${race_a_pid}"; wait "${race_b_pid}"
  result="$(head -n1 "${race_a}"):$(head -n1 "${race_b}")"
  [[ "${result}" == '200:400' || "${result}" == '400:200' ]] || fail "concurrent schedules did not serialize: ${result}"
  if [[ "${result}" == '200:400' ]]; then
    winner="${race_a}"; [[ "$(tail -n1 "${race_b}" | jq -r '.message')" == CONFLICT:* ]] || fail "losing schedule must conflict"
  else
    winner="${race_b}"; ci="${other}"; create_body="$(jq --arg c "${ci}" '.p_cow_id=$c' <<<"${create_body}")"
    [[ "$(tail -n1 "${race_a}" | jq -r '.message')" == CONFLICT:* ]] || fail "losing schedule must conflict"
  fi
  BODY="$(tail -n1 "${winner}")"; STATUS=200
  expect_ok "cancel releases slot and concurrent managers publish exactly once"
  [[ "$(run_psql "select count(*) from app_public.group_cows where group_id='${cg}' and cancelled_at is null;")" == 1 ]] || fail "concurrent schedules created duplicates"
  rm -rf "${COW_TEST_LOG_DIR}"; COW_TEST_LOG_DIR=""
  snapshot="$(run_psql "select starts_at::text||':'||ends_at::text||':'||time_zone from app_public.group_cows where id='${ci}';")"
  rpc "${OWNER_TOKEN}" group_cow_calendar_set "$(jq -nc --arg g "${cg}" '{p_group_id:$g,p_expected_revision:2,p_time_zone:"Pacific/Kiritimati"}')"
  expect_ok "group zone can change"
  [[ "$(run_psql "select starts_at::text||':'||ends_at::text||':'||time_zone from app_public.group_cows where id='${ci}';")" == "${snapshot}" ]] || fail "published window moved after zone change"

  # An earlier Honolulu week overlaps next week in Kiritimati, despite
  # different local Monday keys. Simulate an already published current Cow.
  rpc "${OWNER_TOKEN}" group_create "$(jq -nc --arg n "Overlap ${RUN_TAG}" '{p_name:$n,p_description:null,p_time_zone:"Pacific/Honolulu"}')"
  expect_ok "creator zone supplied compatibly"
  overlap_group="$(jq -r '.group_id' <<<"${BODY}")"
  rpc "${OWNER_TOKEN}" group_competition_exercise_create "$(b_gx_create "${overlap_group}" Overlap total_load)"
  overlap_exercise="$(jq -r '.exercise.group_exercise_id' <<<"${BODY}")"
  overlap_week="$(run_psql "select app_public.group_cow_week('Pacific/Kiritimati',clock_timestamp())+7;")"
  overlap_id="$(node -e 'process.stdout.write(require("node:crypto").randomUUID())')"
  run_psql "insert into app_public.group_cows(id,group_id,group_exercise_id,week_start,time_zone,starts_at,ends_at,metrics,create_key,created_by,available_at,definition_xid)
    values('${overlap_id}','${overlap_group}','${overlap_exercise}',date '${overlap_week}'-7,'Pacific/Honolulu',
      lower(app_public.group_cow_bounds('Pacific/Honolulu',date '${overlap_week}'-7)),upper(app_public.group_cow_bounds('Pacific/Honolulu',date '${overlap_week}'-7)),
      array['e1rm'],'existing-earlier-week','${OWNER_UID}',clock_timestamp(),0);" >/dev/null
  rpc "${OWNER_TOKEN}" group_cow_calendar_set "$(jq -nc --arg g "${overlap_group}" '{p_group_id:$g,p_expected_revision:1,p_time_zone:"Pacific/Kiritimati"}')"
  overlap_week="$(jq -r '.next_week_start' <<<"${BODY}")"
  rpc "${OWNER_TOKEN}" group_cow_create "$(jq -nc --arg g "${overlap_group}" --arg e "${overlap_exercise}" --arg w "${overlap_week}" --arg c "${MISSING_GROUP}" \
    '{p_group_id:$g,p_cow_id:$c,p_group_exercise_id:$e,p_week_start:$w,p_metrics:["volume"],p_calendar_revision:2}')"
  expect_error CONFLICT "zone change cannot overlap an earlier immutable week"
  # The private group schema must stay invisible to clients and sync drift.
  [[ "$(run_psql "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='app_public' and (c.relname='group_cows' or c.relname like 'group_cow_%') and c.relkind='r' and not c.relrowsecurity;")" == 0 ]] || fail "CoW table without RLS"
  [[ "$(run_psql "select count(*) from information_schema.columns where table_schema='app_public'
    and (table_name='group_cows' or table_name like 'group_cow_%') and column_name='owner_user_id';")" == 0 ]] || fail "CoW entered sync scope"
  [[ "$(run_psql "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace cross join unnest(array['anon','authenticated']) r
    where n.nspname='app_public' and p.proname in ('group_cow_advance','group_cow_scored_sets','group_cow_score_rankings','group_cow_context')
      and has_function_privilege(r,p.oid,'EXECUTE');")" == 0 ]] || fail "private CoW helper is executable"
  [[ "$(run_psql "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace cross join unnest(array['anon','authenticated']) r
    where n.nspname='app_public' and (c.relname='group_cows' or c.relname like 'group_cow_%') and c.relkind='r'
      and has_table_privilege(r,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER');")" == 0 ]] || fail "direct CoW privilege granted"
  [[ "$(run_psql "select count(*) from pg_policies where schemaname='app_public' and (tablename='group_cows' or tablename like 'group_cow_%');")" == 0 ]] || fail "CoW table has a permissive policy"
  for name in group_cows group_cow_contexts group_cow_participants group_cow_source_refs; do
    rest GET "${OWNER_TOKEN}" "${name}" 'select=*'; [[ "${STATUS}" != 200 ]] || fail "direct select ${name}"
    rest POST "${OWNER_TOKEN}" "${name}" '' '{}'; [[ "${STATUS}" != 201 ]] || fail "direct insert ${name}"
    rest PATCH "${OWNER_TOKEN}" "${name}" 'id=eq.00000000-0000-0000-0000-000000000000' '{}'; [[ "${STATUS}" != 200 ]] || fail "direct update ${name}"
    rest DELETE "${OWNER_TOKEN}" "${name}" 'id=eq.00000000-0000-0000-0000-000000000000'; [[ "${STATUS}" != 200 && "${STATUS}" != 204 ]] || fail "direct delete ${name}"
  done


  # Workouts use only the ordinary evaluator. The private workout block is
  # omitted before that evaluator constructs its source graph.
  started="$(run_psql 'select floor(extract(epoch from clock_timestamp())*1000)::bigint;')"
  completed=$((started+1000))
  def="cow-def-${RUN_TAG}"; sid="cow-session-${RUN_TAG}"; se="cow-block-${RUN_TAG}"; set="cow-set-${RUN_TAG}"
  next_cuam
  push "${OWNER_TOKEN}" 'sync linked session with both ordinary and Incognito blocks' \
    "$(e_def "${def}" Cow "${CUAM}")" \
    "$(e_session "${sid}" "${started}" completed "${completed}" 1 null "${CUAM}")" \
    "$(e_se "${se}" "${sid}" "${def}" 0 Cow "${CUAM}" null)" \
    "$(e_set "${set}" "${se}" 0 100 5 '' "${CUAM}" null)" \
    "$(e_se "${se}-hidden" "${sid}" "${def}" 1 Private "${CUAM}" | jq -c '.fields.exclude_from_groups=true')" \
    "$(e_set "${set}-hidden" "${se}-hidden" 0 345 12 '' "${CUAM}" null rir_0)" \
    "$(e_link "${def}" "${cg}" "${ce}" "${CUAM}")"
  [[ "$(run_psql "select array_agg(r->>'set_id')=array['${set}']
    from jsonb_array_elements(app_public.group_metric_eval_source_graph('${cg}','${ce}')->'sets') r;")" == t ]] ||
    fail 'Incognito set reached the evaluator'
  [[ "$(run_psql "select count(*) from pg_trigger t join pg_proc p on p.oid=t.tgfoid
    where not t.tgisinternal and p.proname like 'group_cow_%' and t.tgrelid in
      ('app_public.sessions'::regclass,'app_public.session_exercises'::regclass,'app_public.exercise_sets'::regclass,
       'app_public.exercise_definitions'::regclass,'app_public.exercise_group_links'::regclass,
       'app_public.group_session_shares'::regclass,'app_public.body_weight_measurements'::regclass);")" == 0 ]] ||
    fail 'group CoW trigger still attached to a sync source'
  [[ "$(run_psql "select to_regclass('app_public.group_cow_sources') is null;")" == t ]] ||
    fail 'the retired CoW ledger still exists'

  run_psql "update app_public.group_cows set starts_at=clock_timestamp(),ends_at=clock_timestamp()+interval '7 days'
    where id='${ci}';" >/dev/null
  rpc "${OWNER_TOKEN}" group_cow_cancel "$(jq -nc --arg g "${cg}" --arg c "${ci}" '{p_group_id:$g,p_cow_id:$c,p_expected_revision:1}')"
  expect_error VALIDATION 'active CoW cannot be cancelled'
  rpc "${OWNER_TOKEN}" group_cow_update "$(jq -nc --arg g "${cg}" --arg c "${ci}" --arg e "${ce}" '{p_group_id:$g,p_cow_id:$c,p_expected_revision:1,p_group_exercise_id:$e,p_metrics:["e1rm"]}')"
  expect_error VALIDATION 'active CoW cannot be edited'
  pass 'CoW calendar, scheduling, authorization, overlap and sync isolation'
}
