-- Run only on a protected receiver with its local writer-lease adapter.
-- The challenge must precede issue. Even a slow issuer clock or a lost
-- connection cannot reset this writer-local deadline.
create table coach_proof.challenges (
  nonce uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  site text not null,
  epoch bigint not null check (epoch > 0),
  mobile boolean not null,
  action_id text,
  started timestamptz not null default clock_timestamp(),
  consumed boolean not null default false,
  expires bigint
);
create index on coach_proof.challenges(started);
alter table coach_proof.challenges enable row level security;
revoke all on coach_proof.challenges from public, anon, authenticated, service_role;

create function coach_proof.enrolled(u uuid) returns boolean
language sql stable set search_path = pg_catalog as $$
  select exists(select from auth.users a join boga_auto.developer_owners d on d.user_id = a.id
    where a.id = u and a.deleted_at is null and a.email_confirmed_at is not null and not a.is_anonymous
      and (a.banned_until is null or a.banned_until <= clock_timestamp())
      and d.binding = encode(sha256(convert_to(a.id::text || '|' || lower(a.email),'UTF8')),'hex'))
$$;

create function app_public.coach_challenge(p_writer text, p_epoch bigint, p_owner uuid default null, p_action text default null)
returns uuid language plpgsql security definer set search_path = pg_catalog as $$
declare
  mobile boolean := p_owner is null;
  u uuid := coalesce(p_owner, auth.uid());
  expected text := case when mobile then 'authenticated' else 'service_role' end;
  result uuid;
begin
  if current_setting('role',true) is distinct from expected or auth.jwt()->>'role' is distinct from expected
    or auth.jwt()->>'client_id' is not null or not coach_proof.enrolled(u)
    or boga_coach.permit(p_writer,p_epoch) is not true then raise insufficient_privilege; end if;
  if mobile then
    if p_action is null or length(p_action)>128 or p_action !~ '^control:[a-zA-Z0-9:-]+$' then raise insufficient_privilege; end if;
    -- Take the same owner lock as control. After a retry starts, a delayed
    -- previous attempt either has a receipt or cannot use its old proof.
    perform pg_advisory_xact_lock(hashtextextended('exercise-merge:'||u::text,0));
    delete from coach_proof.challenges ch where owner_id = u and ch.mobile and action_id = p_action and not consumed;
  elsif p_action is not null then raise insufficient_privilege;
  end if;
  delete from coach_proof.challenges where started < clock_timestamp() - interval '1 minute';
  insert into coach_proof.challenges(owner_id,site,epoch,mobile,action_id)
    values(u,p_writer,p_epoch,mobile,p_action) returning nonce into result;
  return result;
end $$;

create function coach_proof.consume(n uuid, u uuid, writer text, generation bigint, phone boolean,
  issued bigint, expiry bigint) returns timestamptz language plpgsql set search_path = pg_catalog as $$
declare
  challenge coach_proof.challenges;
  ts timestamptz;
begin
  if not coach_proof.enrolled(u) or boga_coach.permit(writer,generation) is not true then return null; end if;
  -- The update below holds its relation lock through commit. Check after
  -- acquiring it so concurrent trigger maintenance cannot bypass expiry.
  lock table coach_proof.challenges in row exclusive mode;
  if not exists (select from pg_trigger where tgrelid = 'coach_proof.challenges'::regclass
    and tgname = 'coach_deadline' and tgfoid = 'coach_proof.commit_check()'::regprocedure
    and tgenabled in ('O','A') and tgtype = 17 and tgdeferrable and tginitdeferred and tgqual is null)
    then return null; end if;
  select * into challenge from coach_proof.challenges where nonce = n and not consumed
    and owner_id = u and site = writer and epoch = generation and mobile = phone for update;
  if not found then return null; end if;
  ts := clock_timestamp();
  if issued is null or expiry is null or expiry <= extract(epoch from ts)
    or floor(extract(epoch from ts)*1000)-issued not between -1500 and 7999
    or ts < challenge.started or ts >= challenge.started + interval '4 seconds' then return null; end if;
  update coach_proof.challenges set consumed = true, expires = expiry where nonce = n;
  return challenge.started;
end $$;

create function coach_proof.commit_check() returns trigger
language plpgsql security definer set search_path = pg_catalog as $$
declare ts timestamptz;
begin
  if boga_coach.permit(new.site,new.epoch) is not true then raise exception 'Writer changed'; end if;
  ts := clock_timestamp();
  if ts < new.started or ts >= new.started + interval '4 seconds' or extract(epoch from ts) >= new.expires
    then raise exception 'Authorization expired'; end if;
  return null;
end $$;
create constraint trigger coach_deadline after update on coach_proof.challenges
  deferrable initially deferred for each row execute function coach_proof.commit_check();

create function coach_proof.handoff(u uuid, action jsonb) returns boolean
language plpgsql set search_path = pg_catalog as $$
declare
  ticket jsonb := nullif(current_setting('boga.control_ticket',true),'')::jsonb;
  payload jsonb := ticket->'payload';
  expected text := coach_proof.mac(payload->>'site',payload);
begin
  if current_setting('role',true) is distinct from 'authenticated' or auth.jwt()->>'role' is distinct from 'authenticated'
    or auth.jwt()->>'client_id' is not null or expected is null or action is null
    or sha256(convert_to(ticket->>'mac','UTF8')) is distinct from sha256(convert_to(expected,'UTF8'))
    or payload->>'digest' is distinct from encode(sha256(convert_to(action::text,'UTF8')),'hex')
    then return false; end if;
  if not exists(select from coach_proof.challenges where nonce = (payload->>'nonce')::uuid
    and action_id = action->>1) then return false; end if;
  return coach_proof.consume((payload->>'nonce')::uuid,u,payload->>'site',(payload->>'epoch')::bigint,
    true,(payload->>'issued')::bigint,(payload->>'expires')::bigint) is not null;
end $$;

-- Reuse the installed lifecycle, owner lock, graph fence, conflict checks and
-- receipt semantics. Remove ONLY the two local authorization lookups. Abort
-- provisioning if the source no longer matches the reviewed definition.
do $install$
declare
  original text := pg_get_functiondef('app_public.workout_set_control(text,text,bigint,text,timestamptz)'::regprocedure);
  checks text := $checks$    perform 1 from auth.oauth_consents c join auth.oauth_clients client on client.id=c.client_id
      where c.user_id=u and c.client_id::text=p_client_id and c.granted_at=p_granted_at
        and c.revoked_at is null and client.deleted_at is null for share of c,client;
    if not found then raise exception 'WORKOUT_PERMISSION_REQUIRED'; end if;
    perform 1 from public.agent_workout_permissions where owner_user_id=u and client_id=p_client_id
      and workout_logging_enabled and granted_at=p_granted_at for share;
    if not found then raise exception 'WORKOUT_PERMISSION_REQUIRED'; end if;$checks$;
begin
  if cardinality(string_to_array(original,checks)) <> 2 then raise exception 'Unexpected control RPC'; end if;
  execute replace(original, checks, $paired$    if coach_proof.handoff(u,
      coach_proof.binding(u,p_id,p_session_id,p_base_revision,p_client_id,p_granted_at)) is not true
      then raise exception 'WORKOUT_PERMISSION_REQUIRED'; end if;$paired$);
end $install$;

create function app_public.coach_set_control(p_id text, p_session_id text, p_base_revision bigint,
  p_client_id text, p_granted_at timestamptz, p_ticket jsonb)
returns jsonb language plpgsql security invoker set search_path = pg_catalog as $$
declare result jsonb;
begin
  if auth.jwt()->>'client_id' is not null or p_client_id is null then raise insufficient_privilege; end if;
  perform set_config('boga.control_ticket',coalesce(p_ticket::text,''),true);
  result := app_public.workout_set_control(p_id,p_session_id,p_base_revision,p_client_id,p_granted_at);
  perform set_config('boga.control_ticket','',true);
  return result;
end $$;
revoke all on all functions in schema coach_proof from public, anon, authenticated, service_role;
revoke all on function app_public.coach_challenge(text,bigint,uuid,text),
  app_public.coach_set_control(text,text,bigint,text,timestamptz,jsonb) from public, anon, authenticated, service_role;
grant execute on function app_public.coach_challenge(text,bigint,uuid,text) to authenticated, service_role;
grant execute on function app_public.coach_set_control(text,text,bigint,text,timestamptz,jsonb) to authenticated;
