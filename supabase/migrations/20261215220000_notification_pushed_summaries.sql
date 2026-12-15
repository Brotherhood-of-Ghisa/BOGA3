-- Completion summaries are pushed, never polled. A workout's summary is ready
-- when its session is completed, no evaluation job holds its sets, and an
-- agent has released control. The write that makes the last of these true
-- marks it ready and kicks the notification worker once: admission of the
-- completion (or of an agent's release), the session or target evaluation
-- that drains the last job, the comparison publication that does, or a park
-- at group_eval_max_attempts(), which counts as drained. Nothing computes a
-- due time: the two-minute quiet period, the due-time functions and the
-- worker's rerun wake go. The worker becomes a plain send queue; prune runs
-- only in the hourly sweep's runs, and the sweep marks caught-up workouts a
-- lost kick left unmarked.

-- 1. Readiness is stored on the workout. Summaries in flight when this ships
-- are marked by the sweep once caught up, or forfeit after 24 hours.
alter table app_public.notification_workouts add column ready_at timestamptz;
create index notification_workout_ready_idx on app_public.notification_workouts(completion_at)
  where eligible and enqueued_generation = 0 and ready_at is not null;

-- 2. Whether an evaluation job still holds the session's sets: its session
-- job, a target job of the member in a group the session is shared to, or a
-- comparison job on a group exercise its blocks link (in such a group) that
-- names the member with their whole reach or one of the session's sets, or
-- that rebuilds in full. A parked job (available_at = infinity) holds
-- nothing, so a summary carries what is scored. A teammate's job never holds.
create function app_public.notification_workout_held(p_member uuid, p_session text) returns boolean
language plpgsql stable security definer set search_path = app_public, pg_temp as $$
declare job app_public.group_metric_eval_queue;
begin
  if exists(select 1 from group_eval_queue q where q.kind = 'session'
      and q.member_user_id = p_member and q.session_id = p_session and q.available_at < 'infinity'::timestamptz)
    or exists(select 1 from group_session_shares sh join group_eval_queue q
      on q.kind = 'target' and q.member_user_id = p_member and q.group_id = sh.group_id
      where sh.member_user_id = p_member and sh.session_id = p_session and q.available_at < 'infinity'::timestamptz) then
    return true;
  end if;
  -- The comparisons the session's own blocks reach, read from those blocks
  -- (never from an exercise's history). A job that publishes the whole graph
  -- holds every such workout; a delta job only those its delta rows name (an
  -- empty delta holds none), as its publication releases them
  -- (notification_job_candidates). Each delta is read by its key, one job at
  -- a time, never by scanning the delta table.
  for job in
    with defs as materialized (
      select distinct se.exercise_definition_id from session_exercises se
      where se.owner_user_id = p_member and se.session_id = p_session and not se.exclude_from_groups)
    select q.* from defs
    join exercise_group_links l on l.owner_user_id = p_member
      and l.exercise_definition_id = defs.exercise_definition_id and l.deleted_at is null
    join group_metric_eval_queue q on q.group_exercise_id = group_eval_try_uuid(l.group_exercise_id)
      and q.group_id = group_eval_try_uuid(l.group_id)
    where q.available_at < 'infinity'::timestamptz
      and exists(select 1 from group_session_shares sh
        where sh.group_id = q.group_id and sh.member_user_id = p_member and sh.session_id = p_session)
  loop
    if not group_metric_eval_is_delta(job) then
      return true;
    end if;
    if exists(select 1 from group_metric_eval_delta d where d.job_id = job.id and d.member_user_id = p_member
        and (d.set_id is null or exists(select 1 from exercise_sets es join session_exercises sx
          on sx.owner_user_id = es.owner_user_id and sx.id = es.session_exercise_id
          where es.owner_user_id = p_member and es.id = d.set_id and sx.session_id = p_session))) then
      return true;
    end if;
  end loop;
  return false;
end $$;
revoke all on function app_public.notification_workout_held(uuid, text) from public, anon, authenticated, service_role;

-- 3. Mark one workout ready when it is unsent, sendable and no longer held.
-- The source lock orders this with admission: whichever takes it second sees
-- the other's committed work, so a drain and an admission racing on the same
-- workout cannot both miss it, provided the drain names the workout without
-- reading notification_workouts first. A session drain names its own session.
-- A publication holds its group's row, which admission waits for. A target
-- drain or a comparison job's park reads candidates from shares and sessions
-- (notification_release_candidates) holding no lock admission waits for, so
-- one case is left to the hourly sweep: a completion that commits, is
-- admitted and has its session evaluated, all inside that drain's or park's
-- own transaction. A groups update lock there would come after the drain has
-- written comparison queue rows, the reverse of the publisher's order (groups,
-- then queue row), and could deadlock with it; the case is rare and the sweep
-- covers it.
create function app_public.notification_mark_ready(p_member uuid, p_session text) returns boolean
language plpgsql security definer set search_path = app_public, pg_temp as $$
begin
  perform notification_source_lock(p_member, p_session);
  update notification_workouts w set ready_at = now()
    where w.member_user_id = p_member and w.session_id = p_session and w.ready_at is null
      and w.enqueued_generation = 0 and notification_workout_sendable(p_member, p_session)
      and not notification_workout_held(p_member, p_session);
  return found;
end $$;
revoke all on function app_public.notification_mark_ready(uuid, text) from public, anon, authenticated, service_role;

-- The workouts a drained or parked job of p_group may release (of p_member
-- when given): completed, recently started sessions shared to the group that
-- are not yet marked, sent or ineligible. Read from shares and sessions, which
-- commit before the completion's admission starts, never from
-- notification_workouts, so an admission still in flight is not missed:
-- marking waits for its source lock (the one exception is noted at
-- notification_mark_ready). The group's recent-share index bounds it;
-- a workout started over 48 hours ago is left to the hourly sweep.
create function app_public.notification_release_candidates(p_group uuid, p_member uuid) returns jsonb
language sql stable security definer set search_path = app_public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('member', sh.member_user_id, 'session', sh.session_id)
      order by sh.member_user_id, sh.session_id collate "C"), '[]'::jsonb)
  from group_session_shares sh
  join sessions s on s.owner_user_id = sh.member_user_id and s.id = sh.session_id
  where sh.group_id = p_group
    and sh.session_started_at > (extract(epoch from now() - interval '48 hours') * 1000)::bigint
    and (p_member is null or sh.member_user_id = p_member)
    and s.status = 'completed' and s.deleted_at is null and s.logging_client_id is null
    and not exists(select 1 from notification_workouts w
      where w.member_user_id = sh.member_user_id and w.session_id = sh.session_id
        and (w.ready_at is not null or w.enqueued_generation > 0 or not w.eligible));
$$;
revoke all on function app_public.notification_release_candidates(uuid, uuid) from public, anon, authenticated, service_role;

-- A comparison job's candidates: a delta job's only those its delta names (a
-- member's whole reach, or one of the session's sets); any other job's every
-- candidate of its group. Read before its delta rows go with it.
create function app_public.notification_job_candidates(p_job app_public.group_metric_eval_queue, p_delta boolean) returns jsonb
language sql stable security definer set search_path = app_public, pg_temp as $$
  select coalesce(jsonb_agg(x order by x->>'member', x->>'session'), '[]'::jsonb)
  from jsonb_array_elements(notification_release_candidates(p_job.group_id, null)) x
  where not p_delta or exists(select 1 from group_metric_eval_delta d
    where d.job_id = p_job.id and d.member_user_id = (x->>'member')::uuid
      and (d.set_id is null or exists(select 1 from exercise_sets es join session_exercises se
        on se.owner_user_id = es.owner_user_id and se.id = es.session_exercise_id
        where es.owner_user_id = d.member_user_id and es.id = d.set_id and se.session_id = x->>'session')));
$$;
revoke all on function app_public.notification_job_candidates(app_public.group_metric_eval_queue, boolean)
  from public, anon, authenticated, service_role;

-- Mark each listed workout that is now ready, and kick the worker once if any
-- was. It never fails the evaluation that calls it: a failure is logged, and
-- the hourly sweep marks what it missed.
create function app_public.notification_release_summaries(p_sources jsonb) returns integer
language plpgsql security definer set search_path = app_public, pg_temp as $$
declare source record; marked integer := 0; code text;
begin
  begin
    for source in select (x->>'member')::uuid as member, x->>'session' as session
        from jsonb_array_elements(coalesce(p_sources, '[]'::jsonb)) x
        order by (x->>'member')::uuid, x->>'session' collate "C" loop
      if notification_mark_ready(source.member, source.session) then marked := marked + 1; end if;
    end loop;
    if marked > 0 then perform notification_kick_once(); end if;
  exception when others then
    get stacked diagnostics code = returned_sqlstate;
    perform group_eval_log_failure('notification.release_failed', null, jsonb_build_object('sqlstate', code));
    return 0;
  end;
  return marked;
end $$;
revoke all on function app_public.notification_release_summaries(jsonb) from public, anon, authenticated, service_role;

-- 4. Worker invocation. A kick posts source 'kick'; only the hourly sweep
-- posts 'sweep', and only its runs prune (supabase/functions/notification-worker).
create function app_public.notification_post_worker(p_source text) returns bigint
language plpgsql security definer set search_path = app_public, pg_temp as $$
declare endpoint text; key text;
begin
  -- Disabling new sends must not stop accepted-ticket receipts or secret pruning.
  select decrypted_secret into endpoint from vault.decrypted_secrets where name='notification_worker_url' order by created_at desc limit 1;
  select decrypted_secret into key from vault.decrypted_secrets where name='notification_worker_key' order by created_at desc limit 1;
  if endpoint is null or key is null then return null; end if;
  return net.http_post(url:=endpoint,body:=jsonb_build_object('source',p_source),
    headers:=jsonb_build_object('Content-Type','application/json','apikey',key),timeout_milliseconds:=10000);
exception when others then
  raise warning 'notification_worker_post_failed'; return null;
end $$;
revoke all on function app_public.notification_post_worker(text) from public, anon, authenticated, service_role;

-- Live definition from 20261022184807_notification_idle_work.sql, posting a kick.
create or replace function app_public.notification_kick_once()
 returns void
 language plpgsql
 security definer
 set search_path to 'app_public', 'pg_temp'
as $function$
begin
  if current_setting('boga.notification_kicked',true)='true' then return; end if;
  if notification_work_pending() and notification_post_worker('kick') is not null then
    perform set_config('boga.notification_kicked','true',true);
  end if;
end $function$;

-- The hourly sweep: first the backstop for a lost kick (completed, caught-up
-- workouts never marked ready, within the 24-hour window), then one worker
-- run when anything is due, pruning included.
create or replace function app_public.notification_sweep()
 returns bigint
 language plpgsql
 security definer
 set search_path to 'app_public', 'pg_temp'
as $function$
declare source record;
begin
  for source in select w.member_user_id, w.session_id from notification_workouts w
      where w.eligible and w.enqueued_generation=0 and w.completion_at is not null
        and w.completion_at>now()-interval '24 hours' and w.ready_at is null
      order by w.member_user_id, w.session_id collate "C" loop
    begin
      perform notification_mark_ready(source.member_user_id, source.session_id);
    exception when others then
      raise warning 'notification_ready_backstop_failed';
    end;
  end loop;
  -- An idle sweep reads and returns: no worker run, no pg_net rows.
  if not notification_work_pending() and not notification_prune_due() then return null; end if;
  return notification_post_worker('sweep');
exception when others then
  raise warning 'notification_worker_sweep_failed'; return null;
end $function$;

-- 5. What a worker run has to do: queued moments, ready summaries and
-- deliveries. Pruning is the sweep's own check (notification_sweep).
create or replace function app_public.notification_work_pending()
 returns boolean
 language sql
 stable security definer
 set search_path to 'app_public', 'pg_temp'
as $function$
  select exists(select 1 from notification_moment_queue where available_at<=now())
    or exists(select 1 from notification_workouts w where w.eligible and w.enqueued_generation=0
      and w.ready_at is not null and w.completion_at>now()-interval '24 hours'
      and notification_workout_sendable(w.member_user_id,w.session_id))
    or exists(select 1 from notification_deliveries d join notification_intents n on n.id=d.intent_id where
      (d.state='sending' and d.lease_until<=now()) or
      (d.state in ('pending','retry','disabled','leased') and n.expires_at<=now()) or
      (d.state in ('pending','retry','disabled') and d.available_at<=now() and exists(
        select 1 from notification_config where singleton and sending_enabled and provider<>'disabled')) or
      (d.state='leased' and d.lease_until<=now()) or
      (d.state in ('pending','retry') and not exists(
        select 1 from notification_config where singleton and sending_enabled and provider<>'disabled')) or
      (d.state='ticket' and (d.receipt_lease_until is null or d.receipt_lease_until<=now()) and
        (d.receipt_available_at<=now() or d.ticket_at+interval '24 hours'<=now() or d.receipt_attempts>=20)));
$function$;

-- Enqueue's check: marked ready and still sendable (a reopened or deleted
-- session waits).
create or replace function app_public.notification_workout_ready(p_member uuid, p_session text)
 returns boolean
 language sql
 stable security definer
 set search_path to 'app_public', 'pg_temp'
as $function$
  select notification_workout_sendable(p_member, p_session)
    and exists(select 1 from notification_workouts w where w.member_user_id=p_member and w.session_id=p_session
      and w.ready_at is not null);
$function$;

-- 6. Preparation admits queued moments (marking those now ready), then
-- claims up to p_limit ready summaries with their content. It schedules
-- nothing.
create or replace function app_public.notification_workout_prepare(p_limit integer default 20)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'app_public', 'pg_temp'
as $function$
declare jobs jsonb; admitted integer;
begin
  if p_limit not between 1 and 20 or p_limit is null then raise exception 'VALIDATION: invalid preparation limit'; end if;
  admitted:=notification_admit_moments_counted(p_limit);
  select coalesce(jsonb_agg(jsonb_build_object('member_user_id',x.member_user_id,'session_id',x.session_id,
      'generation',x.generation,'targets',notification_workout_summary(x.member_user_id,x.session_id))
      order by x.completion_at,x.member_user_id,x.session_id),'[]'::jsonb) into jobs
  from (select w.member_user_id,w.session_id,w.generation,w.completion_at from notification_workouts w
    where w.eligible and w.enqueued_generation=0 and w.ready_at is not null and w.completion_at>now()-interval '24 hours'
      and notification_workout_sendable(w.member_user_id,w.session_id)
    order by w.completion_at,w.member_user_id,w.session_id limit p_limit) x;
  return jsonb_build_object('jobs',jobs,'admitted',admitted);
end $function$;

-- 7. Trigger points. Live definitions re-read with pg_get_functiondef.

-- Admission marks a completion ready when nothing holds it (live definition
-- from 20261023121100_sweeps_hourly_work_record.sql).

CREATE OR REPLACE FUNCTION app_public.notification_admit_moments_counted(p_limit integer DEFAULT 20)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app_public', 'pg_temp'
AS $function$
declare source record; code text; claimed bigint[]; candidates jsonb;
begin
  if p_limit not between 1 and 20 or p_limit is null then raise exception 'VALIDATION: invalid admission limit'; end if;
  select coalesce(array_agg(id),array[]::bigint[]) into claimed from (
    select id from notification_moment_queue where available_at<=now() order by id for update skip locked limit p_limit) picked;
  if cardinality(claimed)=0 then return 0; end if;
  select coalesce(jsonb_agg(distinct jsonb_build_object('member',member_user_id,'session',session_id)),'[]'::jsonb)
    into candidates from notification_moment_queue where id=any(claimed);
  perform 1 from groups g where exists(select 1 from jsonb_to_recordset(candidates) as c(member uuid,session text)
    join group_session_shares sh on sh.member_user_id=c.member and sh.session_id=c.session where sh.group_id=g.id)
    order by g.id for share;
  for source in select * from jsonb_to_recordset(candidates) as c(member uuid,session text)
      order by member,session collate "C" loop
    perform notification_source_lock(source.member,source.session);
  end loop;
  perform 1 from notification_workouts w join jsonb_to_recordset(candidates) as c(member uuid,session text)
    on w.member_user_id=c.member and w.session_id=c.session order by w.member_user_id,w.session_id collate "C" for update of w;
  for source in select * from jsonb_to_recordset(candidates) as c(member uuid,session text)
      order by member,session collate "C" loop
    begin
      perform notification_track_workout(source.member,source.session);
      perform notification_start_workout(source.member,source.session);
      -- A completion with nothing queued for it is ready now; this run claims it.
      perform notification_mark_ready(source.member,source.session);
    exception when others then
      get stacked diagnostics code=returned_sqlstate;
      perform group_eval_log_failure('notification.admission_failed',source.member,jsonb_build_object('session_id',source.session,'sqlstate',code));
    end;
  end loop;
  delete from notification_moment_queue where id=any(claimed);
  return cardinality(claimed);
end $function$;

-- The sessions trigger (live definition from
-- 20261215090000_notification_send_time_summaries.sql). It still takes no
-- source, workout or allocator lock.

CREATE OR REPLACE FUNCTION app_public.notification_on_workout_row()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app_public', 'pg_temp'
AS $function$
declare code text; moment_kind text; queued boolean:=false;
begin
  if tg_op='UPDATE' and to_jsonb(new)-array['client_updated_at_ms','server_received_at']=
      to_jsonb(old)-array['client_updated_at_ms','server_received_at'] then return null; end if;
  begin
    -- Capture the value about to be erased before a reopen or completed_at edit.
    if tg_op='UPDATE' and old.completed_at is not null and abs(old.completed_at::numeric)<=8640000000000000 then
      moment_kind:='completion';
      queued:=notification_append_moment(new.owner_user_id,new.id,moment_kind,old.completed_at) or queued;
    end if;
    if new.status='active' and new.deleted_at is null and abs(new.started_at::numeric)<=8640000000000000
      and not exists(select 1 from notification_workout_moments where member_user_id=new.owner_user_id and session_id=new.id and kind='completion')
      and not exists(select 1 from notification_workouts where member_user_id=new.owner_user_id and session_id=new.id and completion_at is not null) then
      moment_kind:='start';
      queued:=notification_append_moment(new.owner_user_id,new.id,moment_kind,
        case when tg_op='UPDATE' then old.started_at else new.started_at end) or queued;
    elsif new.status='completed' and new.deleted_at is null and abs(new.completed_at::numeric)<=8640000000000000 then
      moment_kind:='completion';
      queued:=notification_append_moment(new.owner_user_id,new.id,moment_kind,new.completed_at) or queued;
    end if;
    -- An agent releasing a finished workout queues its source for admission
    -- again, which marks the summary ready when nothing holds it.
    if tg_op='UPDATE' and old.logging_client_id is not null and new.logging_client_id is null
        and new.status='completed' and new.deleted_at is null then
      moment_kind:='release';
      insert into notification_moment_queue(member_user_id,session_id)
        select m.member_user_id,m.session_id from notification_workout_moments m
        where m.member_user_id=new.owner_user_id and m.session_id=new.id and m.kind='completion'
          and m.event_at+interval '24 hours'>now();
      queued:=found or queued;
    end if;
    if queued and exists(select 1 from group_session_shares sh join groups g on g.id=sh.group_id
      where sh.member_user_id=new.owner_user_id and sh.session_id=new.id and g.deleted_at is null) then
      perform notification_kick_once();
    end if;
  exception when others then
    get stacked diagnostics code=returned_sqlstate;
    perform group_eval_log_failure('notification.intake_failed',new.owner_user_id,
      jsonb_build_object('table',tg_table_name,'row_id',new.id,'moment_kind',moment_kind,'sqlstate',code));
  end;
  return null;
end $function$;

-- The comparison publisher drains its job, then releases the summaries it
-- held. The delta and full-rebuild paths no longer kick the worker
-- themselves (live definitions from 20261215190000_group_metric_delta_publication.sql
-- with the CoW patches of 20261215200000_group_cow_shared_scores.sql).

create or replace function app_public.group_metric_eval_publish(p_job_id bigint, p_generation bigint, p_claim_id uuid, p_evaluation jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'app_public', 'pg_temp'
as $function$
declare q app_public.group_metric_eval_queue; delta boolean; held jsonb; result jsonb;
begin
  select * into q from app_public.group_metric_eval_queue where id=p_job_id;
  if not found then return jsonb_build_object('completed',false); end if;
  perform 1 from app_public.groups where id=q.group_id for no key update;
  perform pg_advisory_xact_lock(25005,hashtext(q.group_id::text));
  select * into q from app_public.group_metric_eval_queue where id=p_job_id for update;
  if not found then return app_public.group_metric_eval_rebuild(p_job_id,p_generation,p_claim_id,p_evaluation); end if;
  delta:=p_claim_id is not null and q.claim_id is not distinct from p_claim_id
    and q.generation is not distinct from p_generation and app_public.group_metric_eval_is_delta(q);
  -- The summaries this job may hold, read while its delta rows exist.
  held:=app_public.notification_job_candidates(q,delta);
  if delta then result:=app_public.group_metric_eval_publish_delta(p_job_id,p_evaluation);
  else result:=app_public.group_metric_eval_rebuild(p_job_id,p_generation,p_claim_id,p_evaluation); end if;
  if coalesce((result->>'completed')::boolean,false) then perform app_public.notification_release_summaries(held); end if;
  return result;
end $function$;


CREATE OR REPLACE FUNCTION app_public.group_metric_eval_publish_delta(p_job_id bigint, p_evaluation jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app_public', 'pg_temp'
AS $function$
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

  if group_metric_wait_for_cow_worker(_job,p_evaluation) then
    return jsonb_build_object('completed',false);
  end if;
  _graph:=group_metric_graph_with_binding_receipts(app_public.group_metric_eval_delta_graph(_job));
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
    source_mode_generation,scorer_version) as materialized (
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
    (r->>'source_mode_generation')::bigint,coalesce((p_evaluation->>'scorer_version')::integer,9)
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
        s.set_created_at_ms,s.fingerprint,s.performance,s.source_mode_generation,s.scorer_version)
      is distinct from (f.group_id,f.membership_id,f.session_id,f.session_exercise_id,
        f.exercise_definition_id,f.value,f.unit,f.counting,f.achieved_at_ms,f.exercise_order_index,
        f.set_order_index,f.set_created_at_ms,f.fingerprint,f.performance,f.source_mode_generation,f.scorer_version)),
  written as (
    insert into app_public.group_metric_set_scores(
      group_id,group_exercise_id,rules_revision,member_user_id,membership_id,
      set_id,session_id,session_exercise_id,exercise_definition_id,metric,value,unit,counting,
      achieved_at_ms,exercise_order_index,set_order_index,set_created_at_ms,fingerprint,performance,
      source_mode_generation,scorer_version)
    select * from changed
    on conflict(group_exercise_id,rules_revision,member_user_id,set_id,metric) do update set
      group_id=excluded.group_id,membership_id=excluded.membership_id,session_id=excluded.session_id,
      session_exercise_id=excluded.session_exercise_id,exercise_definition_id=excluded.exercise_definition_id,
      value=excluded.value,unit=excluded.unit,counting=excluded.counting,achieved_at_ms=excluded.achieved_at_ms,
      exercise_order_index=excluded.exercise_order_index,set_order_index=excluded.set_order_index,
      set_created_at_ms=excluded.set_created_at_ms,fingerprint=excluded.fingerprint,
      performance=excluded.performance,source_mode_generation=excluded.source_mode_generation,
      scorer_version=excluded.scorer_version,evaluated_at=now(),write_token=gen_random_uuid())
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

  perform group_metric_publish_score_exceptions(_graph,p_evaluation->'score_exceptions',coalesce((p_evaluation->>'scorer_version')::integer,9));
  -- Bodyweight binds on the delta's sets only (a whole member's sets are its delta).
  perform app_public.group_set_body_weight_bind(_graph||jsonb_build_object('sets',coalesce((
    select jsonb_agg(r) from jsonb_array_elements(_graph->'sets') r
    where (r->>'member_user_id')::uuid=any(_whole)
      or exists(select 1 from jsonb_array_elements(_graph->'delta'->'sets') k
        where k->>'member_user_id'=r->>'member_user_id' and k->>'set_id'=r->>'set_id')),'[]'::jsonb)));
  return jsonb_build_object('completed',true,'rules_revision',_revision,'scores',_count);
end;
$function$;

CREATE OR REPLACE FUNCTION app_public.group_metric_eval_rebuild(p_job_id bigint, p_generation bigint, p_claim_id uuid, p_evaluation jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app_public', 'pg_temp'
AS $function$
declare q group_metric_eval_queue; g jsonb; result jsonb;
begin
  select * into q from group_metric_eval_queue where id=p_job_id;
  if not found then return jsonb_build_object('completed',false); end if;
  perform 1 from groups where id=q.group_id for no key update;
  perform pg_advisory_xact_lock(25005,hashtext(q.group_id::text));
  select * into q from group_metric_eval_queue where id=p_job_id for update;
  if q.claim_id is distinct from p_claim_id or q.generation is distinct from p_generation or p_claim_id is null then
    return group_metric_eval_publish_without_notifications(p_job_id,p_generation,p_claim_id,p_evaluation); end if;
  -- The only graph built. A null graph (frozen) is resolved again by the inner publish.

  if group_metric_wait_for_cow_worker(q,p_evaluation) then
    return jsonb_build_object('completed',false);
  end if;
  g:=group_metric_eval_binding_graph(q.group_id,q.group_exercise_id);
  result:=group_metric_eval_publish_without_notifications(p_job_id,p_generation,p_claim_id,p_evaluation,g);
  if (result->>'completed')::boolean and g is not null then
    perform group_set_body_weight_bind(g);
    perform group_metric_publish_score_exceptions(g,p_evaluation->'score_exceptions',coalesce((p_evaluation->>'scorer_version')::integer,9));
  end if;
  return result;
end $function$;

-- A session or target evaluation that completes releases what it held
-- (live definition from 20261211095447_group_competition_incognito.sql).

CREATE OR REPLACE FUNCTION app_public.group_eval_complete(p_job_id bigint, p_generation bigint, p_facts jsonb, p_bands jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app_public', 'pg_temp'
AS $function$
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
  -- The summaries this job held: its own session (named directly, so an
  -- admission in flight is waited for), or a target job's candidates.
  if job.id is not null and coalesce((result->>'completed')::boolean,false) then
    perform app_public.notification_release_summaries(case when job.kind='session'
      then jsonb_build_array(jsonb_build_object('member',job.member_user_id,'session',job.session_id))
      else app_public.notification_release_candidates(job.group_id,job.member_user_id) end);
  end if;
  return result;
end;
$function$;

-- Parks release what the job held (live definitions from
-- 20261004180000_group_eval_max_attempts.sql).

CREATE OR REPLACE FUNCTION app_public.group_eval_fail(p_job_id bigint, p_sqlstate text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app_public', 'pg_temp'
AS $function$
declare
  _job app_public.group_eval_queue;
  _code text := case when p_sqlstate ~ '^[0-9A-Z]{5}$' then p_sqlstate else 'EVALX' end;
  _parked boolean;
begin
  update app_public.group_eval_queue q
     set attempts      = q.attempts + 1,
         claimed_until = null,
         available_at  = case
           when q.attempts + 1 >= app_public.group_eval_max_attempts() then 'infinity'::timestamptz
           else now() + make_interval(secs => least(300, power(2, least(q.attempts + 1, 9))))
         end,
         last_sqlstate = _code
   where q.id = p_job_id
  returning q.* into _job;
  if not found then
    return jsonb_build_object('job_id', p_job_id, 'found', false);
  end if;

  _parked := _job.available_at = 'infinity'::timestamptz;
  perform app_public.group_eval_log_failure(
    case when _parked then 'group.eval_parked' else 'group.eval_failed' end, _job.member_user_id,
    jsonb_build_object('job_id', _job.id, 'kind', _job.kind, 'sqlstate', _code)
      || case when _parked then jsonb_build_object('attempts', _job.attempts) else '{}'::jsonb end);
  -- A parked job counts as drained: the summaries it held go out with what is scored.
  if _parked then
    perform app_public.notification_release_summaries(case when _job.kind = 'session'
      then jsonb_build_array(jsonb_build_object('member', _job.member_user_id, 'session', _job.session_id))
      else app_public.notification_release_candidates(_job.group_id, _job.member_user_id) end);
  end if;
  return jsonb_build_object('job_id', _job.id, 'found', true, 'attempts', _job.attempts, 'parked', _parked);
end;
$function$;

CREATE OR REPLACE FUNCTION app_public.group_metric_eval_fail(p_job_id bigint, p_generation bigint, p_claim_id uuid, p_sqlstate text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app_public', 'pg_temp'
AS $function$
declare
  _job app_public.group_metric_eval_queue;
  _code text := case when p_sqlstate ~ '^[0-9A-Z]{5}$' then p_sqlstate else 'EVALX' end;
  _parked boolean;
begin
  select * into _job from app_public.group_metric_eval_queue where id = p_job_id for update;
  if not found or _job.claim_id is distinct from p_claim_id or p_claim_id is null then
    return jsonb_build_object('job_id', p_job_id, 'accepted', false);
  end if;
  if _job.generation is distinct from p_generation then
    update app_public.group_metric_eval_queue set claimed_until = null, claim_id = null,
      available_at = now() where id = _job.id;
    return jsonb_build_object('job_id', p_job_id, 'accepted', true, 'requeued', true);
  end if;
  _parked := _job.attempts + 1 >= app_public.group_eval_max_attempts();
  update app_public.group_metric_eval_queue set attempts = attempts + 1,
    claimed_until = null, claim_id = null,
    available_at = case when _parked then 'infinity'::timestamptz
      else now() + make_interval(secs => least(300, power(2, least(attempts + 1, 9)))) end,
    last_sqlstate = _code where id = _job.id;
  perform app_public.group_eval_log_failure(
    case when _parked then 'group.eval_parked' else 'group.eval_failed' end, null,
    jsonb_build_object('job_id', _job.id, 'kind', 'exercise', 'group_id', _job.group_id,
      'group_exercise_id', _job.group_exercise_id, 'sqlstate', _code)
      || case when _parked then jsonb_build_object('attempts', _job.attempts + 1) else '{}'::jsonb end);
  -- A parked job counts as drained: the summaries it held go out with what is scored.
  if _parked then
    perform app_public.notification_release_summaries(
      app_public.notification_job_candidates(_job, app_public.group_metric_eval_is_delta(_job)));
  end if;
  return jsonb_build_object('job_id', p_job_id, 'accepted', true, 'requeued', false,
    'attempts', _job.attempts + 1, 'parked', _parked);
end;
$function$;
-- 8. Drop the due time, the last-write read and the rerun wake, then prove
-- nothing left reads them.
drop function app_public.notification_workout_due(uuid, text);
drop function app_public.notification_workout_last_write(uuid, text);
drop table app_public.notification_rerun;

do $assert$
declare _bad text;
begin
  select string_agg(p.proname, ', ' order by p.proname) into _bad
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('app_public', 'public')
      and p.prosrc ~ '\m(notification_workout_due|notification_workout_last_write|notification_rerun)\M';
  if _bad is not null then raise exception 'pushed summaries: functions still read the due-time machinery: %', _bad; end if;
  select string_agg(p.proname, ', ' order by p.proname) into _bad
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('app_public', 'public')
      and p.proname in ('notification_kick_once', 'notification_work_pending', 'notification_workout_prepare')
      and p.prosrc ~ '\mnotification_(sweep|prune_due|prune)\s*\(';
  if _bad is not null then raise exception 'pushed summaries: only the sweep checks pruning: %', _bad; end if;
  select string_agg(p.proname, ', ' order by p.proname) into _bad
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'app_public'
      and p.proname in ('notification_workout_held', 'notification_mark_ready', 'notification_release_candidates',
        'notification_job_candidates', 'notification_release_summaries', 'notification_post_worker')
      and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute')
        or has_function_privilege('service_role', p.oid, 'execute'));
  if _bad is not null then raise exception 'pushed summaries: internal functions are callable: %', _bad; end if;
  if not has_function_privilege('service_role', 'app_public.notification_workout_prepare(integer)', 'execute')
      or not has_function_privilege('service_role', 'app_public.notification_work_pending()', 'execute')
      or not has_function_privilege('service_role', 'app_public.group_metric_eval_publish(bigint,bigint,uuid,jsonb)', 'execute')
      or has_function_privilege('authenticated', 'app_public.notification_workout_prepare(integer)', 'execute') then
    raise exception 'pushed summaries: worker grants moved';
  end if;
end
$assert$;
