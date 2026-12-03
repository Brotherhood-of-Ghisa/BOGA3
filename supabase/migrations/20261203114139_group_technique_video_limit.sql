create function app_public.group_technique_video_limit()
returns integer language sql immutable set search_path = app_public, pg_temp as $$
  select 5;
$$;

revoke all on function app_public.group_technique_video_limit()
  from public, anon, authenticated, service_role;

-- Keep the existing response shape for clients already connected to Metro.
create or replace function app_public.group_technique_settings_json(p_group_id uuid)
returns jsonb language sql stable set search_path = app_public, pg_temp as $$
  select jsonb_build_object('contract_version', 4, 'group_id', g.id, 'group_name', g.name,
    'enabled', g.technique_videos_enabled, 'contribution_cap', app_public.group_technique_video_limit())
  from app_public.groups g where g.id = p_group_id;
$$;

create or replace function app_public.group_technique_settings_set(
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
  if p_contribution_cap is not null then
    raise exception 'VALIDATION: the technique video limit is fixed at % per member per exercise',
      app_public.group_technique_video_limit() using errcode = 'P0001';
  end if;
  if p_enabled is null then
    raise exception 'VALIDATION: choose whether to enable technique videos' using errcode = 'P0001';
  end if;

  update app_public.groups set technique_videos_enabled = p_enabled where id = p_group_id;
  return app_public.group_technique_settings_json(p_group_id);
end;
$$;

create or replace function app_public.group_technique_access(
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

  select g.technique_videos_enabled into strict _enabled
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
  contribution_cap := app_public.group_technique_video_limit();
  return next;
end;
$$;

alter table app_public.groups drop column technique_video_cap;
