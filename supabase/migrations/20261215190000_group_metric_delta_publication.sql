-- Incremental comparison publication: work proportional to the change.
--
-- A comparison job (one per group exercise, as before) now carries a delta:
-- the sets that changed and the members whose whole reach changed, in
-- group_metric_eval_delta. Coalescing unions deltas; a full_rebuild mark
-- absorbs them. A delta job prepares only its partial graph (the changed sets
-- the comparison still reaches, plus each changed member's held sets: active
-- certifications, unvoided records and current entries), and its publication
-- rebuilds that partial graph under the publisher's locks as its fence (each
-- set's fingerprints and source-mode generation are in its token), diffs and
-- writes those sets' scores, applies only the changed members, and binds
-- bodyweight for the delta's sets. Full jobs, a revision's first publication
-- and frozen comparisons keep group_metric_eval_rebuild. Certify checks the
-- one set's live fingerprints and generation instead of the whole graph.
-- Every changed definition below was re-read live with pg_get_functiondef.

-- 1. The delta. A null set_id means the member's whole reach (link, unlink,
-- share or membership). Rows cascade with their job.
create table app_public.group_metric_eval_delta (
  job_id bigint not null references app_public.group_metric_eval_queue(id) on delete cascade,
  member_user_id uuid not null,
  set_id text,
  constraint group_metric_eval_delta_key unique nulls not distinct (job_id, member_user_id, set_id)
);
alter table app_public.group_metric_eval_delta enable row level security;
revoke all on table app_public.group_metric_eval_delta from public, anon, authenticated, service_role;

-- A partial graph probes each member's sessions in progress.
create index sessions_owner_active_idx on app_public.sessions (owner_user_id) where status = 'active';

-- Jobs queued before this migration carry no delta: they rebuild in full.
update app_public.group_metric_eval_queue set full_rebuild = true where not full_rebuild;

-- 2. Enqueue with a delta. A null member (the old three-argument callers:
-- rules edits, unarchive, witness merges) or a rules, load-mode or
-- compatibility cause marks the job a full rebuild. A null set list is the
-- member's whole reach; an empty one adds nothing (the job still publishes,
-- and publishes nothing). More than a thousand keys become a full rebuild.
create function app_public.group_metric_eval_enqueue(p_group_id uuid, p_group_exercise_id uuid, p_cause text,
  p_member_user_id uuid, p_set_ids text[])
 returns boolean
 language plpgsql
 security definer
 set search_path to 'app_public', 'pg_temp'
as $function$
declare _job bigint; _full boolean;
begin
  if p_cause is null or not (p_cause = any(array[
    'set', 'link', 'load_mode', 'compatibility', 'rules', 'certification', 'membership'])) then
    raise exception 'VALIDATION: invalid group evaluation cause' using errcode = 'P0001';
  end if;
  if not exists (select 1 from app_public.group_exercises ge
    join app_public.groups g on g.id = ge.group_id
    where ge.id = p_group_exercise_id and ge.group_id = p_group_id
      and ge.archived_at is null and g.deleted_at is null) then
    return false;
  end if;
  insert into app_public.group_metric_eval_queue as q (group_id, group_exercise_id, causes, full_rebuild)
  values (p_group_id, p_group_exercise_id, array[p_cause],
    p_member_user_id is null or p_cause in ('rules', 'load_mode', 'compatibility'))
  on conflict (group_exercise_id) do update set
    generation = q.generation + 1,
    causes = (select array_agg(distinct c order by c) from unnest(q.causes || excluded.causes) c),
    full_rebuild = q.full_rebuild or excluded.full_rebuild,
    attempts = 0, available_at = now(), last_sqlstate = null
  returning id, full_rebuild into _job, _full;
  -- Preserve an in-flight claim. Its stale completion will release the lease;
  -- if that worker vanished the bounded lease permits another worker to claim.
  if not _full then
    if p_set_ids is null then
      delete from app_public.group_metric_eval_delta d
        where d.job_id = _job and d.member_user_id = p_member_user_id and d.set_id is not null;
      insert into app_public.group_metric_eval_delta (job_id, member_user_id, set_id)
        values (_job, p_member_user_id, null) on conflict do nothing;
    elsif not exists (select 1 from app_public.group_metric_eval_delta d
        where d.job_id = _job and d.member_user_id = p_member_user_id and d.set_id is null) then
      insert into app_public.group_metric_eval_delta (job_id, member_user_id, set_id)
        select _job, p_member_user_id, s from unnest(p_set_ids) s where s is not null
        on conflict do nothing;
    end if;
    if (select count(*) from (select 1 from app_public.group_metric_eval_delta d
        where d.job_id = _job limit 1001) x) > 1000 then
      update app_public.group_metric_eval_queue set full_rebuild = true where id = _job;
      _full := true;
    end if;
  end if;
  if _full then
    delete from app_public.group_metric_eval_delta where job_id = _job;
  end if;
  return true;
end;
$function$;

create or replace function app_public.group_metric_eval_enqueue(p_group_id uuid, p_group_exercise_id uuid, p_cause text)
 returns boolean
 language sql
 security definer
 set search_path to 'app_public', 'pg_temp'
as $function$
  select app_public.group_metric_eval_enqueue(p_group_id, p_group_exercise_id, p_cause, null, null);
$function$;

-- 3. The evaluator's per-target enqueue passes its member and, for a session
-- job, the session's sets under the definitions it re-applied.
create function app_public.group_eval_apply(p_group_id uuid, p_member_user_id uuid, p_group_exercise_id uuid,
  p_causes text[], p_set_ids text[])
 returns void
 language plpgsql
 security definer
 set search_path to 'app_public', 'pg_temp'
as $function$
declare _cause text;
begin
  foreach _cause in array p_causes loop
    perform app_public.group_metric_eval_enqueue(p_group_id, p_group_exercise_id, _cause, p_member_user_id, p_set_ids);
  end loop;
end;
$function$;

-- Live definition from 20260927073000_m27_group_metrics.sql: the member's whole reach.
create or replace function app_public.group_eval_apply(p_group_id uuid, p_member_user_id uuid, p_group_exercise_id uuid, p_causes text[])
 returns void
 language sql
 security definer
 set search_path to 'app_public', 'pg_temp'
as $function$
  select app_public.group_eval_apply(p_group_id, p_member_user_id, p_group_exercise_id, p_causes, null);
$function$;

-- Live definition, with the session's sets passed to each target.
CREATE OR REPLACE FUNCTION app_public.group_eval_complete_facts(p_job_id bigint, p_generation bigint, p_facts jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app_public', 'pg_temp'
AS $function$
declare
  _job app_public.group_eval_queue;
  _defs text[];
  _sets text[];
  _targets jsonb;
  _target record;
begin
  select q.* into _job from app_public.group_eval_queue q where q.id = p_job_id for update;
  if not found then
    raise exception 'NOT_FOUND: evaluator job not found' using errcode = 'P0001';
  end if;

  if _job.generation <> p_generation then
    update app_public.group_eval_queue set claimed_until = null where id = _job.id;
    return jsonb_build_object('job_id', _job.id, 'completed', false, 'targets', '[]'::jsonb);
  end if;

  if _job.kind = 'session' then
    if p_facts is null or jsonb_typeof(p_facts) <> 'array' then
      raise exception 'VALIDATION: a session job needs a facts array' using errcode = 'P0001';
    end if;

    -- A whole-session job re-applies every exercise in the session before and
    -- after (a changed exercise re-applies the target it left and the one it
    -- joined). A per-definition job re-applies the definitions its writes
    -- touched, plus those of facts this completion drops (a hard-deleted set).
    select coalesce(array_agg(distinct d.id), '{}') into _defs
      from (
        select f.exercise_definition_id as id
          from app_public.group_set_facts f
         where f.member_user_id = _job.member_user_id and f.session_id = _job.session_id
           and (_job.exercise_definition_ids is null
                or not exists (select 1 from jsonb_array_elements(p_facts) e where e ->> 'set_id' = f.set_id))
        union
        select e ->> 'exercise_definition_id'
          from jsonb_array_elements(p_facts) e
         where _job.exercise_definition_ids is null
        union
        select unnest(_job.exercise_definition_ids)
      ) d
     where d.id is not null;

    -- The sets under those definitions, before and after this completion
    -- (a moved or hard-deleted set keeps its identity for the checks below).
    -- They are also the comparison delta each target below receives.
    select coalesce(array_agg(distinct x.set_id), '{}') into _sets
      from (
        select f.set_id from app_public.group_set_facts f
         where f.member_user_id = _job.member_user_id and f.session_id = _job.session_id
           and f.exercise_definition_id = any(_defs)
        union
        select e ->> 'set_id' from jsonb_array_elements(p_facts) e
         where e ->> 'exercise_definition_id' = any(_defs)
      ) x;

    delete from app_public.group_set_facts f
     where f.member_user_id = _job.member_user_id
       and f.session_id = _job.session_id
       and not exists (select 1 from jsonb_array_elements(p_facts) e where e ->> 'set_id' = f.set_id);

    insert into app_public.group_set_facts as f (
      member_user_id, set_id, session_id, session_exercise_id, exercise_definition_id,
      exercise_order_index, set_order_index, performed, live, weight_kg, reps, e1rm_kg, working,
      achieved_at_ms, fingerprint, rules_version, evaluated_at
    )
    select _job.member_user_id, r.set_id, _job.session_id, r.session_exercise_id, r.exercise_definition_id,
           r.exercise_order_index, r.set_order_index, r.performed, r.live, r.weight_kg, r.reps, r.e1rm_kg, r.working,
           r.achieved_at_ms, r.fingerprint, r.rules_version, now()
      from jsonb_to_recordset(p_facts) as r(
        set_id text, session_exercise_id text, exercise_definition_id text,
        exercise_order_index integer, set_order_index integer, performed boolean, live boolean,
        weight_kg double precision, reps numeric, e1rm_kg double precision, working boolean,
        achieved_at_ms bigint, fingerprint text, rules_version integer)
    on conflict (member_user_id, set_id) do update set
      session_id             = excluded.session_id,
      session_exercise_id    = excluded.session_exercise_id,
      exercise_definition_id = excluded.exercise_definition_id,
      exercise_order_index   = excluded.exercise_order_index,
      set_order_index        = excluded.set_order_index,
      performed              = excluded.performed,
      live                   = excluded.live,
      weight_kg              = excluded.weight_kg,
      reps                   = excluded.reps,
      e1rm_kg                = excluded.e1rm_kg,
      working                = excluded.working,
      achieved_at_ms         = excluded.achieved_at_ms,
      fingerprint            = excluded.fingerprint,
      rules_version          = excluded.rules_version,
      evaluated_at           = excluded.evaluated_at;

    -- Only targets these definitions reach: a live link, current board state
    -- linked to one at its last apply, or an active certification or unvoided
    -- record card on one of their sets (unlinking keeps both, and a correction
    -- must still end them).
    select coalesce(jsonb_agg(jsonb_build_object('group_id', t.group_id, 'group_exercise_id', t.group_exercise_id)
                              order by t.group_id, t.group_exercise_id), '[]'::jsonb)
      into _targets
      from jsonb_to_recordset(app_public.group_eval_session_targets(_job.member_user_id, _job.session_id, _defs))
             as t(group_id uuid, group_exercise_id uuid)
     where exists (
             select 1 from app_public.exercise_group_links l
              where l.owner_user_id = _job.member_user_id and l.deleted_at is null
                and l.exercise_definition_id = any(_defs)
                and app_public.group_eval_try_uuid(l.group_id) = t.group_id
                and app_public.group_eval_try_uuid(l.group_exercise_id) = t.group_exercise_id)
        or exists (
             select 1 from app_public.group_metric_board_state st
               join app_public.group_exercises ge on ge.id = st.group_exercise_id and ge.rules_revision = st.rules_revision
              where st.group_exercise_id = t.group_exercise_id and st.member_user_id = _job.member_user_id
                and st.linked_definition_ids && _defs)
        or exists (
             select 1 from app_public.group_metric_certifications c
              where c.group_exercise_id = t.group_exercise_id and c.member_user_id = _job.member_user_id
                and c.ended_at is null and c.set_id = any(_sets))
        or exists (
             select 1 from app_public.group_events r
              where r.group_exercise_id = t.group_exercise_id and r.member_user_id = _job.member_user_id
                and r.kind = 'record' and r.set_id = any(_sets)
                and not exists (select 1 from app_public.group_events v
                                 where v.related_event_id = r.id and v.kind = 'record_voided'));
  else
    _targets := case
      when app_public.group_eval_target_is_live(_job.member_user_id, _job.group_id, _job.group_exercise_id)
        then jsonb_build_array(jsonb_build_object(
               'group_id', _job.group_id, 'group_exercise_id', _job.group_exercise_id))
      else '[]'::jsonb
    end;
  end if;

  for _target in
    select t.group_id, t.group_exercise_id
      from jsonb_to_recordset(_targets) as t(group_id uuid, group_exercise_id uuid)
  loop
    -- A session job hands on its sets; a target job (link, certification,
    -- membership) the member's whole reach.
    perform app_public.group_eval_apply(_target.group_id, _job.member_user_id, _target.group_exercise_id, _job.causes,
      case when _job.kind = 'session' then _sets end);
  end loop;

  delete from app_public.group_eval_queue where id = _job.id;
  return jsonb_build_object('job_id', _job.id, 'completed', true, 'targets', _targets);
end;
$function$;

-- 4. Isolated enqueues name the member and sets they change.
create function app_public.group_metric_enqueue_isolated(p_group uuid, p_exercise uuid, p_cause text, p_actor uuid,
  p_member uuid, p_set_ids text[])
 returns void
 language plpgsql
 security definer
 set search_path to 'app_public', 'pg_temp'
as $function$
declare _queued boolean:=false; _code text;
begin
  begin
    _queued:=app_public.group_metric_eval_enqueue(p_group,p_exercise,p_cause,p_member,p_set_ids);
  exception when others then
    get stacked diagnostics _code=returned_sqlstate;
    perform app_public.group_eval_log_failure('group.eval_enqueue_failed',p_actor,
      jsonb_build_object('group_id',p_group,'group_exercise_id',p_exercise,'kind','exercise','sqlstate',_code));
  end;
  if _queued then perform app_public.group_eval_kick_once(p_actor); end if;
end;
$function$;

-- The four-argument form names no member: a full rebuild.
create or replace function app_public.group_metric_enqueue_isolated(p_group uuid, p_exercise uuid, p_cause text, p_actor uuid)
 returns void
 language sql
 security definer
 set search_path to 'app_public', 'pg_temp'
as $function$
  select app_public.group_metric_enqueue_isolated(p_group, p_exercise, p_cause, p_actor, null, null);
$function$;

-- Live definition (20261008160000 and later patches): a leaving member's own job.
create or replace function app_public.group_metric_on_membership_end()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'app_public', 'pg_temp'
as $function$
declare exercise uuid;
begin
  for exercise in select id from group_exercises where group_id=new.group_id and archived_at is null order by id loop
    perform group_metric_enqueue_isolated(new.group_id,exercise,'membership',new.user_id,new.user_id,null);
  end loop;
  return null;
end $function$;

-- 4b. A member's apply settles in one call: a record it writes or extends
-- takes the rescore baseline the member's next apply would give it. Live
-- definition (20261023091259 and later patches) with that last step added.
CREATE OR REPLACE FUNCTION app_public.group_metric_apply_member(p_group_id uuid, p_member_user_id uuid, p_group_exercise_id uuid, p_rules_revision bigint, p_graph jsonb, p_silent boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app_public', 'pg_temp'
AS $function$
declare
  _membership_id uuid;
  _baseline_by   jsonb := '{}'::jsonb;
  _retract_prev  jsonb := '{}'::jsonb;
  _carry         jsonb := '[]'::jsonb;
  _delete_record boolean;
  _lc            record;
  _now_ms        bigint := floor(extract(epoch from now()) * 1000)::bigint;
  _metrics       text[];
  _metric        text;

  _prev_links    text[];
  _cur_links     text[];
  _old_by        jsonb;
  _new_by        jsonb;
  _old_leader_by jsonb := '{}'::jsonb;
  _old_rank_by   jsonb := '{}'::jsonb;
  _class_by      jsonb := '{}'::jsonb;
  _rollback_by   jsonb := '{}'::jsonb;
  _record_ids    jsonb := '{}'::jsonb;
  _void_ids      jsonb := '{}'::jsonb;
  _kept          uuid[] := '{}';
  _voids         jsonb := '[]'::jsonb;
  _o             jsonb;
  _n             jsonb;
  _class         text;
  _rec           record;
  _c             record;
  _counts        boolean;
  _boards        jsonb;
  _set_id        text;
  _id            uuid;
  _link_id       uuid;
  _unlink_id     uuid;
  _effects       jsonb;
  _before        jsonb;
  _after         jsonb;
  _reason        text;
  _related       uuid;
  -- T06
  _old_c_by        jsonb;
  _old_c_leader_by jsonb := '{}'::jsonb;
  _prev_certs      uuid[];
  _cur_certs       uuid[];
  _certs_changed   boolean;
  _cert_id         uuid;
  _source jsonb;
  _source_rules_only boolean:=coalesce((p_graph->>'source_rules_only')::boolean,false);
  _baseline jsonb;
  _prior jsonb;
  _board jsonb;
begin
  -- The publisher holds group -> advisory -> queue locks and has checked the
  -- complete graph token. Do not acquire source-row locks in this member loop.
  select (m ->> 'membership_id')::uuid into _membership_id
    from jsonb_array_elements(p_graph -> 'members') m
    where m ->> 'member_user_id' = p_member_user_id::text;
  if _membership_id is null then return; end if;
  _metrics := case when p_graph->'rules'->>'default_metric'='seconds' then array['seconds'] else array['volume','e1rm'] end;

  -- T06: the Certified boards before this apply (stored entries, as the All
  -- boards: a certification ended since the last apply still leads here, so
  -- its lead change is written by the lifter's own apply, exactly once).
  select coalesce(jsonb_object_agg(e.metric, to_jsonb(e)), '{}'::jsonb) into _old_c_by
    from app_public.group_metric_board_entries e
   where e.group_exercise_id = p_group_exercise_id and e.rules_revision = p_rules_revision and e.member_user_id = p_member_user_id and e.certified;
  foreach _metric in array _metrics loop
    _old_c_leader_by := _old_c_leader_by || jsonb_build_object(_metric,
      app_public.group_metric_holder_json(
        app_public.group_metric_certified_leader(p_group_exercise_id, p_rules_revision, _metric, p_member_user_id)));
  end loop;

  -- Raw metric pins validate the observation even if the current target rule
  -- makes that metric ineligible. A coefficient-only change never voids a pin.
  update app_public.group_metric_certifications c
    set ended_at = greatest(now(),c.certified_at),end_reason = 'voided'
    where c.group_exercise_id = p_group_exercise_id and c.member_user_id = p_member_user_id
      and c.ended_at is null and not exists (
        select 1 from jsonb_array_elements(p_graph -> 'sets') r
        where r ->> 'member_user_id' = c.member_user_id::text and r ->> 'set_id' = c.set_id
          and (r ->> 'live')::boolean and r ->> 'observed_set_pin' = c.observed_set_pin
          and app_public.group_metric_certification_mode_matches(c)
          and (c.metric not in ('e1rm','volume') or r ->> 'reading_pin' is null or c.reading_pin is null
            or r ->> 'reading_pin' = c.reading_pin));

  perform app_public.group_competition_import_witnesses(p_group_id,p_group_exercise_id,p_member_user_id,p_graph);

  -- Rescore surviving observations, without changing their original audit.
  -- First activation of a reading dependency establishes a baseline; disabling
  -- it preserves that baseline without resolving a private reading while Off.
  update app_public.group_metric_certifications c set
    current_fingerprint=r -> 'fingerprints' ->> c.metric,
    reading_pin=case when c.metric in ('e1rm','volume') then coalesce(c.reading_pin,
      case when r->>'body_weight_source'='reading' then r->>'reading_pin' end) end
  from jsonb_array_elements(p_graph -> 'sets') r
  where c.group_exercise_id=p_group_exercise_id and c.member_user_id=p_member_user_id
    and c.ended_at is null and r ->> 'member_user_id'=c.member_user_id::text
    and r ->> 'set_id'=c.set_id;

  select s.certification_ids into _prev_certs
    from app_public.group_metric_board_state s
   where s.group_exercise_id = p_group_exercise_id and s.rules_revision = p_rules_revision and s.member_user_id = p_member_user_id;
  _prev_certs := coalesce(_prev_certs, '{}');
  select coalesce(array_agg(c.id order by c.id), '{}') into _cur_certs
    from app_public.group_metric_certifications c
   where c.group_exercise_id = p_group_exercise_id and c.member_user_id = p_member_user_id and c.ended_at is null;
  _certs_changed := _prev_certs is distinct from _cur_certs;

  select s.linked_definition_ids into _prev_links
    from app_public.group_metric_board_state s
   where s.group_exercise_id = p_group_exercise_id and s.rules_revision = p_rules_revision and s.member_user_id = p_member_user_id;
  _prev_links := coalesce(_prev_links, '{}');

  select coalesce(array_agg(l ->> 'exercise_definition_id' order by l ->> 'exercise_definition_id'),'{}')
    into _cur_links from jsonb_array_elements(p_graph -> 'members') m
    cross join lateral jsonb_array_elements(m -> 'links') l
    where m ->> 'member_user_id' = p_member_user_id::text;

  select coalesce(jsonb_object_agg(e.metric, to_jsonb(e)), '{}'::jsonb) into _old_by
    from app_public.group_metric_board_entries e
   where e.group_exercise_id = p_group_exercise_id and e.rules_revision = p_rules_revision and e.member_user_id = p_member_user_id and not e.certified;

  foreach _metric in array _metrics loop
    _old_leader_by := _old_leader_by || jsonb_build_object(_metric,
      app_public.group_metric_holder_json(app_public.group_metric_leader(p_group_exercise_id, p_rules_revision, _metric, false)));
    _old_rank_by := _old_rank_by || jsonb_build_object(_metric,
      app_public.group_metric_rank(p_group_exercise_id, p_rules_revision, _metric, false, p_member_user_id));
  end loop;

  select coalesce(jsonb_object_agg(c.metric, to_jsonb(c)), '{}'::jsonb) into _new_by
    from app_public.group_metric_compute(p_group_exercise_id, p_rules_revision, p_member_user_id, null) c;

    for _rec in select e.* from app_public.group_events e
      where e.kind='record' and e.contract_version=2
        and e.group_exercise_id=p_group_exercise_id and e.rules_revision=p_rules_revision
        and e.member_user_id=p_member_user_id
        and not exists(select 1 from app_public.group_events v
          where v.kind='record_voided' and v.related_event_id=e.id)
    loop
      select r into _source from jsonb_array_elements(p_graph->'sets') r
        where r->>'member_user_id'=p_member_user_id::text and r->>'set_id'=_rec.set_id;
      if _source is null or not (_source->>'live')::boolean then continue; end if;
      _baseline:='{}';
      for _board in select b from jsonb_array_elements(_rec.payload->'boards') b loop
        _metric:=_board->>'metric';
        _prior:=coalesce(_rec.rule_rescore_baseline->_metric,jsonb_build_object(
          'value',_board->'value','fingerprint',_board->>'fingerprint',
          'source_load_input_mode',_rec.payload->'performance'->>'source_load_input_mode'));
        if app_public.group_metric_graph_fingerprint(_source,p_graph->'rules',_metric,
          _prior->>'source_load_input_mode') is distinct from _prior->>'fingerprint' then continue; end if;
        _baseline:=_baseline || jsonb_build_object(_metric,jsonb_build_object(
          'value',(select s.value from app_public.group_metric_set_scores s
            where s.group_exercise_id=p_group_exercise_id and s.rules_revision=p_rules_revision
              and s.member_user_id=p_member_user_id and s.set_id=_rec.set_id and s.metric=_metric),
          'fingerprint',_source->'fingerprints'->>_metric,
          'source_load_input_mode',_source->>'source_load_input_mode'));
      end loop;
      if _baseline<>'{}'::jsonb then
        update app_public.group_events set rule_rescore_baseline=
          coalesce(rule_rescore_baseline,'{}'::jsonb) || _baseline where id=_rec.id;
      end if;
    end loop;

  -- Old ordinary winners are rescored by the TS kernel even when their raw
  -- set has since changed. This stops a decrease appearing to beat an old-unit baseline.
  foreach _metric in array _metrics loop
    _o := _old_by->_metric;
    select b into _prior from jsonb_array_elements(p_graph->'baseline_scores') b
      where b->>'member_user_id'=p_member_user_id::text and b->>'set_id'=_o->>'set_id'
        and b->>'metric'=_metric and b->>'fingerprint'=_o->>'fingerprint';
    if _prior is not null then
      _old_by := jsonb_set(_old_by,array[_metric],_o||jsonb_build_object('value',_prior->'value'));
    end if;
  end loop;

  if not p_silent and not _source_rules_only then
    -- 3. Provisional records.
    for _rec in
      select e.id, e.set_id, e.payload
        from app_public.group_events e
       where e.kind = 'record'
         and e.group_exercise_id = p_group_exercise_id and e.rules_revision = p_rules_revision
         and e.member_user_id = p_member_user_id
         and not exists (select 1 from app_public.group_events v
                          where v.kind = 'record_voided' and v.related_event_id = e.id)
         and exists (select 1 from jsonb_array_elements(p_graph -> 'sets') r
           where r ->> 'member_user_id' = p_member_user_id::text and r ->> 'set_id' = e.set_id
             and r ->> 'session_status' = 'active')
    loop
      select * into _c from app_public.group_metric_set_scores s
        where s.group_exercise_id = p_group_exercise_id and s.rules_revision = p_rules_revision
          and s.member_user_id = p_member_user_id and s.set_id = _rec.set_id and s.counting
        order by s.metric limit 1;
      _counts := found;
      _boards := '[]'::jsonb;
      if _counts then
        select coalesce(jsonb_agg(b || jsonb_build_object(
          'value',s.value,'unit',s.unit,'fingerprint',s.fingerprint,'group_record',false)
          order by b ->> 'metric'),'[]'::jsonb) into _boards
        from jsonb_array_elements(_rec.payload -> 'boards') b
        join app_public.group_metric_set_scores s on s.group_exercise_id = p_group_exercise_id
          and s.rules_revision = p_rules_revision and s.member_user_id = p_member_user_id
          and s.set_id = _rec.set_id and s.metric = b ->> 'metric' and s.counting
        where jsonb_typeof(b -> 'previous_value') = 'null' or s.value > (b ->> 'previous_value')::numeric;
      end if;

      _delete_record := jsonb_array_length(_boards) = 0;

      -- Its lead changes go with the record, or when the member no longer
      -- leads that board at the corrected value. When one was the board's
      -- latest history row, "before" rolls back to that row's previous leader.
      for _lc in
        select lc.id, lc.metric, lc.seq, lc.payload
          from app_public.group_events lc
         where lc.kind = 'lead_change' and not lc.certified and lc.related_event_id = _rec.id
      loop
        if _delete_record or not app_public.group_metric_would_lead(
             p_group_exercise_id, p_rules_revision, _lc.metric, p_member_user_id,
             (_new_by -> _lc.metric ->> 'value')::numeric,
             (_new_by -> _lc.metric ->> 'achieved_at_ms')::bigint) then
          if _lc.seq = (select max(l2.seq) from app_public.group_events l2
                         where l2.kind = 'lead_change' and l2.group_exercise_id = p_group_exercise_id and l2.rules_revision = p_rules_revision
                           and l2.metric = _lc.metric and not l2.certified) then
            _rollback_by := _rollback_by || jsonb_build_object(_lc.metric, _lc.payload -> 'previous');
          end if;
          delete from app_public.group_events where id = _lc.id;
        end if;
      end loop;

      if _delete_record then
        -- Record detection falls back to the best the record was set against.
        select _retract_prev || coalesce(jsonb_object_agg(b ->> 'metric', b -> 'previous_value'), '{}'::jsonb)
          into _retract_prev
          from jsonb_array_elements(_rec.payload -> 'boards') b
         where _old_by -> (b ->> 'metric') ->> 'set_id' = _rec.set_id;
        delete from app_public.group_events where id = _rec.id;
      else
        -- Updated in place, it stands at its new values: the settle step
        -- below takes its rescore baseline from them.
        update app_public.group_events
           set payload = payload || jsonb_build_object(
                 'boards', _boards, 'performance', _c.performance,
                 'achieved_at_ms', _c.achieved_at_ms, 'session_exercise_id', _c.session_exercise_id,
                 'exercise_definition_id', _c.exercise_definition_id),
               rule_rescore_baseline = null
         where id = _rec.id;
        _kept := _kept || _rec.id;
      end if;
    end loop;

    -- Final cards stand by their listed values, not by link eligibility.
    -- An equivalent raw edit refreshes the pins but still voids its attestation.
    for _rec in select e.* from app_public.group_events e
      where e.kind = 'record' and e.contract_version = 2
        and e.group_exercise_id = p_group_exercise_id and e.rules_revision = p_rules_revision
        and e.member_user_id = p_member_user_id
        and not exists (select 1 from app_public.group_events v
          where v.kind = 'record_voided' and v.related_event_id = e.id)
        and not exists (select 1 from jsonb_array_elements(p_graph -> 'sets') r
          where r ->> 'member_user_id' = p_member_user_id::text and r ->> 'set_id' = e.set_id
            and r ->> 'session_status' = 'active')
    loop
      select r into _source from jsonb_array_elements(p_graph -> 'sets') r
        where r ->> 'member_user_id' = p_member_user_id::text and r ->> 'set_id' = _rec.set_id;
      _reason := case when _source is null or not (_source ->> 'live')::boolean then 'deleted'
        when exists (select 1 from jsonb_array_elements(_rec.payload -> 'boards') b
          where (select s.value from app_public.group_metric_set_scores s
            where s.group_exercise_id=p_group_exercise_id and s.rules_revision=p_rules_revision
              and s.member_user_id=p_member_user_id and s.set_id=_rec.set_id and s.metric=b->>'metric')
            is distinct from case when _rec.rule_rescore_baseline ? (b->>'metric')
              then (_rec.rule_rescore_baseline->(b->>'metric')->>'value')::numeric
              else (b->>'value')::numeric end) then 'edited' end;
      if _reason is not null then
        _voids := _voids || jsonb_build_array(jsonb_build_object(
          'id',_rec.id,'set_id',_rec.set_id,'session_id',_rec.session_id,'reason',_reason,'payload',_rec.payload));
      elsif _rec.rule_rescore_baseline is not null then
        update app_public.group_events set rule_rescore_baseline=(
          select jsonb_object_agg(b->>'metric',jsonb_build_object(
            'value',s.value,'fingerprint',_source->'fingerprints'->>(b->>'metric'),
            'source_load_input_mode',_source->>'source_load_input_mode'))
          from jsonb_array_elements(_rec.payload->'boards') b
          left join app_public.group_metric_set_scores s on s.group_exercise_id=p_group_exercise_id
            and s.rules_revision=p_rules_revision and s.member_user_id=p_member_user_id
            and s.set_id=_rec.set_id and s.metric=b->>'metric') where id=_rec.id;
      else
        select s.* into _c from app_public.group_metric_set_scores s
          where s.group_exercise_id = p_group_exercise_id and s.rules_revision = p_rules_revision
            and s.member_user_id = p_member_user_id and s.set_id = _rec.set_id
          order by s.metric limit 1;
        update app_public.group_events set payload = payload || jsonb_build_object(
          'performance',_c.performance,'boards',(
            select jsonb_agg(b || jsonb_build_object('fingerprint',_source -> 'fingerprints' ->> (b ->> 'metric'))
              order by b ->> 'metric') from jsonb_array_elements(_rec.payload -> 'boards') b))
          where id = _rec.id;
      end if;
    end loop;

    -- 5. Attribute each All entry change.
    foreach _metric in array _metrics loop
      _o := _old_by -> _metric;
      _n := _new_by -> _metric;
      _class := null;
      -- The baseline a new winner must beat (here in _before, which the lead
      -- change step reuses): the old winner's value, or the previous best of
      -- a provisional record retracted in step 3.
      _before := case when _retract_prev ? _metric then _retract_prev -> _metric else _o -> 'value' end;
      if _before is not null and jsonb_typeof(_before) = 'null' then
        _before := null;
      end if;
      _baseline_by := _baseline_by || jsonb_build_object(_metric, coalesce(_before, 'null'::jsonb));
      if _o is null and _n is null then
        _class := null;
      elsif _o is not null and _n is not null and _o ->> 'set_id' = _n ->> 'set_id'
            and (_o ->> 'value')::numeric = (_n ->> 'value')::numeric then
        _class := null;
      elsif _n is not null
            and not ((_n ->> 'exercise_definition_id') = any(_prev_links))
            and (_n ->> 'set_created_at_ms')::bigint < coalesce((
                  select max((l ->> 'updated_at_ms')::bigint)
                    from jsonb_array_elements(p_graph -> 'members') m
                    cross join lateral jsonb_array_elements(m -> 'links') l
                    where m ->> 'member_user_id' = p_member_user_id::text
                      and l ->> 'exercise_definition_id' = _n ->> 'exercise_definition_id'),
                  9223372036854775807) then
        _class := 'link';
      elsif _o is not null and not ((_o ->> 'exercise_definition_id') = any(_cur_links)) then
        _class := 'unlink';
      elsif _n is not null and (_before is null or (_n ->> 'value')::numeric > (_before #>> '{}')::numeric) then
        _class := 'record';
      elsif _o is not null and app_public.group_set_is_warm_up(p_member_user_id, _o ->> 'set_id')
            and not exists (select 1 from jsonb_array_elements(_voids) v where v ->> 'set_id' = _o ->> 'set_id') then
        _class := 'rules';
      else
        _class := 'void';
      end if;
      if _class is not null then
        _class_by := _class_by || jsonb_build_object(_metric, _class);
      end if;
    end loop;
  end if;

  -- Replace both scopes atomically. Other members of this revision are
  -- replaced in this same publisher transaction before any reader can see it.
  delete from app_public.group_metric_board_entries e
    where e.group_exercise_id = p_group_exercise_id and e.rules_revision = p_rules_revision
      and e.member_user_id = p_member_user_id;
  insert into app_public.group_metric_board_entries
    select * from app_public.group_metric_compute(p_group_exercise_id,p_rules_revision,p_member_user_id,null);
  insert into app_public.group_metric_board_entries
    select * from app_public.group_metric_compute(p_group_exercise_id,p_rules_revision,p_member_user_id,_cur_certs);
  insert into app_public.group_metric_board_state (
    group_id,group_exercise_id,rules_revision,member_user_id,membership_id,
    linked_definition_ids,certification_ids,applied_at)
  values (p_group_id,p_group_exercise_id,p_rules_revision,p_member_user_id,_membership_id,_cur_links,_cur_certs,now())
  on conflict (group_exercise_id,rules_revision,member_user_id) do update set
    membership_id = excluded.membership_id,linked_definition_ids = excluded.linked_definition_ids,
    certification_ids = excluded.certification_ids,applied_at = excluded.applied_at;

  if p_silent then
    return;
  end if;

  if not _source_rules_only then
  -- Voids, with the leaders each voided record's boards now have.
  for _rec in select v from jsonb_array_elements(_voids) v loop
    insert into app_public.group_events (
      contract_version, rules_revision,
      group_id, kind, member_user_id, session_id, set_id, group_exercise_id, reason, related_event_id,
      sort_at_ms, payload)
    values (
      2, p_rules_revision, p_group_id, 'record_voided', p_member_user_id, _rec.v ->> 'session_id', _rec.v ->> 'set_id',
      p_group_exercise_id, _rec.v ->> 'reason', (_rec.v ->> 'id')::uuid, _now_ms,
      jsonb_build_object(
        'performance', _rec.v -> 'payload' -> 'performance',
        'leaders', (
          select coalesce(jsonb_agg(jsonb_build_object(
                   'metric', b ->> 'metric',
                   'leader', app_public.group_metric_holder_json(
                               app_public.group_metric_leader(p_group_exercise_id, p_rules_revision, b ->> 'metric', false)))
                   order by b ->> 'metric'), '[]'::jsonb)
            from jsonb_array_elements(_rec.v -> 'payload' -> 'boards') b)))
    returning id into _id;
    _void_ids := _void_ids || jsonb_build_object(_rec.v ->> 'set_id', _id);
  end loop;

  -- Records: one per new best set, listing the boards it beat against the
  -- baseline. A replacement for a record voided just now also lists that
  -- record's boards the set still holds at the same value (with their
  -- original previous best), so a reps-only edit keeps the Weight card. A
  -- surviving provisional record of the same set absorbs the board instead.
  select coalesce(jsonb_agg(jsonb_build_object(
           'set_id', v ->> 'set_id', 'metric', b ->> 'metric', 'previous_value', b -> 'previous_value')),
           '[]'::jsonb)
    into _carry
    from jsonb_array_elements(_voids) v
    cross join lateral jsonb_array_elements(v -> 'payload' -> 'boards') b
   where _new_by -> (b ->> 'metric') ->> 'set_id' = v ->> 'set_id'
     and (_new_by -> (b ->> 'metric') ->> 'value')::numeric = (b ->> 'value')::numeric
     and coalesce(_class_by ->> (b ->> 'metric'), '') <> 'record';

  for _set_id in
    select _new_by -> m ->> 'set_id' from unnest(_metrics) m where _class_by ->> m = 'record'
    union
    select c ->> 'set_id' from jsonb_array_elements(_carry) c
  loop
    select coalesce(jsonb_agg(x.board order by x.board ->> 'metric'), '[]'::jsonb)
      into _boards
      from (
        select jsonb_build_object(
                 'metric', m,
                 'value', (_new_by -> m -> 'value'),
                 'unit', _new_by -> m -> 'unit', 'fingerprint', _new_by -> m -> 'fingerprint',
                 'previous_value', coalesce(_baseline_by -> m, 'null'::jsonb),
                 'group_record', (app_public.group_metric_leader(p_group_exercise_id, p_rules_revision, m, false)).member_user_id
                                   = p_member_user_id) as board
          from unnest(_metrics) m
         where _class_by ->> m = 'record' and _new_by -> m ->> 'set_id' = _set_id
        union all
        select jsonb_build_object(
                 'metric', c ->> 'metric',
                 'value', (_new_by -> (c ->> 'metric') -> 'value'),
                 'unit', _new_by -> (c ->> 'metric') -> 'unit',
                 'fingerprint', _new_by -> (c ->> 'metric') -> 'fingerprint',
                 'previous_value', c -> 'previous_value',
                 'group_record', (app_public.group_metric_leader(p_group_exercise_id, p_rules_revision, c ->> 'metric', false)).member_user_id
                                   = p_member_user_id)
          from jsonb_array_elements(_carry) c
         where c ->> 'set_id' = _set_id
      ) x;

    select e.id into _id
      from app_public.group_events e
     where e.kind = 'record' and e.group_exercise_id = p_group_exercise_id and e.rules_revision = p_rules_revision
       and e.member_user_id = p_member_user_id and e.set_id = _set_id
       and not exists (select 1 from app_public.group_events v
                        where v.kind = 'record_voided' and v.related_event_id = e.id)
     order by e.seq desc
     limit 1;

    if found then
      -- A board the record already lists keeps its previous best (the
      -- baseline it was set against); only its value and flag refresh. A
      -- board it doesn't list yet is appended.
      update app_public.group_events e
         set payload = e.payload || jsonb_build_object('boards', (
               select coalesce(jsonb_agg(all_boards.b order by all_boards.b ->> 'metric'), '[]'::jsonb)
                 from (
                   select case when l.nb is null then b
                               else b || jsonb_build_object('value', l.nb -> 'value', 'unit',l.nb -> 'unit', 'fingerprint',l.nb -> 'fingerprint',
                                                            'group_record', l.nb -> 'group_record') end as b
                     from jsonb_array_elements(e.payload -> 'boards') b
                     left join lateral (
                       select nb from jsonb_array_elements(_boards) nb where nb ->> 'metric' = b ->> 'metric'
                     ) l on true
                   union all
                   select nb from jsonb_array_elements(_boards) nb
                    where not exists (select 1 from jsonb_array_elements(e.payload -> 'boards') ob
                                       where ob ->> 'metric' = nb ->> 'metric')
                 ) all_boards))
       where e.id = _id;
    else
      _n := (select _new_by -> m from unnest(_metrics) m where _new_by -> m ->> 'set_id' = _set_id limit 1);
      insert into app_public.group_events (
      contract_version, rules_revision,
        group_id, kind, member_user_id, session_id, set_id, group_exercise_id, sort_at_ms, payload)
      values (
        2, p_rules_revision, p_group_id, 'record', p_member_user_id, _n ->> 'session_id', _set_id, p_group_exercise_id,
        (_n ->> 'achieved_at_ms')::bigint,
        jsonb_build_object(
          'boards', _boards,
          'performance', _n -> 'performance',
          'achieved_at_ms', _n -> 'achieved_at_ms',
          'session_exercise_id', _n -> 'session_exercise_id',
          'exercise_definition_id', _n -> 'exercise_definition_id'))
      returning id into _id;
    end if;

    select _record_ids || coalesce(jsonb_object_agg(m, _id), '{}'::jsonb) into _record_ids
      from unnest(_metrics) m
     where _class_by ->> m = 'record' and _new_by -> m ->> 'set_id' = _set_id;
  end loop;

  -- Surviving provisional records: refresh group-record flags and the leader
  -- snapshot of the lead changes they caused.
  if cardinality(_kept) > 0 then
    update app_public.group_events e
       set payload = jsonb_set(e.payload, '{boards}', (
             select coalesce(jsonb_agg(b || jsonb_build_object('group_record',
                      (app_public.group_metric_leader(p_group_exercise_id, p_rules_revision, b ->> 'metric', false)).member_user_id
                        = p_member_user_id) order by b ->> 'metric'), '[]'::jsonb)
               from jsonb_array_elements(e.payload -> 'boards') b))
     where e.id = any(_kept);
    update app_public.group_events lc
       set payload = jsonb_set(lc.payload, '{leader}', app_public.group_metric_holder_json(be))
      from app_public.group_events r, app_public.group_metric_board_entries be
     where lc.kind = 'lead_change' and not lc.certified and lc.related_event_id = r.id and r.id = any(_kept)
       and be.group_exercise_id = p_group_exercise_id and be.rules_revision = p_rules_revision and be.member_user_id = p_member_user_id
       and be.metric = lc.metric and not be.certified and be.set_id = r.set_id;
  end if;

  -- Link / unlink items: one each when a link change moved an entry (P16).
  foreach _class in array array['link', 'unlink'] loop
    select coalesce(jsonb_agg(jsonb_build_object(
             'metric', m,
             'before', case when _old_by ? m then jsonb_build_object(
                         'rank', _old_rank_by -> m, 'value', _old_by -> m -> 'value',
                         'metric',m,'unit',_old_by -> m -> 'unit','rules_revision',p_rules_revision) end,
             'after', case when _new_by ? m then jsonb_build_object(
                         'rank', app_public.group_metric_rank(p_group_exercise_id, p_rules_revision, m, false, p_member_user_id),
                         'value', _new_by -> m -> 'value','metric',m,
                         'unit',_new_by -> m -> 'unit','rules_revision',p_rules_revision) end)
             order by m), '[]'::jsonb)
      into _effects
      from unnest(_metrics) m
     where _class_by ->> m = _class;
    if jsonb_array_length(_effects) > 0 then
      insert into app_public.group_events (contract_version, rules_revision, group_id, kind, member_user_id, group_exercise_id, sort_at_ms, payload)
      values (
        2, p_rules_revision, p_group_id, _class, p_member_user_id, p_group_exercise_id, _now_ms,
        jsonb_build_object(
          'exercise_definition_ids', to_jsonb(coalesce((
            select array_agg(d order by d) from unnest(
              case when _class = 'link' then _cur_links else _prev_links end) d
             where not (d = any(case when _class = 'link' then _prev_links else _cur_links end))), '{}'::text[])),
          'effects', _effects))
      returning id into _id;
      if _class = 'link' then _link_id := _id; else _unlink_id := _id; end if;
    end if;
  end loop;

  -- Lead changes (history only, T6): one per All board whose #1 member moved.
  foreach _metric in array _metrics loop
    _before := case when _rollback_by ? _metric then _rollback_by -> _metric else _old_leader_by -> _metric end;
    _after := app_public.group_metric_holder_json(app_public.group_metric_leader(p_group_exercise_id, p_rules_revision, _metric, false));
    if (_before ->> 'member_user_id') is distinct from (_after ->> 'member_user_id')
       and (_class_by ->> _metric) is distinct from 'rules' then
      _class := _class_by ->> _metric;
      _reason := case _class when 'void' then 'void' when 'link' then 'link' when 'unlink' then 'link' else 'record' end;
      _related := case _class
        when 'record' then (_record_ids ->> _metric)::uuid
        when 'void' then (_void_ids ->> (_old_by -> _metric ->> 'set_id'))::uuid
        when 'link' then _link_id
        when 'unlink' then _unlink_id
      end;
      insert into app_public.group_events (
      contract_version, rules_revision,
        group_id, kind, member_user_id, group_exercise_id, metric, certified, reason, related_event_id,
        sort_at_ms, payload)
      values (
        2, p_rules_revision, p_group_id, 'lead_change', p_member_user_id, p_group_exercise_id, _metric, false, _reason, _related,
        _now_ms, jsonb_build_object('leader', coalesce(_after, 'null'::jsonb), 'previous', coalesce(_before, 'null'::jsonb)));
    end if;
  end loop;

  end if;

  -- T06: lead changes on the Certified boards. `certification` when the
  -- target's active certifications changed since the last apply (given, ended,
  -- or voided above), naming the certification that moved #1; otherwise the
  -- All attribution for the metric (link / record / void), else `certification`.
  foreach _metric in array _metrics loop
    -- Coalesced certification writes still own their metric's history;
    -- a source rules rescore alone must not be attributed to a witness change.
    if _source_rules_only and not exists (
      select 1 from app_public.group_metric_certifications c
      where c.metric=_metric and c.id=any(_prev_certs || _cur_certs)
        and (c.id=any(_prev_certs)) is distinct from (c.id=any(_cur_certs))) then
      continue;
    end if;
    _before := _old_c_leader_by -> _metric;
    _after := app_public.group_metric_holder_json(
      app_public.group_metric_certified_leader(p_group_exercise_id, p_rules_revision, _metric, p_member_user_id));
    if (_before ->> 'member_user_id') is distinct from (_after ->> 'member_user_id')
       and (_certs_changed
            or not app_public.group_set_is_warm_up(p_member_user_id, _old_c_by -> _metric ->> 'set_id')) then
      _class := _class_by ->> _metric;
      _cert_id := null;
      _related := null;
      if _certs_changed or _class is null then
        _reason := 'certification';
        if (_after ->> 'member_user_id')::uuid = p_member_user_id then
          _cert_id := (app_public.group_metric_certification_matching(
                         p_group_exercise_id, p_member_user_id, _after ->> 'set_id', _metric,
                         (select e.fingerprint from app_public.group_metric_board_entries e
                           where e.group_exercise_id = p_group_exercise_id and e.rules_revision = p_rules_revision and e.member_user_id = p_member_user_id
                             and e.metric = _metric and e.certified))).id;
        elsif _old_c_by ? _metric then
          select c.id into _cert_id
            from app_public.group_metric_certifications c
           where c.group_exercise_id = p_group_exercise_id and c.member_user_id = p_member_user_id
             and c.set_id = _old_c_by -> _metric ->> 'set_id' and c.metric = _metric
           order by c.certified_at desc, c.id
           limit 1;
        end if;
      else
        _reason := case _class when 'void' then 'void' when 'record' then 'record' else 'link' end;
        -- Never a record: a provisional record's retraction (step 3) owns only
        -- All history.
        _related := case _class
          when 'void' then (_void_ids ->> (_old_c_by -> _metric ->> 'set_id'))::uuid
          when 'link' then _link_id
          when 'unlink' then _unlink_id
        end;
      end if;
      insert into app_public.group_events (
      contract_version, rules_revision,
        group_id, kind, member_user_id, group_exercise_id, metric, certified, reason, related_event_id,
        sort_at_ms, payload)
      values (
        2, p_rules_revision, p_group_id, 'lead_change', p_member_user_id, p_group_exercise_id, _metric, true, _reason, _related,
        _now_ms,
        jsonb_build_object('leader', coalesce(_after, 'null'::jsonb), 'previous', coalesce(_before, 'null'::jsonb))
          || case when _cert_id is null then '{}'::jsonb
                  else jsonb_build_object('certification_id', _cert_id) end);
    end if;
  end loop;

  -- Settle what the next apply would otherwise settle: a record written,
  -- extended or refreshed above takes its rescore baseline now (the start of
  -- this function's baseline step, then the completed-card refresh), so
  -- applying the member again with nothing changed writes nothing new and a
  -- publication may skip the members it did not change.
  for _rec in select e.* from app_public.group_events e
    where e.kind='record' and e.contract_version=2
      and e.group_exercise_id=p_group_exercise_id and e.rules_revision=p_rules_revision
      and e.member_user_id=p_member_user_id
      and not exists(select 1 from app_public.group_events v
        where v.kind='record_voided' and v.related_event_id=e.id)
  loop
    select r into _source from jsonb_array_elements(p_graph->'sets') r
      where r->>'member_user_id'=p_member_user_id::text and r->>'set_id'=_rec.set_id;
    if _source is null or not (_source->>'live')::boolean then continue; end if;
    _baseline:='{}';
    for _board in select b from jsonb_array_elements(_rec.payload->'boards') b loop
      _metric:=_board->>'metric';
      _prior:=coalesce(_rec.rule_rescore_baseline->_metric,jsonb_build_object(
        'value',_board->'value','fingerprint',_board->>'fingerprint',
        'source_load_input_mode',_rec.payload->'performance'->>'source_load_input_mode'));
      if app_public.group_metric_graph_fingerprint(_source,p_graph->'rules',_metric,
        _prior->>'source_load_input_mode') is distinct from _prior->>'fingerprint' then continue; end if;
      _baseline:=_baseline || jsonb_build_object(_metric,jsonb_build_object(
        'value',(select s.value from app_public.group_metric_set_scores s
          where s.group_exercise_id=p_group_exercise_id and s.rules_revision=p_rules_revision
            and s.member_user_id=p_member_user_id and s.set_id=_rec.set_id and s.metric=_metric),
        'fingerprint',_source->'fingerprints'->>_metric,
        'source_load_input_mode',_source->>'source_load_input_mode'));
    end loop;
    if _baseline<>'{}'::jsonb then
      update app_public.group_events set rule_rescore_baseline=
        coalesce(rule_rescore_baseline,'{}'::jsonb) || _baseline where id=_rec.id
          and rule_rescore_baseline is distinct from coalesce(rule_rescore_baseline,'{}'::jsonb) || _baseline;
    end if;
  end loop;
  if not _source_rules_only then
    for _rec in select e.* from app_public.group_events e
      where e.kind = 'record' and e.contract_version = 2
        and e.group_exercise_id = p_group_exercise_id and e.rules_revision = p_rules_revision
        and e.member_user_id = p_member_user_id and e.rule_rescore_baseline is not null
        and not exists (select 1 from app_public.group_events v
          where v.kind = 'record_voided' and v.related_event_id = e.id)
        and not exists (select 1 from jsonb_array_elements(p_graph -> 'sets') r
          where r ->> 'member_user_id' = p_member_user_id::text and r ->> 'set_id' = e.set_id
            and r ->> 'session_status' = 'active')
    loop
      select r into _source from jsonb_array_elements(p_graph -> 'sets') r
        where r ->> 'member_user_id' = p_member_user_id::text and r ->> 'set_id' = _rec.set_id;
      if _source is null or not (_source ->> 'live')::boolean then continue; end if;
      select jsonb_object_agg(b->>'metric',jsonb_build_object(
          'value',s.value,'fingerprint',_source->'fingerprints'->>(b->>'metric'),
          'source_load_input_mode',_source->>'source_load_input_mode'))
        into _baseline
        from jsonb_array_elements(_rec.payload->'boards') b
        left join app_public.group_metric_set_scores s on s.group_exercise_id=p_group_exercise_id
          and s.rules_revision=p_rules_revision and s.member_user_id=p_member_user_id
          and s.set_id=_rec.set_id and s.metric=b->>'metric';
      if _baseline is distinct from _rec.rule_rescore_baseline then
        update app_public.group_events set rule_rescore_baseline=_baseline where id=_rec.id;
      end if;
    end loop;
  end if;
end;
$function$;

-- 4c. A member's entries read each metric's best through the best index and
-- walk it from the top for the previous best, instead of ranking every score
-- the member holds; certified entries start from the given certifications.
-- The result is unchanged: rows tied in the index's order take the full order.
create or replace function app_public.group_metric_compute(p_exercise uuid, p_revision bigint, p_member uuid,
  p_certification_ids uuid[])
 returns setof app_public.group_metric_board_entries
 language sql
 stable
 set search_path to 'app_public', 'pg_temp'
as $function$
  with certified as (
    select s.*,c.id as certification_id,
      row_number() over (partition by s.metric order by s.value desc,s.achieved_at_ms,
        s.exercise_order_index,s.set_order_index,s.set_created_at_ms,s.set_id collate "C") as n
    from app_public.group_metric_certifications c
    join app_public.group_metric_set_scores s on s.group_exercise_id = c.group_exercise_id
      and s.rules_revision = p_revision and s.member_user_id = c.member_user_id and s.set_id = c.set_id
      and s.metric = c.metric and s.fingerprint = c.current_fingerprint and s.counting
    where p_certification_ids is not null and c.id = any(p_certification_ids)
      and c.group_exercise_id = p_exercise and c.member_user_id = p_member and c.ended_at is null
      and app_public.group_metric_certification_mode_matches(c)
  ), top as (
    -- Every metric group_metric_set_scores_competition_value allows.
    select m.metric,t.value,t.achieved_at_ms,t.exercise_order_index,t.set_order_index
    from unnest(array['weight','volume','e1rm','seconds']) m(metric)
    cross join lateral (select s.value,s.achieved_at_ms,s.exercise_order_index,s.set_order_index
      from app_public.group_metric_set_scores s
      where p_certification_ids is null and s.group_exercise_id = p_exercise and s.rules_revision = p_revision
        and s.member_user_id = p_member and s.metric = m.metric and s.counting
      order by s.value desc,s.achieved_at_ms,s.exercise_order_index,s.set_order_index limit 1) t
  ), candidates as (
    select * from certified where n = 1
    union all
    select x.*,c.id as certification_id,1::bigint as n
    from top t
    cross join lateral (select s.* from app_public.group_metric_set_scores s
      where s.group_exercise_id = p_exercise and s.rules_revision = p_revision
        and s.member_user_id = p_member and s.metric = t.metric and s.counting
        and s.value = t.value and s.achieved_at_ms = t.achieved_at_ms
        and s.exercise_order_index = t.exercise_order_index and s.set_order_index = t.set_order_index
      order by s.set_created_at_ms,s.set_id collate "C" limit 1) x
    left join app_public.group_metric_certifications c on c.group_exercise_id = x.group_exercise_id
      and c.member_user_id = x.member_user_id and c.set_id = x.set_id and c.metric = x.metric
      and c.current_fingerprint = x.fingerprint and c.ended_at is null
      and app_public.group_metric_certification_mode_matches(c)
  ), entries as (
    -- Each entry is built once (offset 0), then expanded: `(row).*` over the
    -- builder would run the previous-best walk once per column.
    select jsonb_populate_record(null::app_public.group_metric_board_entries,
      to_jsonb(c) || jsonb_build_object('certified',p_certification_ids is not null,'updated_at',now(),
        -- The walk reads by value from the top and stops at the first score
        -- from an earlier session (a scalar check, so it is not a join).
        'previous_value',case when p_certification_ids is null then (
          select p.value from app_public.group_metric_set_scores p
            where p.group_exercise_id = p_exercise and p.rules_revision = p_revision
              and p.member_user_id = p_member and p.metric = c.metric and p.counting
              and p.session_id <> c.session_id
              and coalesce((select source.started_at < entry.started_at from app_public.sessions source
                where source.owner_user_id = p_member and source.id = p.session_id), false)
            order by p.value desc limit 1) else (
          select p.value from certified p
            where p.metric = c.metric and p.session_id <> c.session_id
              and coalesce((select source.started_at < entry.started_at from app_public.sessions source
                where source.owner_user_id = p_member and source.id = p.session_id), false)
            order by p.value desc limit 1) end)) as e
    from candidates c
    left join app_public.sessions entry on entry.owner_user_id = p_member and entry.id = c.session_id
    offset 0
  ) select (e).* from entries;
$function$;

-- 5. The partial graph. Rows are built exactly as group_metric_eval_source_graph
-- builds them (the source_sets expression is copied verbatim); only the reach
-- differs. Members: the current members among p_members (their whole reach, as
-- the whole graph holds it) and the owners of p_sets (each changed set while
-- the comparison still reaches it: a definition linked now or at the last
-- apply, or a set held by id). With p_context, each changed member's held sets
-- come too: active certifications, unvoided records and current entries, which
-- the member's apply checks; and so do members with a provisional record here
-- (an active session), whose records follow everyone's board. Sessions, shares and readings are probed per
-- reached session, never read as a member's whole history.
create function app_public.group_metric_eval_partial_graph(p_group_id uuid, p_group_exercise_id uuid,
  p_members uuid[], p_sets jsonb, p_context boolean)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'app_public', 'pg_temp'
as $function$
declare _graph jsonb; _sets jsonb;
begin
  with target as (
    select ge.*,g.bodyweight_calculations_enabled
    from app_public.group_exercises ge join app_public.groups g on g.id=ge.group_id
    where ge.id=p_group_exercise_id and ge.group_id=p_group_id
      and g.deleted_at is null and ge.archived_at is null
  ), keys as materialized (
    select distinct (k->>'member_user_id')::uuid as member_user_id,k->>'set_id' as set_id
    from jsonb_array_elements(coalesce(p_sets,'[]'::jsonb)) k
  ), active as materialized (
    -- The group's members' sessions in progress (few, whatever the history):
    -- each is probed for records below, never the comparison's record history.
    select s.owner_user_id,s.id
    from target t
    join app_public.group_memberships gm on gm.group_id=t.group_id and gm.ended_at is null
    cross join lateral (select s.owner_user_id,s.id from app_public.sessions s
      where s.owner_user_id=gm.user_id and s.status='active' offset 0) s
    where p_context
  ), provisional as (
    -- Members training now with a record on this comparison: their apply
    -- refreshes those provisional records against everyone's board, as a
    -- whole-graph publication would.
    select distinct a.owner_user_id as member_user_id
    from target t cross join active a
    cross join lateral (select 1 from app_public.group_events e
      where e.group_id=t.group_id and e.member_user_id=a.owner_user_id and e.session_id=a.id
        and e.kind='record' and e.group_exercise_id=t.id and e.rules_revision=t.rules_revision
        and not exists(select 1 from app_public.group_events v
          where v.kind='record_voided' and v.related_event_id=e.id)
      limit 1) r
  ), members as materialized (
    select gm.user_id as member_user_id,gm.id as membership_id,
      gm.user_id=any(coalesce(p_members,'{}'::uuid[])) as whole
    from target t join app_public.group_memberships gm on gm.group_id=t.group_id and gm.ended_at is null
    where gm.user_id=any(coalesce(p_members,'{}'::uuid[])) or gm.user_id in (select k.member_user_id from keys k)
      or gm.user_id in (select p.member_user_id from provisional p)
  ), links as (
    -- Every per-member lookup below is a lateral index probe for that member
    -- (offset 0 keeps the planner from turning it into a scan of the
    -- comparison's history).
    select m.member_user_id,l.exercise_definition_id,l.updated_at
    from members m cross join target t
    cross join lateral (select l.exercise_definition_id,l.updated_at from app_public.exercise_group_links l
      where l.owner_user_id=m.member_user_id and l.deleted_at is null
        and app_public.group_eval_try_uuid(l.group_id)=t.group_id
        and app_public.group_eval_try_uuid(l.group_exercise_id)=t.id offset 0) l
  ), reach_definitions as materialized (
    select l.member_user_id,l.exercise_definition_id from links l
    union
    select m.member_user_id,d.exercise_definition_id
    from target t cross join members m
    cross join lateral (select st.linked_definition_ids from app_public.group_metric_board_state st
      where st.group_exercise_id=t.id and st.rules_revision=t.rules_revision
        and st.member_user_id=m.member_user_id offset 0) st
    cross join lateral unnest(st.linked_definition_ids) d(exercise_definition_id)
  ), held as materialized (
    -- What the member's board holds by set id (the whole graph's reach by id,
    -- less counting scores).
    select m.member_user_id,h.set_id from target t cross join members m
    cross join lateral (
      select c.set_id from app_public.group_metric_certifications c
        where c.group_exercise_id=t.id and c.member_user_id=m.member_user_id and c.ended_at is null
      union
      select c.set_id from app_public.group_certifications c
        where c.group_exercise_id=t.id and c.member_user_id=m.member_user_id and c.ended_at is null
      union
      select e.set_id from app_public.group_events e
        where e.group_exercise_id=t.id and e.member_user_id=m.member_user_id and e.kind='record'
          and e.group_id=t.group_id and e.set_id is not null
          and not exists(select 1 from app_public.group_events v
            where v.kind='record_voided' and v.related_event_id=e.id)
      union
      select e.set_id from app_public.group_metric_board_entries e
        where e.group_exercise_id=t.id and e.rules_revision=t.rules_revision and e.member_user_id=m.member_user_id
    ) h
  ), candidates as (
    -- A whole member: every set reached by id, counting scores included.
    select h.member_user_id,h.set_id from held h join members m on m.member_user_id=h.member_user_id and m.whole
    union
    select m.member_user_id,s.set_id from target t cross join members m
    cross join lateral (select s.set_id from app_public.group_metric_set_scores s
      where s.group_exercise_id=t.id and s.rules_revision=t.rules_revision
        and s.member_user_id=m.member_user_id and s.counting offset 0) s
    where m.whole
    union
    -- A changed member: the changed sets, and with p_context what the board holds.
    select k.member_user_id,k.set_id from keys k join members m on m.member_user_id=k.member_user_id and not m.whole
    union
    select h.member_user_id,h.set_id from held h join members m on m.member_user_id=h.member_user_id and not m.whole
    where p_context
  ), reached_by_definition as materialized (
    select se.owner_user_id as member_user_id,se,es
    from reach_definitions r
    join members m on m.member_user_id=r.member_user_id and m.whole
    join app_public.session_exercises se on not se.exclude_from_groups and se.exercise_definition_id=r.exercise_definition_id
      and se.owner_user_id=r.member_user_id
    join app_public.exercise_sets es on es.owner_user_id=se.owner_user_id and es.session_exercise_id=se.id
  ), reached as materialized (
    select d.member_user_id,d.se,d.es from reached_by_definition d
    union all
    select es.owner_user_id,se,es
    from candidates r
    join members m on m.member_user_id=r.member_user_id
    join app_public.exercise_sets es on es.owner_user_id=r.member_user_id and es.id=r.set_id
    join app_public.session_exercises se on not se.exclude_from_groups and se.owner_user_id=es.owner_user_id and se.id=es.session_exercise_id
    where not exists(select 1 from reached_by_definition d
        where d.member_user_id=r.member_user_id and (d.es).id=r.set_id)
      and (m.whole
        or exists(select 1 from reach_definitions d
          where d.member_user_id=r.member_user_id and d.exercise_definition_id=se.exercise_definition_id)
        or exists(select 1 from held h where h.member_user_id=r.member_user_id and h.set_id=r.set_id)
        or exists(select 1 from target t join app_public.group_metric_set_scores s on s.group_exercise_id=t.id
          and s.rules_revision=t.rules_revision and s.member_user_id=r.member_user_id and s.set_id=r.set_id and s.counting))
  ), reached_sessions as materialized (
    -- Each reached session once, if it is shared into the group: a key probe
    -- per session, never a scan of the group's shares.
    select x.s
    from (select distinct member_user_id,(se).session_id as session_id from reached) k
    cross join target t
    cross join lateral (select 1 from app_public.group_session_shares sh where sh.group_id=t.group_id
      and sh.member_user_id=k.member_user_id and sh.session_id=k.session_id offset 0) sh
    cross join lateral (select s from app_public.sessions s
      where s.owner_user_id=k.member_user_id and s.id=k.session_id offset 0) x
  ), reached_definitions as materialized (
    select x.ed
    from (select distinct member_user_id,(se).exercise_definition_id as definition_id from reached) k
    cross join lateral (select ed from app_public.exercise_definitions ed
      where ed.owner_user_id=k.member_user_id and ed.id=k.definition_id offset 0) x
  ), source_sets as (
    select jsonb_build_object(
      'member_user_id',s.owner_user_id,'session_id',s.id,
      'session_exercise_id',se.id,'exercise_definition_id',se.exercise_definition_id,
      'set_id',es.id,'weight_value',es.weight_value,'reps_value',es.reps_value,'recording_mode',es.recording_mode,'duration_sec',es.duration_sec,
      'performance_status',es.performance_status,'set_type',es.set_type,
      'live',s.deleted_at is null and se.deleted_at is null and es.deleted_at is null and ed.id is not null,
      'counting',exists(select 1 from links l where l.member_user_id=s.owner_user_id
        and l.exercise_definition_id=se.exercise_definition_id),
      'source_load_input_mode',ed.load_input_mode,
      'body_weight_kg',bw.context->'body_weight_kg',
      'body_weight_source',bw.context->'body_weight_source',
      'body_weight_measurement_id',bw.context->'body_weight_measurement_id',
      'body_weight_measured_at_ms',bw.context->'body_weight_measured_at',
      'achieved_at_ms',s.started_at,'exercise_order_index',se.order_index,
      'set_order_index',es.order_index,'set_created_at_ms',es.created_at,
      'session_status',s.status,
      'observed_set_pin',app_public.group_metric_observed_set_pin(s.owner_user_id,
        jsonb_build_object('set_id',es.id,'session_exercise_id',se.id,'session_id',s.id,
          'exercise_definition_id',se.exercise_definition_id,'weight_value',es.weight_value,
          'reps_value',es.reps_value,'performance_status',es.performance_status)
          ||case when es.recording_mode='hold' then jsonb_build_object('recording_mode','hold','duration_sec',es.duration_sec) else '{}'::jsonb end,es.set_type),
      'reading_pin',case when t.default_metric<>'seconds' and es.recording_mode='reps' and t.bodyweight_calculations_enabled and t.bodyweight_contribution>0
        then encode(extensions.digest(coalesce(bw.context,jsonb_build_object('body_weight_kg',null))::text,'sha256'),'hex') end,
      'fingerprints',jsonb_build_object(
        'weight',encode(extensions.digest(jsonb_build_array(
          app_public.group_metric_performance_pin('weight',x.es,x.se,rs.s,rd.ed),
          t.rules_revision,t.load_input_mode
        )::text,'sha256'),'hex'),
        'e1rm',encode(extensions.digest(jsonb_build_array(
          app_public.group_metric_performance_pin('e1rm',x.es,x.se,rs.s,rd.ed),
          t.rules_revision,t.load_input_mode,
          case when t.default_metric<>'seconds' and es.recording_mode='reps' and t.bodyweight_calculations_enabled and t.bodyweight_contribution>0
            then t.bodyweight_contribution end,
          case when t.default_metric<>'seconds' and es.recording_mode='reps' and t.bodyweight_calculations_enabled and t.bodyweight_contribution>0
            then coalesce(bw.context,jsonb_build_object('body_weight_kg',null)) end
        )::text,'sha256'),'hex'))
    ) as row,s.owner_user_id as member_user_id,es.id as set_id
    from reached x
    join reached_sessions rs on (rs.s).owner_user_id=x.member_user_id and (rs.s).id=(x.se).session_id
    left join reached_definitions rd on (rd.ed).owner_user_id=x.member_user_id and (rd.ed).id=(x.se).exercise_definition_id
    cross join target t
    cross join lateral (select (x.es).*) es
    cross join lateral (select (x.se).*) se
    cross join lateral (select (rs.s).*) s
    cross join lateral (select (rd.ed).*) ed
    left join lateral (
      select case when t.default_metric<>'seconds' and es.recording_mode='reps' and t.bodyweight_calculations_enabled and t.bodyweight_contribution>0
        then coalesce((select b.context from app_public.group_set_body_weight_bindings b
          where b.member_user_id=s.owner_user_id and b.set_id=es.id
            and b.source_key=app_public.group_set_body_weight_key(x.es,s.started_at)),
          app_public.session_weight_as_of(s.owner_user_id,s.started_at)) end as context
    ) bw on true
  )
  select jsonb_build_object(
    'group_id',t.group_id,'group_exercise_id',t.id,'name',t.name,
    'rules',app_public.group_exercise_rules_json((select ge from app_public.group_exercises ge where ge.id=t.id)),
    'members',coalesce((select jsonb_agg(jsonb_build_object(
      'member_user_id',m.member_user_id,'membership_id',m.membership_id,
      'links',coalesce((select jsonb_agg(jsonb_build_object(
        'exercise_definition_id',l.exercise_definition_id,'updated_at_ms',l.updated_at)
        order by l.exercise_definition_id) from links l
        where l.member_user_id=m.member_user_id),'[]'::jsonb))
      order by m.member_user_id) from members m),'[]'::jsonb),
    'sets',coalesce((select jsonb_agg(ss.row order by ss.member_user_id,ss.set_id)
      from source_sets ss),'[]'::jsonb),
    -- What changed, for the publisher's score diff: whole members and changed sets.
    'delta',jsonb_build_object(
      'members',coalesce((select jsonb_agg(m.member_user_id order by m.member_user_id) from members m where m.whole),'[]'::jsonb),
      'sets',coalesce((select jsonb_agg(jsonb_build_object('member_user_id',k.member_user_id,'set_id',k.set_id)
        order by k.member_user_id,k.set_id) from keys k),'[]'::jsonb))) into _graph
  from target t;
  if _graph is null then return null; end if;
  select coalesce(jsonb_agg(r||jsonb_build_object('fingerprints',(r->'fingerprints')||jsonb_build_object(
    'volume',app_public.group_metric_graph_fingerprint(r,_graph->'rules','volume',r->>'source_load_input_mode'))
    ||case when _graph->'rules'->>'default_metric'='seconds' then jsonb_build_object(
      'seconds',app_public.group_metric_graph_fingerprint(r,_graph->'rules','seconds',r->>'source_load_input_mode')) else '{}'::jsonb end)
    order by r->>'member_user_id',r->>'set_id'),'[]'::jsonb) into _sets
    from jsonb_array_elements(_graph->'sets') r;
  select coalesce(jsonb_agg(r||jsonb_build_object('source_mode_generation',
      app_public.group_source_mode_generation((r->>'member_user_id')::uuid,r->>'exercise_definition_id'))
      order by r->>'member_user_id',r->>'set_id'),'[]'::jsonb) into _sets
      from jsonb_array_elements(_sets) r;
  _graph:=_graph||jsonb_build_object('contract_version',4,'sets',_sets,
    'ordinary_baselines',coalesce((select jsonb_agg(jsonb_build_object(
      'member_user_id',e.member_user_id,'set_id',e.set_id,'metric',e.metric,'fingerprint',e.fingerprint,'performance',e.performance)
      order by e.member_user_id,e.set_id,e.metric)
      from jsonb_array_elements(_graph->'members') m
      join app_public.group_metric_board_entries e on e.group_exercise_id=p_group_exercise_id
        and e.rules_revision=(_graph->'rules'->>'rules_revision')::bigint and e.member_user_id=(m->>'member_user_id')::uuid
      where not e.certified and e.metric in ('volume','e1rm')
        and e.unit=case e.metric when 'volume' then 'kg_reps' else 'kg' end),'[]'::jsonb));
  return _graph||jsonb_build_object('source_token',encode(extensions.digest(_graph::text,'sha256'),'hex'));
end;
$function$;

-- A job publishes its delta when it is not marked full, and its comparison
-- is live on a revision already published (a first publication is silent and
-- whole, as before).
create function app_public.group_metric_eval_is_delta(p_job app_public.group_metric_eval_queue)
 returns boolean
 language sql
 stable security definer
 set search_path to 'app_public', 'pg_temp'
as $function$
  select not p_job.full_rebuild and exists(
    select 1 from app_public.group_exercises ge
    join app_public.groups g on g.id=ge.group_id
    join app_public.group_rule_revisions r on r.group_exercise_id=ge.id and r.revision=ge.rules_revision
    where ge.id=p_job.group_exercise_id and ge.group_id=p_job.group_id
      and ge.archived_at is null and g.deleted_at is null and r.published_at is not null);
$function$;

create function app_public.group_metric_eval_delta_graph(p_job app_public.group_metric_eval_queue)
 returns jsonb
 language sql
 stable security definer
 set search_path to 'app_public', 'pg_temp'
as $function$
  select app_public.group_metric_eval_partial_graph(p_job.group_id,p_job.group_exercise_id,
    coalesce((select array_agg(d.member_user_id order by d.member_user_id) from app_public.group_metric_eval_delta d
      where d.job_id=p_job.id and d.set_id is null),'{}'::uuid[]),
    coalesce((select jsonb_agg(jsonb_build_object('member_user_id',d.member_user_id,'set_id',d.set_id)
      order by d.member_user_id,d.set_id) from app_public.group_metric_eval_delta d
      where d.job_id=p_job.id and d.set_id is not null),'[]'::jsonb),
    true);
$function$;

-- 6. Prepare: the delta's partial graph, or the whole graph as before.
create or replace function app_public.group_metric_eval_prepare(p_job_id bigint, p_generation bigint, p_claim_id uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'app_public', 'pg_temp'
as $function$
declare _job app_public.group_metric_eval_queue; _graph jsonb;
begin
  select * into _job from app_public.group_metric_eval_queue where id = p_job_id;
  if not found or p_claim_id is null or _job.claim_id is distinct from p_claim_id
    or _job.generation is distinct from p_generation then
    return jsonb_build_object('prepared', false);
  end if;
  _graph := case when app_public.group_metric_eval_is_delta(_job)
    then app_public.group_metric_eval_delta_graph(_job)
    else app_public.group_metric_eval_source_graph(_job.group_id, _job.group_exercise_id) end;
  return jsonb_build_object('prepared', true, 'frozen', _graph is null,
    'job_id', _job.id, 'generation', _job.generation, 'claim_id', _job.claim_id,
    'graph', _graph);
end;
$function$;

-- 7a. After a publication's applies, a graph set its member no longer reaches
-- (its definition is not linked now or at this apply, and no active
-- certification, unvoided record or entry holds it) keeps no score: the whole
-- graph would leave it out from the next publication on. Both publishers run
-- it over their own graph, so stored scores are exactly the reached sets'
-- scores after every publication, whichever path ran. Only non-counting rows
-- can qualify (a counting set's definition is linked), and readers never see
-- them.
create function app_public.group_metric_drop_unreached(p_group_exercise_id uuid, p_rules_revision bigint, p_graph jsonb)
 returns void
 language sql
 security definer
 set search_path to 'app_public', 'pg_temp'
as $function$
  delete from app_public.group_metric_set_scores s
  using (select distinct (r->>'member_user_id')::uuid as member_user_id,r->>'set_id' as set_id
      from jsonb_array_elements(p_graph->'sets') r
      where exists(select 1 from jsonb_array_elements(p_graph->'members') m
        where m->>'member_user_id'=r->>'member_user_id')) k
  where s.group_exercise_id=p_group_exercise_id and s.rules_revision=p_rules_revision
    and s.member_user_id=k.member_user_id and s.set_id=k.set_id and not s.counting
    and not exists(select 1 from app_public.group_metric_board_state st
      where st.group_exercise_id=p_group_exercise_id and st.rules_revision=p_rules_revision
        and st.member_user_id=s.member_user_id and s.exercise_definition_id=any(st.linked_definition_ids))
    and not exists(select 1 from app_public.group_metric_certifications c
      where c.group_exercise_id=p_group_exercise_id and c.member_user_id=s.member_user_id
        and c.set_id=s.set_id and c.ended_at is null)
    and not exists(select 1 from app_public.group_certifications c
      where c.group_exercise_id=p_group_exercise_id and c.member_user_id=s.member_user_id
        and c.set_id=s.set_id and c.ended_at is null)
    and not exists(select 1 from app_public.group_events e
      where e.group_id=s.group_id and e.member_user_id=s.member_user_id and e.kind='record'
        and e.group_exercise_id=p_group_exercise_id and e.set_id=s.set_id
        and not exists(select 1 from app_public.group_events v where v.kind='record_voided' and v.related_event_id=e.id))
    and not exists(select 1 from app_public.group_metric_board_entries e
      where e.group_exercise_id=p_group_exercise_id and e.rules_revision=p_rules_revision
        and e.member_user_id=s.member_user_id and e.set_id=s.set_id);
$function$;

-- 7b. The whole-graph publisher (live definition, last replaced by
-- 20261215140000_notification_capture_removal.sql), with that drop after its
-- applies. The full rebuild calls it.
CREATE OR REPLACE FUNCTION app_public.group_metric_eval_publish_without_notifications(p_job_id bigint, p_generation bigint, p_claim_id uuid, p_evaluation jsonb, p_graph jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app_public', 'pg_temp'
AS $function$
declare
  _job app_public.group_metric_eval_queue;
  _exercise app_public.group_exercises;
  _group_id uuid;
  _graph jsonb;
  _member jsonb;
  _revision bigint;
  _silent boolean;
  _count integer;
  _sources jsonb;
begin
  select group_id into _group_id from app_public.group_metric_eval_queue where id=p_job_id;
  if not found then return jsonb_build_object('completed',false); end if;
  perform 1 from app_public.groups where id=_group_id for no key update;
  perform pg_advisory_xact_lock(25005,hashtext(_group_id::text));
  select * into _job from app_public.group_metric_eval_queue where id=p_job_id for update;
  if not found or p_claim_id is null or _job.claim_id is distinct from p_claim_id then
    return jsonb_build_object('completed',false);
  end if;
  if _job.generation is distinct from p_generation then
    update app_public.group_metric_eval_queue set claim_id=null,claimed_until=null,available_at=now()
      where id=_job.id;
    return jsonb_build_object('completed',false);
  end if;
  _graph:=coalesce(p_graph,app_public.group_metric_eval_source_graph(_job.group_id,_job.group_exercise_id));
  if _graph is null then
    delete from app_public.group_metric_eval_queue where id=_job.id;
    return jsonb_build_object('completed',true,'frozen',true);
  end if;
  select * into strict _exercise from app_public.group_exercises where id=_job.group_exercise_id;
  _revision:=_exercise.rules_revision;
  if p_evaluation->>'contract_version' is distinct from _graph->>'contract_version'
    or p_evaluation->>'source_token' is distinct from _graph->>'source_token'
    or p_evaluation->>'rules_revision' is distinct from _revision::text
    or p_evaluation->>'group_id' is distinct from _job.group_id::text
    or p_evaluation->>'group_exercise_id' is distinct from _job.group_exercise_id::text then
    update app_public.group_metric_eval_queue set claim_id=null,claimed_until=null,available_at=now()
      where id=_job.id;
    return jsonb_build_object('completed',false);
  end if;
  select coalesce(jsonb_object_agg((r->>'member_user_id')||'/'||(r->>'set_id'),r),'{}'::jsonb) into _sources
    from jsonb_array_elements(_graph->'sets') r;
  if jsonb_typeof(p_evaluation->'scores') is distinct from 'array' then
    raise exception 'VALIDATION: missing evaluation scores' using errcode='P0001';
  end if;
  if exists(select 1 from jsonb_array_elements(p_evaluation->'scores') x
    where not(x->>'metric' in ('volume','e1rm','seconds'))
      or ((x->>'metric'='seconds') is distinct from (_graph->'rules'->>'default_metric'='seconds'))
      or (x->>'metric'='seconds' and (x->'value' is distinct from _sources->((x->>'member_user_id')||'/'||(x->>'set_id'))->'duration_sec'
        or _sources->((x->>'member_user_id')||'/'||(x->>'set_id'))->>'recording_mode' is distinct from 'hold'))
      or x->>'unit' is distinct from app_public.group_competition_unit(x->>'metric',
          (_graph->'rules'->>'bodyweight_calculations_enabled')::boolean
          and (_graph->'rules'->>'bodyweight_contribution')::double precision>0)
      or jsonb_typeof(x->'working') is distinct from 'boolean'
      or jsonb_typeof(x->'value') is distinct from 'number'
      or not((x->>'value')::double precision>0 and (x->>'value')::double precision<'Infinity'::double precision)
      or not exists(select 1 from (select _sources->((x->>'member_user_id')||'/'||(x->>'set_id')) as r) k
        where (r->>'live')::boolean
          and r->'fingerprints'->>(x->>'metric')=x->>'fingerprint'
          and r->>'session_id'=x->>'session_id'
          and r->>'session_exercise_id'=x->>'session_exercise_id'
          and r->>'exercise_definition_id'=x->>'exercise_definition_id')) then
    raise exception 'VALIDATION: evaluation does not match source graph' using errcode='P0001';
  end if;
  -- The replaced insert rejected a repeated key (23505); an upsert would
  -- silently keep one copy, so reject it before writing.
  if exists(select 1 from jsonb_array_elements(p_evaluation->'scores') x
    group by x->>'member_user_id',x->>'set_id',x->>'metric' having count(*)>1) then
    raise exception 'VALIDATION: duplicate evaluation scores' using errcode='P0001';
  end if;
  -- Live members' scores become exactly the evaluation's; frozen rows stay.
  with fresh(group_id,group_exercise_id,rules_revision,member_user_id,membership_id,
    set_id,session_id,session_exercise_id,exercise_definition_id,metric,value,unit,counting,
    achieved_at_ms,exercise_order_index,set_order_index,set_created_at_ms,fingerprint,performance,
    source_mode_generation) as materialized (
  select _job.group_id,_job.group_exercise_id,_revision,(x->>'member_user_id')::uuid,
    (m->>'membership_id')::uuid,x->>'set_id',r->>'session_id',r->>'session_exercise_id',
    r->>'exercise_definition_id',x->>'metric',
    (x->>'value')::numeric,x->>'unit',
    (r->>'counting')::boolean and (x->>'working')::boolean,(r->>'achieved_at_ms')::bigint,
    (r->>'exercise_order_index')::integer,(r->>'set_order_index')::integer,
    (r->>'set_created_at_ms')::bigint,x->>'fingerprint',jsonb_build_object(
      'session_id',r->>'session_id','session_exercise_id',r->>'session_exercise_id',
      'exercise_definition_id',r->>'exercise_definition_id','set_id',r->>'set_id',
      'weight_value',r->>'weight_value','reps_value',r->>'reps_value',
      'reps',case when r->>'recording_mode'='hold' then null else (r->>'reps_value')::numeric end,'performance_status',r->'performance_status',
      'source_load_input_mode',r->>'source_load_input_mode',
      'achieved_at_ms',(r->>'achieved_at_ms')::bigint,
      'exercise_order_index',(r->>'exercise_order_index')::integer,
      'set_order_index',(r->>'set_order_index')::integer)
      ||case when r->>'recording_mode'='hold' then jsonb_build_object('recording_mode','hold','duration_sec',r->'duration_sec') else '{}'::jsonb end,
    (r->>'source_mode_generation')::bigint
  from jsonb_array_elements(p_evaluation->'scores') x
  join lateral (select _sources->((x->>'member_user_id')||'/'||(x->>'set_id')) as r) k on k.r is not null
  join jsonb_array_elements(_graph->'members') m on m->>'member_user_id'=x->>'member_user_id'),
  stale as (
    delete from app_public.group_metric_set_scores s
      where s.group_exercise_id=_job.group_exercise_id and s.rules_revision=_revision
        and exists(select 1 from jsonb_array_elements(_graph->'members') m
          where m->>'member_user_id'=s.member_user_id::text)
        -- NOT IN plans as one hashed subplan; NOT EXISTS became a nested loop
        -- (rows x scores) because jsonb_array_elements is estimated at one row.
        -- No key column of fresh or of the table is null.
        and (s.member_user_id,s.set_id,s.metric) not in (select member_user_id,set_id,metric from fresh)),
  -- Unchanged rows are filtered here, not by an ON CONFLICT ... WHERE, which
  -- would still lock (and so write) every existing row.
  changed as (
    select f.* from fresh f
    left join app_public.group_metric_set_scores s on s.group_exercise_id=f.group_exercise_id
      and s.rules_revision=f.rules_revision and s.member_user_id=f.member_user_id
      and s.set_id=f.set_id and s.metric=f.metric
    where (s.group_id,s.membership_id,s.session_id,s.session_exercise_id,s.exercise_definition_id,
        s.value,s.unit,s.counting,s.achieved_at_ms,s.exercise_order_index,s.set_order_index,
        s.set_created_at_ms,s.fingerprint,s.performance,s.source_mode_generation)
      is distinct from (f.group_id,f.membership_id,f.session_id,f.session_exercise_id,
        f.exercise_definition_id,f.value,f.unit,f.counting,f.achieved_at_ms,f.exercise_order_index,
        f.set_order_index,f.set_created_at_ms,f.fingerprint,f.performance,f.source_mode_generation)),
  written as (
    insert into app_public.group_metric_set_scores(
      group_id,group_exercise_id,rules_revision,member_user_id,membership_id,
      set_id,session_id,session_exercise_id,exercise_definition_id,metric,value,unit,counting,
      achieved_at_ms,exercise_order_index,set_order_index,set_created_at_ms,fingerprint,performance,
      source_mode_generation)
    select * from changed
    on conflict(group_exercise_id,rules_revision,member_user_id,set_id,metric) do update set
      group_id=excluded.group_id,membership_id=excluded.membership_id,session_id=excluded.session_id,
      session_exercise_id=excluded.session_exercise_id,exercise_definition_id=excluded.exercise_definition_id,
      value=excluded.value,unit=excluded.unit,counting=excluded.counting,achieved_at_ms=excluded.achieved_at_ms,
      exercise_order_index=excluded.exercise_order_index,set_order_index=excluded.set_order_index,
      set_created_at_ms=excluded.set_created_at_ms,fingerprint=excluded.fingerprint,
      performance=excluded.performance,source_mode_generation=excluded.source_mode_generation,
      evaluated_at=now(),write_token=gen_random_uuid())
  select count(*) into _count from fresh;
  _silent:=not exists(select 1 from app_public.group_rule_revisions r
    where r.group_exercise_id=_job.group_exercise_id and r.revision=_revision
      and r.published_at is not null);
  -- A source distribution edit is a rules rescore, not a lift. Mixed
  -- performance/correction jobs keep the ordinary event reconciliation.
  _graph:=_graph || jsonb_build_object('source_rules_only',
    (_job.causes && array['load_mode','rules']::text[])
    and _job.causes<@array['load_mode','rules','certification']::text[]);
  perform app_public.group_metric_import_legacy_certifications(_exercise);
  if jsonb_typeof(coalesce(p_evaluation->'baseline_scores','[]'::jsonb))<>'array' then
    raise exception 'VALIDATION: invalid baseline scores' using errcode='P0001';
  end if;
  if exists(select 1 from jsonb_array_elements(coalesce(p_evaluation->'baseline_scores','[]'::jsonb)) x
    where x->>'metric' not in ('volume','e1rm')
      or x->>'unit' is distinct from case x->>'metric' when 'volume' then 'kg_reps' when 'e1rm' then 'kg' end
      or jsonb_typeof(x->'value') is distinct from 'number'
      or not ((x->>'value')::double precision>0 and (x->>'value')::double precision<'Infinity'::double precision)
      or not exists(select 1 from jsonb_array_elements(_graph->'ordinary_baselines') b
        where b->>'member_user_id'=x->>'member_user_id' and b->>'set_id'=x->>'set_id'
          and b->>'metric'=x->>'metric' and b->>'fingerprint'=x->>'fingerprint'))
    or exists(select 1 from jsonb_array_elements(coalesce(p_evaluation->'baseline_scores','[]'::jsonb)) x
      group by x->>'member_user_id',x->>'set_id',x->>'metric' having count(*)>1) then
    raise exception 'VALIDATION: baseline does not match previous winner' using errcode='P0001';
  end if;
  _graph:=_graph||jsonb_build_object('baseline_scores',coalesce(p_evaluation->'baseline_scores','[]'::jsonb));
  -- Bind the trusted graph, not a generation supplied by the worker.
  update app_public.group_metric_set_scores s set source_mode_generation=(r->>'source_mode_generation')::bigint
    from jsonb_array_elements(_graph->'sets') r
    where s.group_exercise_id=_exercise.id and s.rules_revision=_revision
      and s.member_user_id::text=r->>'member_user_id' and s.set_id=r->>'set_id'
      and s.source_mode_generation is distinct from (r->>'source_mode_generation')::bigint;
  for _member in select m from jsonb_array_elements(_graph->'members') m
    order by m->>'member_user_id'
  loop
    perform app_public.group_metric_apply_member(_job.group_id,(_member->>'member_user_id')::uuid,
      _job.group_exercise_id,_revision,_graph,_silent);
  end loop;
  -- What the applies left unreached (an unlink, a voided record, an ended
  -- certification) loses its score now, not at the next publication.
  perform app_public.group_metric_drop_unreached(_job.group_exercise_id,_revision,_graph);
  update app_public.group_exercises set published_rules_revision=_revision
    where id=_job.group_exercise_id;
  update app_public.group_rule_revisions set published_at=coalesce(published_at,now())
    where group_exercise_id=_job.group_exercise_id and revision=_revision;
  if _silent and _revision>1 then
    insert into app_public.group_events(contract_version,rules_revision,group_id,kind,
      group_exercise_id,sort_at_ms,payload)
    values(2,_revision,_job.group_id,'rules_change',_job.group_exercise_id,
      floor(extract(epoch from now())*1000)::bigint,
      jsonb_build_object('previous_revision',_revision-1,'rules',_graph->'rules'))
    on conflict(group_exercise_id,rules_revision) where kind='rules_change' do nothing;
  end if;
  delete from app_public.group_metric_eval_queue where id=_job.id;
  return jsonb_build_object('completed',true,'rules_revision',_revision,'scores',_count);
end;
$function$;

-- 7c. The delta publisher. Called only by group_metric_eval_publish, which
-- holds the group, advisory and queue-row locks and has checked the claim and
-- generation. The partial graph rebuilt here is the fence: a set whose
-- fingerprints or source-mode generation moved since prepare changes its
-- token, and the job is released for retry. Scores are diffed for the delta's
-- sets (and the held sets shipped with them); a whole member's scores as the
-- whole graph would. Only the graph's members are applied.
create function app_public.group_metric_eval_publish_delta(p_job_id bigint, p_evaluation jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'app_public', 'pg_temp'
as $function$
declare
  _job app_public.group_metric_eval_queue;
  _exercise app_public.group_exercises;
  _graph jsonb;
  _member jsonb;
  _revision bigint;
  _count integer;
  _sources jsonb;
  _whole uuid[];
begin
  select * into strict _job from app_public.group_metric_eval_queue where id=p_job_id;
  _graph:=app_public.group_metric_eval_delta_graph(_job);
  select * into strict _exercise from app_public.group_exercises where id=_job.group_exercise_id;
  _revision:=_exercise.rules_revision;
  if _graph is null
    or p_evaluation->>'contract_version' is distinct from _graph->>'contract_version'
    or p_evaluation->>'source_token' is distinct from _graph->>'source_token'
    or p_evaluation->>'rules_revision' is distinct from _revision::text
    or p_evaluation->>'group_id' is distinct from _job.group_id::text
    or p_evaluation->>'group_exercise_id' is distinct from _job.group_exercise_id::text then
    update app_public.group_metric_eval_queue set claim_id=null,claimed_until=null,available_at=now()
      where id=_job.id;
    return jsonb_build_object('completed',false);
  end if;
  select coalesce(jsonb_object_agg((r->>'member_user_id')||'/'||(r->>'set_id'),r),'{}'::jsonb) into _sources
    from jsonb_array_elements(_graph->'sets') r;
  if jsonb_typeof(p_evaluation->'scores') is distinct from 'array' then
    raise exception 'VALIDATION: missing evaluation scores' using errcode='P0001';
  end if;
  if exists(select 1 from jsonb_array_elements(p_evaluation->'scores') x
    where not(x->>'metric' in ('volume','e1rm','seconds'))
      or ((x->>'metric'='seconds') is distinct from (_graph->'rules'->>'default_metric'='seconds'))
      or (x->>'metric'='seconds' and (x->'value' is distinct from _sources->((x->>'member_user_id')||'/'||(x->>'set_id'))->'duration_sec'
        or _sources->((x->>'member_user_id')||'/'||(x->>'set_id'))->>'recording_mode' is distinct from 'hold'))
      or x->>'unit' is distinct from app_public.group_competition_unit(x->>'metric',
          (_graph->'rules'->>'bodyweight_calculations_enabled')::boolean
          and (_graph->'rules'->>'bodyweight_contribution')::double precision>0)
      or jsonb_typeof(x->'working') is distinct from 'boolean'
      or jsonb_typeof(x->'value') is distinct from 'number'
      or not((x->>'value')::double precision>0 and (x->>'value')::double precision<'Infinity'::double precision)
      or not exists(select 1 from (select _sources->((x->>'member_user_id')||'/'||(x->>'set_id')) as r) k
        where (r->>'live')::boolean
          and r->'fingerprints'->>(x->>'metric')=x->>'fingerprint'
          and r->>'session_id'=x->>'session_id'
          and r->>'session_exercise_id'=x->>'session_exercise_id'
          and r->>'exercise_definition_id'=x->>'exercise_definition_id')) then
    raise exception 'VALIDATION: evaluation does not match source graph' using errcode='P0001';
  end if;
  if exists(select 1 from jsonb_array_elements(p_evaluation->'scores') x
    group by x->>'member_user_id',x->>'set_id',x->>'metric' having count(*)>1) then
    raise exception 'VALIDATION: duplicate evaluation scores' using errcode='P0001';
  end if;
  select coalesce(array_agg(w::uuid),'{}'::uuid[]) into _whole
    from jsonb_array_elements_text(_graph->'delta'->'members') w;
  -- The graph's sets and the delta's sets become exactly the evaluation's
  -- scores (a changed set the comparison no longer reaches loses its rows); a
  -- whole member's scores are replaced as the whole graph replaces them.
  with fresh(group_id,group_exercise_id,rules_revision,member_user_id,membership_id,
    set_id,session_id,session_exercise_id,exercise_definition_id,metric,value,unit,counting,
    achieved_at_ms,exercise_order_index,set_order_index,set_created_at_ms,fingerprint,performance,
    source_mode_generation) as materialized (
  select _job.group_id,_job.group_exercise_id,_revision,(x->>'member_user_id')::uuid,
    (m->>'membership_id')::uuid,x->>'set_id',r->>'session_id',r->>'session_exercise_id',
    r->>'exercise_definition_id',x->>'metric',
    (x->>'value')::numeric,x->>'unit',
    (r->>'counting')::boolean and (x->>'working')::boolean,(r->>'achieved_at_ms')::bigint,
    (r->>'exercise_order_index')::integer,(r->>'set_order_index')::integer,
    (r->>'set_created_at_ms')::bigint,x->>'fingerprint',jsonb_build_object(
      'session_id',r->>'session_id','session_exercise_id',r->>'session_exercise_id',
      'exercise_definition_id',r->>'exercise_definition_id','set_id',r->>'set_id',
      'weight_value',r->>'weight_value','reps_value',r->>'reps_value',
      'reps',case when r->>'recording_mode'='hold' then null else (r->>'reps_value')::numeric end,'performance_status',r->'performance_status',
      'source_load_input_mode',r->>'source_load_input_mode',
      'achieved_at_ms',(r->>'achieved_at_ms')::bigint,
      'exercise_order_index',(r->>'exercise_order_index')::integer,
      'set_order_index',(r->>'set_order_index')::integer)
      ||case when r->>'recording_mode'='hold' then jsonb_build_object('recording_mode','hold','duration_sec',r->'duration_sec') else '{}'::jsonb end,
    (r->>'source_mode_generation')::bigint
  from jsonb_array_elements(p_evaluation->'scores') x
  join lateral (select _sources->((x->>'member_user_id')||'/'||(x->>'set_id')) as r) k on k.r is not null
  join jsonb_array_elements(_graph->'members') m on m->>'member_user_id'=x->>'member_user_id'),
  scope as (
    select (k->>'member_user_id')::uuid as member_user_id,k->>'set_id' as set_id
      from jsonb_array_elements(_graph->'delta'->'sets') k
    union
    select (r->>'member_user_id')::uuid,r->>'set_id' from jsonb_array_elements(_graph->'sets') r
    union
    select s.member_user_id,s.set_id from app_public.group_metric_set_scores s
      where s.group_exercise_id=_job.group_exercise_id and s.rules_revision=_revision
        and s.member_user_id=any(_whole)),
  stale as (
    delete from app_public.group_metric_set_scores s using scope k
      where s.group_exercise_id=_job.group_exercise_id and s.rules_revision=_revision
        and s.member_user_id=k.member_user_id and s.set_id=k.set_id
        and exists(select 1 from jsonb_array_elements(_graph->'members') m
          where m->>'member_user_id'=s.member_user_id::text)
        and not exists(select 1 from fresh f where f.member_user_id=s.member_user_id
          and f.set_id=s.set_id and f.metric=s.metric)),
  -- Unchanged rows are filtered here, not by an ON CONFLICT ... WHERE, which
  -- would still lock (and so write) every existing row.
  changed as (
    select f.* from fresh f
    left join app_public.group_metric_set_scores s on s.group_exercise_id=f.group_exercise_id
      and s.rules_revision=f.rules_revision and s.member_user_id=f.member_user_id
      and s.set_id=f.set_id and s.metric=f.metric
    where (s.group_id,s.membership_id,s.session_id,s.session_exercise_id,s.exercise_definition_id,
        s.value,s.unit,s.counting,s.achieved_at_ms,s.exercise_order_index,s.set_order_index,
        s.set_created_at_ms,s.fingerprint,s.performance,s.source_mode_generation)
      is distinct from (f.group_id,f.membership_id,f.session_id,f.session_exercise_id,
        f.exercise_definition_id,f.value,f.unit,f.counting,f.achieved_at_ms,f.exercise_order_index,
        f.set_order_index,f.set_created_at_ms,f.fingerprint,f.performance,f.source_mode_generation)),
  written as (
    insert into app_public.group_metric_set_scores(
      group_id,group_exercise_id,rules_revision,member_user_id,membership_id,
      set_id,session_id,session_exercise_id,exercise_definition_id,metric,value,unit,counting,
      achieved_at_ms,exercise_order_index,set_order_index,set_created_at_ms,fingerprint,performance,
      source_mode_generation)
    select * from changed
    on conflict(group_exercise_id,rules_revision,member_user_id,set_id,metric) do update set
      group_id=excluded.group_id,membership_id=excluded.membership_id,session_id=excluded.session_id,
      session_exercise_id=excluded.session_exercise_id,exercise_definition_id=excluded.exercise_definition_id,
      value=excluded.value,unit=excluded.unit,counting=excluded.counting,achieved_at_ms=excluded.achieved_at_ms,
      exercise_order_index=excluded.exercise_order_index,set_order_index=excluded.set_order_index,
      set_created_at_ms=excluded.set_created_at_ms,fingerprint=excluded.fingerprint,
      performance=excluded.performance,source_mode_generation=excluded.source_mode_generation,
      evaluated_at=now(),write_token=gen_random_uuid())
  select count(*) into _count from fresh;
  _graph:=_graph || jsonb_build_object('source_rules_only',
    (_job.causes && array['load_mode','rules']::text[])
    and _job.causes<@array['load_mode','rules','certification']::text[]);
  perform app_public.group_metric_import_legacy_certifications(_exercise);
  if jsonb_typeof(coalesce(p_evaluation->'baseline_scores','[]'::jsonb))<>'array' then
    raise exception 'VALIDATION: invalid baseline scores' using errcode='P0001';
  end if;
  if exists(select 1 from jsonb_array_elements(coalesce(p_evaluation->'baseline_scores','[]'::jsonb)) x
    where x->>'metric' not in ('volume','e1rm')
      or x->>'unit' is distinct from case x->>'metric' when 'volume' then 'kg_reps' when 'e1rm' then 'kg' end
      or jsonb_typeof(x->'value') is distinct from 'number'
      or not ((x->>'value')::double precision>0 and (x->>'value')::double precision<'Infinity'::double precision)
      or not exists(select 1 from jsonb_array_elements(_graph->'ordinary_baselines') b
        where b->>'member_user_id'=x->>'member_user_id' and b->>'set_id'=x->>'set_id'
          and b->>'metric'=x->>'metric' and b->>'fingerprint'=x->>'fingerprint'))
    or exists(select 1 from jsonb_array_elements(coalesce(p_evaluation->'baseline_scores','[]'::jsonb)) x
      group by x->>'member_user_id',x->>'set_id',x->>'metric' having count(*)>1) then
    raise exception 'VALIDATION: baseline does not match previous winner' using errcode='P0001';
  end if;
  _graph:=_graph||jsonb_build_object('baseline_scores',coalesce(p_evaluation->'baseline_scores','[]'::jsonb));
  -- Bind the trusted graph, not a generation supplied by the worker (a key
  -- lookup per graph set).
  update app_public.group_metric_set_scores s set source_mode_generation=(r->>'source_mode_generation')::bigint
    from jsonb_array_elements(_graph->'sets') r
    where s.group_exercise_id=_exercise.id and s.rules_revision=_revision
      and s.member_user_id=(r->>'member_user_id')::uuid and s.set_id=r->>'set_id'
      and s.source_mode_generation is distinct from (r->>'source_mode_generation')::bigint;
  -- Only the changed members. Each apply reads the boards' #1 before and
  -- after its own writes, so a lead change is attributed as before.
  for _member in select m from jsonb_array_elements(_graph->'members') m
    order by m->>'member_user_id'
  loop
    perform app_public.group_metric_apply_member(_job.group_id,(_member->>'member_user_id')::uuid,
      _job.group_exercise_id,_revision,_graph,false);
  end loop;
  perform app_public.group_metric_drop_unreached(_job.group_exercise_id,_revision,_graph);
  update app_public.group_exercises set published_rules_revision=_revision
    where id=_job.group_exercise_id and published_rules_revision is distinct from _revision;
  delete from app_public.group_metric_eval_queue where id=_job.id;
  -- Bodyweight binds on the delta's sets only (a whole member's sets are its delta).
  perform app_public.group_set_body_weight_bind(_graph||jsonb_build_object('sets',coalesce((
    select jsonb_agg(r) from jsonb_array_elements(_graph->'sets') r
    where (r->>'member_user_id')::uuid=any(_whole)
      or exists(select 1 from jsonb_array_elements(_graph->'delta'->'sets') k
        where k->>'member_user_id'=r->>'member_user_id' and k->>'set_id'=r->>'set_id')),'[]'::jsonb)));
  if exists(select 1 from app_public.notification_workouts w join app_public.group_session_shares sh
      on sh.group_id=_job.group_id and sh.member_user_id=w.member_user_id and sh.session_id=w.session_id
      where w.eligible and w.enqueued_generation=0 and w.completion_at>now()-interval '24 hours') then
    perform app_public.notification_kick_once();
  end if;
  return jsonb_build_object('completed',true,'rules_revision',_revision,'scores',_count);
end;
$function$;

-- The publisher the worker calls: a delta job publishes its delta; every
-- other job (marked full, a first publication, frozen, or a stale claim) the
-- full rebuild, as before.
create or replace function app_public.group_metric_eval_publish(p_job_id bigint, p_generation bigint, p_claim_id uuid, p_evaluation jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'app_public', 'pg_temp'
as $function$
declare q app_public.group_metric_eval_queue;
begin
  select * into q from app_public.group_metric_eval_queue where id=p_job_id;
  if not found then return jsonb_build_object('completed',false); end if;
  perform 1 from app_public.groups where id=q.group_id for no key update;
  perform pg_advisory_xact_lock(25005,hashtext(q.group_id::text));
  select * into q from app_public.group_metric_eval_queue where id=p_job_id for update;
  if found and p_claim_id is not null and q.claim_id is not distinct from p_claim_id
      and q.generation is not distinct from p_generation and app_public.group_metric_eval_is_delta(q) then
    return app_public.group_metric_eval_publish_delta(p_job_id,p_evaluation);
  end if;
  return app_public.group_metric_eval_rebuild(p_job_id,p_generation,p_claim_id,p_evaluation);
end $function$;

-- 8. Certify checks that one set's live fingerprints and source-mode
-- generation under the group lock (live definition from 20261008160000 and
-- later patches; the graph read and both enqueues change).
CREATE OR REPLACE FUNCTION app_public.group_competition_certify(p_group_id uuid, p_group_exercise_id uuid, p_member_user_id uuid, p_set_id text, p_metric text, p_expected_revision bigint, p_write_token uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app_public', 'pg_temp'
AS $function$
declare _uid uuid:=app_public.group_require_app_user(); _ge app_public.group_exercises; _score app_public.group_metric_set_scores;
  _row app_public.group_metric_certifications; _origin app_public.group_metric_certifications; _source jsonb; _created boolean:=true;
begin
  perform app_public.group_require_member(p_group_id,_uid,true);
  perform app_public.group_competition_require_seconds(p_group_id);
  perform pg_advisory_xact_lock(25005,hashtext(p_group_id::text));
  if p_metric is null or p_metric not in ('volume','e1rm','seconds') then raise exception 'VALIDATION: unsupported competition metric' using errcode='P0001'; end if;
  _ge:=app_public.group_board_require_exercise(p_group_id,p_group_exercise_id);
  if p_member_user_id is null or p_set_id is null or p_set_id='' or p_member_user_id=_uid then
    raise exception 'VALIDATION: a different member and set are required' using errcode='P0001';
  end if;
  if _ge.archived_at is not null then raise exception 'VALIDATION: archived comparisons are read-only' using errcode='P0001'; end if;
  if _ge.rules_revision is distinct from p_expected_revision or _ge.published_rules_revision is distinct from _ge.rules_revision then
    raise exception 'CONFLICT: comparison rules changed; refresh before certifying' using errcode='P0001';
  end if;
  if app_public.group_active_role(p_group_id,p_member_user_id) is null then
    raise exception 'NOT_FOUND: member not found' using errcode='P0001';
  end if;
  select s.* into _score from app_public.group_metric_set_scores s
    where s.group_id=p_group_id and s.group_exercise_id=p_group_exercise_id and s.rules_revision=p_expected_revision
      and s.member_user_id=p_member_user_id and s.set_id=p_set_id and s.metric=p_metric and s.write_token=p_write_token;
  if not found then raise exception 'CONFLICT: performance changed; refresh before certifying' using errcode='P0001'; end if;
  -- A record set: a current All entry, or a non-voided record, on any board.
  if app_public.group_set_is_warm_up(p_member_user_id,p_set_id) or not (
    exists (select 1 from app_public.group_metric_board_entries e
      where e.group_exercise_id=_ge.id and e.rules_revision=_ge.rules_revision
        and e.member_user_id=p_member_user_id and e.set_id=p_set_id and e.metric in ('volume','e1rm','seconds') and not e.certified)
    or exists (select 1 from app_public.group_events e
      join lateral jsonb_array_elements(e.payload -> 'boards') b on true
      join app_public.group_metric_set_scores s on s.group_exercise_id=_ge.id and s.rules_revision=_ge.rules_revision
        and s.member_user_id=p_member_user_id and s.set_id=p_set_id and s.metric=b ->> 'metric'
      where e.contract_version=2 and e.kind='record' and e.group_exercise_id=_ge.id
        and e.rules_revision=_ge.rules_revision and e.member_user_id=p_member_user_id and e.set_id=p_set_id
        and not exists (select 1 from app_public.group_events v where v.kind='record_voided' and v.related_event_id=e.id)
        and coalesce(e.rule_rescore_baseline->(b->>'metric')->>'fingerprint',b->>'fingerprint')=s.fingerprint)) then
    raise exception 'NOT_FOUND: record set not found for this metric' using errcode='P0001';
  end if;
  -- A mode writer waits until the witness commits, then sees and ends it.
  perform 1 from app_public.exercise_definitions ed
    join app_public.session_exercises se on not se.exclude_from_groups and se.owner_user_id=ed.owner_user_id and se.exercise_definition_id=ed.id
    join app_public.exercise_sets es on es.owner_user_id=se.owner_user_id and es.session_exercise_id=se.id
    where es.owner_user_id=p_member_user_id and es.id=p_set_id for share of ed;
  -- That set's live row, built as the publisher builds it, under the group lock.
  select r into _source from jsonb_array_elements(app_public.group_metric_eval_partial_graph(p_group_id,_ge.id,'{}'::uuid[],
      jsonb_build_array(jsonb_build_object('member_user_id',p_member_user_id,'set_id',p_set_id)),false) -> 'sets') r
    where r ->> 'member_user_id'=p_member_user_id::text and r ->> 'set_id'=p_set_id;
  if _source is null or not (_source ->> 'live')::boolean
    or _score.source_mode_generation is distinct from (_source->>'source_mode_generation')::bigint or exists(select 1 from app_public.group_metric_set_scores s
      where s.group_exercise_id=_ge.id and s.rules_revision=_ge.rules_revision and s.member_user_id=p_member_user_id
        and s.set_id=p_set_id and s.metric in ('volume','e1rm','seconds') and _source -> 'fingerprints' ->> s.metric is distinct from s.fingerprint) then
    raise exception 'CONFLICT: performance changed; refresh before certifying' using errcode='P0001';
  end if;
  perform 1 from app_public.group_metric_certifications c
    where c.group_exercise_id=_ge.id and c.member_user_id=p_member_user_id and c.set_id=p_set_id and c.ended_at is null for update;
  if found then
    if exists(select 1 from app_public.group_metric_certifications c
        where c.group_exercise_id=_ge.id and c.member_user_id=p_member_user_id and c.set_id=p_set_id and c.ended_at is null
          and (not app_public.group_metric_certification_mode_matches(c)
            or c.observed_set_pin is distinct from _source->>'observed_set_pin'
            or (c.metric in ('volume','e1rm') and _source->>'reading_pin' is not null and c.reading_pin is not null
              and c.reading_pin<>_source->>'reading_pin'))) then
      -- A prior observation still awaited the evaluator. End it explicitly
      -- (its whole witness) before accepting a new one.
      update app_public.group_metric_certifications set ended_at=greatest(now(),certified_at),end_reason='voided'
        where group_exercise_id=_ge.id and member_user_id=p_member_user_id and set_id=p_set_id and ended_at is null;
    else
      _created:=false;
      select c.* into _origin from app_public.group_metric_certifications c
        where c.group_exercise_id=_ge.id and c.member_user_id=p_member_user_id and c.set_id=p_set_id and c.ended_at is null
        order by (c.witness_certification_id is null) desc,c.certified_at,c.id limit 1;
      if app_public.group_competition_complete_witness(_origin)>0 then
        perform app_public.group_metric_enqueue_isolated(p_group_id,_ge.id,'certification',_uid,p_member_user_id,array[p_set_id]);
      end if;
    end if;
  end if;
  if _created then
    insert into app_public.group_metric_certifications (group_id,group_exercise_id,member_user_id,
      set_id,session_id,metric,observed_rules_revision,observed_value,unit,pinned_fingerprint,performance,certified_by,
      observed_set_pin,reading_pin,current_fingerprint,source_mode_generation)
    values (p_group_id,_ge.id,p_member_user_id,p_set_id,_score.session_id,p_metric,_ge.rules_revision,
      _score.value,_score.unit,_score.fingerprint,_score.performance,_uid,
      _source->>'observed_set_pin',_source->>'reading_pin',_score.fingerprint,
      (_source->>'source_mode_generation')::bigint) returning * into _origin;
    perform app_public.group_competition_complete_witness(_origin);
    perform app_public.group_metric_enqueue_isolated(p_group_id,_ge.id,'certification',_uid,p_member_user_id,array[p_set_id]);
  end if;
  select c.* into _row from app_public.group_metric_certifications c
    where c.group_exercise_id=_ge.id and c.member_user_id=p_member_user_id and c.set_id=p_set_id
      and c.metric=p_metric and c.ended_at is null;
  if not found then raise exception 'CONFLICT: performance changed; refresh before certifying' using errcode='P0001'; end if;
  return jsonb_build_object('contract_version',4,'certification',app_public.group_competition_certification_json(_row),'created',_created);
end;
$function$;

-- Live definition (20261008160000 and later patches): the ended set's own delta.
CREATE OR REPLACE FUNCTION app_public.group_competition_certification_end(p_group_id uuid, p_certification_id uuid, p_metric text, p_action text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app_public', 'pg_temp'
AS $function$
declare _uid uuid:=app_public.group_require_app_user(); _role text; _row app_public.group_metric_certifications;
  _origin app_public.group_metric_certifications; _legacy app_public.group_certifications;
begin
  _role:=app_public.group_require_member(p_group_id,_uid,true);
  perform app_public.group_competition_require_seconds(p_group_id);
  perform pg_advisory_xact_lock(25005,hashtext(p_group_id::text));
  if p_metric is null or p_metric not in ('volume','e1rm','seconds') or p_action is null or p_action not in ('withdraw','cancel') then
    raise exception 'VALIDATION: invalid certification action' using errcode='P0001';
  end if;
  select * into _row from app_public.group_metric_certifications c where c.group_id=p_group_id and c.metric=p_metric
    and (c.id=p_certification_id or c.legacy_certification_id=p_certification_id or c.witness_certification_id=p_certification_id)
    order by c.certified_at desc,c.id limit 1 for update;
  if not found then
    select * into _legacy from app_public.group_certifications where group_id=p_group_id and id=p_certification_id for update;
    if not found then raise exception 'NOT_FOUND: certification not found' using errcode='P0001'; end if;
  elsif (p_action='withdraw' and _row.certified_by is distinct from _uid) or (p_action='cancel' and _role not in ('owner','admin')) then
    raise exception 'FORBIDDEN: certification action is not allowed' using errcode='P0001';
  elsif _row.legacy_certification_id is not null then
    _legacy:=app_public.group_certification_require(p_group_id,_row.legacy_certification_id);
  end if;
  if _legacy.id is not null then
    if _legacy.ended_at is null and not app_public.group_legacy_certification_mode_matches(_legacy) then
      update app_public.group_certifications set ended_at=greatest(clock_timestamp(),certified_at),end_reason='voided'
        where id=_legacy.id returning * into _legacy;
    end if;
    if p_action='withdraw' and _legacy.certified_by is distinct from _uid then
      raise exception 'FORBIDDEN: only the certifier can withdraw a certification' using errcode='P0001';
    end if;
    if p_action='cancel' and _role not in ('owner','admin') then
      raise exception 'FORBIDDEN: only the owner or an admin can cancel a certification' using errcode='P0001';
    end if;
    perform app_public.group_certification_end(_legacy,case p_action when 'withdraw' then 'withdrawn' else 'cancelled' end,_uid);
    if _row.id is null then
      select * into strict _legacy from app_public.group_certifications where id=_legacy.id;
      return jsonb_build_object('contract_version',4,'certification',app_public.group_competition_legacy_certification_json(_legacy,p_metric));
    end if;
  else
    select * into strict _origin from app_public.group_metric_certifications where id=coalesce(_row.witness_certification_id,_row.id) for update;
    if _origin.ended_at is null and not app_public.group_metric_certification_mode_matches(_origin) then
      update app_public.group_metric_certifications set ended_at=greatest(clock_timestamp(),certified_at),end_reason='voided'
        where id=_origin.id returning * into _origin;
    end if;
    if _origin.ended_at is null then
      update app_public.group_metric_certifications set ended_at=greatest(now(),certified_at),
        end_reason=case p_action when 'withdraw' then 'withdrawn' else 'cancelled' end,ended_by=_uid where id=_origin.id;
      perform app_public.group_metric_enqueue_isolated(p_group_id,_row.group_exercise_id,'certification',_uid,
        _row.member_user_id,array[_row.set_id]);
    end if;
  end if;
  select * into strict _row from app_public.group_metric_certifications where id=_row.id;
  return jsonb_build_object('contract_version',4,'certification',app_public.group_competition_certification_json(_row));
end;
$function$;

-- 9. Grants: every new function is internal; the worker's two stay service-only.
revoke all on function app_public.group_metric_eval_enqueue(uuid,uuid,text,uuid,text[]) from public, anon, authenticated, service_role;
revoke all on function app_public.group_eval_apply(uuid,uuid,uuid,text[],text[]) from public, anon, authenticated, service_role;
revoke all on function app_public.group_metric_enqueue_isolated(uuid,uuid,text,uuid,uuid,text[]) from public, anon, authenticated, service_role;
revoke all on function app_public.group_metric_eval_partial_graph(uuid,uuid,uuid[],jsonb,boolean) from public, anon, authenticated, service_role;
revoke all on function app_public.group_metric_eval_is_delta(app_public.group_metric_eval_queue) from public, anon, authenticated, service_role;
revoke all on function app_public.group_metric_eval_delta_graph(app_public.group_metric_eval_queue) from public, anon, authenticated, service_role;
revoke all on function app_public.group_metric_eval_publish_delta(bigint,jsonb) from public, anon, authenticated, service_role;
revoke all on function app_public.group_metric_drop_unreached(uuid,bigint,jsonb) from public, anon, authenticated, service_role;

do $assert$
declare _fn text;
begin
  foreach _fn in array array[
    'app_public.group_metric_eval_enqueue(uuid,uuid,text,uuid,text[])',
    'app_public.group_eval_apply(uuid,uuid,uuid,text[],text[])',
    'app_public.group_metric_enqueue_isolated(uuid,uuid,text,uuid,uuid,text[])',
    'app_public.group_metric_eval_partial_graph(uuid,uuid,uuid[],jsonb,boolean)',
    'app_public.group_metric_eval_is_delta(app_public.group_metric_eval_queue)',
    'app_public.group_metric_eval_delta_graph(app_public.group_metric_eval_queue)',
    'app_public.group_metric_eval_publish_delta(bigint,jsonb)',
    'app_public.group_metric_drop_unreached(uuid,bigint,jsonb)'] loop
    if has_function_privilege('anon',_fn,'execute') or has_function_privilege('authenticated',_fn,'execute')
        or has_function_privilege('service_role',_fn,'execute') then
      raise exception 'group metric delta publication: % must stay internal', _fn;
    end if;
  end loop;
  if has_function_privilege('authenticated','app_public.group_metric_eval_publish(bigint,bigint,uuid,jsonb)','execute')
      or not has_function_privilege('service_role','app_public.group_metric_eval_publish(bigint,bigint,uuid,jsonb)','execute')
      or has_function_privilege('authenticated','app_public.group_metric_eval_prepare(bigint,bigint,uuid)','execute')
      or not has_function_privilege('service_role','app_public.group_metric_eval_prepare(bigint,bigint,uuid)','execute') then
    raise exception 'group metric delta publication: the worker''s RPCs must stay service-role only';
  end if;
  if exists(select 1 from app_public.group_metric_eval_queue where not full_rebuild) then
    raise exception 'group metric delta publication: a queued job without a delta must rebuild in full';
  end if;
end
$assert$;
