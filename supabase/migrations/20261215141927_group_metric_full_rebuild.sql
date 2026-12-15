-- One named full-rebuild path per group exercise. group_metric_eval_rebuild
-- rebuilds the exercise's scores, board entries (All and Certified, every
-- metric, with previous best), Certified scope and events from the whole
-- source graph (group_metric_eval_source_graph). A comparison job whose causes
-- change how every set scores (rules, which the bodyweight toggle and the
-- rules edits enqueue; a member's load_mode; compatibility) is marked
-- full_rebuild, and coalescing keeps the mark. The publisher still sends
-- every job down this path; the board property suite compares any other
-- path with it.

-- 1. The mark. Queued jobs with those causes are marked as they are.
alter table app_public.group_metric_eval_queue
  add column full_rebuild boolean not null default false;
update app_public.group_metric_eval_queue set full_rebuild=true
  where causes && array['rules','load_mode','compatibility']::text[];

-- Live definition from 20260927073000_m27_group_metrics.sql, with the mark.
create or replace function app_public.group_metric_eval_enqueue(p_group_id uuid, p_group_exercise_id uuid, p_cause text)
 returns boolean
 language plpgsql
 security definer
 set search_path to 'app_public', 'pg_temp'
as $function$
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
  values (p_group_id, p_group_exercise_id, array[p_cause], p_cause in ('rules', 'load_mode', 'compatibility'))
  on conflict (group_exercise_id) do update set
    generation = q.generation + 1,
    causes = (select array_agg(distinct c order by c) from unnest(q.causes || excluded.causes) c),
    full_rebuild = q.full_rebuild or excluded.full_rebuild,
    attempts = 0, available_at = now(), last_sqlstate = null;
  -- Preserve an in-flight claim. Its stale completion will release the lease;
  -- if that worker vanished the bounded lease permits another worker to claim.
  return true;
end;
$function$;

-- 2. The full-rebuild path: the publisher's live body from
-- 20261215140000_notification_capture_removal.sql, unchanged.
create function app_public.group_metric_eval_rebuild(p_job_id bigint, p_generation bigint, p_claim_id uuid, p_evaluation jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'app_public', 'pg_temp'
as $function$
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
  g:=group_metric_eval_source_graph(q.group_id,q.group_exercise_id);
  result:=group_metric_eval_publish_without_notifications(p_job_id,p_generation,p_claim_id,p_evaluation,g);
  if (result->>'completed')::boolean and g is not null then
    perform group_set_body_weight_bind(g);
    if exists(select 1 from notification_workouts w join group_session_shares sh
        on sh.group_id=q.group_id and sh.member_user_id=w.member_user_id and sh.session_id=w.session_id
        where w.eligible and w.enqueued_generation=0 and w.completion_at>now()-interval '24 hours') then
      perform notification_kick_once();
    end if;
  end if;
  return result;
end $function$;

revoke all on function app_public.group_metric_eval_rebuild(bigint,bigint,uuid,jsonb) from public, anon, authenticated;
grant execute on function app_public.group_metric_eval_rebuild(bigint,bigint,uuid,jsonb) to service_role;

-- 3. The publisher the worker calls. Every job, marked or not, takes the
-- full rebuild for now.
create or replace function app_public.group_metric_eval_publish(p_job_id bigint, p_generation bigint, p_claim_id uuid, p_evaluation jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'app_public', 'pg_temp'
as $function$
begin
  return group_metric_eval_rebuild(p_job_id,p_generation,p_claim_id,p_evaluation);
end $function$;

do $assert$
begin
  if to_regprocedure('app_public.group_metric_eval_rebuild(bigint,bigint,uuid,jsonb)') is null then
    raise exception 'group metric full rebuild: the rebuild function is missing';
  end if;
  if has_function_privilege('authenticated','app_public.group_metric_eval_rebuild(bigint,bigint,uuid,jsonb)','execute')
      or has_function_privilege('anon','app_public.group_metric_eval_rebuild(bigint,bigint,uuid,jsonb)','execute')
      or not has_function_privilege('service_role','app_public.group_metric_eval_rebuild(bigint,bigint,uuid,jsonb)','execute')
      or has_function_privilege('authenticated','app_public.group_metric_eval_publish(bigint,bigint,uuid,jsonb)','execute')
      or not has_function_privilege('service_role','app_public.group_metric_eval_publish(bigint,bigint,uuid,jsonb)','execute') then
    raise exception 'group metric full rebuild: the publishers must stay service-role only';
  end if;
end
$assert$;
