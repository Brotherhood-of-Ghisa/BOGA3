alter table public.agent_plan_write_receipts drop constraint agent_plan_write_receipts_operation_valid;
alter table public.agent_plan_write_receipts add constraint agent_plan_write_receipts_operation_valid check (operation in (
  'create_session_plan','create_training_programme','create_exercise','update_exercise','delete_exercise','restore_exercise',
  'update_plan_meta','update_programme_meta','insert_plan_block','update_plan_block',
  'reorder_plan_blocks','reorder_programme_plans','reorder_block_sets','tombstone_plan_block','detach_programme_plan',
  'tombstone_plan','tombstone_programme','set_muscle_targets',
  'create_workout','start_workout','log_sets','update_set','delete_set','finish_workout',
  'add_note','remove_note',
  'log_injury','update_injury_status',
  'post_prediction_offer','withdraw_prediction_offer','schedule_group_cow','add_technique_video'
));

create function app_public.agent_group_technique_authorize(p_owner uuid, p_client_id text, p_granted_at timestamptz)
returns void language plpgsql volatile set search_path = app_public, pg_temp as $$
begin
  if (select auth.jwt()->>'role') is distinct from 'service_role' or
     (select auth.jwt()->>'client_id') is not null then
    raise exception 'FORBIDDEN: the agent API is required' using errcode = '42501';
  end if;
  perform 1 from public.agent_plan_permissions
    where owner_user_id = p_owner and client_id = p_client_id and granted_at = p_granted_at
      and plan_access_enabled for share;
  if not found or public.agent_active_oauth_grant(p_owner, p_client_id) is distinct from p_granted_at then
    raise exception 'PLAN_PERMISSION_REQUIRED: enable Make changes for this coach in BoGa' using errcode = 'P0001';
  end if;
end;
$$;

create function app_public.agent_group_technique_targets(p_owner uuid, p_client_id text, p_granted_at timestamptz)
returns jsonb language plpgsql volatile security definer set search_path = app_public, pg_temp as $$
declare
  _groups jsonb;
begin
  perform app_public.agent_group_technique_authorize(p_owner, p_client_id, p_granted_at);
  select jsonb_agg(jsonb_build_object('group_id', eligible.id, 'group_name', eligible.name,
    'exercises', eligible.exercises) order by lower(eligible.name), eligible.id)
  into _groups
  from (
    select g.id, g.name, jsonb_agg(jsonb_build_object('exercise_id', e.id, 'exercise_name', e.name)
      order by lower(e.name), e.id) as exercises
    from app_public.group_memberships m
    join app_public.groups g on g.id = m.group_id and g.deleted_at is null and g.technique_videos_enabled
    join app_public.group_exercises e on e.group_id = g.id and e.archived_at is null
    where m.user_id = p_owner and m.ended_at is null
    group by g.id, g.name
  ) eligible;
  return jsonb_build_object('groups', coalesce(_groups, '[]'::jsonb));
end;
$$;

create function app_public.agent_group_technique_video_add(
  p_owner uuid, p_client_id text, p_granted_at timestamptz, p_idempotency_key text, p_payload_sha256 text,
  p_group_id uuid, p_exercise_id uuid, p_youtube_id text, p_start_seconds integer, p_end_seconds integer, p_title text
)
returns jsonb language plpgsql volatile security definer set search_path = app_public, pg_temp as $$
declare
  _operation constant text := 'add_technique_video';
  _result jsonb;
  _clip_id uuid;
begin
  perform app_public.agent_group_technique_authorize(p_owner, p_client_id, p_granted_at);
  -- Replays also require current membership, an enabled group, and an active exercise.
  perform app_public.group_technique_access(p_group_id, p_exercise_id, p_owner, true, false);
  _result := app_public.agent_exercise_claim_receipt(p_owner, p_client_id, _operation, p_idempotency_key, p_payload_sha256);
  if _result is not null then
    return _result;
  end if;

  _clip_id := app_public.group_technique_video_insert(p_group_id, p_exercise_id, p_owner,
    p_youtube_id, p_start_seconds, p_end_seconds, p_title);
  _result := jsonb_build_object('group_id', p_group_id, 'exercise_id', p_exercise_id, 'clip_id', _clip_id,
    'idempotent_replay', false);
  perform app_public.agent_exercise_store_receipt(p_owner, p_client_id, _operation, p_idempotency_key, _result);
  return _result;
end;
$$;

revoke all on function
  app_public.agent_group_technique_authorize(uuid, text, timestamptz),
  app_public.agent_group_technique_targets(uuid, text, timestamptz),
  app_public.agent_group_technique_video_add(uuid, text, timestamptz, text, text, uuid, uuid, text, integer, integer, text)
from public, anon, authenticated, service_role;

grant execute on function
  app_public.agent_group_technique_targets(uuid, text, timestamptz),
  app_public.agent_group_technique_video_add(uuid, text, timestamptz, text, text, uuid, uuid, text, integer, integer, text)
to service_role;
