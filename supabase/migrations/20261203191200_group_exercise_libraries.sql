-- Shares are catalogue snapshots. A related comparison is informational, even
-- when an older app reads a share with its original wire shape.
alter table app_public.group_shared_exercises
  add column recording_mode text check (recording_mode in ('reps', 'hold'));
create index group_shared_exercises_library on app_public.group_shared_exercises(group_id, created_at desc, id);

create or replace function app_public.group_shared_exercise_json(p_row app_public.group_shared_exercises)
returns jsonb language sql stable set search_path = app_public, pg_temp as $$
  select jsonb_build_object('group_exercise_id', null, 'group_exercise_name', null,
    'name', p_row.name, 'load_input_mode', p_row.load_input_mode,
    'bodyweight_contribution', p_row.bodyweight_contribution, 'mappings', p_row.mappings,
    'created_at_ms', floor(extract(epoch from p_row.created_at) * 1000)::bigint)
    || case when (nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-boga-shared-recording-mode') = '1'
      then jsonb_build_object('recording_mode', p_row.recording_mode) else '{}'::jsonb end;
$$;

-- Retain the legacy request shape. Future publications always start separately
-- from the Group catalogue, including requests from older installed clients.
alter function app_public.group_shared_exercise_create(uuid, text, text, numeric, jsonb, uuid)
  rename to group_shared_exercise_create_snapshot;
revoke all on function app_public.group_shared_exercise_create_snapshot(uuid, text, text, numeric, jsonb, uuid)
  from public, anon, authenticated, service_role;

create function app_public.group_shared_exercise_create(
  p_group_id uuid, p_name text, p_load_input_mode text, p_bodyweight_contribution numeric default 0,
  p_mappings jsonb default '[]'::jsonb, p_group_exercise_id uuid default null
) returns jsonb language sql volatile security definer set search_path = app_public, pg_temp as $$
  select app_public.group_shared_exercise_create_snapshot(
    p_group_id, p_name, p_load_input_mode, p_bodyweight_contribution, p_mappings, null
  );
$$;
revoke all on function app_public.group_shared_exercise_create(uuid, text, text, numeric, jsonb, uuid)
  from public, anon, authenticated, service_role;
grant execute on function app_public.group_shared_exercise_create(uuid, text, text, numeric, jsonb, uuid) to authenticated;

create function app_public.group_shared_exercise_publish(
  p_group_id uuid, p_name text, p_load_input_mode text, p_bodyweight_contribution numeric,
  p_mappings jsonb, p_recording_mode text
) returns jsonb language plpgsql volatile security definer set search_path = app_public, pg_temp as $$
declare
  _uid uuid := app_public.group_require_app_user();
  _result jsonb;
begin
  perform app_public.group_require_member(p_group_id, _uid, true);
  if p_recording_mode is null or p_recording_mode not in ('reps', 'hold') then
    raise exception 'VALIDATION: invalid recording mode' using errcode = 'P0001';
  end if;
  _result := app_public.group_shared_exercise_create_snapshot(
    p_group_id, p_name, p_load_input_mode, p_bodyweight_contribution, p_mappings, null
  );
  update app_public.group_shared_exercises set recording_mode = p_recording_mode
    where id = (_result #>> '{shared_exercise,id}')::uuid;
  return _result;
end;
$$;

create function app_public.group_shared_library_list(p_group_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = app_public, pg_temp as $$
declare
  _uid uuid := app_public.group_require_app_user();
  _role text := app_public.group_competition_require_member(p_group_id, _uid);
  _items jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', e.id, 'group_id', e.group_id, 'shared_by', app_public.group_member_ref_json(e.shared_by_user_id),
    'exercise', app_public.group_shared_exercise_json(e) || jsonb_build_object(
      'group_exercise_id', g.id, 'group_exercise_name', g.name),
    'recording_mode', e.recording_mode,
    'deleted_at_ms', floor(extract(epoch from e.deleted_at) * 1000)::bigint
  ) order by e.created_at desc, e.id), '[]'::jsonb)
  into _items
  from app_public.group_shared_exercises e
  left join app_public.group_exercises g on g.id = e.group_exercise_id and g.group_id = e.group_id
  where e.group_id = p_group_id
    and (e.deleted_at is null or _role in ('owner', 'admin') or e.shared_by_user_id = _uid);
  return jsonb_build_object('contract_version', 4, 'group_id', p_group_id, 'shared_exercises', _items);
end;
$$;

create function app_public.group_shared_exercise_adopt(p_group_id uuid, p_shared_exercise_id uuid, p_name text default null)
returns jsonb language plpgsql volatile security definer set search_path = app_public, pg_temp as $$
declare
  _uid uuid := app_public.group_require_app_user();
  _share app_public.group_shared_exercises;
  _comparison app_public.group_exercises;
  _name text;
  _result jsonb;
begin
  perform app_public.group_require_member(p_group_id, _uid, true);
  perform app_public.group_exercise_require_manager(p_group_id, _uid);
  select * into _share from app_public.group_shared_exercises
    where id = p_shared_exercise_id and group_id = p_group_id and deleted_at is null;
  if not found then
    raise exception 'NOT_FOUND: shared exercise not found' using errcode = 'P0001';
  end if;

  select * into _comparison from app_public.group_exercises
    where id = _share.group_exercise_id and group_id = p_group_id;
  if found then
    return jsonb_build_object('contract_version', 4, 'exercise', app_public.group_competition_exercise_json(_comparison));
  end if;

  _name := app_public.group_exercise_validate_name(coalesce(p_name, _share.name));
  if exists (select 1 from app_public.group_exercises
      where group_id = p_group_id and lower(name) = lower(_name)) then
    raise exception 'DUPLICATE: a group exercise already uses this name' using errcode = 'P0001';
  end if;
  _result := app_public.group_competition_exercise_create(
    p_group_id, _name, _share.load_input_mode, null, 0,
    case when _share.recording_mode = 'hold' then 'seconds' else 'e1rm' end
  );
  update app_public.group_shared_exercises set group_exercise_id = (_result #>> '{exercise,group_exercise_id}')::uuid
    where id = _share.id;
  return _result;
end;
$$;

create table app_public.group_shared_exercise_votes (
  exercise_id uuid not null references app_public.group_shared_exercises(id) on delete cascade,
  membership_id uuid not null references app_public.group_memberships(id) on delete cascade,
  vote text not null check (vote in ('keep', 'review')),
  primary key (exercise_id, membership_id)
);
create index group_shared_exercise_votes_membership on app_public.group_shared_exercise_votes(membership_id);
alter table app_public.group_shared_exercise_votes enable row level security;
revoke all on app_public.group_shared_exercise_votes from public, anon, authenticated, service_role;

create function app_public.group_shared_exercise_vote_tallies(p_group_id uuid, p_caller uuid, p_exercise_id uuid)
returns table(exercise_id uuid, keep_count bigint, review_count bigint, my_vote text)
language sql stable set search_path = app_public, pg_temp as $$
  select e.id, count(*) filter (where v.vote = 'keep'), count(*) filter (where v.vote = 'review'),
    max(v.vote) filter (where m.user_id = p_caller)
  from app_public.group_shared_exercises e
  left join (
    app_public.group_shared_exercise_votes v
    join app_public.group_memberships m on m.id = v.membership_id and m.group_id = p_group_id and m.ended_at is null
  ) on v.exercise_id = e.id
  where e.group_id = p_group_id and e.deleted_at is null and (p_exercise_id is null or e.id = p_exercise_id)
  group by e.id;
$$;

create function app_public.group_shared_exercise_votes_list(p_group_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = app_public, pg_temp as $$
declare
  _uid uuid := app_public.group_require_app_user();
  _votes jsonb;
begin
  perform app_public.group_competition_require_member(p_group_id, _uid);
  select coalesce(jsonb_agg(to_jsonb(tally)), '[]'::jsonb) into _votes
    from app_public.group_shared_exercise_vote_tallies(p_group_id, _uid, null) tally;
  return jsonb_build_object('contract_version', 4, 'group_id', p_group_id, 'votes', _votes);
end;
$$;

create function app_public.group_shared_exercise_vote_set(p_group_id uuid, p_exercise_id uuid, p_vote text)
returns jsonb language plpgsql volatile security definer set search_path = app_public, pg_temp as $$
declare
  _uid uuid := app_public.group_require_app_user();
  _membership_id uuid;
  _vote jsonb;
begin
  perform app_public.group_require_member(p_group_id, _uid, true);
  if p_vote is not null and p_vote not in ('keep', 'review') then
    raise exception 'VALIDATION: invalid vote' using errcode = 'P0001';
  end if;
  if not exists (select 1 from app_public.group_shared_exercises
      where id = p_exercise_id and group_id = p_group_id and deleted_at is null) then
    raise exception 'NOT_FOUND: shared exercise not found' using errcode = 'P0001';
  end if;
  select id into strict _membership_id from app_public.group_memberships
    where group_id = p_group_id and user_id = _uid and ended_at is null;
  if p_vote is null then
    delete from app_public.group_shared_exercise_votes where exercise_id = p_exercise_id and membership_id = _membership_id;
  else
    insert into app_public.group_shared_exercise_votes(exercise_id, membership_id, vote)
      values (p_exercise_id, _membership_id, p_vote)
    on conflict (exercise_id, membership_id) do update set vote = excluded.vote
      where group_shared_exercise_votes.vote is distinct from excluded.vote;
  end if;
  select to_jsonb(tally) into strict _vote from app_public.group_shared_exercise_vote_tallies(p_group_id, _uid, p_exercise_id) tally;
  return jsonb_build_object('contract_version', 4, 'group_id', p_group_id, 'vote', _vote);
end;
$$;

revoke all on function app_public.group_shared_exercise_vote_tallies(uuid, uuid, uuid)
  from public, anon, authenticated, service_role;
revoke all on function app_public.group_shared_exercise_publish(uuid, text, text, numeric, jsonb, text),
  app_public.group_shared_library_list(uuid), app_public.group_shared_exercise_adopt(uuid, uuid, text),
  app_public.group_shared_exercise_votes_list(uuid), app_public.group_shared_exercise_vote_set(uuid, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function app_public.group_shared_exercise_publish(uuid, text, text, numeric, jsonb, text),
  app_public.group_shared_library_list(uuid), app_public.group_shared_exercise_adopt(uuid, uuid, text),
  app_public.group_shared_exercise_votes_list(uuid), app_public.group_shared_exercise_vote_set(uuid, uuid, text)
  to anon, authenticated;

-- Group clips and Shared clips use the same clip/vote storage with explicit
-- foreign keys. The existing Group and coach RPCs still target exercise_id.
alter table app_public.group_technique_videos
  alter column exercise_id drop not null,
  add column shared_exercise_id uuid references app_public.group_shared_exercises(id) on delete cascade,
  add constraint group_technique_one_target check (num_nonnulls(exercise_id, shared_exercise_id) = 1);

do $$
declare
  _constraint name;
begin
  select conname into strict _constraint from pg_constraint
    where conrelid = 'app_public.group_technique_videos'::regclass and contype = 'u';
  execute format('alter table app_public.group_technique_videos drop constraint %I', _constraint);
end;
$$;
alter table app_public.group_technique_videos
  add constraint group_technique_unique_clip unique nulls not distinct
    (exercise_id, shared_exercise_id, youtube_id, start_seconds, end_seconds);
create index group_technique_shared_contributor on app_public.group_technique_videos(shared_exercise_id, shared_by_user_id)
  where shared_exercise_id is not null;

create function app_public.group_shared_technique_access(
  p_group_id uuid, p_exercise_id uuid, p_user_id uuid, p_write boolean
)
returns table(member_role text, membership_id uuid, contribution_cap integer, archived boolean)
language plpgsql volatile set search_path = app_public, pg_temp as $$
declare
  _enabled boolean;
begin
  if p_write then
    member_role := app_public.group_require_member(p_group_id, p_user_id, true);
  else
    member_role := app_public.group_competition_require_member(p_group_id, p_user_id);
  end if;

  select g.technique_videos_enabled into strict _enabled
    from app_public.groups g where g.id = p_group_id;
  if not _enabled then
    raise exception 'FORBIDDEN: technique videos are turned off' using errcode = 'P0001';
  end if;
  select false into archived from app_public.group_shared_exercises e
    where e.id = p_exercise_id and e.group_id = p_group_id and e.deleted_at is null;
  if not found then
    raise exception 'NOT_FOUND: shared exercise not found' using errcode = 'P0001';
  end if;

  select m.id into strict membership_id from app_public.group_memberships m
    where m.group_id = p_group_id and m.user_id = p_user_id and m.ended_at is null;
  contribution_cap := app_public.group_technique_video_limit();
  return next;
end;
$$;

create function app_public.group_shared_technique_clip_rows(
  p_exercise_id uuid, p_user_id uuid, p_membership_id uuid, p_role text, p_clip_id uuid
)
returns table(clip jsonb, score bigint, created_at timestamptz, id uuid)
language sql stable set search_path = app_public, pg_temp as $$
  select jsonb_build_object('id', c.id, 'youtube_id', c.youtube_id, 'start_seconds', c.start_seconds,
    'end_seconds', c.end_seconds, 'title', c.title, 'shared_by', app_public.group_member_ref_json(c.shared_by_user_id),
    'can_remove', p_role in ('owner', 'admin') or c.shared_by_user_id = p_user_id,
    'up_count', tally.up_count, 'down_count', tally.down_count, 'my_vote', tally.my_vote),
    tally.up_count - tally.down_count, c.created_at, c.id
  from app_public.group_technique_videos c
  cross join lateral (
    select count(*) filter (where v.vote = 'up') as up_count,
           count(*) filter (where v.vote = 'down') as down_count,
           max(v.vote) filter (where v.membership_id = p_membership_id) as my_vote
    from app_public.group_technique_video_votes v
    join app_public.group_memberships m on m.id = v.membership_id and m.ended_at is null
    where v.clip_id = c.id
  ) tally
  where c.shared_exercise_id = p_exercise_id and (p_clip_id is null or c.id = p_clip_id);
$$;

create function app_public.group_shared_technique_videos_list(p_group_id uuid, p_exercise_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = app_public, pg_temp as $$
declare
  _user_id uuid := app_public.group_require_app_user();
  _access record;
  _clips jsonb;
begin
  select * into strict _access from app_public.group_shared_technique_access(p_group_id, p_exercise_id, _user_id, false);

  select coalesce(jsonb_agg(c.clip order by c.score desc, c.created_at, c.id), '[]'::jsonb) into _clips
    from app_public.group_shared_technique_clip_rows(p_exercise_id, _user_id, _access.membership_id, _access.member_role, null) c;
  return jsonb_build_object('contract_version', 4, 'group_id', p_group_id, 'exercise_id', p_exercise_id,
    'archived', _access.archived, 'clips', _clips);
end;
$$;

create function app_public.group_shared_technique_video_insert(
  p_group_id uuid, p_exercise_id uuid, p_user_id uuid, p_youtube_id text,
  p_start_seconds integer, p_end_seconds integer, p_title text
)
returns uuid language plpgsql volatile set search_path = app_public, pg_temp as $$
declare
  _access record;
  _clip_id uuid;
  _title text := nullif(btrim(p_title), '');
begin
  select * into strict _access from app_public.group_shared_technique_access(p_group_id, p_exercise_id, p_user_id, true);
  if p_youtube_id is null or length(p_youtube_id) <> 11 or p_youtube_id !~ '^[A-Za-z0-9_-]{11}$'
     or p_start_seconds is null or p_start_seconds < 0 or p_end_seconds <= p_start_seconds
     or char_length(_title) > 200 then
    raise exception 'VALIDATION: invalid YouTube clip' using errcode = 'P0001';
  end if;

  if exists (select 1 from app_public.group_technique_videos c where c.shared_exercise_id = p_exercise_id
      and c.youtube_id = p_youtube_id and c.start_seconds = p_start_seconds
      and c.end_seconds is not distinct from p_end_seconds) then
    raise exception 'DUPLICATE: this clip is already shared' using errcode = 'P0001';
  end if;
  if (select count(*) from app_public.group_technique_videos c
      where c.shared_exercise_id = p_exercise_id and c.shared_by_user_id = p_user_id) >= _access.contribution_cap then
    raise exception 'VALIDATION: you have reached the contribution limit for this exercise' using errcode = 'P0001';
  end if;

  insert into app_public.group_technique_videos
    (shared_exercise_id, youtube_id, start_seconds, end_seconds, title, shared_by_user_id, shared_by_membership_id)
  values (p_exercise_id, p_youtube_id, p_start_seconds, p_end_seconds, _title, p_user_id, _access.membership_id)
  returning id into _clip_id;
  return _clip_id;
end;
$$;

create function app_public.group_shared_technique_video_add(
  p_group_id uuid, p_exercise_id uuid, p_youtube_id text,
  p_start_seconds integer, p_end_seconds integer default null, p_title text default null
)
returns jsonb language plpgsql volatile security definer set search_path = app_public, pg_temp as $$
declare
  _user_id uuid := app_public.group_require_app_user();
  _clip_id uuid := app_public.group_shared_technique_video_insert(p_group_id, p_exercise_id, _user_id,
    p_youtube_id, p_start_seconds, p_end_seconds, p_title);
begin
  return jsonb_build_object('contract_version', 4, 'group_id', p_group_id, 'exercise_id', p_exercise_id, 'clip_id', _clip_id);
end;
$$;

create function app_public.group_shared_technique_video_vote_set(p_group_id uuid, p_exercise_id uuid, p_clip_id uuid, p_vote text)
returns jsonb language plpgsql volatile security definer set search_path = app_public, pg_temp as $$
declare
  _user_id uuid := app_public.group_require_app_user();
  _access record;
  _clip jsonb;
begin
  select * into strict _access from app_public.group_shared_technique_access(p_group_id, p_exercise_id, _user_id, true);
  if p_vote is not null and p_vote not in ('up', 'down') then
    raise exception 'VALIDATION: invalid clip vote' using errcode = 'P0001';
  end if;
  perform 1 from app_public.group_technique_videos c where c.id = p_clip_id and c.shared_exercise_id = p_exercise_id;
  if not found then
    raise exception 'NOT_FOUND: technique video not found' using errcode = 'P0001';
  end if;

  if p_vote is null then
    delete from app_public.group_technique_video_votes where clip_id = p_clip_id and membership_id = _access.membership_id;
  else
    insert into app_public.group_technique_video_votes (clip_id, membership_id, vote)
    values (p_clip_id, _access.membership_id, p_vote)
    on conflict (clip_id, membership_id) do update set vote = excluded.vote
      where group_technique_video_votes.vote is distinct from excluded.vote;
  end if;

  select c.clip into strict _clip from app_public.group_shared_technique_clip_rows(
    p_exercise_id, _user_id, _access.membership_id, _access.member_role, p_clip_id) c;
  return jsonb_build_object('contract_version', 4, 'group_id', p_group_id, 'exercise_id', p_exercise_id, 'clip', _clip);
end;
$$;

create function app_public.group_shared_technique_video_remove(p_group_id uuid, p_exercise_id uuid, p_clip_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = app_public, pg_temp as $$
declare
  _user_id uuid := app_public.group_require_app_user();
  _access record;
  _sharer uuid;
begin
  select * into strict _access from app_public.group_shared_technique_access(p_group_id, p_exercise_id, _user_id, true);
  select c.shared_by_user_id into _sharer from app_public.group_technique_videos c
    where c.id = p_clip_id and c.shared_exercise_id = p_exercise_id;
  if not found then
    raise exception 'NOT_FOUND: technique video not found' using errcode = 'P0001';
  end if;
  if _sharer <> _user_id and _access.member_role not in ('owner', 'admin') then
    raise exception 'FORBIDDEN: only the sharer or a group manager can remove this clip' using errcode = 'P0001';
  end if;

  delete from app_public.group_technique_videos where id = p_clip_id;
  return jsonb_build_object('contract_version', 4, 'group_id', p_group_id, 'exercise_id', p_exercise_id, 'clip_id', p_clip_id);
end;
$$;

revoke all on function app_public.group_shared_technique_access(uuid, uuid, uuid, boolean),
  app_public.group_shared_technique_clip_rows(uuid, uuid, uuid, text, uuid),
  app_public.group_shared_technique_video_insert(uuid, uuid, uuid, text, integer, integer, text),
  app_public.group_shared_technique_videos_list(uuid, uuid),
  app_public.group_shared_technique_video_add(uuid, uuid, text, integer, integer, text),
  app_public.group_shared_technique_video_vote_set(uuid, uuid, uuid, text),
  app_public.group_shared_technique_video_remove(uuid, uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function app_public.group_shared_technique_videos_list(uuid, uuid),
  app_public.group_shared_technique_video_add(uuid, uuid, text, integer, integer, text),
  app_public.group_shared_technique_video_vote_set(uuid, uuid, uuid, text),
  app_public.group_shared_technique_video_remove(uuid, uuid, uuid)
  to anon, authenticated;
