-- Read the lifter's own ledger match, including a saved share on a locally
-- reopened workout. Membership periods let the device admit a new local
-- workout before it syncs. The response contains no group identifiers.
create function app_public.group_workout_share_state(p_session_id text)
returns jsonb language plpgsql stable security definer set search_path = app_public, pg_temp as $$
declare
  lifter uuid := app_public.group_require_app_user();
  periods jsonb;
  shared boolean;
begin
  perform app_public.group_competition_require_capability();
  if coalesce(trim(p_session_id), '') = '' then
    raise exception 'VALIDATION: session ID is required' using errcode = 'P0001';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'joined_at_ms', ceil(extract(epoch from m.joined_at) * 1000)::bigint,
    'ended_at_ms', ceil(extract(epoch from m.ended_at) * 1000)::bigint
  )), '[]'::jsonb)
  into periods
  from app_public.group_memberships m
  join app_public.groups g on g.id = m.group_id and g.deleted_at is null
  where m.user_id = lifter;

  select exists (
    select 1 from app_public.group_session_shares sh
    join app_public.groups g on g.id = sh.group_id and g.deleted_at is null
    where sh.member_user_id = lifter and sh.session_id = p_session_id
  ) into shared;

  return jsonb_build_object('session_id', p_session_id, 'shared', shared, 'membership_periods', periods);
end;
$$;

revoke all on function app_public.group_workout_share_state(text) from public, anon, authenticated, service_role;
grant execute on function app_public.group_workout_share_state(text) to anon, authenticated;

-- Keep expired leases available during automatic retry. They are absent
-- from the audience until an eligible viewer renews the same lease.
select cron.schedule('group-workout-watch-cleanup', '9 * * * *', $job$
  delete from app_public.group_workout_watches
  where expires_at < now() - interval '2 minutes'
    and (cheered_at is null or cheered_at < now() - interval '8 seconds')
$job$);

-- A healthy 15-second poll has time to renew before presence expires.
create or replace function app_public.group_workout_watch(
  p_group_id uuid, p_member_user_id uuid, p_session_id text, p_action text,
  p_watch_id uuid default null, p_emoji text default null
) returns jsonb language plpgsql security definer set search_path = app_public, pg_temp as $$
declare
  viewer uuid := app_public.group_require_app_user();
  membership uuid;
  login uuid := coalesce(app_public.group_eval_try_uuid(auth.jwt()->>'session_id'), viewer);
  state text;
  watch_id uuid;
  recovery_enabled boolean := coalesce(
    (nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-boga-group-watch-recovery') = '1', false);
begin
  perform app_public.group_competition_require_member(p_group_id, viewer);

  select s.status into state
    from app_public.group_session_shares sh
    join app_public.sessions s on s.owner_user_id = sh.member_user_id and s.id = sh.session_id
    where sh.group_id = p_group_id and sh.member_user_id = p_member_user_id and sh.session_id = p_session_id
      and s.deleted_at is null;
  if not found then raise exception 'NOT_FOUND: session not found' using errcode = 'P0001'; end if;

  if viewer = p_member_user_id then raise exception 'FORBIDDEN: cannot watch your own workout' using errcode = 'P0001'; end if;
  if p_action is null or p_action not in ('join', 'refresh', 'leave', 'cheer')
    or (p_action = 'join') is distinct from (p_watch_id is null)
    or (p_action = 'cheer' and (p_emoji is null or p_emoji not in ('🙌', '💪', '🔥', '🤡')))
    or (p_action <> 'cheer' and p_emoji is not null) then
    raise exception 'VALIDATION: invalid watch action' using errcode = 'P0001';
  end if;
  if state <> 'active' then
    if p_action = 'cheer' then raise exception 'CONFLICT: the workout ended' using errcode = 'P0001'; end if;
    return null;
  end if;

  select m.id into membership from app_public.group_memberships m
    where m.group_id = p_group_id and m.user_id = viewer and m.ended_at is null;

  if p_action = 'join' then
    -- Serialize admission with finishing; renewal does not lock the source.
    perform 1 from app_public.sessions s where s.owner_user_id = p_member_user_id and s.id = p_session_id
      and s.deleted_at is null and s.status = 'active' for share;
    if not found then return null; end if;
    insert into app_public.group_workout_watches(group_id, lifter_user_id, session_id, membership_id, login_id, expires_at)
      values(p_group_id, p_member_user_id, p_session_id, membership, login, clock_timestamp() + interval '40 seconds')
      on conflict(lifter_user_id, session_id, membership_id, login_id)
      do update set id = excluded.id, expires_at = excluded.expires_at
      returning id into watch_id;
    return app_public.group_workout_watch_snapshot(p_group_id, p_member_user_id, p_session_id, watch_id);
  end if;

  if p_action = 'refresh' and exists (
    select 1 from app_public.group_workout_watches w
    where w.id = p_watch_id and w.group_id = p_group_id and w.lifter_user_id = p_member_user_id
      and w.session_id = p_session_id and w.membership_id = membership and w.login_id = login
      and w.expires_at > clock_timestamp() + interval '30 seconds'
  ) then
    return app_public.group_workout_watch_snapshot(p_group_id, p_member_user_id, p_session_id, p_watch_id);
  end if;

  update app_public.group_workout_watches w
    set expires_at = case p_action when 'leave' then '-infinity'::timestamptz else clock_timestamp() + interval '40 seconds' end,
        cheer_id = case p_action when 'cheer' then gen_random_uuid() else w.cheer_id end,
        cheer_emoji = case p_action when 'cheer' then p_emoji else w.cheer_emoji end,
        cheered_at = case p_action when 'cheer' then clock_timestamp() else w.cheered_at end
    where w.id = p_watch_id and w.group_id = p_group_id and w.lifter_user_id = p_member_user_id
      and w.session_id = p_session_id and w.membership_id = membership and w.login_id = login
      and (w.expires_at > clock_timestamp()
        or (p_action = 'leave' and w.expires_at > '-infinity'::timestamptz)
        or (p_action = 'refresh' and recovery_enabled and w.expires_at > clock_timestamp() - interval '2 minutes'))
      and (p_action <> 'cheer' or w.cheered_at is null or w.cheered_at <= clock_timestamp() - interval '3 seconds')
    returning id into watch_id;

  if p_action = 'cheer' then
    if watch_id is null then raise exception 'CONFLICT: cheer could not be sent' using errcode = 'P0001'; end if;
    return null;
  end if;
  if p_action = 'refresh' and watch_id is not null then
    return app_public.group_workout_watch_snapshot(p_group_id, p_member_user_id, p_session_id, watch_id);
  end if;
  return null;
end;
$$;

-- Use the bounded cheer feed so cheers sent between polls make it to the
-- lifter even if the same viewer cheers twice. Keep the recent five and the
-- same audience wire keys. The original audience RPC is still available.
create or replace function app_public.group_workout_watch_audience_v2(p_session_id text)
returns jsonb language plpgsql stable security definer set search_path = app_public, pg_temp as $$
declare
  lifter uuid := app_public.group_require_app_user();
  audience jsonb;
begin
  perform app_public.group_competition_require_capability();
  with shares as materialized (
    select g.id, g.name, own_membership.id is not null as visible
    from app_public.sessions s
    join app_public.group_session_shares sh on sh.member_user_id = s.owner_user_id and sh.session_id = s.id
    join app_public.groups g on g.id = sh.group_id and g.deleted_at is null
    left join app_public.group_memberships own_membership
      on own_membership.group_id = g.id and own_membership.user_id = lifter and own_membership.ended_at is null
    where s.owner_user_id = lifter and s.id = p_session_id and s.status = 'active' and s.deleted_at is null
  ), viewers as (
    select distinct m.user_id, p.username
    from app_public.group_workout_watches w
    join shares sh on sh.id = w.group_id
    join app_public.group_memberships m on m.id = w.membership_id and m.group_id = sh.id and m.ended_at is null
    left join app_public.user_profiles p on p.id = m.user_id
    where w.lifter_user_id = lifter and w.session_id = p_session_id and w.expires_at > now()
  ), cheers as (
    select entry->>'id' as id, entry->>'emoji' as emoji, coalesce(p.username, 'Group member') as name,
      (entry->>'sent_at')::timestamptz as sent_at,
      case when sh.visible and (select count(*) from shares where visible) > 1 then sh.name end as group_name
    from app_public.group_workout_cheers f
    join shares sh on sh.id = f.group_id
    cross join lateral jsonb_array_elements(f.entries) as cheer(entry)
    join app_public.group_memberships m on m.id = (entry->>'membership_id')::uuid
      and m.group_id = sh.id and m.ended_at is null
    left join app_public.user_profiles p on p.id = m.user_id
    where f.member_user_id = lifter and f.session_id = p_session_id
      and (entry->>'sent_at')::timestamptz > now() - interval '30 seconds'
    order by sent_at desc, id desc
    limit 5
  )
  select jsonb_build_object(
    'viewers', coalesce((select jsonb_agg(jsonb_build_object('id', user_id, 'name', coalesce(username, 'Group member'))
      order by lower(username), user_id) from viewers), '[]'::jsonb),
    'cheers', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'emoji', emoji, 'group_name', group_name)
      order by sent_at desc, id desc) from cheers), '[]'::jsonb)
  ) into audience;
  return audience;
end;
$$;
