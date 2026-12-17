-- Extend the receiver's installed operation/commit guards. Keep the old
-- gate private. No service caller may open an operation without a challenge.
alter function app_public.coach_authorize(text,bigint,uuid,text,timestamptz,jsonb,uuid,bigint,bigint,text,boolean,boolean)
  set schema coach_proof;
revoke all on function coach_proof.coach_authorize(text,bigint,uuid,text,timestamptz,jsonb,uuid,bigint,bigint,text,boolean,boolean)
  from public, anon, authenticated, service_role;

-- Require the operation guards on every domain relation, including public
-- receipt tables. A service mutation must also finish inside its local
-- challenge window, even when the original grant proof is still fresh.
do $$
begin
  if exists (
    select from pg_class r where r.relkind = 'r'
      and r.relnamespace in ('public'::regnamespace,'app_public'::regnamespace)
      and not exists (select from pg_trigger t where t.tgrelid = r.oid
        and t.tgname = 'boga_coach_commit' and t.tgfoid = 'boga_coach.guard()'::regprocedure
        and t.tgenabled in ('A','O') and t.tgtype = 29 and t.tgdeferrable and t.tginitdeferred)
  ) then raise exception 'Missing commit guard'; end if;
end $$;

alter function boga_coach.open_operation() rename to permitted_operation;
create function boga_coach.open_operation() returns boolean
language plpgsql security definer set search_path = pg_catalog as $$
declare
  n uuid := (nullif(current_setting('request.headers',true),'')::jsonb->>'x-boga-operation')::uuid;
  proof coach_proof.challenges;
  ts timestamptz;
begin
  if boga_coach.permitted_operation() is not true then return false; end if;
  select * into proof from coach_proof.challenges where nonce = n and not mobile and consumed for share;
  if not found then return false; end if;
  ts := clock_timestamp();
  return ts >= proof.started and ts < proof.started + interval '4 seconds' and extract(epoch from ts) < proof.expires;
end $$;
revoke all on function boga_coach.open_operation() from public, anon, authenticated, service_role;

-- Mirrors are security metadata, never mobile-managed or reverse replicated.
revoke all on public.agent_plan_permissions, public.agent_workout_permissions from public, anon, authenticated;
create table coach_proof.projections (
  owner_id uuid not null,
  client text not null,
  granted timestamptz not null,
  version bigint not null,
  primary key (owner_id,client)
);
alter table coach_proof.projections enable row level security;
revoke all on coach_proof.projections from public, anon, authenticated, service_role;

create function coach_proof.project(u uuid, c text, stamp timestamptz, flags jsonb, serial_number bigint)
returns void language plpgsql set search_path = pg_catalog as $$
begin
  if serial_number is null or serial_number <= 0 or stamp is null or
    jsonb_typeof(flags->'plan') is distinct from 'boolean' or
    jsonb_typeof(flags->'edit') is distinct from 'boolean' or
    jsonb_typeof(flags->'workout') is distinct from 'boolean' or
    flags - 'plan' - 'edit' - 'workout' <> '{}'::jsonb or
    (flags->>'edit' = 'true' and flags->>'plan' <> 'true') then raise insufficient_privilege; end if;
  insert into coach_proof.projections as previous values(u,c,stamp,serial_number)
    on conflict(owner_id,client) do update set version = excluded.version, granted = excluded.granted
    where previous.version < excluded.version and previous.granted <= excluded.granted;
  if not found then raise exception 'Stale permission snapshot'; end if;

  perform set_config('boga_coach.projecting','yes',true);
  insert into public.agent_plan_permissions as p(owner_user_id,client_id,granted_at,plan_access_enabled,plan_edit_enabled)
    values(u,c,stamp,(flags->>'plan')::boolean,(flags->>'edit')::boolean)
    on conflict(owner_user_id,client_id) do update set granted_at = stamp,
      plan_access_enabled = excluded.plan_access_enabled, plan_edit_enabled = excluded.plan_edit_enabled
    where p.granted_at <= stamp and (p.granted_at,p.plan_access_enabled,p.plan_edit_enabled)
      is distinct from (stamp,excluded.plan_access_enabled,excluded.plan_edit_enabled);
  insert into public.agent_workout_permissions as p(owner_user_id,client_id,granted_at,workout_logging_enabled)
    values(u,c,stamp,(flags->>'workout')::boolean)
    on conflict(owner_user_id,client_id) do update set granted_at = stamp,
      workout_logging_enabled = excluded.workout_logging_enabled
    where p.granted_at <= stamp and (p.granted_at,p.workout_logging_enabled)
      is distinct from (stamp,excluded.workout_logging_enabled);
  perform set_config('boga_coach.projecting','no',true);
end $$;

create function app_public.coach_authorize(p_writer text, p_epoch bigint, p_owner uuid, p_client text,
  p_granted timestamptz, p_permissions jsonb, p_nonce uuid, p_issued_ms bigint, p_expires bigint,
  p_tool text, p_finish boolean, p_write boolean, p_version bigint)
returns boolean language plpgsql security definer set search_path = pg_catalog as $$
declare
  started_at timestamptz;
  effective_ms bigint;
begin
  if current_setting('role',true) is distinct from 'service_role' or auth.jwt()->>'role' is distinct from 'service_role'
    or auth.jwt()->>'client_id' is not null or p_finish is null then raise insufficient_privilege; end if;
  if p_finish then
    select started into started_at from coach_proof.challenges
      where nonce = p_nonce and owner_id = p_owner and consumed and not mobile;
  else
    started_at := coach_proof.consume(p_nonce,p_owner,p_writer,p_epoch,false,p_issued_ms,p_expires);
    if started_at is null then return false; end if;
    perform coach_proof.project(p_owner,p_client,p_granted,p_permissions,p_version);
  end if;
  if started_at is null then return false; end if;
  -- The operation guard uses this time for both statement and deferred checks.
  effective_ms := least(p_issued_ms,floor(extract(epoch from started_at)*1000)::bigint);
  if coach_proof.coach_authorize(p_writer,p_epoch,p_owner,p_client,p_granted,p_permissions,p_nonce,
    effective_ms,p_expires,p_tool,p_finish,p_write) is not true then
    raise exception 'Invalid coach operation';
  end if;
  return true;
end $$;

-- Group membership, the group setting, quota and receipts remain in the
-- original domain RPCs. Bind their authority to this exact signed invocation.
create or replace function app_public.agent_group_technique_authorize(p_owner uuid, p_client_id text, p_granted_at timestamptz)
returns void language plpgsql volatile set search_path = pg_catalog as $$
declare
  op boga_coach.calls;
  rpc text := current_setting('request.path',true);
  n uuid := (nullif(current_setting('request.headers',true),'')::jsonb->>'x-boga-operation')::uuid;
begin
  if current_setting('role',true) is distinct from 'service_role' or auth.jwt()->>'role' is distinct from 'service_role'
    or auth.jwt()->>'client_id' is not null then raise insufficient_privilege; end if;
  select * into op from boga_coach.calls where nonce = n and not complete and owner_id = p_owner
    and client_id = p_client_id and granted = p_granted_at and permissions->'plan' = 'true'::jsonb for share;
  if not found or boga_coach.permit(op.site,op.epoch) is not true or
    extract(epoch from clock_timestamp()) >= op.expires or
    floor(extract(epoch from clock_timestamp())*1000)-op.issued not between -1500 and 7999 or
    ((rpc = '/rpc/agent_group_technique_targets' and not op.mutation and op.tool = 'list_technique_video_targets')
      or (rpc = '/rpc/agent_group_technique_video_add' and op.mutation and op.tool = 'add_technique_video'
        and boga_coach.open_operation())) is not true
    then raise exception 'PLAN_PERMISSION_REQUIRED'; end if;
  perform 1 from public.agent_plan_permissions where owner_user_id = p_owner and client_id = p_client_id
    and granted_at = p_granted_at and plan_access_enabled for share;
  if not found then raise exception 'PLAN_PERMISSION_REQUIRED'; end if;
end $$;
revoke all on all functions in schema coach_proof from public, anon, authenticated, service_role;
revoke all on function app_public.coach_authorize(text,bigint,uuid,text,timestamptz,jsonb,uuid,bigint,bigint,text,boolean,boolean,bigint)
  from public, anon, authenticated;
grant execute on function app_public.coach_authorize(text,bigint,uuid,text,timestamptz,jsonb,uuid,bigint,bigint,text,boolean,boolean,bigint)
  to service_role;
