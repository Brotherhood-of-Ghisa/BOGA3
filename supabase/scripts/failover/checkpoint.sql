-- Frankfurt only, in the private controller installation transaction, after delivery.sql.
-- No bounds are installed. Only the independent maintenance authority may attest
-- a clock and persistence envelope for a specific epoch and finite interval.
set local search_path=pg_catalog;
set local lock_timeout='2s';
do $install$
begin
 if (current_user='postgres' and not pg_is_in_recovery() and boga_transfer.sealed()
     and not exists(select from auth.users) and not exists(select from boga_auto.policy where armed)
     and not exists(select from boga_transfer.control) and not exists(select from cron.job where active)
     and exists(select from pg_roles where rolname='boga_developer_sender' and not rolcanlogin
       and not rolsuper and not rolcreaterole and not rolcreatedb and not rolbypassrls)
     and exists(select from pg_trigger where tgrelid='boga_authority.decision'::regclass
       and tgname='decision_guard' and tgenabled='A' and tgfoid='boga_ops.guard()'::regprocedure)) is not true
 then raise exception 'Expected closed controller and offline sender';end if;
end $install$;

-- Both endpoints are conservative UTC bounds, after controller clock uncertainty.
create table boga_ops.timing (
 epoch bigint primary key, observed timestamptz not null, valid_until timestamptz not null,
 capture_error_us bigint not null check(capture_error_us between 0 and 1000000),
 writer_error_us bigint not null check(writer_error_us between 0 and 1000000),
 completion_us bigint not null check(completion_us=15000000),
 persistence_us bigint not null check(persistence_us between 0 and 3000000),
 check(isfinite(observed) and isfinite(valid_until) and valid_until>observed)
);
create table boga_ops.renewal (
 epoch bigint primary key, issued_tx xid8 not null, seq bigint not null, checkpoint text not null,
 receipt text not null, source_us bigint not null, latest_commit_us bigint not null
);
revoke all on boga_ops.timing,boga_ops.renewal from public,anon,authenticated,service_role,boga_developer_sender;

-- Preserve the existing empty-lease surrender and terminal transfer APIs. The
-- previous standalone renewal cannot issue write permission, even on a fresh tip.
create function boga_ops.require_checkpoint() returns trigger language plpgsql security definer
set search_path=pg_catalog,pg_temp as $$
begin
 if new.phase='atlas' and old.phase='atlas' and new.atlas_until is distinct from old.atlas_until
 and not exists(select from boga_ops.renewal r where r.epoch=new.epoch and r.issued_tx=pg_current_xact_id()
   and new.last_issued=to_timestamp(r.source_us/1e6)
   and new.atlas_until=to_timestamp((r.source_us+50000000)/1e6))
 then raise exception 'Checkpoint required';end if;
 return new;
end $$;
create trigger checkpoint_guard before update on boga_authority.decision for each row execute function boga_ops.require_checkpoint();
alter table boga_authority.decision enable always trigger checkpoint_guard;

create function boga_ops.authorized_sample(g bigint, captured bigint, ts timestamptz)
returns boolean language sql set search_path=pg_catalog,pg_temp as $$
 select current_setting('synchronous_commit')='on' and current_setting('fsync')='on'
  and not pg_is_in_recovery() and current_setting('transaction_isolation')='read committed'
  and ts between to_timestamp(captured/1e6) and to_timestamp(captured/1e6)+interval '12 seconds'
  and exists(select from boga_ops.timing where epoch=g and observed<=to_timestamp(captured/1e6)-interval '1 second'
    and valid_until>=to_timestamp(captured/1e6)+interval '60 seconds')
  and exists(select from boga_auto.policy where singleton and armed and route_epoch=g and misses=0 and incident is null)
  and exists(select from boga_ops.probe where singleton and online and contact between ts-interval '90 seconds' and ts)
  and not exists(select from boga_ops.incidents where closed is null)
  and not exists(select from pg_prepared_xacts)
  and boga_transfer.bound()
$$;

-- Normal exchange only. apply_frame checks the prior chain, the complete
-- manifest, counters, owners and guards under the same locked decision.
create function boga_ops.exchange(g bigint, n integer, captured bigint, prior text,
 hashes jsonb, deltas jsonb, floors jsonb, ack text, owners text)
returns void language plpgsql security definer set search_path=pg_catalog,pg_temp set lock_timeout='2s' as $$
declare d boga_authority.decision; prev boga_ops.renewal; frame jsonb; ts timestamptz;
begin
 if session_user<>'boga_developer_sender' or pg_my_temp_schema()<>0 then raise insufficient_privilege;end if;
 select * into strict d from boga_authority.decision where singleton for update;
 select * into prev from boga_ops.renewal where epoch=g;
 if (d.phase='atlas' and d.epoch=g and not d.automatic and d.stopped_at is null
   and owners=(select encode(sha256(convert_to(string_agg(binding,'' order by binding collate "C"),'UTF8')),'hex')
     from boga_auto.developer_owners)
   and boga_ops.authorized_sample(g,captured,clock_timestamp())) is not true
 then raise exception 'Inactive or stale exchange';end if;
 frame:=boga_transfer.apply_frame(g,n,captured,prior,hashes,deltas,floors,false,ack);
 if frame->>'replay'='true' then
   if (prev.seq=n and prev.receipt=ack and prev.source_us=captured and prev.checkpoint=frame->>'checkpoint') is not true
   then raise exception 'Replay lacks grant';end if;
   return;
 end if;
 ts:=clock_timestamp();
 if (boga_ops.authorized_sample(g,captured,ts) and to_timestamp(captured/1e6)>d.last_issued
  and ((prev.seq is null and exists(select from boga_ops.probe where singleton and not started)
         and d.atlas_until<=ts)
    or (prev.seq+1=n and prev.checkpoint=prior and prev.source_us<captured
      and d.atlas_until=to_timestamp((prev.source_us+50000000)/1e6)
      and ts<d.atlas_until-interval '10 seconds'))) is not true
 then raise exception 'Discontinuous exchange';end if;

 -- Admission ends 40s after capture. Reserve 1s writer skew, 15s completion
 -- and 3s persistence. The earliest capture can be 1s before its timestamp.
 insert into boga_ops.renewal as old values(g,pg_current_xact_id(),n,frame->>'checkpoint',ack,captured,captured+59000000)
 on conflict(epoch) do update set issued_tx=excluded.issued_tx,seq=excluded.seq,checkpoint=excluded.checkpoint,
   receipt=excluded.receipt,source_us=excluded.source_us,
   latest_commit_us=greatest(old.latest_commit_us,excluded.latest_commit_us);
 update boga_authority.decision set last_issued=to_timestamp(captured/1e6),
   atlas_until=to_timestamp((captured+50000000)/1e6),renewals=renewals+1 where singleton;

 -- Only previous nonterminal frames of this epoch. Keep eight, all possible
 -- outstanding permissions, and the baseline referenced by the policy.
 delete from boga_transfer.marks m using boga_transfer.checkpoints cp
 where m.n=cp.seq and cp.origin='atlas' and cp.source_epoch=g and not m.final
   and m.n<=exchange.n-8 and m.source_us<captured-60000000
   and not exists(select from boga_auto.policy where checkpoint_hash=cp.checkpoint);
 delete from boga_transfer.checkpoints cp where cp.origin='atlas' and cp.source_epoch=g and cp.seq<=exchange.n-8
   and not exists(select from boga_transfer.marks m where m.n=cp.seq)
   and not exists(select from boga_auto.policy where checkpoint_hash=cp.checkpoint);
end $$;

-- Separate read after COMMIT. Neither proof lookup nor replay changes the grant.
create function boga_ops.checkpoint_proof(g bigint, seqno bigint, ack text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp set lock_timeout='2s' as $$
declare d boga_authority.decision; r boga_ops.renewal;
begin
 if session_user<>'boga_developer_sender' or pg_my_temp_schema()<>0 then raise insufficient_privilege;end if;
 select * into strict d from boga_authority.decision where singleton for share;
 select * into strict r from boga_ops.renewal where epoch=g;
 if (r.issued_tx<>pg_current_xact_id() and r.seq=seqno and r.receipt=ack and d.epoch=g
  and d.phase='atlas' and not d.automatic and d.atlas_until=to_timestamp((r.source_us+50000000)/1e6)
  and r.latest_commit_us<=r.source_us+59000000 and boga_ops.authorized_sample(g,r.source_us,clock_timestamp())
  and exists(select from boga_transfer.control c where c.enabled and c.checkpoint=r.checkpoint and c.source_us=r.source_us)
 ) is not true then raise exception 'No current committed grant';end if;
 return jsonb_build_object('epoch',g,'n',r.seq,'source_us',r.source_us,'expires',r.source_us+50000000,
   'checkpoint',r.checkpoint,'receipt',r.receipt);
end $$;
revoke all on all functions in schema boga_ops from public,anon,authenticated,service_role,boga_developer_sender;
grant usage on schema boga_ops to boga_developer_sender;
grant execute on function boga_ops.exchange(bigint,integer,bigint,text,jsonb,jsonb,jsonb,text,text),
 boga_ops.checkpoint_proof(bigint,bigint,text) to boga_developer_sender;
