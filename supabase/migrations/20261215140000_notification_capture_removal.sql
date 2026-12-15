-- Completion summaries are built at send time from current boards, so the
-- machinery that froze notification evidence at publication goes: the
-- publisher's capture passes and digest check, the readiness proofs and their
-- digests, the frozen per-target contributions and admission pins, and the
-- publication digests. Start alerts, intents, deliveries, meets and the
-- send-time summary keep everything they read: the workout ledger, its
-- moments, the moment queue, the cutover epoch and the rerun wake.

-- 1. The comparison publisher: one source graph, the scores, the bodyweight
-- binding; no capture pass, no digest check, no notification rows. Live
-- definition from 20261023091259_group_metric_graph_referenced_sets.sql with
-- the group lock of 20261115100000_group_metric_publish_locks.sql. The
-- capture pass also woke the notification worker after each publication; a
-- completion summary waiting on this board still needs that, so a completed
-- publication wakes it while a shared summary in the group is unsent.
create or replace function app_public.group_metric_eval_publish(p_job_id bigint, p_generation bigint, p_claim_id uuid, p_evaluation jsonb)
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

-- The bodyweight binding takes its context from the publisher's graph, so it
-- binds only sets whose raw values still match that graph: key and context
-- then come from one snapshot. The digest check above used to roll back a
-- publication whose source moved; now a set edited after the graph was built
-- is left for the evaluation its edit queued, which binds it with the reading
-- its new values select. Live definition from
-- 20261023120000_group_bodyweight_bind_probe.sql.
create or replace function app_public.group_set_body_weight_bind(p_graph jsonb)
returns void language plpgsql security definer set search_path=app_public,pg_temp as $$
begin
  if p_graph->'rules'->>'default_metric'='seconds' or not coalesce((p_graph->'rules'->>'bodyweight_calculations_enabled')::boolean, false)
     or coalesce((p_graph->'rules'->>'bodyweight_contribution')::double precision, 0) <= 0 then
    return;
  end if;
  insert into app_public.group_set_body_weight_bindings as b (member_user_id, set_id, source_key, context)
  select k.member_user_id, k.set_id, k.source_key, k.context
    from (select r.member_user_id, r.set_id,
                 (select app_public.group_set_body_weight_key(es, r.achieved_at_ms)
                    from app_public.exercise_sets es
                   where es.owner_user_id = r.member_user_id and es.id = r.set_id
                     and es.weight_value is not distinct from r.weight_value and es.reps_value is not distinct from r.reps_value
                     and es.performance_status is not distinct from r.performance_status
                     and es.recording_mode is not distinct from r.recording_mode
                     and es.duration_sec is not distinct from r.duration_sec and es.set_type is not distinct from r.set_type) as source_key,
                 (select x.source_key from app_public.group_set_body_weight_bindings x
                   where x.member_user_id = r.member_user_id and x.set_id = r.set_id) as bound_key,
                 jsonb_build_object('body_weight_kg', r.body_weight_kg, 'body_weight_source', r.body_weight_source,
                   'body_weight_measurement_id', r.body_weight_measurement_id,
                   'body_weight_measured_at', r.body_weight_measured_at_ms) as context
            from jsonb_to_recordset(p_graph->'sets') as r(member_user_id uuid, set_id text, achieved_at_ms bigint,
                   weight_value text, reps_value text, performance_status text, recording_mode text,
                   duration_sec integer, set_type text,
                   body_weight_kg jsonb, body_weight_source jsonb, body_weight_measurement_id jsonb,
                   body_weight_measured_at_ms jsonb)
           -- A fence: each probe and key runs once per set, not again per reference.
           offset 0) k
   where k.source_key is not null and k.source_key is distinct from k.bound_key
   order by k.member_user_id, k.set_id
  on conflict (member_user_id, set_id) do update
    set source_key = excluded.source_key, context = excluded.context, bound_at = now()
    where b.source_key is distinct from excluded.source_key;
end;
$$;

-- 2. Pruning without the proof columns and frozen targets. Live definitions
-- from 20261022201529_notification_moment_admission.sql.
create or replace function app_public.notification_prune()
 returns void
 language plpgsql
 security definer
 set search_path to 'app_public', 'pg_temp'
as $function$
begin
  perform 1 from notification_workouts w where w.completion_at+interval '24 hours'<=now() and (w.eligible
      or w.contributions<>'[]'::jsonb or exists(
        select 1 from notification_workout_moments m where m.member_user_id=w.member_user_id and m.session_id=w.session_id))
    order by w.member_user_id,w.session_id for update;
  delete from notification_workout_moments m using notification_workouts w
    where w.member_user_id=m.member_user_id and w.session_id=m.session_id and w.completion_at+interval '24 hours'<=now();
  update app_public.notification_workouts set contributions='[]'::jsonb,eligible=false
    where completion_at+interval '24 hours'<=now() and (eligible or contributions<>'[]'::jsonb);
  perform notification_prune_without_workouts();
end $function$;

create or replace function app_public.notification_prune_due()
 returns boolean
 language sql
 stable security definer
 set search_path to 'app_public', 'pg_temp'
as $function$
  select exists(select 1 from notification_workouts w where w.completion_at<=now()-interval '24 hours'
      and (w.eligible or w.contributions<>'[]'::jsonb))
    -- A workout's moments never postdate its completion, so only moments older than the window, or
    -- forfeited ones, can be pruned.
    or exists(select 1 from notification_workout_moments m join notification_workouts w using(member_user_id,session_id)
      where (m.event_at<=now()-interval '24 hours' or m.event_at is null) and w.completion_at<=now()-interval '24 hours')
    or exists(select 1 from notification_intents where expires_at<now()-interval '30 days' and contributions<>'[]')
    or exists(select 1 from notification_installations where not active and updated_at<now()-interval '30 days'
      and (encryption_key<>'' or token<>'retired:'||id::text))
    or exists(select 1 from notification_deliveries d
      where (d.ticket_id is not null or d.error_code is not null) and d.intent_expires_at<now()-interval '30 days');
$function$;

-- 3. Drop, then prove the objects are gone and nothing left calls them
-- (the pattern of 20261008120000_group_competition_v4_only.sql).
do $drop$
declare
  _names text[]:=array[
    -- Capture passes and the per-target frozen contributions and admission pins.
    'notification_capture_comparison','notification_capture_comparison_from_graph',
    'notification_target_capture','notification_target_capture_from_graph',
    'notification_baseline_scores','notification_best_evidence','notification_performance_inputs',
    'notification_ranks','notification_ranks_from_graph','notification_source_controls','notification_session_targets',
    -- Digests and readiness proofs.
    'notification_comparison_digest','notification_context_digest','notification_context_source',
    'notification_manifest_digest','notification_source_manifest','group_metric_graph_within'];
  _fn record; _dropped integer:=0; _expected integer; _bad text;
begin
  select count(*) into _expected from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='app_public' and p.proname=any(_names);
  -- Every name exists today; notification_comparison_digest has two overloads.
  if _expected<>cardinality(_names)+1 then
    raise exception 'notification capture drop: found % functions, expected %',_expected,cardinality(_names)+1;
  end if;
  for _fn in select p.proname,pg_get_function_identity_arguments(p.oid) as args
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='app_public' and p.proname=any(_names)
  loop
    execute format('drop function app_public.%I(%s)',_fn.proname,_fn.args);
    _dropped:=_dropped+1;
  end loop;
  if _dropped<>_expected or exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='app_public' and p.proname=any(_names)) then
    raise exception 'notification capture drop: dropped %, expected %',_dropped,_expected;
  end if;
  select string_agg(p.proname||' -> '||d.name,', ' order by p.proname,d.name) into _bad
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    cross join unnest(_names) d(name)
    where n.nspname in ('app_public','public') and p.prosrc ~ ('\m'||d.name||'\s*\(');
  if _bad is not null then raise exception 'notification capture drop: surviving functions call dropped ones: %',_bad; end if;
end
$drop$;

drop table app_public.notification_workout_targets;
drop table app_public.notification_comparison_publications;
-- The proof columns, the index readiness scanned and the one only the
-- capture's updated_at bump fed. Pruning gets an index without the columns.
drop index app_public.notification_workout_pending_idx;
alter table app_public.notification_workouts
  drop column manifest_digest,
  drop column context_digest,
  drop column confirmed_at;
create index notification_workout_prunable_idx on app_public.notification_workouts(completion_at)
  where eligible or contributions<>'[]'::jsonb;

do $assert$
declare
  _kept_functions text[]:=array[
    -- The publisher and its helpers.
    'app_public.group_metric_eval_publish(bigint,bigint,uuid,jsonb)',
    'app_public.group_metric_eval_publish_without_notifications(bigint,bigint,uuid,jsonb,jsonb)',
    'app_public.group_metric_eval_source_graph(uuid,uuid)',
    'app_public.group_set_body_weight_bind(jsonb)',
    -- Intake and start alerts.
    'app_public.notification_on_workout_row()','app_public.notification_append_moment(uuid,text,text,bigint)',
    'app_public.notification_admit_moments(integer)','app_public.notification_admit_moments_counted(integer)',
    'app_public.notification_track_workout(uuid,text)','app_public.notification_start_workout(uuid,text)',
    'app_public.notification_start_ready(uuid,text,timestamp with time zone)','app_public.notification_source_lock(uuid,text)',
    'app_public.notification_kick_once()','app_public.notification_sweep()','app_public.notification_work_pending()',
    -- The send-time summary.
    'app_public.notification_workout_prepare(integer)','app_public.notification_workout_enqueue(uuid,text,bigint,jsonb)',
    'app_public.notification_workout_summary(uuid,text)','app_public.notification_summary_targets(uuid,text)',
    'app_public.notification_workout_due(uuid,text)','app_public.notification_workout_last_write(uuid,text)',
    'app_public.notification_workout_ready(uuid,text)','app_public.notification_workout_sendable(uuid,text)',
    -- Intents, deliveries and receipts.
    'app_public.notification_enqueue(uuid,uuid,text,text,timestamp with time zone,bigint,jsonb)',
    'app_public.notification_claim(integer)','app_public.notification_begin_send(bigint,uuid,bigint)',
    'app_public.notification_send_result(bigint,uuid,text,text,text)','app_public.notification_receipt_claim(integer)',
    'app_public.notification_receipt_result(bigint,uuid,text,text)','app_public.notification_projection(bigint)',
    'app_public.notification_projection_workout(bigint)','app_public.notification_intent_contributions(app_public.notification_intents)',
    'app_public.notification_delivery_intent_expiry()','app_public.notification_intent_expiry_to_deliveries()',
    'app_public.notification_prune()','app_public.notification_prune_due()','app_public.notification_prune_without_workouts()',
    -- Meets.
    'app_public.notification_meet_publish(app_public.group_meets,text,timestamp with time zone)',
    'app_public.notification_meet_enqueue(uuid,uuid,text,timestamp with time zone)',
    'app_public.notification_meet_standings(app_public.group_meets)',
    -- App RPCs, the two confirmation RPCs old builds call included.
    'app_public.notification_app_user()','app_public.notification_register(uuid,text,text,text,text,uuid,text,boolean,boolean,integer)',
    'app_public.notification_unregister(uuid,uuid)','app_public.notification_preferences_get(uuid)',
    'app_public.notification_preferences_set(boolean,boolean,boolean)','app_public.notification_group_mute(uuid,boolean)',
    'app_public.notification_group_meets_set(uuid,boolean)',
    'app_public.notification_pending_completions(text)','app_public.notification_confirm_completion(text,jsonb)'];
  _kept_tables text[]:=array['notification_workouts','notification_workout_moments','notification_moment_queue',
    'notification_workout_epoch','notification_rerun','notification_intents','notification_deliveries',
    'notification_installations','notification_config','notification_preferences','notification_group_preferences'];
  _missing text;
begin
  select string_agg(f,', ') into _missing from unnest(_kept_functions) f where to_regprocedure(f) is null;
  if _missing is not null then raise exception 'notification capture drop: kept functions missing: %',_missing; end if;
  select string_agg(t,', ') into _missing from unnest(_kept_tables) t where to_regclass('app_public.'||t) is null;
  if _missing is not null then raise exception 'notification capture drop: kept tables missing: %',_missing; end if;
  if to_regclass('app_public.notification_workout_targets') is not null
      or to_regclass('app_public.notification_comparison_publications') is not null then
    raise exception 'notification capture drop: a dropped table survives';
  end if;
  if exists(select 1 from pg_attribute where attrelid='app_public.notification_workouts'::regclass and not attisdropped
      and attname in ('manifest_digest','context_digest','confirmed_at')) then
    raise exception 'notification capture drop: a proof column survives';
  end if;
  select string_agg(p.proname,', ' order by p.proname) into _missing
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='app_public' and p.prosrc ~ '\m(notification_workout_targets|notification_comparison_publications|manifest_digest|context_digest|confirmed_at)\M';
  if _missing is not null then raise exception 'notification capture drop: functions still read dropped state: %',_missing; end if;
  -- The kept grants: the worker's RPCs stay service-only, the two old-build RPCs stay callable.
  if not has_function_privilege('authenticated','app_public.notification_pending_completions(text)','execute')
      or not has_function_privilege('authenticated','app_public.notification_confirm_completion(text,jsonb)','execute')
      or has_function_privilege('authenticated','app_public.group_metric_eval_publish(bigint,bigint,uuid,jsonb)','execute') then
    raise exception 'notification capture drop: grants moved';
  end if;
end
$assert$;
