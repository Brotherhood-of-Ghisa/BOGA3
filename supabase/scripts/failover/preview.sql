-- Optional installation under the maintenance lock in one transaction.
-- Never install as a migration. All application access starts closed.
set local search_path = pg_catalog;
do $$
declare site text := current_setting('boga.preview_site',true);
begin
 if (current_user='postgres' and site in ('atlas','frankfurt') and not pg_is_in_recovery()
     and to_regclass('boga_auto.developer_owners') is not null
     and not exists(select from auth.users) and not exists(select from auth.sessions)
     and not exists(select from auth.identities) and not exists(select from auth.oauth_consents)
     and not exists(select from cron.job where active)
     and not exists(select from app_public.notification_config where sending_enabled)
     and not exists(select from app_public.sessions)
     and not exists(select from boga_auto.developer_owners)
     and (select count(*) from pg_trigger where tgname='boga_coach_write' and tgenabled='O')=98
     and (select count(*) from pg_trigger where tgname='boga_coach_commit' and tgenabled='O')=98)
    is not true then raise exception 'Expected a closed, empty Preview site';end if;
 if site='atlas' then
   if not exists(select from boga_authority.status where protected and not writable and not last_grant and epoch=0)
   then raise exception 'Atlas must be fenced';end if;
 else
   if (boga_transfer.sealed() and not exists(select from boga_auto.policy where armed)
      and exists(select from boga_authority.decision where singleton and not automatic and phase='atlas'
        and atlas_until<clock_timestamp())) is not true then raise exception 'Controller must be fenced';end if;
 end if;
end $$;

create schema boga_preview;
revoke all on schema boga_preview from public,anon,authenticated,service_role;
create table boga_preview.trial(
 singleton boolean primary key default true check(singleton),
 site text not null check(site in ('atlas','frankfurt')),
 batch text not null check(batch ~ '^[a-f0-9]{32}$'),
 phase text not null default 'closed' check(phase in ('closed','compare','exercise','retired')),
 snapshot_ms bigint check(snapshot_ms>0),
 ends_at timestamptz,
 check(phase in ('closed','retired') or (snapshot_ms is not null and ends_at is not null))
);
alter table boga_preview.trial enable row level security;
revoke all on boga_preview.trial from public,anon,authenticated,service_role;
insert into boga_preview.trial(site,batch) values(current_setting('boga.preview_site'),current_setting('boga.preview_batch'));

-- Five data owners are required for consistency. Access is a separate,
-- initially empty operator decision per phase and owner on each site.
create table boga_preview.admission(
 owner_id uuid primary key references boga_auto.developer_owners(user_id),
 phase text not null check(phase in ('compare','exercise'))
);
alter table boga_preview.admission enable row level security;
revoke all on boga_preview.admission from public,anon,authenticated,service_role;

-- Only a verified maintenance session can open a fresh, populated snapshot.
-- Once in use it can never be reset under clients with queued edits.
create function boga_preview.transition() returns trigger language plpgsql set search_path=pg_catalog as $$
begin
 if (current_user='postgres' and new.site=old.site and new.batch=old.batch and
    (new.phase='retired' or (
     ((old.phase='closed' and new.phase='compare') or
      (old.phase='compare' and new.phase='exercise' and old.snapshot_ms=new.snapshot_ms
       and old.ends_at>clock_timestamp() and new.ends_at<=old.ends_at))
     and (new.phase='compare' or
       (select count(distinct p.id) from app_public.user_profiles p join auth.users u on p.id=u.id)=5)
     and new.snapshot_ms<=extract(epoch from clock_timestamp())*1000
     and new.ends_at>clock_timestamp() and not exists(select from auth.sessions)
     and not exists(select from auth.oauth_consents)
     and not exists(select from cron.job where active)
     and not exists(select from app_public.notification_config where sending_enabled)
     and (select count(*) from auth.users)=5 and (select count(*) from boga_auto.developer_owners)=5
     and (select count(*) from auth.users u join boga_auto.developer_owners d on d.user_id=u.id
      where d.binding=encode(sha256(convert_to(u.id::text||'|'||lower(u.email),'UTF8')),'hex')
       and u.raw_app_meta_data->>'preview_batch'=new.batch and u.raw_app_meta_data->>'preview_mode'=new.phase
       and u.email_confirmed_at is not null and u.deleted_at is null and not u.is_anonymous and not u.is_sso_user
       and (u.banned_until is null or u.banned_until<=clock_timestamp()))=5))) is not true
 then raise exception 'Unsafe Preview transition';end if;
 return new;
end $$;
create trigger check_transition before update on boga_preview.trial for each row execute function boga_preview.transition();

-- Private RPC authority. A public build ID is only a stale-client check.
-- Authentication also requires current membership and an active local login.
create or replace function boga_preview.authorize() returns void language plpgsql security definer
set search_path=pg_catalog,pg_temp as $$
declare t boga_preview.trial; claims jsonb:=auth.jwt(); path text:=current_setting('request.path',true);
begin
 -- Serialize admission of mutating requests with retirement.
 if current_setting('transaction_read_only')='off' then
   select * into strict t from boga_preview.trial where singleton for share;
 else
   select * into strict t from boga_preview.trial where singleton;
 end if;
 if (session_user='authenticator' and current_setting('role',true)='authenticated'
   and claims->>'role'='authenticated' and claims->>'client_id' is null
   and (claims->>'exp')::bigint>extract(epoch from clock_timestamp()) and t.ends_at>clock_timestamp()
   and t.batch=current_setting('request.headers',true)::jsonb->>'x-boga-preview'
   and claims->'app_metadata'->>'preview_batch'=t.batch and claims->'app_metadata'->>'preview_mode'=t.phase
   and exists(select from boga_preview.admission a where a.owner_id=auth.uid() and a.phase=t.phase)
   and exists(select from auth.sessions s join auth.users u on s.user_id=u.id
     join boga_auto.developer_owners d on d.user_id=u.id
     where s.id::text=claims->>'session_id' and u.id=auth.uid() and u.id::text=claims->>'sub'
      and u.raw_app_meta_data->>'preview_batch'=t.batch and u.raw_app_meta_data->>'preview_mode'=t.phase
      and u.email_confirmed_at is not null and u.deleted_at is null and not u.is_anonymous and not u.is_sso_user
      and (u.banned_until is null or u.banned_until<=clock_timestamp())
      and (s.not_after is null or s.not_after>clock_timestamp())
      and d.binding=encode(sha256(convert_to(u.id::text||'|'||lower(u.email),'UTF8')),'hex'))
   and ((t.phase='compare' and t.site='atlas' and path='/rpc/preview_compare')
     or (t.phase='exercise' and (
       (path='/rpc/preview_recovery_route' and (t.site='frankfurt' or
         (t.site='atlas' and to_regclass('boga_preview.activation') is not null)))
       or (path in ('/user_profiles','/user_settings') and current_setting('request.method',true)='GET')
       or path in (
        '/rpc/sync_pull','/rpc/sync_pull_layers','/rpc/sync_push','/rpc/sync_push_incognito',
        '/rpc/exercise_merge_review','/rpc/exercise_merge_save_conflict','/rpc/exercise_merge_save_incognito_conflict',
        '/rpc/exercise_merge_snapshot','/rpc/exercise_merge_status','/rpc/workout_set_control',
        '/rpc/group_list_mine','/rpc/group_get','/rpc/group_workout_share_state')) ))) is not true
 then raise insufficient_privilege;end if;
 if t.site='atlas' and t.phase='exercise' and path<>'/rpc/preview_recovery_route' then
   if not exists(select from boga_authority.status where protected and writable and last_grant)
   then raise insufficient_privilege;end if;
 end if;
end $$;

create function boga_preview.compare() returns jsonb language plpgsql security definer
set search_path=pg_catalog,pg_temp as $$
declare t boga_preview.trial;
begin
 perform boga_preview.authorize();
 select * into strict t from boga_preview.trial where singleton and phase='compare' and site='atlas';
 return (select jsonb_build_object('batch',t.batch,'snapshot',t.snapshot_ms,'owner',auth.uid(),
         'completed',count(*),'latest',max(completed_at)) from app_public.sessions
         where owner_user_id=auth.uid() and deleted_at is null and status='completed' and completed_at is not null);
end $$;

create function app_public.preview_compare() returns jsonb language sql security invoker
set search_path=pg_catalog as $$select boga_preview.compare()$$;
revoke all on function app_public.preview_compare() from public,anon,authenticated,service_role;
revoke all on all functions in schema boga_preview from public,anon,authenticated,service_role;

-- Only the controller exposes a decision. Never change the decision itself.
do $$
begin
 if current_setting('boga.preview_site')='frankfurt' then
  create function boga_preview.route() returns jsonb language plpgsql security definer
  set search_path=pg_catalog,pg_temp as $body$
  declare t boga_preview.trial; decision jsonb;
  begin
   perform boga_preview.authorize();
   select * into strict t from boga_preview.trial where singleton and phase='exercise' and site='frankfurt';
   decision:=boga_pair.current_route();
   if decision is null then return null;end if;
   return decision || jsonb_build_object('preview_batch',t.batch,
     'until',least((decision->>'until')::bigint,floor(extract(epoch from t.ends_at)*1000)::bigint));
  end $body$;
  revoke all on function boga_preview.route() from public,anon,authenticated,service_role;
  create or replace function app_public.preview_recovery_route() returns jsonb language sql security invoker
    set search_path=pg_catalog as $body$select boga_preview.route()$body$;
  revoke all on function app_public.preview_recovery_route() from public,anon,authenticated,service_role;
 end if;
end $$;
