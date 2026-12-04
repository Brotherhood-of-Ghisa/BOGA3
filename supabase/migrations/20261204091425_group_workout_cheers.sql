-- A bounded group feed lives with the active share, independently of viewer leases.
create table app_public.group_workout_cheers (
  group_id uuid not null,
  member_user_id uuid not null,
  session_id text not null,
  entries jsonb not null check (jsonb_typeof(entries) = 'array' and jsonb_array_length(entries) <= 5),
  primary key (group_id, member_user_id, session_id),
  foreign key (group_id, member_user_id, session_id)
    references app_public.group_session_shares (group_id, member_user_id, session_id) on delete cascade
);

create index group_workout_cheers_session_idx
  on app_public.group_workout_cheers (member_user_id, session_id);

alter table app_public.group_workout_cheers enable row level security;
revoke all on app_public.group_workout_cheers from public, anon, authenticated, service_role;

-- Both watch API versions already set a new cheer ID only after an authorized,
-- rate-limited send. This records that event in the same transaction.
create function app_public.group_workout_cheer_record()
returns trigger language plpgsql security invoker set search_path = app_public, pg_temp as $$
begin
  insert into app_public.group_workout_cheers as feed (group_id, member_user_id, session_id, entries)
    values (new.group_id, new.lifter_user_id, new.session_id, jsonb_build_array(jsonb_build_object(
      'id', new.cheer_id, 'membership_id', new.membership_id, 'emoji', new.cheer_emoji, 'sent_at', new.cheered_at
    )))
    on conflict (group_id, member_user_id, session_id) do update set entries = (
      select jsonb_agg(entry order by sent_at desc, entry->>'id' desc)
      from (
        select entry, (entry->>'sent_at')::timestamptz as sent_at
        from jsonb_array_elements(excluded.entries || feed.entries) as incoming(entry)
        order by sent_at desc, entry->>'id' desc
        limit 5
      ) recent
    );
  return null;
end;
$$;

create trigger group_workout_cheer_record
  after update of cheer_id on app_public.group_workout_watches
  for each row when (new.cheer_id is not null and new.cheer_id is distinct from old.cheer_id)
  execute function app_public.group_workout_cheer_record();

create or replace function app_public.group_workout_watch_end()
returns trigger language plpgsql security definer set search_path = app_public, pg_temp as $$
begin
  -- Same lock order as a send: lease rows, then their feed.
  delete from app_public.group_workout_watches
    where lifter_user_id = old.owner_user_id and session_id = old.id;
  delete from app_public.group_workout_cheers
    where member_user_id = old.owner_user_id and session_id = old.id;
  return null;
exception when others then
  perform app_public.group_eval_log_failure('group_watch.end_failed', old.owner_user_id,
    jsonb_build_object('session_id', old.id, 'sqlstate', sqlstate));
  return null;
end;
$$;

-- The share survives a hard wipe, so an active session's deletion also ends its feed.
create trigger group_workout_watch_delete
  after delete on app_public.sessions
  for each row when (old.status = 'active')
  execute function app_public.group_workout_watch_end();

-- Keep the exact response keys of both the original watch API and the lifter's
-- audience API. The viewer gets the feed only on an authorized live snapshot.
create function app_public.group_workout_watch_v2(
  p_group_id uuid, p_member_user_id uuid, p_session_id text, p_action text,
  p_watch_id uuid default null, p_emoji text default null
) returns jsonb language plpgsql security definer set search_path = app_public, pg_temp as $$
declare
  snapshot jsonb;
  live boolean;
  cheers jsonb;
begin
  snapshot := app_public.group_workout_watch(p_group_id, p_member_user_id, p_session_id, p_action, p_watch_id, p_emoji);
  if p_action = 'cheer' then
    snapshot := app_public.group_workout_watch_snapshot(p_group_id, p_member_user_id, p_session_id, p_watch_id);
  end if;
  if snapshot is null then return null; end if;

  -- Check the exact lease in the feed's own statement snapshot. A concurrent
  -- finish and reopen must not attach the next workout's feed to this snapshot.
  select exists (
    select 1 from app_public.group_workout_watches w
    join app_public.sessions s on s.owner_user_id = w.lifter_user_id and s.id = w.session_id
    where w.id = (snapshot->>'watch_id')::uuid and w.expires_at > clock_timestamp()
      and s.status = 'active' and s.deleted_at is null
  ), (
    select jsonb_agg(jsonb_build_object(
      'id', entry->'id',
      'name', coalesce(nullif(btrim(p.username), ''), 'Group member'),
      'mine', m.user_id = auth.uid(),
      'emoji', entry->'emoji',
      'sent_at_ms', floor(extract(epoch from (entry->>'sent_at')::timestamptz) * 1000)::bigint
    ) order by position)
    from app_public.group_workout_cheers f
    cross join lateral jsonb_array_elements(f.entries) with ordinality as feed(entry, position)
    join app_public.group_memberships m
      on m.id = (entry->>'membership_id')::uuid and m.group_id = f.group_id and m.ended_at is null
    left join app_public.user_profiles p on p.id = m.user_id
    where f.group_id = p_group_id and f.member_user_id = p_member_user_id and f.session_id = p_session_id
  )
  into live, cheers;
  if not live then return null; end if;
  return snapshot || jsonb_build_object('cheers', coalesce(cheers, '[]'::jsonb));
end;
$$;

revoke all on function app_public.group_workout_cheer_record(),
  app_public.group_workout_watch_v2(uuid, uuid, text, text, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function app_public.group_workout_watch_v2(uuid, uuid, text, text, uuid, text)
  to anon, authenticated;
