-- Pairing controls on the OAuth issuer only. No application data or tokens.
create table coach_proof.pending (
  nonce uuid primary key,
  owner_id uuid not null,
  client text not null,
  granted timestamptz not null,
  site text not null check (site in ('atlas','frankfurt')),
  epoch bigint not null check (epoch > 0),
  digest text not null check (digest ~ '^[a-f0-9]{64}$'),
  version bigint generated always as identity,
  reservation_tx xid8 not null default pg_current_xact_id(),
  mobile_session uuid,
  expires bigint not null,
  issued_ms bigint not null,
  hold_until timestamptz not null
);
alter table coach_proof.pending enable row level security;
revoke all on coach_proof.pending from public, anon, authenticated, service_role;
create index on coach_proof.pending(hold_until);

-- Row locks serialize issue with revocation. A volatile READ COMMITTED lookup
-- after locking the changed row sees even reservations which committed while
-- this statement was blocked. A dropped HTTP/DB connection cannot remove one.
create function coach_proof.drain() returns trigger
language plpgsql security definer set search_path = pg_catalog as $$
declare
  u uuid;
  client_id text;
  deadline timestamptz;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Grant changes require read committed';
  end if;
  case tg_table_name
    when 'oauth_clients' then client_id := old.id::text;
    when 'users' then u := old.id;
    when 'oauth_consents' then u := old.user_id; client_id := old.client_id::text;
    else u := old.owner_user_id; client_id := old.client_id;
  end case;
  select max(p.hold_until) into deadline from coach_proof.pending p
    where (u is null or u = p.owner_id) and (client_id is null or client_id = p.client)
      and p.hold_until > clock_timestamp();
  if deadline is not null then
    perform pg_sleep_until(deadline);
    if clock_timestamp() < deadline then raise exception 'Uncertain grant clock'; end if;
  end if;
  return null;
end $$;

create trigger coach_drain after update or delete on auth.oauth_consents
  for each row execute function coach_proof.drain();
create trigger coach_drain after update of deleted_at, id or delete on auth.oauth_clients
  for each row execute function coach_proof.drain();
create trigger coach_drain after update of banned_until, deleted_at, email, email_confirmed_at, is_anonymous or delete on auth.users
  for each row execute function coach_proof.drain();
create trigger coach_drain after update or delete on public.agent_workout_permissions
  for each row execute function coach_proof.drain();
create trigger coach_drain after update or delete on public.agent_plan_permissions
  for each row execute function coach_proof.drain();

create function coach_proof.reserve(u uuid, client text, stamp timestamptz, site_id text,
  route_epoch bigint, challenge uuid, expires bigint, fingerprint text, handoff boolean, mutation boolean)
returns jsonb language plpgsql set search_path = pg_catalog as $$
declare
  plan_ok boolean;
  edit_ok boolean;
  log_ok boolean;
  issued_at timestamptz;
  sequence_id bigint;
begin
  if current_setting('transaction_isolation') <> 'read committed' or
    (select count(*) from pg_trigger where tgname = 'coach_drain' and tgenabled in ('O','A')
      and tgfoid = 'coach_proof.drain()'::regprocedure and tgrelid in
      ('auth.oauth_consents'::regclass, 'auth.oauth_clients'::regclass, 'auth.users'::regclass,
       'public.agent_workout_permissions'::regclass, 'public.agent_plan_permissions'::regclass)) <> 5
  then raise exception 'Missing revocation barrier'; end if;
  perform 1 from auth.users a join auth.oauth_consents c on c.user_id = a.id
    join auth.oauth_clients k on k.id = c.client_id
    where a.id = u and a.deleted_at is null and a.email_confirmed_at is not null and not a.is_anonymous
      and (a.banned_until is null or a.banned_until <= clock_timestamp())
      and c.client_id::text = client and c.granted_at = stamp and c.revoked_at is null and k.deleted_at is null
    for share of a, c, k;
  if not found then return null; end if;
  select plan_access_enabled, plan_edit_enabled into plan_ok, edit_ok from public.agent_plan_permissions
    where owner_user_id = u and client_id = client and granted_at = stamp for share;
  select workout_logging_enabled into log_ok from public.agent_workout_permissions
    where owner_user_id = u and client_id = client and granted_at = stamp for share;
  issued_at := clock_timestamp();
  -- A lagging receiver must not extend a near-expiry token. The four-second
  -- writer challenge already started, so require that window plus one second.
  if mutation is null or (handoff and log_ok is not true) or expires is null
    or expires <= extract(epoch from issued_at) + (case when mutation then 5 else 0 end)
    then return null; end if;
  delete from coach_proof.pending where hold_until < issued_at - interval '1 minute';
  insert into coach_proof.pending(nonce, owner_id, client, granted, site, epoch, digest, mobile_session, expires, issued_ms, hold_until)
    values(challenge, u, client, stamp, site_id, route_epoch, fingerprint,
      case when handoff then (auth.jwt()->>'session_id')::uuid end, expires,
      floor(extract(epoch from issued_at)*1000)::bigint,
      case when mutation then issued_at + interval '5 seconds' else issued_at end)
    returning version into sequence_id;
  return jsonb_build_object('issued', floor(extract(epoch from issued_at)*1000)::bigint,
    'version', sequence_id, 'permissions', jsonb_build_object('plan', plan_ok is true,
      'edit', (plan_ok and edit_ok) is true, 'workout', log_ok is true));
end $$;

create function app_public.coach_reserve(p_owner uuid, p_client text, p_granted timestamptz,
  p_writer text, p_epoch bigint, p_nonce uuid, p_expires bigint, p_digest text, p_write boolean)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
begin
  if current_setting('role',true) is distinct from 'service_role' or auth.jwt()->>'role' is distinct from 'service_role'
    or auth.jwt()->>'client_id' is not null then raise insufficient_privilege; end if;
  return coach_proof.reserve(p_owner,p_client,p_granted,p_writer,p_epoch,p_nonce,p_expires,p_digest,false,p_write);
end $$;

create function app_public.coach_handoff(p_id text, p_session_id text, p_base_revision bigint,
  p_client_id text, p_granted_at timestamptz, p_writer text, p_epoch bigint, p_nonce uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  u uuid := auth.uid();
  expires bigint := (auth.jwt()->>'exp')::bigint;
  action jsonb := coach_proof.binding(u,p_id,p_session_id,p_base_revision,p_client_id,p_granted_at);
  payload jsonb;
begin
  if current_setting('role',true) is distinct from 'authenticated' or auth.jwt()->>'role' is distinct from 'authenticated'
    or auth.jwt()->>'client_id' is not null or action is null or p_id !~ '^control:[a-zA-Z0-9:-]+$'
    or length(p_id)>128 or p_base_revision < 0 or not exists (
      select from auth.sessions where id = (auth.jwt()->>'session_id')::uuid and user_id = u
        and (not_after is null or not_after > clock_timestamp()))
    then raise insufficient_privilege; end if;
  payload := coach_proof.reserve(u,p_client_id,p_granted_at,p_writer,p_epoch,p_nonce,expires,
    encode(sha256(convert_to(action::text,'UTF8')),'hex'),true,true);
  if payload is null then return null; end if;
  return to_jsonb(p_nonce);
end $$;

-- No signature leaves the reserving transaction. This second request must
-- find a committed reservation for the same authenticated app session.
create function app_public.coach_ticket(p_nonce uuid) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
declare
  item coach_proof.pending;
  payload jsonb;
  tag text;
begin
  if current_setting('role',true) is distinct from 'authenticated' or auth.jwt()->>'role' is distinct from 'authenticated'
    or auth.jwt()->>'client_id' is not null then raise insufficient_privilege; end if;
  select * into item from coach_proof.pending where nonce = p_nonce and owner_id = auth.uid()
    and mobile_session = (auth.jwt()->>'session_id')::uuid and hold_until > clock_timestamp()
    and pg_xact_status(reservation_tx) = 'committed';
  if not found then return null; end if;
  payload := jsonb_build_object('digest',item.digest,'site',item.site,'epoch',item.epoch,'nonce',item.nonce,
    'issued',item.issued_ms,'expires',item.expires);
  tag := coach_proof.mac(item.site,payload);
  if tag is null then raise exception 'Missing issuer key'; end if;
  return jsonb_build_object('payload',payload,'mac',tag);
end $$;
revoke all on all functions in schema coach_proof from public, anon, authenticated, service_role;
revoke all on function app_public.coach_reserve(uuid,text,timestamptz,text,bigint,uuid,bigint,text,boolean),
  app_public.coach_ticket(uuid),
  app_public.coach_handoff(text,text,bigint,text,timestamptz,text,bigint,uuid)
  from public, anon, authenticated, service_role;
grant execute on function app_public.coach_ticket(uuid) to authenticated;
grant execute on function app_public.coach_reserve(uuid,text,timestamptz,text,bigint,uuid,bigint,text,boolean) to service_role;
grant execute on function app_public.coach_handoff(text,text,bigint,text,timestamptz,text,bigint,uuid) to authenticated;
