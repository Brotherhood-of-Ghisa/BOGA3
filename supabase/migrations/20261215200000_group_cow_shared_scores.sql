-- Challenge of the Week reads the comparison evaluator's per-set scores.
-- Keep the finalized payloads, source disclosure references and calendar.
do $$
declare source_table text;
begin
  foreach source_table in array array[
    'sessions','session_exercises','exercise_sets','exercise_definitions','exercise_group_links',
    'body_weight_measurements','group_session_shares','groups','group_exercises',
    'group_memberships','group_eval_rules_state','group_cows'
  ] loop
    execute format('drop trigger zz_group_cow_intake on app_public.%I', source_table);
  end loop;
end $$;

-- The existing group-row locks already serialize all scheduling decisions.
-- Remove the old lock used to coordinate them with the synchronous intake.
do $$
declare signature regprocedure; body text; updated text;
begin
  foreach signature in array array[
    'app_public.group_cow_create(uuid,uuid,uuid,text[],bigint,date)'::regprocedure,
    'app_public.group_cow_update(uuid,uuid,bigint,uuid,text[])'::regprocedure,
    'app_public.group_cow_cancel(uuid,uuid,bigint)'::regprocedure,
    'app_public.agent_group_prediction_cow_schedule_at(timestamptz,uuid,text,uuid,uuid,date,uuid,text[])'::regprocedure
  ] loop
    body:=pg_get_functiondef(signature);
    updated:=regexp_replace(body,$pattern$  perform pg_advisory_xact_lock\(hashtextextended\('group-cow:'[^;]+;\n$pattern$,'');
    if body=updated then raise exception 'Missing CoW management lock in %',signature; end if;
    execute updated;
  end loop;
end $$;

-- Schedule, edit and cancel must still commit before the week starts.
-- The deferred check touches only management mutations, never workout sync.
create function app_public.group_cow_check_definition_time() returns trigger
language plpgsql set search_path=app_public,pg_temp as $$
begin
  if new.definition_xid=txid_current() and clock_timestamp()>=new.starts_at then
    raise exception 'VALIDATION: this CoW has already started' using errcode='P0001';
  end if;
  return null;
end $$;
create constraint trigger group_cow_check_definition_time after insert or update on app_public.group_cows
  deferrable initially deferred for each row execute function app_public.group_cow_check_definition_time();
drop trigger zz_group_cow_kick on app_public.group_cows;
drop function app_public.group_cow_kick();

-- Retire the old worker API with empty claims so an older worker completing
-- during the rollout can continue its main comparison and Meet work.
create or replace function app_public.group_cow_eval_claim(p_limit integer default 20) returns jsonb
language sql stable security definer set search_path=app_public,pg_temp as $$
  select '{"jobs":[]}'::jsonb;
$$;
create or replace function app_public.group_cow_eval_prepare(p_cow_id uuid,p_generation bigint,p_claim_id uuid)
returns jsonb language sql stable security definer set search_path=app_public,pg_temp as $$
  select '{"prepared":false}'::jsonb;
$$;
create or replace function app_public.group_cow_eval_publish(p_cow_id uuid,p_generation bigint,p_claim_id uuid,
  p_before_us bigint,p_source_token text,p_result jsonb) returns jsonb
language sql stable security definer set search_path=app_public,pg_temp as $$
  select '{"completed":false}'::jsonb;
$$;
create or replace function app_public.group_cow_eval_fail(p_cow_id uuid,p_generation bigint,p_claim_id uuid,p_sqlstate text)
returns void language sql stable security definer set search_path=app_public,pg_temp as $$ select; $$;

drop function app_public.group_cow_eval_graph(app_public.group_cows,bigint);
drop function app_public.group_cow_validate_publication(app_public.group_cows,jsonb,bigint);
drop function app_public.group_cow_has_uncertainty(app_public.group_cows);
drop function app_public.group_cow_on_group();
drop function app_public.group_cow_on_source();
drop function app_public.group_cow_mark(uuid);
drop trigger group_cow_pending_seal on app_public.group_cow_pending;
drop function app_public.group_cow_pending_seal();
drop function app_public.group_cow_capture(uuid);
drop function app_public.group_cow_source_snapshot(app_public.group_cows,jsonb);
drop table app_public.group_cow_sources,app_public.group_cow_pending,
  app_public.group_cow_admissions,app_public.group_cow_intake_failures;

create index group_metric_set_scores_cow_week on app_public.group_metric_set_scores
  (group_exercise_id,rules_revision,achieved_at_ms)
  where counting and metric in ('e1rm','volume');

-- The deployed shared worker's scorer replaces the retired CoW scorer.
-- Stamp publications so a later worker cannot supply replacement math to a
-- CoW pinned to an earlier version of the same comparison revision.
alter table app_public.group_metric_set_scores add column scorer_version integer not null default 9;

do $$
declare publisher regprocedure; definition text; anchor text; replacement text;
begin
  foreach publisher in array array[
    'app_public.group_metric_eval_publish_without_notifications(bigint,bigint,uuid,jsonb,jsonb)'::regprocedure,
    'app_public.group_metric_eval_publish_delta(bigint,jsonb)'::regprocedure
  ] loop
    definition:=pg_get_functiondef(publisher);
    for anchor,replacement in select * from (values
      ('source_mode_generation) as materialized (','source_mode_generation,scorer_version) as materialized ('),
      ($a$    (r->>'source_mode_generation')::bigint
  from jsonb_array_elements(p_evaluation->'scores')$a$,$b$    (r->>'source_mode_generation')::bigint,coalesce((p_evaluation->>'scorer_version')::integer,9)
  from jsonb_array_elements(p_evaluation->'scores')$b$),
      ('s.performance,s.source_mode_generation)','s.performance,s.source_mode_generation,s.scorer_version)'),
      ('f.performance,f.source_mode_generation))','f.performance,f.source_mode_generation,f.scorer_version))'),
      ($a$      source_mode_generation)
    select * from changed$a$,$b$      source_mode_generation,scorer_version)
    select * from changed$b$),
      ('evaluated_at=now(),write_token=gen_random_uuid())',
        'scorer_version=excluded.scorer_version,evaluated_at=now(),write_token=gen_random_uuid())')
    ) changes(anchor,replacement) loop
      if (length(definition)-length(replace(definition,anchor,'')))<>length(anchor) then
        raise exception 'Comparison scorer version anchor missing or ambiguous in %',publisher;
      end if;
      definition:=replace(definition,anchor,replacement);
    end loop;
    execute definition;
  end loop;

  definition:=pg_get_functiondef('app_public.group_cow_context(app_public.group_cows)'::regprocedure);
  if position('version:=7;' in definition)=0 then raise exception 'Retired CoW scorer pin missing'; end if;
  execute replace(definition,'version:=7;', $a$
  version:=coalesce((select rules_version from app_public.group_eval_rules_state where singleton),9);
  $a$);
end $$;

-- Keep one baseline per roster member, including the identities needed for
-- improvement disclosure. A completed baseline is never rebuilt.
alter table app_public.group_cows add column baseline_frozen_at timestamptz;
alter table app_public.group_cow_participants
  add column baseline_e1rm numeric,
  add column baseline_refs jsonb;

-- Membership RPCs keep their existing transaction timestamps. Capture
-- committed membership edges for CoW admission without touching workout sync.
alter table app_public.group_memberships
  add column cow_joined_at timestamptz,
  add column cow_ended_at timestamptz;

create function app_public.group_cow_membership_clock() returns trigger
language plpgsql security definer set search_path=app_public,pg_temp as $$
begin
  if tg_op='INSERT' and new.joined_at=transaction_timestamp() then
    update app_public.group_memberships set cow_joined_at=clock_timestamp() where id=new.id;
  elsif tg_op='UPDATE' and new.ended_at is distinct from old.ended_at then
    update app_public.group_memberships
      set cow_ended_at=case when new.ended_at=transaction_timestamp() then clock_timestamp() end
      where id=new.id and ended_at is not distinct from new.ended_at;
  end if;
  return null;
end $$;
create constraint trigger group_cow_membership_clock after insert or update of ended_at on app_public.group_memberships
  deferrable initially deferred for each row execute function app_public.group_cow_membership_clock();
revoke all on function app_public.group_cow_membership_clock() from public,anon,authenticated,service_role;

-- Capture the receipt of the reading selected by the shared scorer. Neither
-- the worker transaction timestamp nor its commit time can prove the reading
-- was available before a CoW boundary.
alter table app_public.group_set_body_weight_bindings add column reading_received_at timestamptz;
-- Legacy bindings already hold a published reading snapshot. A later edit to
-- the reading row cannot postpone that snapshot's receipt during cutover.
update app_public.group_set_body_weight_bindings b
set reading_received_at=least(b.bound_at,(
  select r.server_received_at from app_public.body_weight_measurements r
  where r.owner_user_id=b.member_user_id and r.id=b.context->>'body_weight_measurement_id'
))
where b.context->>'body_weight_source'='reading';

-- Only publication needs the reading receipt. Keep it in the same statement
-- snapshot as the graph that chose the reading without rebuilding it on
-- every notification proof or evaluator prepare.
create function app_public.group_metric_graph_with_binding_receipts(graph jsonb)
returns jsonb language sql stable set search_path=app_public,pg_temp as $$
  select graph||jsonb_build_object('binding_receipts',case
    when (graph->'rules'->>'bodyweight_calculations_enabled')::boolean
      and (graph->'rules'->>'bodyweight_contribution')::numeric>0 then (
      select jsonb_object_agg(r.owner_user_id::text||'/'||r.id,r.server_received_at)
      from (select distinct (x->>'member_user_id')::uuid as member_id,x->>'body_weight_measurement_id' as reading_id
        from jsonb_array_elements(graph->'sets') x where x->>'body_weight_measurement_id' is not null) readings
      join app_public.body_weight_measurements r on r.owner_user_id=readings.member_id and r.id=readings.reading_id
    ) end);
$$;
create function app_public.group_metric_eval_binding_graph(p_group_id uuid,p_exercise_id uuid)
returns jsonb language sql stable set search_path=app_public,pg_temp as $$
  select app_public.group_metric_graph_with_binding_receipts(
    app_public.group_metric_eval_source_graph(p_group_id,p_exercise_id));
$$;
revoke all on function app_public.group_metric_graph_with_binding_receipts(jsonb),
  app_public.group_metric_eval_binding_graph(uuid,uuid) from public,anon,authenticated,service_role;

do $$
declare definition text; anchor text; replacement text;
begin
  definition:=pg_get_functiondef('app_public.group_set_body_weight_bind(jsonb)'::regprocedure);
  for anchor,replacement in select * from (values
    ('(member_user_id, set_id, source_key, context)','(member_user_id, set_id, source_key, context, reading_received_at)'),
    ('select k.member_user_id, k.set_id, k.source_key, k.context', $a$select k.member_user_id, k.set_id, k.source_key, k.context,
    (p_graph->'binding_receipts'->>(k.member_user_id::text||'/'||(k.context->>'body_weight_measurement_id')))::timestamptz$a$),
    ('context = excluded.context, bound_at = now()', 'context = excluded.context, bound_at = now(), reading_received_at = excluded.reading_received_at')
  ) changes(anchor,replacement) loop
    if (length(definition)-length(replace(definition,anchor,'')))<>length(anchor) then
      raise exception 'Bodyweight binding receipt anchor missing or ambiguous';
    end if;
    definition:=replace(definition,anchor,replacement);
  end loop;
  execute definition;
end $$;

-- Only management changes record contexts, so a temporary in-week archive
-- or effective rules change remains visible after it has been reversed.
create function app_public.group_cow_record_context() returns trigger
language plpgsql security definer set search_path=app_public,pg_temp as $$
declare c app_public.group_cows; group_scope uuid; exercise_scope uuid; cow_scope uuid;
  context jsonb; previous jsonb; observed_at timestamptz:=clock_timestamp();
begin
  case tg_table_name
    when 'group_cows' then
      if tg_op='UPDATE' and (old.group_exercise_id,old.revision) is not distinct from
        (new.group_exercise_id,new.revision) then return null; end if;
      group_scope:=new.group_id;
      cow_scope:=new.id;
    when 'groups' then group_scope:=new.id;
    when 'group_exercises' then group_scope:=new.group_id; exercise_scope:=new.id;
  end case;
  for c in select * from app_public.group_cows
    where cancelled_at is null and finalized_at is null and ends_at>observed_at
      and (group_scope is null or group_id=group_scope)
      and (exercise_scope is null or group_exercise_id=exercise_scope)
      and (cow_scope is null or id=cow_scope)
  loop
    context:=app_public.group_cow_context(c);
    select x.context into previous from app_public.group_cow_contexts x
      where x.cow_id=c.id order by x.received_at desc,x.id desc limit 1;
    if context is distinct from previous then
      insert into app_public.group_cow_contexts(cow_id,received_at,source_xid,context)
        values(c.id,observed_at,txid_current(),context);
    end if;
  end loop;
  return null;
end $$;

create constraint trigger group_cow_context_definition after insert or update of group_exercise_id,revision on app_public.group_cows
  deferrable initially deferred for each row execute function app_public.group_cow_record_context();
create constraint trigger group_cow_context_group after update of bodyweight_calculations_enabled,deleted_at on app_public.groups
  deferrable initially deferred for each row
  when ((old.bodyweight_calculations_enabled,old.deleted_at) is distinct from (new.bodyweight_calculations_enabled,new.deleted_at))
  execute function app_public.group_cow_record_context();
create constraint trigger group_cow_context_exercise after update of rules_revision,archived_at on app_public.group_exercises
  deferrable initially deferred for each row when ((old.rules_revision,old.archived_at) is distinct from (new.rules_revision,new.archived_at))
  execute function app_public.group_cow_record_context();
-- Global upgrades and a first scheduled CoW need no shared row lock in
-- their respective write paths. Record each activation even if there are
-- no challenges visible in the upgrader's snapshot.
create table app_public.group_cow_scorer_edges (
  id bigint generated always as identity primary key,
  received_at timestamptz not null,
  version integer not null
);
alter table app_public.group_cow_scorer_edges enable row level security;
revoke all on app_public.group_cow_scorer_edges from public,anon,authenticated,service_role;
insert into app_public.group_cow_scorer_edges(received_at,version) values('-infinity',9);

create function app_public.group_cow_record_scorer() returns trigger
language plpgsql security definer set search_path=app_public,pg_temp as $$
begin
  if tg_op='INSERT' or new.rules_version is distinct from old.rules_version then
    insert into app_public.group_cow_scorer_edges(received_at,version) values(clock_timestamp(),new.rules_version);
  end if;
  return null;
end $$;
create constraint trigger group_cow_context_scorer after insert or update of rules_version on app_public.group_eval_rules_state
  deferrable initially deferred for each row execute function app_public.group_cow_record_scorer();
revoke all on function app_public.group_cow_record_scorer() from public,anon,authenticated,service_role;

-- Preserve exceptionally large working-set projections for aggregation. Board
-- readers keep their established finite scores and store no overflow sentinel.
create table app_public.group_metric_set_score_exceptions (
  group_exercise_id uuid not null references app_public.group_exercises(id) on delete cascade,
  rules_revision bigint not null,
  scorer_version integer not null,
  member_user_id uuid not null references auth.users(id) on delete cascade,
  set_id text not null,
  session_id text not null,
  session_exercise_id text not null,
  exercise_definition_id text not null,
  achieved_at_ms bigint not null,
  metric text not null check(metric in ('e1rm','volume')),
  unit text not null,
  value numeric check(value>0 and value<'Infinity'::numeric),
  performance jsonb not null,
  source_mode_generation bigint not null,
  primary key(group_exercise_id,rules_revision,member_user_id,set_id,metric)
);
alter table app_public.group_metric_set_score_exceptions enable row level security;
revoke all on app_public.group_metric_set_score_exceptions from public,anon,authenticated,service_role;
create index group_metric_set_score_exceptions_week on app_public.group_metric_set_score_exceptions
  (group_exercise_id,rules_revision,achieved_at_ms);

-- Publish exceptions in the same transaction and under the same source-token
-- fence as ordinary scores. Ordinary publications skip exception writes.
create function app_public.group_metric_publish_score_exceptions(p_graph jsonb,p_exceptions jsonb,p_scorer integer) returns void
language plpgsql set search_path=app_public,pg_temp as $$
declare exercise_id uuid:=(p_graph->>'group_exercise_id')::uuid;
  published_revision bigint:=(p_graph->'rules'->>'rules_revision')::bigint;
  normalized boolean:=(p_graph->'rules'->>'bodyweight_calculations_enabled')::boolean
    and (p_graph->'rules'->>'bodyweight_contribution')::numeric>0;
begin
  -- Older workers omit the field during the migration/redeploy window.
  if p_exceptions is null then return; end if;
  if p_exceptions='[]'::jsonb and not exists(select 1 from app_public.group_metric_set_score_exceptions e
    where e.group_exercise_id=exercise_id and e.rules_revision=published_revision) then return; end if;

  delete from app_public.group_metric_set_score_exceptions e
    where e.group_exercise_id=exercise_id and e.rules_revision=published_revision
      and exists(select 1 from jsonb_array_elements(p_graph->'members') m where m->>'member_user_id'=e.member_user_id::text)
      and (not (p_graph ? 'delta') or (p_graph->'delta'->'members') ? e.member_user_id::text
        or exists(select 1 from jsonb_array_elements(p_graph->'delta'->'sets') k
          where k->>'member_user_id'=e.member_user_id::text and k->>'set_id'=e.set_id)
        or exists(select 1 from jsonb_array_elements(p_graph->'sets') k
          where k->>'member_user_id'=e.member_user_id::text and k->>'set_id'=e.set_id));

  insert into app_public.group_metric_set_score_exceptions(
    group_exercise_id,rules_revision,scorer_version,member_user_id,set_id,session_id,session_exercise_id,exercise_definition_id,
    achieved_at_ms,metric,unit,value,performance,source_mode_generation)
  select exercise_id,published_revision,p_scorer,x.member_user_id,x.set_id,r->>'session_id',
    r->>'session_exercise_id',r->>'exercise_definition_id',(r->>'achieved_at_ms')::bigint,
    x.metric,app_public.group_competition_unit(x.metric,normalized),x.value,
    jsonb_build_object('weight_value',r->'weight_value','reps_value',r->'reps_value',
      'performance_status',r->'performance_status','source_load_input_mode',r->'source_load_input_mode'),
    (r->>'source_mode_generation')::bigint
  from jsonb_to_recordset(p_exceptions) x(member_user_id uuid,set_id text,metric text,value numeric)
  join jsonb_array_elements(p_graph->'sets') r on r->>'member_user_id'=x.member_user_id::text and r->>'set_id'=x.set_id
  where (r->>'live')::boolean and (r->>'counting')::boolean;
end $$;
revoke all on function app_public.group_metric_publish_score_exceptions(jsonb,jsonb,integer) from public,anon,authenticated,service_role;

-- Older workers cannot consume an unfinished CoW's required publication.
-- Keep the same claim backoff on both publisher paths during rollout.
create function app_public.group_metric_wait_for_cow_worker(p_job app_public.group_metric_eval_queue,p_evaluation jsonb)
returns boolean language plpgsql set search_path=app_public,pg_temp as $$
begin
  if p_evaluation is not null and not (p_evaluation ? 'score_exceptions') and exists(
    select 1 from group_cows c where c.group_id=p_job.group_id and c.group_exercise_id=p_job.group_exercise_id
      and c.cancelled_at is null and c.finalized_at is null
  ) then
    update group_metric_eval_queue set claim_id=null,claimed_until=null,available_at=clock_timestamp()+interval '5 seconds'
      where id=p_job.id;
    return true;
  end if;
  return false;
end $$;
revoke all on function app_public.group_metric_wait_for_cow_worker(app_public.group_metric_eval_queue,jsonb)
  from public,anon,authenticated,service_role;

do $$
declare definition text;
begin
  definition:=pg_get_functiondef('app_public.group_metric_eval_rebuild(bigint,bigint,uuid,jsonb)'::regprocedure);
  if position('    perform group_set_body_weight_bind(g);' in definition)=0 then
    raise exception 'Comparison publication anchor missing';
  end if;
  if position('  g:=group_metric_eval_source_graph(q.group_id,q.group_exercise_id);' in definition)=0 then
    raise exception 'Comparison refresh anchor missing';
  end if;
  definition:=replace(definition,'  g:=group_metric_eval_source_graph(q.group_id,q.group_exercise_id);',$a$
  if group_metric_wait_for_cow_worker(q,p_evaluation) then
    return jsonb_build_object('completed',false);
  end if;
  g:=group_metric_eval_binding_graph(q.group_id,q.group_exercise_id);$a$);
  execute replace(definition,'    perform group_set_body_weight_bind(g);',
    E'    perform group_set_body_weight_bind(g);\n    perform group_metric_publish_score_exceptions(g,p_evaluation->''score_exceptions'',coalesce((p_evaluation->>''scorer_version'')::integer,9));');

  definition:=pg_get_functiondef('app_public.group_metric_eval_publish_delta(bigint,jsonb)'::regprocedure);
  if position('  _graph:=app_public.group_metric_eval_delta_graph(_job);' in definition)=0
    or position('  -- Bodyweight binds on the delta' in definition)=0 then
    raise exception 'Comparison delta publication anchors missing';
  end if;
  definition:=replace(definition,'  _graph:=app_public.group_metric_eval_delta_graph(_job);',$a$
  if group_metric_wait_for_cow_worker(_job,p_evaluation) then
    return jsonb_build_object('completed',false);
  end if;
  _graph:=group_metric_graph_with_binding_receipts(app_public.group_metric_eval_delta_graph(_job));$a$);
  execute replace(definition,'  -- Bodyweight binds on the delta',$a$
  perform group_metric_publish_score_exceptions(_graph,p_evaluation->'score_exceptions',coalesce((p_evaluation->>'scorer_version')::integer,9));
  -- Bodyweight binds on the delta$a$);

  definition:=pg_get_functiondef('app_public.dev_wipe_my_data()'::regprocedure);
  if position('  delete from app_public.group_set_body_weight_bindings where member_user_id = _uid;' in definition)=0 then
    raise exception 'Data wipe anchor missing';
  end if;
  execute replace(definition,'  delete from app_public.group_set_body_weight_bindings where member_user_id = _uid;',
    E'  delete from app_public.group_metric_set_score_exceptions where member_user_id = _uid;\n  delete from app_public.group_set_body_weight_bindings where member_user_id = _uid;');
end $$;

-- Indexed set scores drive the week scan. Compare the source pins so a score
-- awaiting removal or recalculation cannot represent a newer upload. The
-- share receipt also covers a session admitted after its sets were uploaded.
create function app_public.group_cow_scored_sets(p_cow app_public.group_cows,p_baseline boolean)
returns table(member_id uuid,set_id text,definition_id text,metric text,score numeric,receipt timestamptz)
language sql stable set search_path=app_public,pg_temp as $$
  with bounds as (
    select (p_cow.start_context->>'rules_revision')::bigint as revision,
      (p_cow.start_context->>'scorer_version')::integer as scorer,
      case when p_baseline then '-9223372036854775808'::bigint else (app_public.group_cow_us(p_cow.starts_at)+999)/1000 end as from_ms,
      (app_public.group_cow_us(case when p_baseline then p_cow.starts_at else p_cow.ends_at end)+999)/1000 as to_ms
  ), scores as materialized (
    select sc.member_user_id,sc.set_id,sc.session_id,sc.session_exercise_id,sc.exercise_definition_id,
      sc.achieved_at_ms,sc.metric,sc.unit,sc.value,sc.performance,sc.source_mode_generation
    from app_public.group_metric_set_scores sc cross join bounds b
    where sc.group_exercise_id=p_cow.group_exercise_id and sc.rules_revision=b.revision and sc.scorer_version=b.scorer
      and sc.achieved_at_ms>=b.from_ms and sc.achieved_at_ms<b.to_ms and sc.counting and sc.metric in ('e1rm','volume')
    union all
    select ex.member_user_id,ex.set_id,ex.session_id,ex.session_exercise_id,ex.exercise_definition_id,
      ex.achieved_at_ms,ex.metric,ex.unit,coalesce(ex.value,'Infinity'::numeric),ex.performance,ex.source_mode_generation
    from app_public.group_metric_set_score_exceptions ex cross join bounds b
    where ex.group_exercise_id=p_cow.group_exercise_id and ex.rules_revision=b.revision and ex.scorer_version=b.scorer
      and ex.achieved_at_ms>=b.from_ms and ex.achieved_at_ms<b.to_ms
  )
  select sc.member_user_id,sc.set_id,sc.exercise_definition_id,sc.metric,sc.value,source.receipt
  from scores sc
  join app_public.group_cow_participants p on p.cow_id=p_cow.id and p.member_user_id=sc.member_user_id
  join app_public.group_memberships membership on membership.id=p.membership_id
  -- Keep the source checks as lookups for each indexed score. A flattened
  -- join can instead scan the full history to build hashes of source rows.
  join lateral (
    select greatest(es.server_received_at,s.server_received_at,se.server_received_at,ed.server_received_at,sh.shared_at,link.receipt) as receipt
    from app_public.group_session_shares sh
    join app_public.sessions s on s.owner_user_id=sc.member_user_id and s.id=sc.session_id
      and s.status='completed' and s.completed_at is not null and s.deleted_at is null and s.started_at=sc.achieved_at_ms
    join app_public.session_exercises se on se.owner_user_id=sc.member_user_id and se.id=sc.session_exercise_id
      and se.session_id=s.id and se.exercise_definition_id=sc.exercise_definition_id and se.deleted_at is null
      and not se.exclude_from_groups
    join app_public.exercise_sets es on es.owner_user_id=sc.member_user_id and es.id=sc.set_id
      and es.session_exercise_id=se.id and es.deleted_at is null
    join app_public.exercise_definitions ed on ed.owner_user_id=sc.member_user_id and ed.id=sc.exercise_definition_id
      and ed.deleted_at is null and ed.load_input_mode=sc.performance->>'source_load_input_mode'
    join app_public.group_set_facts f on f.member_user_id=sc.member_user_id and f.set_id=sc.set_id
      and f.live and f.performed and f.working is not false and f.evaluated_at>=es.server_received_at
      and f.fingerprint=app_public.group_legacy_set_fingerprint(es)
    join lateral (
      select min(l.server_received_at) as receipt from app_public.exercise_group_links l
      where l.owner_user_id=sc.member_user_id and l.exercise_definition_id=sc.exercise_definition_id
        and l.deleted_at is null and lower(l.group_id)=p_cow.group_id::text
        and lower(l.group_exercise_id)=p_cow.group_exercise_id::text
    ) link on link.receipt is not null
    where sh.group_id=p_cow.group_id and sh.member_user_id=sc.member_user_id and sh.session_id=sc.session_id
      and (p_baseline or es.server_received_at>=p_cow.starts_at)
      and sc.performance->>'weight_value' is not distinct from es.weight_value
      and sc.performance->>'reps_value' is not distinct from es.reps_value
      and sc.performance->>'performance_status' is not distinct from es.performance_status
      and sc.source_mode_generation=app_public.group_source_mode_generation(sc.member_user_id,sc.exercise_definition_id)
      and (not (p_cow.start_context->>'normalized')::boolean or exists(
        select 1 from app_public.group_set_body_weight_bindings b
        where b.member_user_id=sc.member_user_id and b.set_id=sc.set_id
          and b.context->>'body_weight_source'='reading'
          and b.source_key=app_public.group_set_body_weight_key(es,s.started_at)
          and b.reading_received_at<least(
            case when p_baseline then p_cow.starts_at else p_cow.ends_at end,coalesce(membership.cow_ended_at,membership.ended_at))
      ))
    offset 0
  ) source on source.receipt<least(case when p_baseline then p_cow.starts_at else p_cow.ends_at end,
    coalesce(membership.cow_ended_at,membership.ended_at))
  where sc.unit=app_public.group_competition_unit(sc.metric,(p_cow.start_context->>'normalized')::boolean);
$$;

create function app_public.group_cow_freeze_baseline(p_cow app_public.group_cows) returns void
language sql set search_path=app_public,pg_temp as $$
  with scores as materialized (
    select * from app_public.group_cow_scored_sets(p_cow,true) where metric='e1rm'
  ), best as (
    select member_id,max(score) as score from scores group by member_id
  ), winners as (
    select b.member_id,b.score,jsonb_agg(jsonb_build_object('set_id',s.set_id,'definition_id',s.definition_id)
      order by s.set_id collate "C") as refs
    from best b join scores s using(member_id,score) group by b.member_id,b.score
  )
  update app_public.group_cow_participants p set baseline_e1rm=w.score,baseline_refs=w.refs
    from winners w where p.cow_id=p_cow.id and p.member_user_id=w.member_id;
$$;

-- Match the existing binary-double arithmetic, including receipt-ordered
-- addition. Overflow is an unavailable metric rather than a failed read.
create function app_public.group_cow_add_volume(p_total double precision,p_value double precision)
returns double precision language plpgsql immutable strict set search_path=app_public,pg_temp as $$
begin
  if p_total<8e307 and p_value<8e307 then return p_total+p_value; end if;
  begin
    return p_total+p_value;
  exception when numeric_value_out_of_range then
    return 'Infinity'::double precision;
  end;
end $$;
create aggregate app_public.group_cow_sum_volume(double precision) (
  sfunc=app_public.group_cow_add_volume,stype=double precision,initcond='0'
);

create function app_public.group_cow_improvement(p_weekly double precision,p_baseline double precision)
returns double precision language plpgsql immutable strict set search_path=app_public,pg_temp as $$
begin
  if p_weekly='Infinity'::double precision or p_baseline='Infinity'::double precision then
    return 'Infinity'::double precision;
  end if;
  return (p_weekly/p_baseline-1)*100;
exception when numeric_value_out_of_range then
  if p_weekly<p_baseline then return -100; end if;
  return 'Infinity'::double precision;
end $$;
revoke all on function app_public.group_cow_add_volume(double precision,double precision),
  app_public.group_cow_sum_volume(double precision),app_public.group_cow_improvement(double precision,double precision)
  from public,anon,authenticated,service_role;

-- Group standings perform only aggregation here. Scores and units are the
-- existing comparison projections. The final and live readers share this
-- ranking, and the same current-disclosure projection handles either.
create function app_public.group_cow_score_rankings(p_cow app_public.group_cows) returns jsonb
language sql stable set search_path=app_public,pg_temp set extra_float_digits=3 as $$
  with weekly as materialized (
    select * from app_public.group_cow_scored_sets(p_cow,false)
  ), maxima as (
    select member_id,max(score) as score from weekly where metric='e1rm' group by member_id
  ), best as (
    select w.member_id,'e1rm'::text as metric,m.score,min(w.receipt) as receipt,
      jsonb_agg(jsonb_build_object('set_id',w.set_id,'definition_id',w.definition_id)
        order by w.set_id collate "C") as refs
    from maxima m join weekly w using(member_id,score) where w.metric='e1rm'
    group by w.member_id,m.score
  ), totals as (
    select member_id,'volume'::text as metric,
      app_public.group_cow_sum_volume(score::double precision order by receipt,set_id collate "C") as score,max(receipt) as receipt,
      jsonb_agg(jsonb_build_object('set_id',set_id,'definition_id',definition_id) order by set_id collate "C") as refs
    from weekly where metric='volume' group by member_id
  ), scores as (
    select member_id,metric,score::double precision,receipt,refs from best
    union all select * from totals
    union all
    select p.member_user_id,'improvement',
      case when p.baseline_e1rm='Infinity'::numeric or b.score='Infinity'::numeric then 'Infinity'::double precision
        else app_public.group_cow_improvement(b.score::double precision,p.baseline_e1rm::double precision) end,
      b.receipt,b.refs||p.baseline_refs
    from app_public.group_cow_participants p left join best b on b.member_id=p.member_user_id
    where p.cow_id=p_cow.id and (b.score='Infinity'::numeric or p.baseline_e1rm='Infinity'::numeric
      or (b.score is not null and p.baseline_e1rm>0))
  ), ordered as (
    select *,case when p_cow.shared_places then rank() over(partition by metric order by score desc)
      else row_number() over(partition by metric order by score desc,receipt,member_id) end as place
    from scores where abs(score)<'Infinity'::double precision
  )
  select coalesce(jsonb_agg(jsonb_build_object('metric',m.metric,
    'unit',case when m.metric='improvement' then 'percent'
      else app_public.group_competition_unit(m.metric,(p_cow.start_context->>'normalized')::boolean) end,
    'entries',coalesce((select jsonb_agg(jsonb_build_object('memberId',x.member_id,'value',x.score,
      'rank',x.place,'sources',x.refs) order by x.score desc,x.receipt,x.member_id) from ordered x where x.metric=m.metric),'[]'),
    'unavailableMemberIds',coalesce((select jsonb_agg(s.member_id order by s.member_id)
      from scores s where s.metric=m.metric and abs(s.score)>='Infinity'::double precision),'[]'))
    order by m.ordinal),'[]')
  from unnest(p_cow.metrics) with ordinality m(metric,ordinal);
$$;

create function app_public.group_cow_score_state(p_cow app_public.group_cows) returns text
language sql stable set search_path=app_public,pg_temp as $$
  select case when not coalesce((p_cow.start_context->>'available')::boolean,false)
    or (p_cow.context_changed_at>=p_cow.starts_at and p_cow.context_changed_at<p_cow.ends_at)
    or exists(select 1 from app_public.group_cow_contexts x
      where x.cow_id=p_cow.id and x.received_at>=p_cow.starts_at and x.received_at<p_cow.ends_at
        and (x.context-'scorer_version') is distinct from (p_cow.start_context-'scorer_version'))
    or exists(select 1 from app_public.group_cow_scorer_edges e
      where e.received_at>=p_cow.starts_at and e.received_at<p_cow.ends_at
        and e.version is distinct from (p_cow.start_context->>'scorer_version')::integer)
    then 'unavailable' else 'ready' end;
$$;

create or replace function app_public.group_cow_public_state(p_cow app_public.group_cows) returns text
language plpgsql stable security definer set search_path=app_public,pg_temp as $$
begin
  perform app_public.group_cow_reject_agent();
  if p_cow.finalized_at is not null then return p_cow.final_outcome; end if;
  if p_cow.baseline_frozen_at is null or p_cow.starts_at>statement_timestamp()
    or p_cow.ends_at<=statement_timestamp() then return 'pending'; end if;
  return app_public.group_cow_score_state(p_cow);
end $$;

-- The publication fingerprint pins the live pagination to the entire set of
-- scores and refs for the requested week. Final publications keep their IDs.
do $$
declare definition text;
begin
  definition:=pg_get_functiondef('app_public.group_cow_public_result(app_public.group_cows,text[],text,integer,boolean)'::regprocedure);
  if position('  publication:=case when state' in definition)=0 then
    raise exception 'CoW public result publication anchor missing';
  end if;
  execute replace(definition,'  publication:=case when state', $reader$  if p_cow.finalized_at is null and state<>'pending' then
    p_cow.live_rankings:=jsonb_build_object('rankings',
      case when state='ready' then app_public.group_cow_score_rankings(p_cow) else '[]'::jsonb end);
    p_cow.publication_id:=md5(p_cow.id::text||p_cow.revision::text||state||p_cow.live_rankings::text)::uuid;
  end if;
  publication:=case when state$reader$);

  definition:=pg_get_functiondef('app_public.group_cow_result_rows(app_public.group_cows,text)'::regprocedure);
  if position('where refs.cow_id=p_cow.id and refs.metric=p_metric' in definition)=0 then
    raise exception 'CoW disclosure source anchor missing';
  end if;
  execute replace(definition,'where refs.cow_id=p_cow.id and refs.metric=p_metric', $reader$
      where p_cow.finalized_at is not null and refs.cow_id=p_cow.id and refs.metric=p_metric
    union
    select m.member_user_id,refs.f->>'definition_id' from members m
      cross join lateral jsonb_array_elements(m.entry->'sources') refs(f) where p_cow.finalized_at is null$reader$);
end $$;

-- Inspect the owner locks already used by sync and workout writes. A close
-- can yield to an upload that started within the window without taking a
-- lock in its path. The ordinary queues cover committed work.
create function app_public.group_cow_scores_pending(p_cow app_public.group_cows) returns boolean
language plpgsql volatile set search_path=app_public,pg_temp as $$
begin
  -- Check owner locks first. If a transaction commits and drops its lock
  -- during this check, the following statement can see its queued work.
  if exists(
    select 1 from app_public.group_cow_participants p
    cross join lateral (select hashtextextended('exercise-merge:'||p.member_user_id::text,0) as key) owner_lock
    join pg_catalog.pg_locks l on l.locktype='advisory' and l.objsubid=1
      and l.classid=((owner_lock.key>>32)&4294967295)::oid and l.objid=(owner_lock.key&4294967295)::oid
    join pg_catalog.pg_stat_activity a on a.pid=l.pid
    where p.cow_id=p_cow.id and a.xact_start<p_cow.ends_at
      and a.datname=current_database() and a.pid<>pg_backend_pid()
  ) then return true; end if;

  return exists(select 1 from app_public.group_metric_eval_queue q
    where q.group_id=p_cow.group_id and q.group_exercise_id=p_cow.group_exercise_id and q.available_at<'infinity')
  or exists(select 1 from app_public.group_eval_queue q where q.kind='target'
    and q.group_id=p_cow.group_id and q.group_exercise_id=p_cow.group_exercise_id and q.available_at<'infinity')
  or exists(select 1 from app_public.group_cow_participants p
    join app_public.group_eval_queue q on q.member_user_id=p.member_user_id and q.kind='session'
    join app_public.group_session_shares sh on sh.group_id=p_cow.group_id and sh.member_user_id=p.member_user_id
      and sh.session_id=q.session_id
    where p.cow_id=p_cow.id and q.available_at<'infinity'
      and sh.session_started_at>=(app_public.group_cow_us(p_cow.starts_at)+999)/1000
      and sh.session_started_at<(app_public.group_cow_us(p_cow.ends_at)+999)/1000);
end
$$;

-- Run after the ordinary worker has published the group scores. Hold the
-- group row before its challenge (same order as management and publication).
create function app_public.group_cow_advance_one(p_cow app_public.group_cows,p_now timestamptz) returns text
language plpgsql set search_path=app_public,pg_temp as $$
declare c app_public.group_cows:=p_cow; context jsonb; scorer integer; outcome text; rankings jsonb;
begin
  if c.baseline_frozen_at is null then
    if exists(select 1 from app_public.group_metric_eval_queue q
      where q.group_id=c.group_id and q.group_exercise_id=c.group_exercise_id and q.available_at<'infinity') then
      update app_public.group_cows set available_at=p_now+interval '1 minute' where id=c.id;
      return 'deferred';
    end if;
    if c.start_high_water is null then
      select x.context into context from app_public.group_cow_contexts x
        where x.cow_id=c.id and x.received_at<c.starts_at order by x.received_at desc,x.id desc limit 1;
      perform 1 from app_public.group_eval_rules_state where singleton for share;
      select e.version into strict scorer from app_public.group_cow_scorer_edges e where e.received_at<c.starts_at
        order by e.received_at desc,e.id desc limit 1;
      context:=context||jsonb_build_object('scorer_version',scorer);
      insert into app_public.group_cow_participants(cow_id,member_user_id,membership_id,ended_at)
        select c.id,m.user_id,m.id,m.ended_at from app_public.group_memberships m
        where m.group_id=c.group_id and coalesce(m.cow_joined_at,m.joined_at)<=c.starts_at
          and (m.ended_at is null or coalesce(m.cow_ended_at,m.ended_at)>c.starts_at)
        on conflict do nothing;
      update app_public.group_cows set start_context=context,start_high_water=0 where id=c.id returning * into c;
    end if;
    if 'improvement'=any(c.metrics) and coalesce((c.start_context->>'available')::boolean,false) then
      perform app_public.group_cow_freeze_baseline(c);
    end if;
    update app_public.group_cows set baseline_frozen_at=p_now,available_at=c.ends_at,attempts=0,last_error=null
      where id=c.id;
    return 'started';
  end if;

  outcome:=app_public.group_cow_score_state(c);
  -- A pending publication can still contain a timely upload. A later edit
  -- can supersede that upload in the shared projection before we reach here.
  if outcome='ready' and app_public.group_cow_scores_pending(c) then
    update app_public.group_cows set end_high_water=coalesce(end_high_water,0),
      available_at=p_now+interval '1 minute' where id=c.id;
    return 'deferred';
  end if;
  rankings:='[]'::jsonb;
  if outcome='ready' then
    delete from app_public.group_cow_source_refs where cow_id=c.id;
    rankings:=app_public.group_cow_store_rankings(c.id,app_public.group_cow_score_rankings(c));
  end if;
  update app_public.group_cows set end_high_water=coalesce(end_high_water,0),finalized_at=p_now,
    final_outcome=outcome,final_rankings=rankings,publication_id=extensions.gen_random_uuid(),
    published_at=p_now,attempts=0,last_error=null where id=c.id;
  return 'finalized';
end $$;

create function app_public.group_cow_advance() returns jsonb
language plpgsql volatile security definer set search_path=app_public,pg_temp as $$
declare selected record; c app_public.group_cows; observed_at timestamptz; result text; failure text;
begin
  perform app_public.group_cow_reject_agent();
  for selected in select id,group_id from app_public.group_cows
    where cancelled_at is null and finalized_at is null and starts_at<=clock_timestamp()
      and available_at<=clock_timestamp()
    order by available_at,id limit 20
  loop
    perform 1 from app_public.groups where id=selected.group_id for no key update skip locked;
    if not found then continue; end if;
    select * into c from app_public.group_cows where id=selected.id for update skip locked;
    if not found then continue; end if;
    observed_at:=clock_timestamp();
    if c.cancelled_at is not null or c.finalized_at is not null or c.available_at>observed_at
      or c.starts_at>observed_at or (c.baseline_frozen_at is not null and c.ends_at>observed_at) then continue; end if;
    begin
      result:=app_public.group_cow_advance_one(c,observed_at);
    exception when others then
      get stacked diagnostics failure=returned_sqlstate;
      update app_public.group_cows set attempts=attempts+1,last_error=failure,
        available_at=observed_at+least(300,power(2,least(attempts+1,8)))*interval '1 second'
        where id=c.id;
      return jsonb_build_object('advanced',true,'failed',true);
    end;
    return jsonb_build_object('advanced',true,'done',result);
  end loop;
  return jsonb_build_object('advanced',false);
end $$;

-- Meet and CoW edges are serviced together after scoring. Each call locks
-- only one event's group and commits that event independently.
create function app_public.group_event_eval_advance(p_try_cow boolean) returns jsonb
language plpgsql security definer set search_path=app_public,pg_temp as $$
declare step jsonb;
begin
  if p_try_cow then
    step:=app_public.group_cow_advance();
    if (step->>'advanced')::boolean then return step||'{"kind":"cow"}'::jsonb; end if;
  end if;
  return app_public.group_meet_eval_advance()||'{"kind":"meet"}'::jsonb;
end $$;

revoke all on function app_public.group_cow_check_definition_time(),app_public.group_cow_record_context(),app_public.group_cow_advance(),
  app_public.group_cow_advance_one(app_public.group_cows,timestamptz),app_public.group_cow_score_state(app_public.group_cows),
  app_public.group_cow_scored_sets(app_public.group_cows,boolean),app_public.group_cow_freeze_baseline(app_public.group_cows),
  app_public.group_cow_score_rankings(app_public.group_cows),app_public.group_cow_scores_pending(app_public.group_cows),
  app_public.group_event_eval_advance(boolean)
  from public,anon,authenticated,service_role;
grant execute on function app_public.group_event_eval_advance(boolean) to service_role;

-- Replace the retired scorer pin only on unfinished challenges. Historical
-- context changes and the already-stored results keep their existing meaning.
update app_public.group_cow_contexts ctx set context=ctx.context||'{"scorer_version":9}'::jsonb
  from app_public.group_cows c where c.id=ctx.cow_id and c.cancelled_at is null and c.finalized_at is null;
update app_public.group_cows set start_context=start_context||'{"scorer_version":9}'::jsonb
  where cancelled_at is null and finalized_at is null and start_context is not null;

-- Refill sparse arithmetic exceptions for unfinished challenges before
-- their first shared baseline or final. Future publishing does this normally.
select app_public.group_metric_eval_enqueue(c.group_id,c.group_exercise_id,'rules')
from (select distinct group_id,group_exercise_id from app_public.group_cows
  where cancelled_at is null and finalized_at is null) c;

-- Switch open weeks at deploy. Reuse their roster and context when already
-- bound, then compute their baseline and live view from the shared scores.
update app_public.group_cows set available_at=greatest(starts_at,clock_timestamp()),claim_id=null,lease_until=null
  where cancelled_at is null and finalized_at is null;
