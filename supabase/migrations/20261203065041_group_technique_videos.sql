alter table app_public.groups
  add column technique_videos_enabled boolean not null default false,
  add column technique_video_cap integer not null default 3 check (technique_video_cap > 0);

create table app_public.group_technique_videos (
  id uuid primary key default gen_random_uuid(),
  exercise_id uuid not null references app_public.group_exercises(id) on delete cascade,
  youtube_id text not null check (youtube_id ~ '^[A-Za-z0-9_-]{11}$' and length(youtube_id) = 11),
  start_seconds integer not null check (start_seconds >= 0),
  end_seconds integer check (end_seconds > start_seconds),
  title text check (char_length(title) between 1 and 200),
  shared_by_user_id uuid not null references auth.users(id) on delete cascade,
  shared_by_membership_id uuid not null references app_public.group_memberships(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique nulls not distinct (exercise_id, youtube_id, start_seconds, end_seconds)
);

create index group_technique_videos_contributor on app_public.group_technique_videos(shared_by_user_id, exercise_id);
create index group_technique_videos_membership on app_public.group_technique_videos(shared_by_membership_id);

create table app_public.group_technique_video_votes (
  clip_id uuid not null references app_public.group_technique_videos(id) on delete cascade,
  membership_id uuid not null references app_public.group_memberships(id) on delete cascade,
  vote text not null check (vote in ('up', 'down')),
  primary key (clip_id, membership_id)
);

create index group_technique_video_votes_membership on app_public.group_technique_video_votes(membership_id);

alter table app_public.group_technique_videos enable row level security;
alter table app_public.group_technique_video_votes enable row level security;
revoke all on app_public.group_technique_videos, app_public.group_technique_video_votes
  from public, anon, authenticated, service_role;

create function app_public.group_technique_settings_json(p_group_id uuid)
returns jsonb language sql stable set search_path = app_public, pg_temp as $$
  select jsonb_build_object('contract_version', 4, 'group_id', g.id, 'group_name', g.name,
    'enabled', g.technique_videos_enabled, 'contribution_cap', g.technique_video_cap)
  from app_public.groups g where g.id = p_group_id;
$$;

create function app_public.group_technique_settings_get(p_group_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = app_public, pg_temp as $$
declare
  _user_id uuid := app_public.group_require_app_user();
begin
  perform app_public.group_competition_require_member(p_group_id, _user_id);
  return app_public.group_technique_settings_json(p_group_id);
end;
$$;

create function app_public.group_technique_settings_set(
  p_group_id uuid, p_enabled boolean default null, p_contribution_cap integer default null
)
returns jsonb language plpgsql volatile security definer set search_path = app_public, pg_temp as $$
declare
  _user_id uuid := app_public.group_require_app_user();
  _role text := app_public.group_require_member(p_group_id, _user_id, true);
begin
  if _role not in ('owner', 'admin') then
    raise exception 'FORBIDDEN: only group managers can change technique video settings' using errcode = 'P0001';
  end if;
  if (p_enabled is null and p_contribution_cap is null) or p_contribution_cap < 1 then
    raise exception 'VALIDATION: provide a setting or a positive contribution limit' using errcode = 'P0001';
  end if;

  update app_public.groups g
    set technique_videos_enabled = coalesce(p_enabled, g.technique_videos_enabled),
        technique_video_cap = coalesce(p_contribution_cap, g.technique_video_cap)
    where g.id = p_group_id;
  return app_public.group_technique_settings_json(p_group_id);
end;
$$;

-- This internal helper runs under the caller's definer RPC. The group write
-- lock serializes membership, settings, archive and contribution decisions.
create function app_public.group_technique_access(
  p_group_id uuid, p_exercise_id uuid, p_user_id uuid, p_write boolean, p_allow_archived boolean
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

  select g.technique_videos_enabled, g.technique_video_cap into strict _enabled, contribution_cap
    from app_public.groups g where g.id = p_group_id;
  if not _enabled then
    raise exception 'FORBIDDEN: technique videos are turned off' using errcode = 'P0001';
  end if;
  select e.archived_at is not null into archived
    from app_public.group_exercises e where e.id = p_exercise_id and e.group_id = p_group_id;
  if not found then
    raise exception 'NOT_FOUND: group exercise not found' using errcode = 'P0001';
  end if;
  if archived and not p_allow_archived then
    raise exception 'VALIDATION: contributions are paused while the exercise is archived' using errcode = 'P0001';
  end if;

  select m.id into strict membership_id from app_public.group_memberships m
    where m.group_id = p_group_id and m.user_id = p_user_id and m.ended_at is null;
  return next;
end;
$$;

create function app_public.group_technique_clip_rows(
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
  where c.exercise_id = p_exercise_id and (p_clip_id is null or c.id = p_clip_id);
$$;

create function app_public.group_technique_videos_list(p_group_id uuid, p_exercise_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = app_public, pg_temp as $$
declare
  _user_id uuid := app_public.group_require_app_user();
  _access record;
  _clips jsonb;
begin
  select * into strict _access from app_public.group_technique_access(p_group_id, p_exercise_id, _user_id, false, true);

  select coalesce(jsonb_agg(c.clip order by c.score desc, c.created_at, c.id), '[]'::jsonb) into _clips
    from app_public.group_technique_clip_rows(p_exercise_id, _user_id, _access.membership_id, _access.member_role, null) c;
  return jsonb_build_object('contract_version', 4, 'group_id', p_group_id, 'exercise_id', p_exercise_id,
    'archived', _access.archived, 'clips', _clips);
end;
$$;

create function app_public.group_technique_video_insert(
  p_group_id uuid, p_exercise_id uuid, p_user_id uuid, p_youtube_id text,
  p_start_seconds integer, p_end_seconds integer, p_title text
)
returns uuid language plpgsql volatile set search_path = app_public, pg_temp as $$
declare
  _access record;
  _clip_id uuid;
  _title text := nullif(btrim(p_title), '');
begin
  select * into strict _access from app_public.group_technique_access(p_group_id, p_exercise_id, p_user_id, true, false);
  if p_youtube_id is null or length(p_youtube_id) <> 11 or p_youtube_id !~ '^[A-Za-z0-9_-]{11}$'
     or p_start_seconds is null or p_start_seconds < 0 or p_end_seconds <= p_start_seconds
     or char_length(_title) > 200 then
    raise exception 'VALIDATION: invalid YouTube clip' using errcode = 'P0001';
  end if;

  if exists (select 1 from app_public.group_technique_videos c where c.exercise_id = p_exercise_id
      and c.youtube_id = p_youtube_id and c.start_seconds = p_start_seconds
      and c.end_seconds is not distinct from p_end_seconds) then
    raise exception 'DUPLICATE: this clip is already shared' using errcode = 'P0001';
  end if;
  if (select count(*) from app_public.group_technique_videos c
      where c.exercise_id = p_exercise_id and c.shared_by_user_id = p_user_id) >= _access.contribution_cap then
    raise exception 'VALIDATION: you have reached the contribution limit for this exercise' using errcode = 'P0001';
  end if;

  insert into app_public.group_technique_videos
    (exercise_id, youtube_id, start_seconds, end_seconds, title, shared_by_user_id, shared_by_membership_id)
  values (p_exercise_id, p_youtube_id, p_start_seconds, p_end_seconds, _title, p_user_id, _access.membership_id)
  returning id into _clip_id;
  return _clip_id;
end;
$$;

create function app_public.group_technique_video_add(
  p_group_id uuid, p_exercise_id uuid, p_youtube_id text,
  p_start_seconds integer, p_end_seconds integer default null, p_title text default null
)
returns jsonb language plpgsql volatile security definer set search_path = app_public, pg_temp as $$
declare
  _user_id uuid := app_public.group_require_app_user();
  _clip_id uuid := app_public.group_technique_video_insert(p_group_id, p_exercise_id, _user_id,
    p_youtube_id, p_start_seconds, p_end_seconds, p_title);
begin
  return jsonb_build_object('contract_version', 4, 'group_id', p_group_id, 'exercise_id', p_exercise_id, 'clip_id', _clip_id);
end;
$$;

create function app_public.group_technique_video_vote_set(p_group_id uuid, p_exercise_id uuid, p_clip_id uuid, p_vote text)
returns jsonb language plpgsql volatile security definer set search_path = app_public, pg_temp as $$
declare
  _user_id uuid := app_public.group_require_app_user();
  _access record;
  _clip jsonb;
begin
  select * into strict _access from app_public.group_technique_access(p_group_id, p_exercise_id, _user_id, true, false);
  if p_vote is not null and p_vote not in ('up', 'down') then
    raise exception 'VALIDATION: invalid clip vote' using errcode = 'P0001';
  end if;
  perform 1 from app_public.group_technique_videos c where c.id = p_clip_id and c.exercise_id = p_exercise_id;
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

  select c.clip into strict _clip from app_public.group_technique_clip_rows(
    p_exercise_id, _user_id, _access.membership_id, _access.member_role, p_clip_id) c;
  return jsonb_build_object('contract_version', 4, 'group_id', p_group_id, 'exercise_id', p_exercise_id, 'clip', _clip);
end;
$$;

create function app_public.group_technique_video_remove(p_group_id uuid, p_exercise_id uuid, p_clip_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = app_public, pg_temp as $$
declare
  _user_id uuid := app_public.group_require_app_user();
  _access record;
  _sharer uuid;
begin
  select * into strict _access from app_public.group_technique_access(p_group_id, p_exercise_id, _user_id, true, true);
  select c.shared_by_user_id into _sharer from app_public.group_technique_videos c
    where c.id = p_clip_id and c.exercise_id = p_exercise_id;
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

revoke all on function
  app_public.group_technique_settings_json(uuid),
  app_public.group_technique_access(uuid, uuid, uuid, boolean, boolean),
  app_public.group_technique_clip_rows(uuid, uuid, uuid, text, uuid),
  app_public.group_technique_video_insert(uuid, uuid, uuid, text, integer, integer, text),
  app_public.group_technique_settings_get(uuid),
  app_public.group_technique_settings_set(uuid, boolean, integer),
  app_public.group_technique_videos_list(uuid, uuid),
  app_public.group_technique_video_add(uuid, uuid, text, integer, integer, text),
  app_public.group_technique_video_vote_set(uuid, uuid, uuid, text),
  app_public.group_technique_video_remove(uuid, uuid, uuid)
from public, anon, authenticated, service_role;

grant execute on function
  app_public.group_technique_settings_get(uuid),
  app_public.group_technique_settings_set(uuid, boolean, integer),
  app_public.group_technique_videos_list(uuid, uuid),
  app_public.group_technique_video_add(uuid, uuid, text, integer, integer, text),
  app_public.group_technique_video_vote_set(uuid, uuid, uuid, text),
  app_public.group_technique_video_remove(uuid, uuid, uuid)
to anon, authenticated;
