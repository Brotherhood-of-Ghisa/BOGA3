-- Offline Atlas installation only. Run in one transaction with stop-on-error.
-- Enrollment never runs at startup. A restored database must remain quarantined.
set local search_path=pg_catalog;
set local lock_timeout='2s';
do $install$
declare original text;
begin
 if (current_user='postgres' and not pg_is_in_recovery() and boga_authority.bounded()
     and exists(select from boga_authority.status where epoch=0 and protected and not writable and not last_grant)
     and not exists(select from auth.users) and not exists(select from cron.job where active)
     and not exists(select from pg_prepared_xacts)) is not true then
   raise exception 'Expected closed, empty Atlas';
 end if;
 select conname into strict original from pg_constraint
 where conrelid='boga_authority.local_grant'::regclass and contype='c'
   and pg_get_constraintdef(oid) like '%expires_us - issued_us%90000000%';
 execute format('alter table boga_authority.local_grant drop constraint %I',original);
end $install$;
alter table boga_authority.local_grant add constraint checkpoint_duration
 check(not allowed or (epoch>0 and expires_us-issued_us=50000000 and boot is not null and received_at is not null));

create table boga_authority.checkpoint_boot (
 singleton boolean primary key default true check(singleton), started timestamptz not null
);
insert into boga_authority.checkpoint_boot(started) values(pg_postmaster_start_time());
revoke all on boga_authority.checkpoint_boot from public,anon,authenticated,service_role;

-- Owner records are provisioned after this offline installation. Revalidate
-- all five bindings at capture and again when consuming the committed proof.
create function boga_authority.checkpoint_owners() returns text language plpgsql
security invoker set search_path=pg_catalog,pg_temp as $$
begin
 return (
   select encode(sha256(convert_to(string_agg(b.binding,'' order by b.binding collate "C"),'UTF8')),'hex')
   from boga_auto.developer_owners b join auth.users u on u.id=b.user_id join auth.identities i on i.user_id=u.id
   where b.binding=encode(sha256(convert_to(u.id::text||'|'||lower(u.email),'UTF8')),'hex')
    and i.provider='email' and i.provider_id=u.id::text and i.identity_data->>'sub'=u.id::text
    and lower(i.identity_data->>'email')=lower(u.email) and u.email_confirmed_at is not null
    and u.deleted_at is null and not u.is_anonymous and not u.is_sso_user
    and (u.banned_until is null or u.banned_until<=clock_timestamp())
   having count(distinct u.id)=5 and (select count(*) from auth.users)=5
    and (select count(*) from auth.identities)=5 and (select count(*) from boga_auto.developer_owners)=5
 );
end $$;
revoke all on function boga_authority.checkpoint_owners() from public,anon,authenticated,service_role;

-- Only the trusted local adapter may pass a post-commit receipt. A later reply
-- cannot move either deadline. Never re-open an expired epoch by refreshing it.
create or replace function boga_authority.accept(e bigint,issued bigint,expires bigint,writable boolean)
returns boolean language plpgsql security invoker set search_path=pg_catalog as $$
declare l boga_authority.local_grant; ts timestamptz; us bigint;
begin
 select * into strict l from boga_authority.local_grant where singleton for update;
 ts:=clock_timestamp();
 us:=floor(extract(epoch from ts)*1e6)::bigint;
 if (e>0 and e>=l.epoch and issued>l.issued_us and writable is not null
     and (e<>l.epoch or writable=l.allowed)
     and issued between us-12000000 and us+2000000
     and ((not writable and expires=0) or
       (writable and expires=issued+50000000 and issued<=us
        and boga_authority.bounded() and boga_authority.checkpoint_owners() is not null
        and exists(select from boga_authority.checkpoint_boot where singleton and started=pg_postmaster_start_time())
        and ((l.allowed and e=l.epoch and boga_authority.valid(l,ts))
          or (not l.allowed and e>l.epoch))))) is not true
 then raise exception 'Invalid, expired or unenrolled grant';end if;
 update boga_authority.local_grant set epoch=e,issued_us=issued,expires_us=expires,
   boot=pg_postmaster_start_time(),allowed=writable,received_at=ts where singleton;
 return true;
end $$;
revoke all on function boga_authority.accept(bigint,bigint,bigint,boolean) from public,anon,authenticated,service_role;
