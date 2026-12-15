-- Workout completion summaries are built once, when they are sent, from the
-- current boards. Each board entry stores the member's best from before the
-- entry's session started, so a summary can tell a new best and the place it
-- gained without a frozen snapshot of the board. A summary waits until its
-- session is completed, has had no writes for two minutes and has no
-- evaluation queued; it is true when sent, and a later edit never revises it.
--
-- The capture passes, digests, readiness proofs, frozen contributions and
-- admission pins stay in place for now, but nothing on the send path reads
-- them any more. The app's graph confirmation RPCs stay for older builds and
-- answer without reading or writing anything.

-- 1. The previous best beside each entry: the member's best score, in the
-- entry's scope, from sets whose session started before the entry's session
-- started. A second improvement in the same session keeps it.
alter table app_public.group_metric_board_entries add column previous_value numeric
  constraint group_metric_board_entries_previous_value_check
  check (previous_value is null or (previous_value > 0 and previous_value < 'Infinity'::numeric));

-- Live definition from 20261008120000_group_competition_v4_only.sql (its
-- certification-mode check patched in by 20261012085818), plus previous_value,
-- read from the same candidates: the best one whose session started before
-- the entry's. Candidates are walked best first and stop at the first such
-- session, so a lookup touches the few sets above that earlier best.
create or replace function app_public.group_metric_compute(p_exercise uuid, p_revision bigint, p_member uuid, p_certification_ids uuid[])
 returns setof app_public.group_metric_board_entries
 language sql
 stable
 set search_path to 'app_public', 'pg_temp'
as $function$
  with candidates as (
    select s.*,c.id as certification_id,
      row_number() over (partition by s.metric order by s.value desc,s.achieved_at_ms,
        s.exercise_order_index,s.set_order_index,s.set_created_at_ms,s.set_id collate "C") as n
    from app_public.group_metric_set_scores s
    left join app_public.group_metric_certifications c on c.group_exercise_id = s.group_exercise_id
      and c.member_user_id = s.member_user_id and c.set_id = s.set_id and c.metric = s.metric
      and c.current_fingerprint = s.fingerprint and c.ended_at is null
      and app_public.group_metric_certification_mode_matches(c)
    where s.group_exercise_id = p_exercise and s.rules_revision = p_revision
      and s.member_user_id = p_member and s.counting
      and (p_certification_ids is null or c.id = any(p_certification_ids))
  ) select (jsonb_populate_record(null::app_public.group_metric_board_entries,
      to_jsonb(c) || jsonb_build_object('certified',p_certification_ids is not null,'updated_at',now(),
        'previous_value',(
          -- offset 0 keeps the sort below the session check, so the walk stops early.
          select o.value from (select p.value, p.session_id from candidates p
            where p.metric = c.metric and p.session_id <> c.session_id
            order by p.value desc offset 0) o
          where exists (select 1 from app_public.sessions source
            where source.owner_user_id = p_member and source.id = o.session_id
              and source.started_at < entry.started_at)
          limit 1)))).*
    from candidates c
    left join app_public.sessions entry on entry.owner_user_id = p_member and entry.id = c.session_id
    where c.n = 1;
$function$;

-- Existing entries get theirs now, under the certifications their last apply
-- used; an entry its next apply will replace keeps null until then.
update app_public.group_metric_board_entries e
  set previous_value = (select c.previous_value from app_public.group_metric_compute(e.group_exercise_id, e.rules_revision,
    e.member_user_id, case when e.certified then coalesce((select st.certification_ids from app_public.group_metric_board_state st
      where st.group_exercise_id = e.group_exercise_id and st.rules_revision = e.rules_revision
        and st.member_user_id = e.member_user_id), '{}'::uuid[]) end) c
    where c.metric = e.metric and c.session_id = e.session_id and c.set_id = e.set_id);

-- 2. What a summary reads: the session's live linked targets (Incognito blocks
-- earn no group credit), its last write, and whether evaluation still owes it.
create function app_public.notification_summary_targets(p_member uuid, p_session text)
returns table(group_id uuid, group_exercise_id uuid)
language sql stable security definer set search_path = app_public, pg_temp as $$
  select (t->>'group_id')::uuid, (t->>'group_exercise_id')::uuid
  from jsonb_array_elements(app_public.group_eval_session_targets(p_member, p_session,
    coalesce((select array_agg(distinct se.exercise_definition_id) from app_public.session_exercises se
      where not se.exclude_from_groups and se.owner_user_id = p_member and se.session_id = p_session), array[]::text[]))) t
  where exists(select 1 from app_public.session_exercises se join app_public.exercise_group_links l
    on l.owner_user_id = se.owner_user_id and l.exercise_definition_id = se.exercise_definition_id
    where not se.exclude_from_groups and se.owner_user_id = p_member and se.session_id = p_session and l.deleted_at is null
      and app_public.group_eval_try_uuid(l.group_id) = (t->>'group_id')::uuid
      and app_public.group_eval_try_uuid(l.group_exercise_id) = (t->>'group_exercise_id')::uuid);
$$;
revoke all on function app_public.notification_summary_targets(uuid, text) from public, anon, authenticated, service_role;

create function app_public.notification_workout_last_write(p_member uuid, p_session text) returns timestamptz
language sql stable security definer set search_path = app_public, pg_temp as $$
  select greatest(
    (select s.server_received_at from app_public.sessions s where s.owner_user_id = p_member and s.id = p_session),
    (select max(se.server_received_at) from app_public.session_exercises se
      where se.owner_user_id = p_member and se.session_id = p_session),
    (select max(es.server_received_at) from app_public.session_exercises se
      join app_public.exercise_sets es on es.owner_user_id = se.owner_user_id and es.session_exercise_id = se.id
      where se.owner_user_id = p_member and se.session_id = p_session));
$$;
revoke all on function app_public.notification_workout_last_write(uuid, text) from public, anon, authenticated, service_role;

-- When the summary may next be ready: two minutes after its last write, and
-- not before every evaluation job it waits for is due again (a parked job's
-- available_at is infinity). Jobs the evaluator has left overdue for two
-- minutes are not waited on closely: the summary waits past the worker's
-- rerun window, for the next kick or sweep. Null while no job is queued and
-- it is quiet.
create function app_public.notification_workout_due(p_member uuid, p_session text) returns timestamptz
language sql stable security definer set search_path = app_public, pg_temp as $$
  with targets as materialized (select * from app_public.notification_summary_targets(p_member, p_session)),
  jobs as (
    select q.available_at, q.claimed_until from app_public.group_eval_queue q
      where q.kind = 'session' and q.member_user_id = p_member and q.session_id = p_session
    union all
    select q.available_at, q.claimed_until from app_public.group_eval_queue q join targets t
      on q.kind = 'target' and q.member_user_id = p_member and q.group_id = t.group_id and q.group_exercise_id = t.group_exercise_id
    union all
    select q.available_at, q.claimed_until from app_public.group_metric_eval_queue q join targets t
      on q.group_exercise_id = t.group_exercise_id
  ), quiet as (select app_public.notification_workout_last_write(p_member, p_session) + interval '2 minutes' as at),
  latest as (select max(greatest(j.available_at, coalesce(j.claimed_until, j.available_at))) as at from jobs j)
  select case
    when (select at from latest) < now() - interval '2 minutes' then greatest((select at from quiet), now() + interval '15 minutes')
    when exists(select 1 from jobs) then greatest((select at from quiet), now() + interval '30 seconds', (select at from latest))
    when (select at from quiet) > now() then (select at from quiet)
  end;
$$;
revoke all on function app_public.notification_workout_due(uuid, text) from public, anon, authenticated, service_role;

-- A workout whose summary is still to be built: tracked, eligible, completed
-- inside its freshness window and never enqueued.
create index notification_workout_unsent_idx on app_public.notification_workouts(completion_at)
  where eligible and enqueued_generation = 0 and completion_at is not null;

-- Workouts in flight at cutover forfeit their summary rather than sending one
-- built under the new rule for a workout that may be nearly a day old.
update app_public.notification_workouts set enqueued_generation = generation
  where enqueued_generation = 0 and completion_at is not null;

-- 3. Readiness: no proof, only the moment. The original freshness guards stay.
create function app_public.notification_workout_sendable(p_member uuid, p_session text) returns boolean
language sql stable security definer set search_path = app_public, pg_temp as $$
  select exists(select 1 from app_public.notification_workouts w
    join app_public.sessions s on s.owner_user_id = w.member_user_id and s.id = w.session_id
    where w.member_user_id = p_member and w.session_id = p_session and w.eligible
      and w.completion_at is not null and w.completion_at + interval '24 hours' > now()
      and w.completion_at >= (select started_at from app_public.notification_workout_epoch)
      and w.completion_at <= now() + interval '5 minutes'
      -- Dated agent entry waits for control release.
      and s.status = 'completed' and s.deleted_at is null and s.logging_client_id is null);
$$;
revoke all on function app_public.notification_workout_sendable(uuid, text) from public, anon, authenticated, service_role;

create or replace function app_public.notification_workout_ready(p_member uuid, p_session text)
 returns boolean
 language sql
 stable security definer
 set search_path to 'app_public', 'pg_temp'
as $function$
  select app_public.notification_workout_sendable(p_member, p_session)
    and app_public.notification_workout_due(p_member, p_session) is null;
$function$;

-- 4. The summary's content, read at send time: for each live target and
-- board (metric x scope), the visible board rows and the lifter's entry. The
-- worker counts bests and place changes (apps/mobile/src/notifications/workout-events.ts).
create function app_public.notification_workout_summary(p_member uuid, p_session text) returns jsonb
language sql stable security definer set search_path = app_public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('group_id', t.group_id, 'group_exercise_id', t.group_exercise_id,
      'boards', boards.list) order by t.group_id, t.group_exercise_id), '[]'::jsonb)
  from app_public.notification_summary_targets(p_member, p_session) t
  join app_public.group_exercises ge on ge.id = t.group_exercise_id and ge.archived_at is null
    and ge.published_rules_revision = ge.rules_revision
  cross join lateral (
    select jsonb_agg(jsonb_build_object('metric', d.metric, 'certified', d.certified,
        'rows', (select coalesce(jsonb_agg(jsonb_build_object('member_user_id', r.member_user_id, 'value', r.row_json->'value')
            order by r.rank), '[]'::jsonb)
          from app_public.group_competition_board_rows(t.group_id, ge.id, ge.rules_revision, d.metric, d.certified) r),
        'lifter', (select jsonb_build_object('from_session', e.session_id = p_session, 'previous_value', e.previous_value)
          from app_public.group_metric_entries(ge.id, ge.rules_revision, d.metric, d.certified) e
          where e.member_user_id = p_member))
      order by d.metric, d.certified) as list
    from unnest(case when ge.default_metric = 'seconds' then array['seconds'] else array['e1rm', 'volume'] end) m(metric)
    cross join unnest(array[false, true]) s(certified)
    cross join lateral (select m.metric, s.certified) d
  ) boards;
$$;
revoke all on function app_public.notification_workout_summary(uuid, text) from public, anon, authenticated, service_role;

-- 5. The send path. Live definitions re-read before each rewrite.

-- At most one scheduled worker rerun: prepare claims the next wake only when
-- none is pending or its own comes sooner, so concurrent kicks never start a
-- second waiting worker, and a lost one is replaced by the next kick.
create table app_public.notification_rerun (
  id boolean primary key default true constraint notification_rerun_singleton check (id),
  wake_at timestamptz not null
);
alter table app_public.notification_rerun enable row level security;
revoke all on table app_public.notification_rerun from public, anon, authenticated, service_role;

create or replace function app_public.notification_workout_prepare(p_limit integer default 20)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'app_public', 'pg_temp'
as $function$
declare jobs jsonb:='[]'::jsonb; admitted integer; w record; due timestamptz; next_due timestamptz; rerun_at timestamptz;
begin
  if p_limit not between 1 and 20 or p_limit is null then raise exception 'VALIDATION: invalid preparation limit'; end if;
  admitted:=notification_admit_moments_counted(p_limit);
  -- One pass over the workouts still owed a summary: the ready ones become
  -- jobs, and the earliest moment a shared one may be ready sets when the
  -- worker runs next (index.ts), so it leaves soon after its quiet period
  -- without a frequent cron.
  for w in select x.member_user_id,x.session_id,x.generation,x.completion_at from notification_workouts x
      where x.eligible and x.enqueued_generation=0 and x.completion_at is not null and x.completion_at>now()-interval '24 hours'
      order by x.completion_at,x.member_user_id,x.session_id loop
    continue when not notification_workout_sendable(w.member_user_id,w.session_id);
    due:=notification_workout_due(w.member_user_id,w.session_id);
    if due is null then
      -- A full batch leaves ready work: the worker runs again at once. A
      -- recent prepared summary is checked again shortly, in case its save is
      -- refused; an older one waits for a kick or the sweep.
      if jsonb_array_length(jobs)>=p_limit then next_due:=now(); continue; end if;
      if w.completion_at>now()-interval '30 minutes' then next_due:=least(next_due,now()+interval '30 seconds'); end if;
      jobs:=jobs||jsonb_build_object('member_user_id',w.member_user_id,'session_id',w.session_id,'generation',w.generation,
        'targets',notification_workout_summary(w.member_user_id,w.session_id));
    elsif (next_due is null or due<next_due) and exists(select 1 from group_session_shares sh
        join groups g on g.id=sh.group_id and g.deleted_at is null
        where sh.member_user_id=w.member_user_id and sh.session_id=w.session_id) then
      next_due:=due;
    end if;
  end loop;
  -- With no worker URL configured the worker runs only when called. Further
  -- than ten minutes ahead, the next kick or the hourly sweep sends it. One
  -- wait lasts at most 60 seconds, well inside the Edge wall-clock limit; the
  -- rerun then claims the next. A rerun claims while its own wake is due.
  if next_due<=now()+interval '10 minutes' and exists(select 1 from vault.secrets where name='notification_worker_url') then
    insert into notification_rerun as r(id,wake_at)
      values(true,least(next_due+interval '1 second',now()+interval '60 seconds'))
      on conflict(id) do update set wake_at=excluded.wake_at
        where r.wake_at<=now()+interval '2 seconds' or excluded.wake_at<r.wake_at
      returning r.wake_at into rerun_at;
  end if;
  return jsonb_build_object('jobs',jobs,'admitted',admitted,'rerun_at',rerun_at);
end $function$;

create or replace function app_public.notification_workout_enqueue(p_member uuid, p_session text, p_generation bigint, p_contributions jsonb)
 returns boolean
 language plpgsql
 security definer
 set search_path to 'app_public', 'pg_temp'
as $function$
declare w notification_workouts; recipient uuid; intent bigint; settled boolean:=true;
begin
  if jsonb_typeof(p_contributions) is distinct from 'array' or jsonb_array_length(p_contributions)>10000 or
      octet_length(p_contributions::text)>1000000 or exists(select 1 from jsonb_array_elements(p_contributions) x where
        x-array['group_id','best_count','rank_count']<>'{}'::jsonb or not(x?&array['group_id','best_count','rank_count']) or
        jsonb_typeof(x->'best_count') is distinct from 'number' or jsonb_typeof(x->'rank_count') is distinct from 'number' or
        coalesce(x->>'best_count','')!~'^[0-9]{1,8}$' or coalesce(x->>'rank_count','')!~'^[0-9]{1,8}$' or
        coalesce(x->>'group_id','')!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
    raise exception 'VALIDATION: invalid workout results' using errcode='P0001'; end if;
  if exists(select 1 from jsonb_array_elements(p_contributions) x group by x->>'group_id' having count(*)>1) then
    raise exception 'VALIDATION: duplicate workout group' using errcode='P0001'; end if;
  perform 1 from groups g where exists(select 1 from group_session_shares sh where sh.group_id=g.id
    and sh.member_user_id=p_member and sh.session_id=p_session) order by g.id for share;
  perform notification_source_lock(p_member,p_session);
  select * into w from notification_workouts where member_user_id=p_member and session_id=p_session for update;
  -- Built once: a summary already enqueued keeps its content.
  if w.enqueued_generation<>0 then return true; end if;
  if w.generation is distinct from p_generation or not notification_workout_ready(p_member,p_session) then return false; end if;
  update notification_workouts set contributions=p_contributions
    where member_user_id=p_member and session_id=p_session;
  for recipient in select distinct m.user_id from group_session_shares sh join group_memberships m on m.group_id=sh.group_id
      join groups g on g.id=sh.group_id and g.deleted_at is null
      where sh.member_user_id=p_member and sh.session_id=p_session and m.ended_at is null and m.user_id<>p_member order by m.user_id loop
    intent:=notification_enqueue(recipient,p_member,p_session,'completion',w.completion_at,w.generation,'[]'::jsonb);
    if exists(select 1 from notification_intents where id=intent and generation=w.generation) then
      update notification_intents set workout_generation=w.generation where id=intent;
    elsif exists(select 1 from notification_deliveries where intent_id=intent and state in ('ticket','receipt_ok','uncertain')) then
      -- An accepted/uncertain logical summary freezes its content; stale unsent installations cannot publish newer content under it.
      update notification_deliveries set state='cancelled',claim_id=null,lease_until=null
        where intent_id=intent and state in ('pending','leased','retry','disabled');
    else settled:=false; end if; -- An unresolved sending handoff can still explicitly reject and adopt the latest generation.
  end loop;
  if settled then update notification_workouts set enqueued_generation=p_generation
    where member_user_id=p_member and session_id=p_session; end if;
  return settled;
end $function$;

create or replace function app_public.notification_begin_send(p_delivery_id bigint, p_claim_id uuid, p_generation bigint)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'app_public', 'pg_temp'
as $function$
declare d notification_deliveries; n notification_intents; i notification_installations; c notification_config; p jsonb;
begin
  select * into d from notification_deliveries where id=p_delivery_id;
  if not found then return null; end if;
  select * into n from notification_intents where id=d.intent_id;
  -- Publication/authorization uses group -> source -> recipient -> installation -> delivery.
  if n.kind in ('meet_start','meet_end') then
    perform pg_advisory_xact_lock(hashtextextended(n.recipient_user_id::text||':meet:'||n.meet_id::text||':'||n.kind,0));
  else
  perform 1 from app_public.groups g where exists(select 1 from app_public.group_session_shares sh
    where sh.group_id=g.id and sh.member_user_id=n.lifter_user_id and sh.session_id=n.session_id) order by g.id for share;
  perform app_public.notification_source_lock(n.lifter_user_id,n.session_id);
  perform pg_advisory_xact_lock(hashtextextended(n.recipient_user_id::text||':'||n.lifter_user_id::text||':'||n.session_id,0));
  end if;
  select * into i from notification_installations where id=d.installation_id for update;
  select * into d from notification_deliveries where id=p_delivery_id for update;
  select * into n from notification_intents where id=d.intent_id;
  if d.state<>'leased' or d.claim_id is distinct from p_claim_id or d.generation is distinct from p_generation or
      n.generation is distinct from p_generation or d.lease_until<=clock_timestamp() then return null; end if;
  select * into c from notification_config where singleton;
  if not i.active or not i.permission or not i.opted_in or i.binding_id<>d.binding_id or i.user_id<>n.recipient_user_id or
    i.environment is distinct from c.environment or i.project_id is distinct from c.project_id or
    i.bundle_id is distinct from c.bundle_id or not exists(select 1 from auth.sessions s where s.id=i.auth_session_id
      and s.user_id=i.user_id and (s.not_after is null or s.not_after>clock_timestamp())) then
    update notification_deliveries set state='cancelled',claim_id=null,lease_until=null where id=d.id; return null;
  end if;
  if not coalesce(c.sending_enabled,false) or c.provider='disabled' then
    update notification_deliveries set state='disabled',claim_id=null,lease_until=null where id=d.id; return null;
  end if;
  if n.expires_at<=clock_timestamp() then
    update notification_deliveries set state='expired',claim_id=null,lease_until=null where id=d.id; return null;
  end if;
  if n.kind='completion' then
    -- A completion claimed concurrently must not cancel a live installation's admitted start before handoff.
    if exists(select 1 from app_public.notification_deliveries sd join app_public.notification_intents sn on sn.id=sd.intent_id
        join app_public.notification_installations si on si.id=sd.installation_id and si.binding_id=sd.binding_id
        where sn.recipient_user_id=n.recipient_user_id and sn.lifter_user_id=n.lifter_user_id and sn.session_id=n.session_id
          and sn.kind='start' and sn.workout_generation is not null and sn.expires_at>clock_timestamp()
          and si.user_id=n.recipient_user_id and si.active and si.permission and si.opted_in
          and si.environment=c.environment and si.project_id=c.project_id and si.bundle_id=c.bundle_id
          and exists(select 1 from auth.sessions auth_session where auth_session.id=si.auth_session_id
            and auth_session.user_id=si.user_id and (auth_session.not_after is null or auth_session.not_after>clock_timestamp()))
          and sd.state in ('pending','retry','leased','disabled') and app_public.notification_projection(sn.id) is not null) then
      update app_public.notification_deliveries set state='retry',available_at=clock_timestamp()+interval '10 seconds',claim_id=null,lease_until=null
        where id=d.id; return null;
    end if;
    if exists(select 1 from notification_deliveries sd join notification_intents sn on sn.id=sd.intent_id
        where sn.recipient_user_id=n.recipient_user_id and sn.lifter_user_id=n.lifter_user_id and sn.session_id=n.session_id
        and sn.kind='start' and sd.state='sending' and sd.lease_until>clock_timestamp()) then
      update notification_deliveries set state='retry',available_at=clock_timestamp()+interval '10 seconds',claim_id=null,lease_until=null
        where id=d.id; return null;
    end if;
    update notification_deliveries sd set state='cancelled',claim_id=null,lease_until=null from notification_intents sn
      where sn.id=sd.intent_id and sn.recipient_user_id=n.recipient_user_id and sn.lifter_user_id=n.lifter_user_id
      and sn.session_id=n.session_id and sn.kind='start' and sd.state in ('pending','retry','leased','disabled');
  elsif n.kind='start' and exists(select 1 from notification_deliveries cd join notification_intents cn on cn.id=cd.intent_id
      where cn.recipient_user_id=n.recipient_user_id and cn.lifter_user_id=n.lifter_user_id and cn.session_id=n.session_id
      and cn.kind='completion' and cd.state in ('sending','ticket','receipt_ok','uncertain')) then
    update notification_deliveries set state='cancelled',claim_id=null,lease_until=null where id=d.id; return null;
  end if;
  -- The summary was built when it was enqueued; a reopened or deleted session defers it.
  if n.kind='completion' and n.workout_generation is not null and not exists(select 1 from app_public.sessions s
      where s.owner_user_id=n.lifter_user_id and s.id=n.session_id and s.status='completed' and s.deleted_at is null) then
    update app_public.notification_deliveries set state=case when exists(
      select 1 from app_public.notification_deliveries peer where peer.intent_id=n.id and peer.state in ('ticket','receipt_ok','uncertain'))
      then 'cancelled' else 'retry' end,available_at=clock_timestamp()+interval '10 seconds',claim_id=null,lease_until=null where id=d.id;
    return null;
  end if;
  p:=app_public.notification_projection(n.id);
  if p is null then
    update notification_deliveries set state='cancelled',claim_id=null,lease_until=null where id=d.id; return null;
  end if;
  update notification_deliveries set state='sending',provider=c.provider,attempts=attempts+1,lease_until=clock_timestamp()+interval '60 seconds' where id=d.id;
  return jsonb_build_object('delivery_id',d.id,'claim_id',d.claim_id,'generation',d.generation,'binding_id',i.binding_id,
    'encryption_key',i.encryption_key,'token',i.token,'provider',c.provider,'expires_at',n.expires_at,
    'projection',p||jsonb_build_object('bindingId',i.binding_id));
end $function$;

-- Live definition from 20261022201529_notification_moment_admission.sql, plus the kick on
-- an agent's release of a finished workout.
create or replace function app_public.notification_on_workout_row()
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
    -- An agent releasing a finished workout starts its quiet period: the kick
    -- lets the worker schedule its summary.
    if tg_op='UPDATE' and old.logging_client_id is not null and new.logging_client_id is null
        and new.status='completed' and new.deleted_at is null then queued:=true; end if;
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

create or replace function app_public.notification_work_pending()
 returns boolean
 language sql
 stable security definer
 set search_path to 'app_public', 'pg_temp'
as $function$
  select exists(select 1 from notification_moment_queue where available_at<=now())
    or exists(select 1 from notification_workouts w where w.eligible and w.enqueued_generation=0
      and w.completion_at is not null and w.completion_at>now()-interval '24 hours'
      and notification_workout_ready(w.member_user_id,w.session_id))
    -- A shared summary due within ten minutes with no worker rerun waiting:
    -- the run this starts claims one (notification_workout_prepare).
    or (exists(select 1 from vault.secrets where name='notification_worker_url')
      and not exists(select 1 from notification_rerun where wake_at>now())
      and exists(select 1 from notification_workouts w where w.eligible and w.enqueued_generation=0
        and w.completion_at is not null and w.completion_at>now()-interval '24 hours'
        and notification_workout_sendable(w.member_user_id,w.session_id)
        and notification_workout_due(w.member_user_id,w.session_id)<=now()+interval '10 minutes'
        and exists(select 1 from group_session_shares sh join groups g on g.id=sh.group_id and g.deleted_at is null
          where sh.member_user_id=w.member_user_id and sh.session_id=w.session_id)))
    or exists(select 1 from notification_deliveries d join notification_intents n on n.id=d.intent_id where
      (d.state='sending' and d.lease_until<=now()) or
      (d.state in ('pending','retry','disabled','leased') and n.expires_at<=now()) or
      (d.state in ('pending','retry','disabled') and d.available_at<=now() and exists(
        select 1 from notification_config where singleton and sending_enabled and provider<>'disabled')) or
      (d.state='leased' and d.lease_until<=now()) or
      (d.state in ('pending','retry') and not exists(
        select 1 from notification_config where singleton and sending_enabled and provider<>'disabled')) or
      (d.state='ticket' and (d.receipt_lease_until is null or d.receipt_lease_until<=now()) and
        (d.receipt_available_at<=now() or d.ticket_at+interval '24 hours'<=now() or d.receipt_attempts>=20)))
    or notification_prune_due();
$function$;

-- 6. Older builds still call the graph confirmation after sync. Both keep
-- their grants and their identity check, and read or write nothing else.
create or replace function app_public.notification_pending_completions(p_after_session_id text default null::text)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'app_public', 'pg_temp'
as $function$
begin
  perform notification_app_user();
  return jsonb_build_object('session_ids','[]'::jsonb,'next_session_id',null);
end $function$;

create or replace function app_public.notification_confirm_completion(p_session_id text, p_entities jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'app_public', 'pg_temp'
as $function$
begin
  perform notification_app_user();
  return jsonb_build_object('confirmed',true);
end $function$;
