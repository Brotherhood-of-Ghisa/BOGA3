-- Private Frankfurt controller only. Load the three scripts in one transaction
-- after the guarded transfer protocol. Never install via the mobile release path.
set local search_path=pg_catalog;
set local lock_timeout='3s';
do $$
begin
 if current_user<>'postgres' or pg_is_in_recovery() or boga_transfer.sealed() is not true
    or not exists(select from boga_authority.decision where singleton and phase='atlas' and not automatic)
    or exists(select from boga_auto.policy where armed)
    or exists(select from boga_transfer.control) or exists(select from auth.users)
    or to_regprocedure('boga_transfer.promote(bigint)') is null then
   raise exception 'Expected inactive protected standby';
 end if;
end $$;

create schema boga_ops authorization postgres;
revoke all on schema boga_ops from public,anon,authenticated,service_role;
create table boga_ops.admins (
 actor uuid primary key, enabled boolean not null default false,
 totp bytea not null check(octet_length(totp)=32), verifier bytea not null check(octet_length(verifier)=32), last_step bigint not null default 0
);
create table boga_ops.probe (
 singleton boolean primary key default true check(singleton), contact timestamptz,
 started boolean not null default false, last_sample timestamptz, online boolean not null default false
);
insert into boga_ops.probe default values;
create table boga_ops.incidents (
 id uuid primary key default gen_random_uuid(), epoch bigint unique not null,
 destination text not null check(destination in ('frankfurt','atlas')),
 opened timestamptz not null default clock_timestamp(), closed timestamptz,
 last_contact timestamptz, lease_end timestamptz,
 proof jsonb, proof_at timestamptz, revision bigint not null default 0
);
create unique index one_unresolved on boga_ops.incidents((true)) where closed is null;
create table boga_ops.audit (
 seq bigint generated always as identity primary key, at_time timestamptz not null default clock_timestamp(),
 actor uuid, incident uuid references boga_ops.incidents, action text not null, evidence jsonb not null, outcome text not null
);
create table boga_ops.challenges (
 nonce uuid primary key default gen_random_uuid(), incident uuid not null references boga_ops.incidents,
 actor uuid not null references boga_ops.admins, evidence jsonb not null, issued timestamptz not null default clock_timestamp(),
 spent boolean not null default false
);
create unique index one_pending on boga_ops.challenges(actor,incident) where not spent;
create table boga_ops.permit (
 tx xid8 primary key, incident uuid not null, destination text not null, epoch bigint not null, expires timestamptz not null
);
create table boga_ops.outbox (
 id uuid primary key default gen_random_uuid(), incident uuid not null references boga_ops.incidents,
 event text not null check(event in ('hold','contact','resolved','risk')),
 created timestamptz not null default clock_timestamp(), delivered timestamptz,
 claim uuid, leased_until timestamptz, risk jsonb, unique(incident,event),
 check ((event='risk')=(risk is not null))
);

-- Catch legacy and direct transitions as well as administrative ones.
create function boga_ops.guard() returns trigger language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare ticket boga_ops.permit; issue uuid; ts timestamptz:=clock_timestamp();
begin
 if tg_op<>'UPDATE' then raise exception 'Authority record is permanent';end if;
 if new.phase is not distinct from old.phase then
   if new.epoch is distinct from old.epoch or new.automatic is distinct from old.automatic then
     raise exception 'Invalid epoch transition';
   end if;
   if new.atlas_until is distinct from old.atlas_until and
      (old.phase='atlas' and new.atlas_until>ts and new.atlas_until<=ts+interval '90 seconds'
       and exists(select from boga_auto.policy p cross join boga_ops.probe h where p.singleton
        and h.singleton and h.online and h.contact between ts-interval '90 seconds' and ts
        and p.armed and p.misses=0 and p.incident is null and p.route_epoch=old.epoch
        and (old.atlas_until>ts or not h.started and p.activated between ts-interval '5 minutes' and ts))) is not true then
     raise exception 'Renewal suspended';
   elsif new.atlas_until is distinct from old.atlas_until then update boga_ops.probe set started=true;
   end if;
   return new;
 end if;
 if new.epoch is distinct from old.epoch+1 then raise exception 'Invalid epoch transition';end if;
 if new.phase='hold' and old.phase in ('atlas','frankfurt') and not new.automatic then
   insert into boga_ops.incidents(epoch,destination,last_contact,lease_end)
   select new.epoch,case when old.phase='atlas' then 'frankfurt' else 'atlas' end,contact,old.atlas_until
   from boga_ops.probe where singleton returning id into strict issue;
   insert into boga_ops.outbox(incident,event) values(issue,'hold');
   insert into boga_ops.audit(incident,action,evidence,outcome)
   values(issue,'hold',jsonb_build_object('source',old.phase,'epoch',new.epoch,'expiry',old.atlas_until),'held');
   return new;
 end if;
 delete from boga_ops.permit where tx=pg_current_xact_id() returning * into ticket;
 if (old.phase='hold' and ticket.epoch=old.epoch and ticket.destination=new.phase
   and ticket.expires>clock_timestamp() and new.automatic=(new.phase='frankfurt')
   and exists(select from boga_ops.incidents where id=ticket.incident and epoch=old.epoch and closed is null)) is not true
 then raise exception 'Fresh administrator approval required';end if;
 return new;
end $$;
create trigger decision_guard before insert or update or delete on boga_authority.decision
 for each row execute function boga_ops.guard();
alter table boga_authority.decision enable always trigger decision_guard;

-- The external probe has exactly two capabilities: read the epoch and
-- report reachability. No response from the probe means no new leases.
create function boga_ops.epoch() returns bigint language sql security definer set search_path=pg_catalog,pg_temp as $$
 select epoch from boga_authority.decision where singleton and phase in ('atlas','hold')
$$;
create function boga_ops.tick(expected bigint, sampled timestamptz, reachable boolean) returns text
language plpgsql security definer set search_path=pg_catalog,pg_temp set lock_timeout='2s' as $$
declare d boga_authority.decision; p boga_auto.policy; h boga_ops.probe; ts timestamptz; good boolean; n int;
begin
 if pg_catalog.pg_my_temp_schema()<>0 then raise insufficient_privilege;end if;
 select * into strict d from boga_authority.decision where singleton for update;
 select * into strict p from boga_auto.policy where singleton for update;
 select * into strict h from boga_ops.probe where singleton for update;
 ts:=clock_timestamp();
 if (d.epoch=expected and d.phase in ('atlas','hold') and p.armed and not d.automatic
    and reachable is not null and sampled between ts-interval '15 seconds' and ts+interval '1 second'
    and (h.last_sample is null or h.last_sample<=sampled-interval '20 seconds')) is not true
 then return 'ignored';end if;
 update boga_ops.probe set last_sample=sampled,online=reachable,contact=case when reachable then ts else contact end;
 if d.phase='hold' then
   update boga_auto.policy set last_tick=ts where singleton;
   if reachable and not h.online then
     update boga_ops.incidents set revision=revision+1 where epoch=expected and closed is null;
     update boga_ops.challenges set spent=true where not spent
       and incident=(select id from boga_ops.incidents where epoch=expected and closed is null);
     insert into boga_ops.outbox(incident,event)
       select id,'contact' from boga_ops.incidents where epoch=expected and closed is null on conflict do nothing;
   end if;
   if not reachable then
     update boga_ops.incidents set proof=null,revision=revision+1 where closed is null and proof is not null;
   end if;
   return 'hold';
 end if;
 good:=reachable and boga_transfer.bound() and exists(select from boga_transfer.control c where c.enabled
   and to_timestamp(c.source_us/1000000.0) between ts-interval '5 minutes' and c.verified_at and c.verified_at<=ts);
 n:=case when h.started and (d.atlas_until is null or d.atlas_until<=ts) then 3
   when good then 0 when h.last_sample is null or h.last_sample<ts-interval '90 seconds' then 1 else least(3,p.misses+1) end;
 update boga_auto.policy set last_tick=ts,misses=n where singleton;
 if n<3 then return case when n=0 then 'current' else 'warning' end;end if;
 update boga_authority.decision set phase='hold',epoch=expected+1,changed_at=ts,sid=null,permit_until=null where singleton;
 insert into boga_authority.history values(expected+1,'hold',ts);
 update boga_auto.policy set incident=expected+1,held_at=ts,reason='administrator_review' where singleton;
 return 'hold';
end $$;

-- A maintenance operator stops the Frankfurt writer before any reverse copy.
-- Stopping a writer never starts its replacement.
create function boga_ops.hold_return(expected bigint) returns void language plpgsql set search_path=pg_catalog,pg_temp as $$
declare d boga_authority.decision; ts timestamptz;
begin
 if pg_catalog.pg_my_temp_schema()<>0 then raise insufficient_privilege;end if;
 select * into strict d from boga_authority.decision where singleton for update;
 if (current_user='postgres' and d.phase='frankfurt' and d.automatic and d.epoch=expected
     and boga_transfer.bound() and boga_ops.idle()) is not true then raise exception 'Drain Frankfurt first';end if;
 ts:=clock_timestamp();
 update boga_authority.decision set phase='hold',epoch=expected+1,automatic=false,changed_at=ts where singleton;
 insert into boga_authority.history values(expected+1,'hold',ts);
 update boga_auto.policy set incident=expected+1,held_at=ts,reason='return_review' where singleton;
end $$;
revoke all on all functions in schema boga_ops from public,anon,authenticated,service_role;
