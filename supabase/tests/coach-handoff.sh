#!/usr/bin/env bash
# Sourced by the slot's agent-api contract. All DDL and fixtures roll back.
coach_dir="$SUPABASE_DIR/scripts/coach"
{
  cat <<'SQL'
begin;
select gen_random_uuid() as owner,gen_random_uuid() as client,gen_random_uuid() as sid,
  gen_random_uuid() as nonce,gen_random_uuid()::text as workout,'2026-12-17 00:00:00.123456Z' as stamp,
  floor(extract(epoch from clock_timestamp()))::bigint+300 as expiry \gset
insert into auth.users(id,email,email_confirmed_at,is_anonymous)
  values(:'owner',:'owner'||'@example.invalid',now(),false);
insert into auth.sessions(id,user_id) values(:'sid',:'owner');
select jsonb_build_object('sub',:'owner','role','authenticated','session_id',:'sid','exp',:expiry)::text as claims \gset
set local request.jwt.claims=:'claims';
set local request.headers='{"x-boga-sync-protocol":"8"}';
set local role postgres;
SQL
  cat "$coach_dir/common.sql"
  cat <<'SQL'
insert into coach_proof.keys values('atlas',extensions.gen_random_bytes(32));
savepoint issuer;
reset role;
insert into auth.oauth_clients(id,registration_type,redirect_uris,grant_types,token_endpoint_auth_method)
  values(:'client','dynamic','https://example.invalid/callback','authorization_code,refresh_token','none');
insert into auth.oauth_consents(id,user_id,client_id,scopes,granted_at)
  values(gen_random_uuid(),:'owner',:'client','openid profile',:'stamp');
set local role postgres;
insert into public.agent_workout_permissions(owner_user_id,client_id,granted_at,workout_logging_enabled)
  values(:'owner',:'client',:'stamp',true);
SQL
  cat "$coach_dir/issuer.sql"
  cat <<'SQL'
select 1/((not has_function_privilege('authenticated',
  'app_public.coach_reserve(uuid,text,timestamptz,text,bigint,uuid,bigint,text,boolean)','execute'))::int);
set local role authenticated;
select 1/((app_public.coach_handoff('control:one',:'workout',0,:'client',:'stamp','atlas',1,:'nonce') is not distinct from to_jsonb(:'nonce'::uuid))::int);
select 1/((app_public.coach_ticket(:'nonce') is null)::int);
select 1/((app_public.coach_handoff('control:two',:'workout',0,:'client',:'stamp'::timestamptz
  + interval '1 microsecond','atlas',1,gen_random_uuid()) is null)::int);
select jsonb_set(:'claims'::jsonb,'{exp}',to_jsonb(floor(extract(epoch from clock_timestamp()))::bigint+3))::text as short_claims \gset
set local request.jwt.claims=:'short_claims';
select 1/((app_public.coach_handoff('control:short',:'workout',0,:'client',:'stamp','atlas',1,gen_random_uuid()) is null)::int);
rollback to issuer;
create schema boga_auto;
create table boga_auto.developer_owners as select id user_id,encode(sha256(convert_to(id::text||'|'||lower(email),'UTF8')),'hex') binding
  from auth.users where id=:'owner';
create schema boga_coach;
create function boga_coach.permit(text,bigint) returns boolean language sql as $$select $1='atlas' and $2=1$$;
insert into app_public.sessions(id,owner_user_id,status,started_at,created_at,updated_at,client_updated_at_ms)
  values(:'workout',:'owner','active',1797500000000,1797500000000,1797500000000,1797500000000);
select merge_revision as revision from app_public.sessions where id=:'workout' \gset
SQL
  cat "$coach_dir/receiver.sql"
  cat <<'SQL'
set local role authenticated;
select app_public.coach_challenge('atlas',1,null,'control:one') as challenge \gset
set local role postgres;
select jsonb_build_object('site','atlas','epoch',1,'expires',:expiry,'nonce',:'challenge',
  'issued',floor(extract(epoch from clock_timestamp())*1000)::bigint,
  'digest',encode(sha256(convert_to(coach_proof.binding(:'owner','control:one',:'workout',:revision,:'client',:'stamp')::text,'UTF8')),'hex')) as payload \gset
select jsonb_build_object('payload',:'payload'::jsonb,'mac',coach_proof.mac('atlas',:'payload')) as ticket \gset
savepoint disabled;
alter table coach_proof.challenges disable trigger coach_deadline;
select 1/((coach_proof.consume(:'challenge',:'owner','atlas',1,true,
  floor(extract(epoch from clock_timestamp())*1000)::bigint,:expiry) is null)::int);
rollback to disabled;
set local test.workout=:'workout';
set local test.revision=:'revision';
set local test.client=:'client';
set local test.ticket=:'ticket';
set local role authenticated;
do $$begin
  perform app_public.coach_set_control('control:changed',current_setting('test.workout'),current_setting('test.revision')::bigint,
    current_setting('test.client'),'2026-12-17 00:00:00.123456Z',current_setting('test.ticket')::jsonb);
  raise exception 'Altered action accepted';
exception when raise_exception then if sqlerrm <> 'WORKOUT_PERMISSION_REQUIRED' then raise; end if; end$$;
select 1/((app_public.coach_set_control('control:one',:'workout',:revision,:'client',:'stamp',:'ticket')->>'logging_client_id' is not distinct from :'client')::int);
set constraints all immediate;
set local role postgres;
select merge_revision as next_revision from app_public.sessions where id=:'workout' \gset
set local role authenticated;
select 1/((app_public.workout_set_control('control:two',:'workout',:next_revision)->>'logging_client_id' is null)::int);
select 1/((app_public.coach_set_control('control:one',:'workout',:revision,:'client',:'stamp',null)->>'idempotent_replay' is not distinct from 'true')::int);
set local role postgres;
select 1/((logging_client_id is null)::int) from app_public.sessions where id=:'workout';
rollback;
SQL
} | docker exec -i "$DB_CONTAINER" psql -Xq -f - -U supabase_admin -d postgres -v ON_ERROR_STOP=1 >/dev/null
echo '[agent-api-test] paired authorization, mobile handoff, takeover and replay passed'
