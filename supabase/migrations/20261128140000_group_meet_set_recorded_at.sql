-- Each standings row's set carries `recorded_at_ms`: when its device last
-- wrote the set (`exercise_sets.updated_at`), so a client can order a meet's
-- challenges by the latest set in their standings. Live reads take it from the
-- set row; the cutoff snapshot freezes it with the set's values, so final
-- results keep it until Refresh. Snapshot rows taken before this column fall
-- back to the set's creation time.

alter table app_public.group_meet_snapshot_sets add column set_updated_at_ms bigint;

create or replace function app_public.group_meet_take_snapshot(p_meet app_public.group_meets, p_now timestamptz,
  p_refreshed_by uuid) returns void
language plpgsql set search_path = app_public, pg_temp as $$
begin
  perform set_config('app.group_meet_snapshotting', 'on', true);
  delete from app_public.group_meet_snapshot_sessions where meet_id = p_meet.id;
  insert into app_public.group_meet_snapshots(meet_id, taken_at, refreshed_at, refreshed_by, refresh_count)
  values (p_meet.id, p_now, case when p_refreshed_by is not null then p_now end, p_refreshed_by,
    case when p_refreshed_by is not null then 1 else 0 end)
  on conflict (meet_id) do update set taken_at = excluded.taken_at,
    refreshed_at = coalesce(excluded.refreshed_at, app_public.group_meet_snapshots.refreshed_at),
    refreshed_by = case when excluded.refreshed_at is not null then excluded.refreshed_by
      else app_public.group_meet_snapshots.refreshed_by end,
    refresh_count = app_public.group_meet_snapshots.refresh_count + excluded.refresh_count;
  with sessions as (
    insert into app_public.group_meet_snapshot_sessions(meet_id, member_user_id, session_id, started_at_ms, completed_at_ms)
    select p_meet.id, c.member_user_id, c.session_id, s.started_at, s.completed_at
      from app_public.group_meet_counting_links(p_meet, p_now) c
      join app_public.sessions s on s.owner_user_id = c.member_user_id and s.id = c.session_id
    returning 1
  ), live as materialized (
    select * from app_public.group_meet_live_sets(p_meet, p_now)
  ), sets as (
    insert into app_public.group_meet_snapshot_sets(meet_id, member_user_id, session_id, set_id, session_exercise_id,
      exercise_definition_id, group_exercise_id, exercise_order_index, set_order_index, set_created_at_ms, set_updated_at_ms,
      performance)
    select p_meet.id, l.member_user_id, l.session_id, l.set_id, l.session_exercise_id, l.exercise_definition_id,
      l.group_exercise_id, l.exercise_order_index, l.set_order_index, l.set_created_at_ms, es.updated_at, l.performance
      from live l
      join app_public.exercise_sets es on es.owner_user_id = l.member_user_id and es.id = l.set_id
    returning 1
  )
  insert into app_public.group_meet_snapshot_scores(meet_id, member_user_id, set_id, metric, value, unit, certified)
  select p_meet.id, l.member_user_id, l.set_id, sc.metric, sc.value, sc.unit, sc.certified
    from live l
    cross join lateral app_public.group_meet_set_scores(l.member_user_id, l.set_id, l.group_exercise_id,
      l.session_id, l.session_exercise_id, l.exercise_definition_id, l.performance, l.fingerprint) sc
   where l.group_exercise_id is not null;
  perform app_public.group_meet_rescore(p_meet);
  perform set_config('app.group_meet_snapshotting', '', true);
end $$;

create or replace function app_public.group_meet_results_json(p_meet app_public.group_meets, p_now timestamptz) returns jsonb
language plpgsql stable set search_path = app_public, pg_temp as $$
declare _snapshot app_public.group_meet_snapshots; _final boolean; _rows jsonb; _sessions jsonb; _state text;
begin
  select * into _snapshot from app_public.group_meet_snapshots where meet_id = p_meet.id;
  _final := found and p_meet.cancelled_at is null;
  _state := case when p_meet.cancelled_at is not null then 'cancelled'
    when _final and _snapshot.refreshed_at is not null then 'refreshed'
    when _final then 'final'
    when p_now < p_meet.starts_at then 'scheduled'
    when p_now < p_meet.ends_at then 'live'
    else 'so_far' end;
  if p_meet.cancelled_at is not null then
    _rows := '[]'::jsonb;
  elsif _final then
    select coalesce(jsonb_object_agg(x.challenge_id, x.rows), '{}'::jsonb) into _rows from (
      select st.challenge_id, jsonb_agg(jsonb_set(app_public.group_meet_standing_json(p_meet.group_id, ss.group_exercise_id,
          st.member_user_id, st.place, st.set_id, ss.session_id, ss.exercise_definition_id, ss.performance,
          st.value, st.unit, st.certified), '{set,recorded_at_ms}', to_jsonb(coalesce(ss.set_updated_at_ms, ss.set_created_at_ms)))
        order by st.place, (select p.username from app_public.user_profiles p where p.id = st.member_user_id) collate "C" nulls last,
          st.member_user_id) as rows
        from app_public.group_meet_standings st
        join app_public.group_meet_snapshot_sets ss
          on ss.meet_id = st.meet_id and ss.member_user_id = st.member_user_id and ss.set_id = st.set_id
       where st.meet_id = p_meet.id
       group by st.challenge_id) x;
    select coalesce(jsonb_agg(jsonb_build_object('member_user_id', s.member_user_id, 'session_id', s.session_id,
        'started_at_ms', s.started_at_ms, 'completed_at_ms', s.completed_at_ms)
        order by s.started_at_ms, s.member_user_id, s.session_id collate "C"), '[]'::jsonb) into _sessions
      from app_public.group_meet_snapshot_sessions s where s.meet_id = p_meet.id;
  else
    select coalesce(jsonb_object_agg(x.challenge_id, x.rows), '{}'::jsonb) into _rows from (
      select r.challenge_id, jsonb_agg(jsonb_set(app_public.group_meet_standing_json(p_meet.group_id, c.group_exercise_id,
          r.member_user_id, r.place, r.set_id, r.session_id, r.exercise_definition_id, r.performance, r.value, r.unit,
          r.certified), '{set,recorded_at_ms}', to_jsonb(es.updated_at))
        order by r.place, (select p.username from app_public.user_profiles p where p.id = r.member_user_id) collate "C" nulls last,
          r.member_user_id) as rows
        from app_public.group_meet_rankings(p_meet, p_now, false) r
        join app_public.group_meet_challenges c on c.id = r.challenge_id
        join app_public.exercise_sets es on es.owner_user_id = r.member_user_id and es.id = r.set_id
       group by r.challenge_id) x;
    select coalesce(jsonb_agg(jsonb_build_object('member_user_id', c.member_user_id, 'session_id', c.session_id,
        'started_at_ms', s.started_at, 'completed_at_ms', s.completed_at)
        order by s.started_at, c.member_user_id, c.session_id collate "C"), '[]'::jsonb) into _sessions
      from app_public.group_meet_counting_links(p_meet, p_now) c
      join app_public.sessions s on s.owner_user_id = c.member_user_id and s.id = c.session_id;
  end if;
  _sessions := coalesce(_sessions, '[]'::jsonb);
  return jsonb_build_object('meet', app_public.group_meet_json(p_meet),
    'results', jsonb_build_object('state', _state,
      'final_at_ms', app_public.group_meet_ms(app_public.group_meet_cutoff(p_meet)),
      'refreshed_at_ms', case when _final then app_public.group_meet_ms(_snapshot.refreshed_at) end,
      'refreshed_by', case when _final then app_public.group_meet_member_ref(_snapshot.refreshed_by) end),
    'challenges', coalesce((select jsonb_agg(jsonb_build_object('challenge', app_public.group_meet_challenge_json(c),
        'standings', coalesce(_rows -> c.id::text, '[]'::jsonb)) order by c.created_at, c.id)
      from app_public.group_meet_challenges c where c.meet_id = p_meet.id and c.removed_at is null), '[]'::jsonb),
    'sessions', (select coalesce(jsonb_agg(jsonb_build_object('member', app_public.group_member_ref_json(x.member_user_id),
        'current_member', app_public.group_meet_current_member(p_meet.group_id, x.member_user_id),
        'session_id', x.session_id, 'started_at_ms', x.started_at_ms, 'completed_at_ms', x.completed_at_ms)
        order by x.started_at_ms, x.member_user_id, x.session_id collate "C"), '[]'::jsonb)
      from jsonb_to_recordset(_sessions) as x(member_user_id uuid, session_id text,
        started_at_ms bigint, completed_at_ms bigint)),
    'records', case when p_meet.cancelled_at is null then app_public.group_meet_records_json(p_meet.group_id, _sessions)
      else '[]'::jsonb end);
end $$;
