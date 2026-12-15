-- Protocol 8 remains readable by existing builds. The new pull uses the same
-- layer projection and cursor, but reads every requested layer in one snapshot.
create table app_public.sync_change_versions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  version bigint not null default 0,
  stamp timestamptz not null default '-infinity',
  stamped_by xid8,
  changed_by xid8,
  nested_write boolean not null default false
);
alter table app_public.sync_change_versions enable row level security;
revoke all on app_public.sync_change_versions from public, anon, authenticated, service_role;

-- The table registry is also checked against the client's complete sync scope
-- by the schema drift checker, through the triggers installed below.
create function app_public.sync_change_entities()
returns text[] language sql immutable set search_path = '' as $$
  select array[
    'body_weight_measurements', 'exercise_definitions', 'exercise_group_links',
    'exercise_muscle_mappings', 'exercise_sets', 'exercise_tag_definitions',
    'gyms', 'injuries', 'muscle_groups', 'session_exercise_tags',
    'session_exercises', 'session_meet_links', 'session_plan_exercises',
    'session_plan_sets', 'session_plan_uses', 'session_plans', 'sessions',
    'training_notes', 'training_programmes', 'user_settings'
  ];
$$;
revoke all on function app_public.sync_change_entities() from public, anon, authenticated, service_role;

-- Only the first versioned write for an existing account needs this floor.
-- Each lookup can read the last entry in the existing owner/received index.
create function app_public.sync_legacy_stamp_floor(p_owner uuid)
returns timestamptz language plpgsql set search_path = '' as $$
declare
  entity text;
  latest timestamptz;
  floor_stamp timestamptz := '-infinity';
begin
  for entity in select unnest(app_public.sync_change_entities()) loop
    execute format(
      'select server_received_at from app_public.%I where owner_user_id = $1 order by server_received_at desc limit 1',
      entity
    ) into latest using p_owner;
    floor_stamp := greatest(floor_stamp, latest);
  end loop;
  return floor_stamp;
end;
$$;
revoke all on function app_public.sync_legacy_stamp_floor(uuid) from public, anon, authenticated, service_role;

-- Called only by trigger code and the subject-bound push helper. A writer holds
-- this lock through commit, so its cursor stamp can't precede a committed
-- stamp it did not see. Do not wait for the lock on a read-only pull.
create function app_public.sync_lock_change_version(p_owner uuid)
returns app_public.sync_change_versions language plpgsql set search_path = '' as $$
declare
  state app_public.sync_change_versions;
begin
  -- Auth deletion starts with the parent tuple before cascading into the
  -- mirror. Reject a concurrent writer promptly if deletion already has it,
  -- and hold a key-share lock before reserving the counter otherwise.
  perform 1 from auth.users where id = p_owner for key share nowait;
  select * into state from app_public.sync_change_versions where user_id = p_owner for no key update;
  if not found then
    insert into app_public.sync_change_versions(user_id, stamp)
      values (p_owner, app_public.sync_legacy_stamp_floor(p_owner))
      on conflict (user_id) do nothing;
    select * into strict state from app_public.sync_change_versions where user_id = p_owner for no key update;
  end if;
  return state;
end;
$$;
revoke all on function app_public.sync_lock_change_version(uuid) from public, anon, authenticated, service_role;

create function app_public.sync_stamp_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  writer xid8 := pg_current_xact_id();
  state app_public.sync_change_versions;
begin
  -- BEFORE ROW runs ahead of RLS WITH CHECK. A rejected direct app write
  -- must not probe or lock another account's private counter first.
  if (current_setting('role', true) in ('anon', 'authenticated') or session_user in ('anon', 'authenticated'))
      and (auth.uid() is null or new.owner_user_id is distinct from auth.uid() or auth.jwt()->>'client_id' is not null) then
    raise exception 'new row violates row-level security policy' using errcode = '42501';
  end if;
  -- Most rows in a push reuse the stamp already reserved by this transaction.
  select * into state from app_public.sync_change_versions
    where user_id = new.owner_user_id and stamped_by = writer;
  if not found then
    state := app_public.sync_lock_change_version(new.owner_user_id);
    update app_public.sync_change_versions
      set stamp = greatest(clock_timestamp(), state.stamp + interval '1 microsecond'), stamped_by = writer
      where user_id = new.owner_user_id
      returning * into strict state;
  end if;
  new.server_received_at := state.stamp;
  return new;
end;
$$;
revoke all on function app_public.sync_stamp_change() from public, anon, authenticated, service_role;

create function app_public.sync_record_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  writer xid8 := pg_current_xact_id();
  owner_id uuid;
  requires_pull boolean := pg_trigger_depth() > 1 or tg_op = 'DELETE';
begin
  if tg_op = 'DELETE' then
    owner_id := old.owner_user_id;
    -- Auth-user deletion also cascades to the private version row.
    if not exists (select from auth.users where id = owner_id) then
      return null;
    end if;
    perform app_public.sync_lock_change_version(owner_id);
  else
    owner_id := new.owner_user_id;
  end if;
  update app_public.sync_change_versions
    set version = version + (changed_by is distinct from writer)::integer,
        nested_write = requires_pull or (changed_by is not distinct from writer and nested_write),
        changed_by = writer
    where user_id = owner_id
      and (changed_by is distinct from writer or (requires_pull and not nested_write));
  return null;
end;
$$;
revoke all on function app_public.sync_record_change() from public, anon, authenticated, service_role;

do $migration$
declare entity text;
begin
  foreach entity in array app_public.sync_change_entities() loop
    -- Direct app writes take the same advisory lock as push and merge before
    -- any tuple or graph trigger can lock a synced row.
    execute format('create or replace trigger exercise_merge_writer_lock before insert or update or delete on app_public.%I
      for each statement execute function app_public.exercise_merge_lock()', entity);
    execute format('create trigger zz_sync_stamp_insert before insert on app_public.%I
      for each row execute function app_public.sync_stamp_change()', entity);
    execute format('create trigger zz_sync_stamp_update before update on app_public.%I
      for each row when (new is distinct from old) execute function app_public.sync_stamp_change()', entity);
    -- An INSERT ... ON CONFLICT can reserve a stamp without writing a row.
    -- Only actual mutations bump the version.
    execute format('create trigger sync_record_change after insert or update or delete on app_public.%I
      for each row execute function app_public.sync_record_change()', entity);
  end loop;
end;
$migration$;

-- Server writers that do not go through sync_push also enter the same
-- owner lock before taking receipt, graph, domain or other advisory locks.
-- Workout, exercise and note RPCs already do so.
do $migration$
declare
  writer regprocedure;
  definition text;
  revised text;
begin
  foreach writer in array array[
    'app_public.agent_plan_claim_receipt(uuid,text,text,text,text)'::regprocedure,
    'app_public.agent_create_session_plan(uuid,text,text,text,jsonb)'::regprocedure,
    'app_public.agent_create_training_programme(uuid,text,text,text,jsonb)'::regprocedure,
    'app_public.agent_log_injury(uuid,text,text,text,jsonb)'::regprocedure,
    'app_public.agent_update_injury_status(uuid,text,text,text,text,jsonb)'::regprocedure,
    'app_public.agent_set_muscle_targets(uuid,text,text,text,bigint,jsonb,jsonb)'::regprocedure
  ] loop
    definition := pg_get_functiondef(writer);
    revised := regexp_replace(definition, E'\\mbegin\\M',
      E'begin\n  perform pg_advisory_xact_lock(hashtextextended(''exercise-merge:''||p_owner::text,0));', 'i');
    if revised = definition then
      raise exception 'Cannot order sync locks for %', writer;
    end if;
    execute revised;
  end loop;
end;
$migration$;

-- Report the version at entry to the owner's write lock and the version
-- reserved by this transaction. A no-op batch takes the lock here so it
-- also observes writes that raced its preparation.
create function app_public.sync_push_change_versions()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := app_public.exercise_merge_user();
  state app_public.sync_change_versions;
  changed boolean;
begin
  perform app_public.require_sync_protocol();
  state := app_public.sync_lock_change_version(owner_id);
  changed := state.changed_by is not distinct from pg_current_xact_id();
  return jsonb_build_object(
    'version_before', (state.version - changed::integer)::text,
    'version_after', state.version::text,
    'version_needs_pull', changed and state.nested_write
  );
end;
$$;
revoke all on function app_public.sync_push_change_versions() from public, anon, authenticated, service_role;
grant execute on function app_public.sync_push_change_versions() to authenticated, service_role;

-- Keep the existing push dispatcher, auth, privacy and selective merge outcomes.
do $migration$
declare
  definition text := pg_get_functiondef('app_public.sync_push(jsonb)'::regprocedure);
  return_anchor text := 'return _ok_payload || (_workout_prepared-''entities'');';
begin
  if strpos(definition, return_anchor) = 0 then
    raise exception 'Cannot attach change versions to sync_push';
  end if;
  execute replace(definition, return_anchor,
    'return _ok_payload || (_workout_prepared-''entities'') || app_public.sync_push_change_versions();');
end;
$migration$;

-- The legacy layer reader is read-only. STABLE makes all nested reads use
-- the caller's single statement snapshot, including merge discovery.
alter function app_public.sync_pull(jsonb) stable;
alter function app_public.exercise_merge_sync_state() stable;

create function app_public.sync_require_incognito_pull(p_rows jsonb default null)
returns void language plpgsql stable security invoker set search_path = '' as $$
begin
  if nullif(current_setting('request.headers',true),'')::jsonb->>'x-boga-incognito-sync' = '1' then
    return;
  end if;
  if p_rows @> '[{"type":"session_exercises","fields":{"exclude_from_groups":true}}]'::jsonb
    or exists (select from app_public.session_exercises where owner_user_id = auth.uid() and exclude_from_groups) then
    raise exception 'UPDATE_REQUIRED: Incognito exercises require a newer app' using errcode='P0001';
  end if;
end;
$$;
revoke all on function app_public.sync_require_incognito_pull(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_public.sync_require_incognito_pull(jsonb) to authenticated, service_role;

do $migration$
declare
  definition text := pg_get_functiondef('app_public.sync_pull(jsonb)'::regprocedure);
  old_guard text := $guard$  if nullif(current_setting('request.headers',true),'')::jsonb->>'x-boga-incognito-sync' is distinct from '1'
    and (v_rows @> '[{"type":"session_exercises","fields":{"exclude_from_groups":true}}]'::jsonb
      or exists (select 1 from app_public.session_exercises where owner_user_id=auth.uid() and exclude_from_groups)) then
    raise exception 'UPDATE_REQUIRED: Incognito exercises require a newer app' using errcode='P0001';
  end if;$guard$;
begin
  if strpos(definition, old_guard) = 0 then
    raise exception 'Cannot reuse the Incognito pull guard';
  end if;
  execute replace(definition, old_guard, '  perform app_public.sync_require_incognito_pull(v_rows);');
end;
$migration$;

create function app_public.sync_pull_layers(jsonb)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  request jsonb := $1;
  cursors jsonb := request->'cursors';
  layer_key text;
  cursor_value jsonb;
  page jsonb;
  pages jsonb := '{}'::jsonb;
  current_version text;
  result jsonb;
begin
  if auth.uid() is null or auth.jwt()->>'client_id' is not null then
    return jsonb_build_object('error', jsonb_build_object('code', 'AUTH_REQUIRED'));
  end if;
  current_version := app_public.sync_read_change_version();
  if jsonb_typeof(cursors) is distinct from 'object' or cursors = '{}'::jsonb then
    return jsonb_build_object('error', jsonb_build_object('code', 'INTERNAL', 'message', 'Expected layer cursors'));
  end if;
  if exists (select from jsonb_object_keys(cursors) key where key !~ '^[0-5]$') then
    return jsonb_build_object('error', jsonb_build_object('code', 'INTERNAL', 'message', 'Invalid layer'));
  end if;
  result := jsonb_build_object('version', current_version) || app_public.exercise_merge_sync_state();
  if request->>'expected_version' is not null and request->>'expected_version' <> current_version then
    perform app_public.sync_require_incognito_pull();
    return result || jsonb_build_object('restart', true, 'pages', pages);
  end if;
  if request->>'known_version' = current_version then
    perform app_public.sync_require_incognito_pull();
    return result || jsonb_build_object('unchanged', true, 'pages', pages);
  end if;
  for layer_key, cursor_value in select key, value from jsonb_each(cursors) loop
    page := app_public.sync_pull(jsonb_build_object(
      'layer', layer_key::integer, 'cursor', cursor_value, 'limit', request->'limit'));
    if page ? 'error' then
      return page;
    end if;
    pages := pages || jsonb_build_object(layer_key, page - 'merge_sequence' - 'merge_conflict_count');
  end loop;
  return result || jsonb_build_object('pages', pages);
end;
$$;
revoke all on function app_public.sync_pull_layers(jsonb) from public, anon, authenticated, service_role;
grant execute on function app_public.sync_pull_layers(jsonb) to anon, authenticated, service_role;

create function app_public.sync_read_change_version()
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
begin
  if owner_id is null then
    raise exception 'AUTH_REQUIRED: sync requires a signed-in app user' using errcode = 'P0001';
  end if;
  if auth.jwt()->>'client_id' is not null then
    raise exception 'AGENT_FORBIDDEN' using errcode = 'P0001';
  end if;
  perform app_public.require_sync_protocol();
  return coalesce((select version::text from app_public.sync_change_versions where user_id = owner_id), '0');
end;
$$;
revoke all on function app_public.sync_read_change_version() from public, anon, authenticated, service_role;
grant execute on function app_public.sync_read_change_version() to authenticated, service_role;

notify pgrst, 'reload schema';
