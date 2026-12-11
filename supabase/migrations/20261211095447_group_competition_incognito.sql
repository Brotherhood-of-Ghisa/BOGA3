-- The choice belongs to the occurrence. Old clients may omit it on updates.
alter table app_public.session_exercises add column exclude_from_groups boolean not null default false;

create function app_public.guard_block_visibility() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_table_name = 'session_exercises' then
    new.exclude_from_groups := old.exclude_from_groups;
  elsif old.session_exercise_id is distinct from new.session_exercise_id then
    -- Fail closed even with a deferred FK and a missing parent.
    if not exists (
      select 1 from app_public.session_exercises a join app_public.session_exercises b
        on a.exclude_from_groups = b.exclude_from_groups
      where a.owner_user_id = old.owner_user_id and a.id = old.session_exercise_id
        and b.owner_user_id = new.owner_user_id and b.id = new.session_exercise_id
    ) then
      raise exception 'VALIDATION: incompatible exercise blocks' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function app_public.guard_block_visibility() from public, anon, authenticated, service_role;
create trigger keep_block_visibility before update of exclude_from_groups on app_public.session_exercises
  for each row execute function app_public.guard_block_visibility();
create trigger keep_set_visibility before update of session_exercise_id on app_public.exercise_sets
  for each row execute function app_public.guard_block_visibility();

-- Preserve installed signatures, ACLs and the other protocol branches. Fail the
-- migration if an expected source (including a secondary join) has moved.
create function pg_temp.incognito_patch(fn text, anchor text, replacement text, expected int default 1)
returns void language plpgsql as $$
declare body text;
begin
  select pg_get_functiondef(p.oid) into strict body from pg_proc p
    where p.pronamespace = 'app_public'::regnamespace and proname = fn;
  if (length(body) - length(replace(body,anchor,''))) / length(anchor) <> expected then
    raise exception 'Unexpected source in % at %', fn, anchor;
  end if;
  execute replace(body,anchor,replacement);
end;
$$;

-- A pre-feature device would discard the privacy flag and could then
-- repeat a private workout as ordinary. Stop it before installing those
-- rows or advancing a cursor, including the alternate merge snapshot path.
create index session_exercises_incognito_owner on app_public.session_exercises(owner_user_id)
  where exclude_from_groups;
-- Check after materialising each read. Under READ COMMITTED a private
-- upload can commit between an early check and the page query, including
-- while a merge snapshot waits on the owner's write lock.
select pg_temp.incognito_patch('sync_pull', $a$  return jsonb_build_object(
    'entities', v_rows,$a$,
  $b$  if nullif(current_setting('request.headers',true),'')::jsonb->>'x-boga-incognito-sync' is distinct from '1'
    and (v_rows @> '[{"type":"session_exercises","fields":{"exclude_from_groups":true}}]'::jsonb
      or exists (select 1 from app_public.session_exercises where owner_user_id=auth.uid() and exclude_from_groups)) then
    raise exception 'UPDATE_REQUIRED: Incognito exercises require a newer app' using errcode='P0001';
  end if;
  return jsonb_build_object(
    'entities', v_rows,$b$);
select pg_temp.incognito_patch('exercise_merge_snapshot', '  token:=md5(seq::text||rows::text);',
  $b$  if nullif(current_setting('request.headers',true),'')::jsonb->>'x-boga-incognito-sync' is distinct from '1'
    and (rows @> '[{"type":"session_exercises","fields":{"exclude_from_groups":true}}]'::jsonb
      or exists (select 1 from app_public.session_exercises where owner_user_id=u and exclude_from_groups)) then
    raise exception 'UPDATE_REQUIRED: Incognito exercises require a newer app' using errcode='P0001';
  end if;
  token:=md5(seq::text||rows::text);$b$);

-- Only insert the new value. ON CONFLICT deliberately never assigns it.
select pg_temp.incognito_patch('sync_push', 'order_index, name, machine_name,',
  'order_index, name, machine_name, exclude_from_groups,');
select pg_temp.incognito_patch('sync_push', $a$_fields ->> 'machine_name',$a$,
  $b$_fields ->> 'machine_name', coalesce((_fields ->> 'exclude_from_groups')::boolean, false),$b$);
select pg_temp.incognito_patch('sync_pull', $a$'machine_name', sx.machine_name,$a$,
  $b$'machine_name', sx.machine_name, 'exclude_from_groups', sx.exclude_from_groups,$b$);
select pg_temp.incognito_patch('workout_resolve_missing', $a$candidate:=item->'saved'||$a$,
  $b$candidate:='{"exclude_from_groups":false}'::jsonb||(item->'saved')||$b$);
-- Keep ordinary proof digests byte-identical across deployment, including
-- already confirmed, pending deliveries. True must match explicitly.
select pg_temp.incognito_patch('notification_source_manifest','to_jsonb(se)-array[',
  $b$(case when se.exclude_from_groups then to_jsonb(se) else to_jsonb(se)-'exclude_from_groups' end)-array[$b$);
select pg_temp.incognito_patch('notification_confirm_completion', 'select jsonb_agg(x order by',
  $b$select jsonb_agg(case when x->>'type'='session_exercises' and x#>'{fields,exclude_from_groups}'='false'::jsonb
    then x#-'{fields,exclude_from_groups}' else x end order by$b$);

-- A definition-only agent write creates or matches an ordinary block. An
-- explicit id cannot bypass this restriction. Keep all rows for order allocation.
select pg_temp.incognito_patch('agent_workout_log', 'from app_public.session_exercises where owner_user_id=p_owner',
  'from app_public.session_exercises where not exclude_from_groups and owner_user_id=p_owner', 3);
select pg_temp.incognito_patch('agent_workout_mutate', 'and b.session_id=s.id and b.deleted_at is null;',
  'and b.session_id=s.id and b.deleted_at is null and not b.exclude_from_groups;');

-- Exclude hidden blocks at intake, before any links, baselines, score pins,
-- retained snapshots or eligibility decisions. Keep the session share and
-- activity freshness probes independent of scoring.
do $$
declare src record; body text;
begin
  for src in select * from (values
    ('group_metric_eval_source_graph',2), ('group_competition_certify',1),
    ('group_competition_display_performance',1), ('group_competition_set_display',2),
    ('group_legacy_certification_definition',1), ('group_metric_import_legacy_certifications',2),
    ('group_cow_source_snapshot',1), ('group_meet_live_sets',1), ('group_meet_records_json',1),
    ('group_meet_hides_kg',1), ('notification_context_source',1),
    ('notification_capture_comparison_from_graph',1), ('group_week_session_counts',1),
    ('group_eval_on_exercise_definition',1)
  ) as sources(fn,n) loop
    select pg_get_functiondef(p.oid) into strict body from pg_proc p
      where p.pronamespace='app_public'::regnamespace and proname=src.fn;
    if regexp_count(body, 'join (app_public\.)?session_exercises se\s+on ') <> src.n then
      raise exception 'Unexpected block joins in %',src.fn;
    end if;
    execute regexp_replace(body, '(join (app_public\.)?session_exercises se\s+on )',
      '\1not se.exclude_from_groups and ', 'g');
  end loop;
end;
$$;
select pg_temp.incognito_patch('group_week_session_counts','where se.owner_user_id = p_member',
  'where not se.exclude_from_groups and se.owner_user_id = p_member');
select pg_temp.incognito_patch('notification_session_targets','where owner_user_id=p_member',
  'where not exclude_from_groups and owner_user_id=p_member');
select pg_temp.incognito_patch('notification_session_targets','where se.owner_user_id=p_member',
  'where not se.exclude_from_groups and se.owner_user_id=p_member');

-- Still queue a session for sizing, without naming private definitions as
-- competitive targets. Whole-session jobs derive their targets from facts.
select pg_temp.incognito_patch('group_eval_on_session_exercise', 'new.exercise_definition_id',
  'case when not new.exclude_from_groups then new.exercise_definition_id end', 2);
select pg_temp.incognito_patch('group_eval_on_session_exercise', 'old.exercise_definition_id',
  'case when not old.exclude_from_groups then old.exercise_definition_id end', 2);
select pg_temp.incognito_patch('group_eval_on_exercise_set', '_new.exercise_definition_id',
  'case when not _new.exclude_from_groups then _new.exercise_definition_id end', 2);
select pg_temp.incognito_patch('group_eval_on_exercise_set', '_old.exercise_definition_id',
  'case when not _old.exclude_from_groups then _old.exercise_definition_id end', 2);

-- Keep the full personal graph for sync and completion proof. Only the worker
-- can see the separate sizing inputs. Even a previous worker reads safe sets.
select pg_temp.incognito_patch('group_eval_session_rows','where se.owner_user_id=p_member_user_id',
  'where not se.exclude_from_groups and se.owner_user_id=p_member_user_id');
select pg_temp.incognito_patch('group_eval_session_rows',$a$'sets',case$a$,
  $b$'incognito_sets',coalesce((
      select jsonb_agg(jsonb_build_object('session_exercise_id',se.id,
        'weight_value',es.weight_value,'reps_value',es.reps_value,'recording_mode',es.recording_mode,
        'duration_sec',es.duration_sec,'performance_status',es.performance_status))
      from app_public.session_exercises se join app_public.exercise_sets es
        on es.owner_user_id=se.owner_user_id and es.session_exercise_id=se.id
      where se.owner_user_id=s.owner_user_id and se.session_id=s.id and se.exclude_from_groups
        and s.deleted_at is null and se.deleted_at is null and es.deleted_at is null),'[]'::jsonb),
    'sets',case$b$);

-- No exact count, per-set event or public table read. A null size retains the
-- random draw for undo, tombstone recovery and regrowth.
create table app_public.group_incognito_blocks (
  member_user_id uuid not null references auth.users(id) on delete cascade,
  block_id text not null,
  session_id text not null,
  size text check (size in ('short','medium','tall')),
  variant smallint not null default floor(random()*256)::smallint check (variant between 0 and 255),
  primary key(member_user_id,block_id)
);
create index group_incognito_session on app_public.group_incognito_blocks(member_user_id,session_id);
alter table app_public.group_incognito_blocks enable row level security;
revoke all on app_public.group_incognito_blocks from public,anon,authenticated,service_role;

select pg_temp.incognito_patch('dev_wipe_my_data','delete from app_public.session_exercises where owner_user_id = _uid;',
  'delete from app_public.group_incognito_blocks where member_user_id = _uid;
  delete from app_public.session_exercises where owner_user_id = _uid;');

-- The existing completion holds the job lock through commit and rejects a
-- stale generation. Publication and fact replacement succeed or roll back together.
alter function app_public.group_eval_complete(bigint,bigint,jsonb) rename to group_eval_complete_facts;
revoke all on function app_public.group_eval_complete_facts(bigint,bigint,jsonb) from public,anon,authenticated,service_role;
create function app_public.group_eval_complete(p_job_id bigint,p_generation bigint,p_facts jsonb,p_bands jsonb default null)
returns jsonb language plpgsql security definer set search_path = app_public,pg_temp as $$
declare job app_public.group_eval_queue; result jsonb;
begin
  select * into job from app_public.group_eval_queue where id=p_job_id for update;
  if job.kind='session' and job.generation=p_generation and p_bands is null and (
    exists (select 1 from app_public.session_exercises se where se.owner_user_id=job.member_user_id
      and se.session_id=job.session_id and se.exclude_from_groups)
    or exists (select 1 from app_public.group_incognito_blocks b
      where b.member_user_id=job.member_user_id and b.session_id=job.session_id)
  ) then
    -- A worker from before the migration must not acknowledge a sizing job.
    raise exception 'UPDATE_REQUIRED: evaluator cannot publish private blocks' using errcode='P0001';
  end if;
  result := app_public.group_eval_complete_facts(p_job_id,p_generation,p_facts);
  if job.kind='session' and p_bands is not null and (result->>'completed')::boolean then
    update app_public.group_incognito_blocks b set size=null
      where b.member_user_id=job.member_user_id and b.session_id=job.session_id and b.size is not null
        and not (p_bands ? b.block_id);
    insert into app_public.group_incognito_blocks as b(member_user_id,session_id,block_id,size)
      select se.owner_user_id,se.session_id,se.id,x.value
      from jsonb_each_text(p_bands) x join app_public.session_exercises se
        on se.owner_user_id=job.member_user_id and se.id=x.key and se.session_id=job.session_id
      where se.exclude_from_groups and se.deleted_at is null
      on conflict(member_user_id,block_id) do update set size=excluded.size,session_id=excluded.session_id
      where (b.size,b.session_id) is distinct from (excluded.size,excluded.session_id);
  end if;
  return result;
end;
$$;
revoke all on function app_public.group_eval_complete(bigint,bigint,jsonb,jsonb) from public,anon,authenticated;
grant execute on function app_public.group_eval_complete(bigint,bigint,jsonb,jsonb) to service_role;

-- Both legacy builders omit private rows before loading definitions or sets.
select pg_temp.incognito_patch('group_competition_session_exercises','where se.owner_user_id=p_member',
  'where not se.exclude_from_groups and se.owner_user_id=p_member');
select pg_temp.incognito_patch('group_competition_session_exercises_v2','where se.owner_user_id=p_member',
  'where not se.exclude_from_groups and se.owner_user_id=p_member');

alter function app_public.group_competition_session_exercises_v2(uuid[],uuid,text)
  rename to group_ordinary_session_exercises;
create function app_public.group_competition_session_exercises_v2(p_groups uuid[],p_member uuid,p_session text)
returns jsonb language sql stable set search_path = '' as $$
  with ordinary as materialized (
    select app_public.group_ordinary_session_exercises(p_groups,p_member,p_session) as items
  )
  select case when coalesce(nullif(current_setting('request.headers',true),'')::jsonb->>'x-boga-group-incognito','')='1'
    then (select coalesce(jsonb_agg(item order by position,block_id collate "C"),'[]'::jsonb) from (
      select v as item,(v->>'order_index')::int as position,v->>'session_exercise_id' as block_id
        from jsonb_array_elements(items) v
      union all
      select jsonb_build_object('visibility','incognito','size',b.size,'variant',b.variant),se.order_index,se.id
        from app_public.group_incognito_blocks b join app_public.session_exercises se
          on se.owner_user_id=b.member_user_id and se.id=b.block_id and se.session_id=b.session_id
        where b.member_user_id=p_member and b.session_id=p_session and b.size is not null
          and se.exclude_from_groups and se.deleted_at is null
    ) ordered)
    else items end from ordinary;
$$;
revoke all on function app_public.group_competition_session_exercises_v2(uuid[],uuid,text)
  from public,anon,authenticated,service_role;

-- Positive capability: the app can only push a private parent to a server
-- that installed every exclusion above. The normal owner checks still apply.
create function app_public.sync_push_incognito(entities jsonb)
returns jsonb language sql security invoker set search_path = '' as $$
  select app_public.sync_push(entities);
$$;
revoke all on function app_public.sync_push_incognito(jsonb) from public,anon;
grant execute on function app_public.sync_push_incognito(jsonb) to authenticated;
create function app_public.exercise_merge_save_incognito_conflict(p_type text,p_row jsonb)
returns text language sql security invoker set search_path = '' as $$
  select app_public.exercise_merge_save_conflict(p_type,p_row);
$$;
revoke all on function app_public.exercise_merge_save_incognito_conflict(text,jsonb) from public,anon;
grant execute on function app_public.exercise_merge_save_incognito_conflict(text,jsonb) to authenticated;
notify pgrst,'reload schema';
