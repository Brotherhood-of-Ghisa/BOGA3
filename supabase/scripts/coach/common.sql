-- Explicit paired provisioning only. Run in one protected transaction with
-- exactly one of issuer.sql or receiver.sql. No keys or enrollment in source.
create schema coach_proof;
revoke all on schema coach_proof from public, anon, authenticated, service_role;
create table coach_proof.keys (
  site text primary key check (site in ('atlas','frankfurt')),
  secret bytea unique not null check (octet_length(secret) = 32)
);
alter table coach_proof.keys enable row level security;
revoke all on coach_proof.keys from public, anon, authenticated, service_role;

create function coach_proof.mac(site_id text, payload jsonb) returns text
language sql stable strict set search_path = pg_catalog as $$
  select encode(extensions.hmac(convert_to('boga-handoff-v1:' || payload::text,'UTF8'), secret, 'sha256'),'hex')
  from coach_proof.keys where site = site_id
$$;

-- Do not depend on PostgREST's timezone or JS millisecond precision.
create function coach_proof.binding(owner_id uuid, action_id text, workout text, revision bigint,
  client text, granted timestamptz) returns jsonb
language sql immutable strict set search_path = pg_catalog as $$
  select jsonb_build_array(owner_id, action_id, workout, revision, client,
    (extract(epoch from granted) * 1000000)::bigint)
$$;
revoke all on all functions in schema coach_proof from public, anon, authenticated, service_role;
