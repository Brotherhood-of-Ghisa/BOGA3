-- Live watches are short leases over an existing share, outside personal sync.
create table app_public.group_workout_watches (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references app_public.groups(id) on delete cascade,
  lifter_user_id uuid not null references auth.users(id) on delete cascade,
  session_id text not null,
  membership_id uuid not null references app_public.group_memberships(id) on delete cascade,
  login_id uuid not null,
  expires_at timestamptz not null,
  cheer_id uuid,
  cheer_emoji text check (cheer_emoji in ('🙌', '💪', '🔥', '🤡')),
  cheered_at timestamptz,
  unique(lifter_user_id, session_id, membership_id, login_id)
);

create index group_workout_watches_expiry_idx on app_public.group_workout_watches(expires_at);

alter table app_public.group_workout_watches enable row level security;
revoke all on app_public.group_workout_watches from public, anon, authenticated, service_role;

select cron.schedule('group-workout-watch-cleanup', '9 * * * *', $job$
  delete from app_public.group_workout_watches
  where expires_at < now() - interval '15 seconds'
    and (cheered_at is null or cheered_at < now() - interval '8 seconds')
$job$);

-- Ordinary reads retain their exact wire keys, including on installed clients.
-- The stream and detail call the same session builders. Only Watch reads the
-- live exercises of somebody else's active session.
do $migration$
declare change record; definition text;
begin
  for change in select * from (values
    ('app_public.group_competition_session_json(uuid[],uuid,text)',
      $old$app_public.group_competition_session_exercises(p_groups,p_member,p_session)$old$,
      $new$case when s.status='active' and p_member is distinct from auth.uid() then '[]'::jsonb
      else app_public.group_competition_session_exercises(p_groups,p_member,p_session) end$new$),
    ('app_public.group_competition_session_json_v2(uuid[],uuid,text)',
      $old$app_public.group_competition_session_exercises_v2(p_groups,p_member,p_session)$old$,
      $new$case when s.status='active' and p_member is distinct from auth.uid() then '[]'::jsonb
      else app_public.group_competition_session_exercises_v2(p_groups,p_member,p_session) end$new$),
    ('app_public.group_competition_stream_page_core(uuid,jsonb,integer,boolean,integer)',
      $old$where e.group_id = sg.gid and e.kind = 'record'$old$,
      $new$where e.group_id = sg.gid and e.kind = 'record' and s.status is distinct from 'active'$new$),
    ('app_public.group_competition_session_records(uuid,uuid,text)',
      $old$  select coalesce(jsonb_agg(jsonb_build_object($old$,
      $new$  if exists(select 1 from app_public.sessions s where s.owner_user_id=p_member_user_id
      and s.id=p_session_id and s.status='active') then
    return jsonb_build_object('contract_version',4,'group_id',p_group_id,'member_user_id',p_member_user_id,
      'session_id',p_session_id,'records','[]'::jsonb);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object($new$),
    ('app_public.group_competition_records_history(uuid,uuid,text,boolean,text,integer)',
      $old$or (not p_certified and e.kind='record'$old$,
      $new$or (not p_certified and e.kind='record'
          and not exists(select 1 from app_public.sessions s
            where s.owner_user_id=e.member_user_id and s.id=e.session_id and s.status='active')$new$)
  ) as changes(target, old_text, new_text) loop
    definition := pg_get_functiondef(change.target::regprocedure);
    if strpos(definition, change.old_text) = 0
      or strpos(substr(definition, strpos(definition, change.old_text) + length(change.old_text)), change.old_text) > 0 then
      raise exception 'workout watch migration could not locate a unique anchor in %', change.target;
    end if;
    execute replace(definition, change.old_text, change.new_text);
  end loop;
end $migration$;

create function app_public.group_workout_watch_snapshot(p_group_id uuid, p_lifter uuid, p_session text, p_watch_id uuid)
returns jsonb language sql stable set search_path = app_public, pg_temp as $$
  select jsonb_build_object(
    'watch_id', p_watch_id,
    'session', jsonb_set(app_public.group_competition_session_json_v2(array[p_group_id], p_lifter, p_session),
      '{exercises}', app_public.group_competition_session_exercises_v2(array[p_group_id], p_lifter, p_session)),
    'records', coalesce((
      select jsonb_agg(jsonb_build_object(
        'event', app_public.group_competition_event_json(e),
        'group_record_metrics', app_public.group_competition_stream_group_record_metrics(e)
      ) order by e.seq)
      from app_public.group_events e
      join app_public.exercise_sets es on es.owner_user_id = p_lifter and es.id = e.set_id and es.deleted_at is null
      where e.group_id = p_group_id and e.member_user_id = p_lifter and e.session_id = p_session
        and e.kind = 'record' and e.contract_version = 2
        and not exists(select 1 from app_public.group_events v where v.kind = 'record_voided' and v.related_event_id = e.id)
    ), '[]'::jsonb)
  )
  from app_public.sessions s
  join app_public.group_workout_watches w on w.id = p_watch_id and w.group_id = p_group_id
    and w.lifter_user_id = s.owner_user_id and w.session_id = s.id and w.expires_at > clock_timestamp()
  where s.owner_user_id = p_lifter and s.id = p_session and s.deleted_at is null and s.status = 'active';
$$;

create function app_public.group_workout_watch(
  p_group_id uuid, p_member_user_id uuid, p_session_id text, p_action text,
  p_watch_id uuid default null, p_emoji text default null
) returns jsonb language plpgsql security definer set search_path = app_public, pg_temp as $$
declare
  viewer uuid := app_public.group_require_app_user();
  membership uuid;
  login uuid := coalesce(app_public.group_eval_try_uuid(auth.jwt()->>'session_id'), viewer);
  state text;
  watch_id uuid;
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
      values(p_group_id, p_member_user_id, p_session_id, membership, login, clock_timestamp() + interval '15 seconds')
      on conflict(lifter_user_id, session_id, membership_id, login_id)
      do update set id = excluded.id, expires_at = excluded.expires_at
      returning id into watch_id;
    return app_public.group_workout_watch_snapshot(p_group_id, p_member_user_id, p_session_id, watch_id);
  end if;

  if p_action = 'refresh' and exists (
    select 1 from app_public.group_workout_watches w
    where w.id = p_watch_id and w.group_id = p_group_id and w.lifter_user_id = p_member_user_id
      and w.session_id = p_session_id and w.membership_id = membership and w.login_id = login
      and w.expires_at > clock_timestamp() + interval '8 seconds'
  ) then
    return app_public.group_workout_watch_snapshot(p_group_id, p_member_user_id, p_session_id, p_watch_id);
  end if;

  update app_public.group_workout_watches w
    set expires_at = case p_action when 'leave' then '-infinity'::timestamptz else clock_timestamp() + interval '15 seconds' end,
        cheer_id = case p_action when 'cheer' then gen_random_uuid() else w.cheer_id end,
        cheer_emoji = case p_action when 'cheer' then p_emoji else w.cheer_emoji end,
        cheered_at = case p_action when 'cheer' then clock_timestamp() else w.cheered_at end
    where w.id = p_watch_id and w.group_id = p_group_id and w.lifter_user_id = p_member_user_id
      and w.session_id = p_session_id and w.membership_id = membership and w.login_id = login
      and w.expires_at > clock_timestamp()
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

-- Reopening a workout must never revive the previous live audience.
create function app_public.group_workout_watch_end()
returns trigger language plpgsql security definer set search_path = app_public, pg_temp as $$
begin
  delete from app_public.group_workout_watches
    where lifter_user_id = old.owner_user_id and session_id = old.id;
  return null;
exception when others then
  perform app_public.group_eval_log_failure('group_watch.end_failed', old.owner_user_id,
    jsonb_build_object('session_id', old.id, 'sqlstate', sqlstate));
  return null;
end;
$$;

create trigger group_workout_watch_end
  after update of status, deleted_at on app_public.sessions
  for each row when (old.status = 'active' and (new.status <> 'active' or new.deleted_at is not null))
  execute function app_public.group_workout_watch_end();

-- The owner's single read combines watches across the workout's shared groups.
create function app_public.group_workout_watch_audience(p_session_id text)
returns jsonb language plpgsql stable security definer set search_path = app_public, pg_temp as $$
declare
  lifter uuid := app_public.group_require_app_user();
  result jsonb;
begin
  perform app_public.group_competition_require_capability();
  with audience as materialized (
    select m.user_id, p.username, w.expires_at, w.cheered_at, w.cheer_id, w.cheer_emoji
    from app_public.group_workout_watches w
    join app_public.sessions s on s.owner_user_id = w.lifter_user_id and s.id = w.session_id
      and s.deleted_at is null and s.status = 'active'
    join app_public.groups g on g.id = w.group_id and g.deleted_at is null
    join app_public.group_memberships m on m.id = w.membership_id and m.group_id = g.id and m.ended_at is null
    join app_public.group_session_shares sh on sh.group_id = w.group_id
      and sh.member_user_id = w.lifter_user_id and sh.session_id = w.session_id
    left join app_public.user_profiles p on p.id = m.user_id
    where w.lifter_user_id = lifter and w.session_id = p_session_id
      and (w.expires_at > now() or w.cheered_at > now() - interval '8 seconds')
  )
  select jsonb_build_object(
    'viewers', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.user_id, 'name', coalesce(a.username, 'Group member'))
        order by lower(a.username), a.user_id)
      from (select distinct user_id, username from audience where expires_at > now()) a
    ), '[]'::jsonb),
    'cheers', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.cheer_id, 'name', coalesce(c.username, 'Group member'), 'emoji', c.cheer_emoji)
        order by c.cheered_at desc, c.cheer_id desc)
      from (select * from audience a where a.cheered_at > now() - interval '8 seconds'
        order by a.cheered_at desc, a.cheer_id desc limit 5) c
    ), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;

revoke all on function app_public.group_workout_watch_end(),
  app_public.group_workout_watch_snapshot(uuid, uuid, text, uuid),
  app_public.group_workout_watch(uuid, uuid, text, text, uuid, text),
  app_public.group_workout_watch_audience(text) from public, anon, authenticated, service_role;
grant execute on function app_public.group_workout_watch(uuid, uuid, text, text, uuid, text),
  app_public.group_workout_watch_audience(text) to anon, authenticated;
