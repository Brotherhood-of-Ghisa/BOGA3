-- Optional Frankfurt installation after checkpoint.sql, before provisioning.
-- This controller consumes independent isolation evidence. It cannot isolate
-- another host by itself. Keep the witness offline until that barrier exists.
set local search_path=pg_catalog;
set local lock_timeout='2s';
do $install$
begin
 if (current_user='postgres' and not pg_is_in_recovery() and boga_transfer.sealed()
  and not exists(select from auth.users) and not exists(select from boga_auto.policy where armed)
  and not exists(select from boga_transfer.control) and not exists(select from boga_ops.renewal)
  and exists(select from pg_roles r where rolname='boga_incident_fence' and not rolcanlogin
   and not rolsuper and not rolcreaterole and not rolcreatedb and not rolbypassrls and not rolreplication
   and not exists(select from pg_auth_members m where r.oid in (m.roleid,m.member)))) is not true
 then raise exception 'Expected inactive checkpoint controller and independent offline witness';end if;
end $install$;

create table boga_ops.isolation (
 incident uuid primary key references boga_ops.incidents, generation bigint unique not null check(generation>0),
 revision bigint not null, observed timestamptz not null, boot timestamptz not null,
 proof jsonb not null, withdrawn boolean not null default false
);
create table boga_ops.activations (
 writer_epoch bigint primary key, incident uuid unique not null references boga_ops.incidents,
 accepted jsonb not null, activated timestamptz not null, boot timestamptz not null
);
revoke all on boga_ops.isolation,boga_ops.activations from public,anon,authenticated,service_role,
 boga_incident_mail,boga_incident_web,boga_developer_sender,boga_incident_observer,boga_incident_fence;

-- A clock reading, last contact or receipt age alone cannot bound a lost write.
-- Account for every issued grant, including replies lost before Atlas saw them.
create function boga_ops.loss_window(issue uuid) returns jsonb language plpgsql
set search_path=pg_catalog,pg_temp set timezone='UTC' as $$
declare i boga_ops.incidents; d boga_authority.decision; r boga_ops.renewal; c boga_transfer.control;
 cp boga_transfer.checkpoints; m boga_transfer.marks; ts timestamptz; src timestamptz; low bigint; gap bigint;
begin
 select * into strict d from boga_authority.decision where singleton for update;
 select * into i from boga_ops.incidents where id=issue and closed is null for update;
 if not found or i.destination<>'frankfurt' or d.phase<>'hold' then return null;end if;
 select * into r from boga_ops.renewal where epoch=i.epoch-1 for share;
 select * into c from boga_transfer.control where singleton for update;
 select * into cp from boga_transfer.checkpoints order by seq desc limit 1 for share;
 select * into m from boga_transfer.marks where n=cp.seq for share;
 ts:=clock_timestamp(); src:=to_timestamp(r.source_us/1e6);
 low:=r.source_us-1000000;
 gap:=r.latest_commit_us-low;
 if (current_setting('synchronous_commit')='on' and current_setting('fsync')='on'
   and current_setting('transaction_isolation')='read committed' and not pg_is_in_recovery()
   and d.epoch=i.epoch and not d.automatic and d.stopped_at is null and d.stopped_hash is null
   and i.proof is null and d.last_issued=src and d.atlas_until=src+interval '50 seconds'
   and i.lease_end=d.atlas_until and d.atlas_until+interval '30 seconds'<=ts
   and exists(select from boga_auto.policy p where p.singleton and p.armed and p.incident=i.epoch
    and p.route_epoch=r.epoch and p.armed_at<=p.held_at and p.held_at>=d.changed_at
    and p.misses>=3 and p.held_at+interval '120 seconds'<=ts and p.checkpoint_at<=src
    and p.last_tick between ts-interval '90 seconds' and ts)
   and exists(select from boga_ops.probe where singleton and started and not online
    and last_sample between ts-interval '90 seconds' and ts and contact>=i.last_contact and contact<last_sample)
   and exists(select from boga_ops.timing where epoch=r.epoch and observed<=src-interval '1 second'
    and valid_until>=src+interval '60 seconds')
   and exists(select from pg_trigger where tgrelid='boga_authority.decision'::regclass
    and tgname='checkpoint_guard' and tgenabled='A' and tgfoid='boga_ops.require_checkpoint()'::regprocedure)
   and r.latest_commit_us>=r.source_us+59000000 and gap between 0 and 60000000
   and c.enabled and c.drained_epoch is null and c.drained_at is null
   and c.source_us=r.source_us and c.checkpoint=r.checkpoint and c.verified_at<=i.opened
   and cp.origin='atlas' and cp.source_epoch=r.epoch and cp.seq=r.seq and cp.checkpoint=r.checkpoint
   and cp.applied between src and c.verified_at and not m.final and m.receipt=r.receipt and m.source_us=r.source_us
   and cp.checkpoint=boga_transfer.fingerprint(jsonb_build_array(cp.origin,cp.source_epoch,cp.seq,cp.previous,cp.manifest))
   and exists(select from boga_transfer.checkpoints where seq=cp.seq-1 and checkpoint=cp.previous)
   and exists(select from boga_transfer.state where epoch=cp.seq)
   and not exists(select from boga_transfer.inbox) and (select count(*) from boga_transfer.policy)=98
   and (select count(*) from boga_transfer.policy where move)=91
   and (select count(*) from jsonb_object_keys(cp.manifest))=91 and (select count(*) from jsonb_object_keys(m.floors))=10
   and boga_transfer.bound() and boga_ops.idle()
   and cp.manifest=boga_transfer.manifest(true) and m.floors=boga_transfer.next_values()) is not true
 then return null;end if;
 return jsonb_build_object('incident',issue,'epoch',i.epoch::text,'checkpoint',cp.checkpoint,
   'receipt',m.receipt,'earliestUs',low::text,'latestUs',r.latest_commit_us::text,'lossUs',gap);
end $$;

-- The witness must supply its own independently retained grant watermark,
-- durable checkpoint and immutable quarantine record, never just a health result.
create function boga_ops.certify_loss(issue uuid, serial bigint, observed_us bigint, certificate jsonb)
returns void language plpgsql security definer set search_path=pg_catalog,pg_temp set timezone='UTC' set lock_timeout='2s' as $$
declare risk jsonb; i boga_ops.incidents; ts timestamptz; sampled timestamptz; seal text;
begin
 if session_user<>'boga_incident_fence' or pg_my_temp_schema()<>0 then raise insufficient_privilege;end if;
 risk:=boga_ops.loss_window(issue);
 select * into strict i from boga_ops.incidents where id=issue and closed is null for update;
 ts:=clock_timestamp(); sampled:=to_timestamp(observed_us/1e6); seal:=certificate->>'seal';
 if (risk is not null and serial>coalesce((select max(generation) from boga_ops.isolation),0)
  and sampled between greatest(i.opened,ts-interval '15 seconds') and ts
  and sampled-interval '1 second'>to_timestamp((risk->>'latestUs')::bigint/1e6)
  -- A contact during hold invalidates prior isolation. A new attestation
  -- must follow the next observed loss, even if the checkpoint is unchanged.
  and exists(select from boga_ops.probe where singleton and not online and sampled>=last_sample and sampled>contact)
  and seal~'^[a-f0-9]{64}$'
  and certificate=jsonb_build_object('risk',risk,'seal',seal,'powerIsolated',true,'credentialsRevoked',true,
    'restoreQuarantined',true,'workersStopped',true,'commitsSettled',true,'ledgerComplete',true,
    'checkpointDurable',true,'clocksBounded',true,'deliveriesReconciled',true)) is not true
 then raise exception 'Isolation or checkpoint unverified';end if;
 insert into boga_ops.isolation(incident,generation,revision,observed,boot,proof)
 values(issue,serial,i.revision,sampled,pg_postmaster_start_time(),certificate)
 on conflict(incident) do update set generation=excluded.generation,observed=excluded.observed,
   revision=excluded.revision,boot=excluded.boot,proof=excluded.proof,withdrawn=false;
 update boga_ops.challenges set spent=true where incident=issue and not spent;
 insert into boga_ops.outbox(incident,event,risk) values(issue,'risk',risk) on conflict(incident,event) do nothing;
end $$;

create function boga_ops.withdraw_loss(issue uuid) returns void language plpgsql security definer
set search_path=pg_catalog,pg_temp set lock_timeout='2s' as $$
begin
 if session_user<>'boga_incident_fence' or pg_my_temp_schema()<>0 then raise insufficient_privilege;end if;
 perform 1 from boga_authority.decision where singleton for update;
 update boga_ops.isolation set withdrawn=true where incident=issue;
 update boga_ops.challenges set spent=true where incident=issue and not spent;
end $$;

create or replace function boga_ops.review_state(issue uuid) returns jsonb language plpgsql
set search_path=pg_catalog,pg_temp set timezone='UTC' as $$
declare e jsonb; risk_value jsonb; f boga_ops.isolation; notified timestamptz; verified boolean; ts timestamptz;
begin
 e:=boga_ops.evidence(issue);
 if e is null or e->>'destination'<>'frankfurt' or e->>'online'='true' or e->>'ack'='true' then return e;end if;
 risk_value:=boga_ops.loss_window(issue);
 if risk_value is null then return e;end if;
 select * into f from boga_ops.isolation where incident=issue for share;
 select delivered into notified from boga_ops.outbox o where incident=issue and event='risk'
   and o.risk=risk_value for share;
 ts:=clock_timestamp();
 verified:=not f.withdrawn and f.revision=(e->>'revision')::bigint and f.proof->'risk'=risk_value
   and exists(select from boga_ops.probe where singleton and not online and f.observed>contact)
   and f.boot=pg_postmaster_start_time() and f.observed between ts-interval '90 seconds' and ts;
 return e||jsonb_build_object('mode','emergency','risk',risk_value,'isolation',verified is true,
   'seal',f.proof->>'seal','generation',f.generation::text,'proofAt',f.observed,'notified',notified,
   'integrity',true,'ready',(verified and notified<=ts and e->>'fenced'='true'
    and e->>'accounts'='true' and e->>'workers'='true') is true);
end $$;

-- Called only inside transition(), after table locks, exact evidence comparison
-- and the single-use permit. Do not manufacture a drain, stop hash or final mark.
create or replace function boga_ops.emergency_promote(evidence jsonb) returns void language plpgsql
set search_path=pg_catalog,pg_temp as $$
declare issue uuid:=(evidence->>'id')::uuid; g bigint:=(evidence->>'epoch')::bigint; ts timestamptz;
begin
 if (evidence->>'destination'='frankfurt' and evidence->>'mode'='emergency' and evidence->>'ready'='true'
  and evidence->'risk'=boga_ops.loss_window(issue) and exists(select from boga_ops.permit where tx=pg_current_xact_id()
   and incident=issue and destination='frankfurt' and epoch=g and expires>clock_timestamp())) is not true
 then raise exception 'Invalid emergency decision';end if;
 ts:=clock_timestamp();
 insert into boga_ops.activations values(g+1,issue,evidence,ts,pg_postmaster_start_time());
 update boga_transfer.control set enabled=false where singleton;
 update boga_authority.decision set phase='frankfurt',epoch=g+1,automatic=true,changed_at=ts,
   sid=null,permit_until=null where singleton;
 insert into boga_authority.history values(g+1,'frankfurt',ts);
 update boga_auto.policy set route_epoch=g+1,activated=ts,checkpoint_at=(evidence->>'sourceAt')::timestamptz,
   checkpoint_hash=evidence->>'checkpoint',method='emergency',reason='approved_emergency',incident=null,held_at=null where singleton;
end $$;

-- Keep normal zero-loss routing unchanged. Emergency routing requires the
-- committed decision and audit, an unchanged witness and the enrolled boot.
create function boga_ops.active_loss() returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
 select a.accepted from boga_ops.activations a join boga_ops.isolation f on f.incident=a.incident
  join boga_ops.incidents i on i.id=a.incident join boga_authority.decision d on d.epoch=a.writer_epoch
  cross join boga_auto.policy p cross join boga_transfer.control c
 where d.singleton and p.singleton and c.singleton and not c.enabled and p.armed and p.method='emergency'
  and d.phase='frankfurt' and d.automatic and d.changed_at=a.activated and p.activated=a.activated
  and d.atlas_until+interval '30 seconds'<=d.changed_at and a.activated<=clock_timestamp()
  and p.route_epoch=d.epoch and p.checkpoint_hash=c.checkpoint and c.checkpoint=a.accepted->>'checkpoint'
  and p.checkpoint_at=to_timestamp(c.source_us/1e6) and a.boot=pg_postmaster_start_time()
  and not f.withdrawn and f.generation::text=a.accepted->>'generation' and f.proof->'risk'=a.accepted->'risk'
  and i.closed is not null and i.epoch+1=d.epoch and i.destination='frankfurt'
  and exists(select from boga_ops.audit where incident=i.id and outcome='approved' and action='accept_loss'
   and evidence->'observed'=a.accepted and evidence->'requested'=a.accepted)
$$;

alter function boga_coach.current_writer() rename to regular_writer;
revoke all on function boga_coach.regular_writer() from public,anon,authenticated,service_role;
create function boga_coach.current_writer() returns jsonb language plpgsql security definer
set search_path=pg_catalog,pg_temp as $$
declare d boga_authority.decision;
begin
 select * into strict d from boga_authority.decision where singleton for share;
 if not exists(select from boga_auto.policy where singleton and method='emergency') then
   return boga_coach.regular_writer();
 end if;
 if boga_transfer.bound() and boga_ops.active_loss() is not null then
   return jsonb_build_object('writer','frankfurt','epoch',d.epoch);
 end if;
 return null;
end $$;
revoke all on function boga_coach.current_writer() from public,anon,authenticated,service_role;

-- Preserve the original replay cutoff even after a long wait for approval.
-- Version 3 requires explicit support by paired clients. No host is supplied.
alter function boga_pair.current_route() rename to regular_route;
revoke all on function boga_pair.regular_route() from public,anon,authenticated,service_role;
create function boga_pair.current_route() returns jsonb language plpgsql security definer
set search_path=pg_catalog,pg_temp as $$
declare enrolled_sid uuid; d boga_authority.decision; a jsonb; ts timestamptz; deadline timestamptz;
begin
 select * into strict d from boga_authority.decision where singleton for share;
 if not exists(select from boga_auto.policy where singleton and method='emergency') then
   return boga_pair.regular_route();
 end if;
 enrolled_sid:=boga_pair.owner_session();
 if enrolled_sid is null or not exists(select from boga_auto.enrolled r where r.sid=enrolled_sid
    and r.owner_id=auth.uid() and r.at_time<d.changed_at)
    or boga_coach.current_writer() is distinct from jsonb_build_object('writer','frankfurt','epoch',d.epoch)
 then return null;end if;
 a:=boga_ops.active_loss();
 ts:=clock_timestamp();
 deadline:=least(ts+interval '15 seconds',to_timestamp((auth.jwt()->>'exp')::bigint));
 if a is null or deadline<=ts then return null;end if;
 return jsonb_build_object('version',3,'writer','frankfurt','epoch',d.epoch,'owner',auth.uid(),
   'activated',floor(extract(epoch from d.changed_at)*1000)::bigint,
   'checkpoint',floor(extract(epoch from (a->>'sourceAt')::timestamptz)*1000)::bigint,
   'acceptance',boga_transfer.fingerprint(a),'lossUs',a->'risk'->'lossUs',
   'now',floor(extract(epoch from ts)*1000)::bigint,'until',floor(extract(epoch from deadline)*1000)::bigint);
end $$;
revoke all on function boga_pair.current_route() from public,anon,authenticated,service_role;
-- Leave both discovery functions closed until separate paired commissioning.
revoke all on function app_public.preview_recovery_route() from public,anon,authenticated,service_role;
revoke all on all functions in schema boga_ops from public,anon,authenticated,service_role,boga_incident_fence;
grant usage on schema boga_ops to boga_incident_fence;
grant execute on function boga_ops.certify_loss(uuid,bigint,bigint,jsonb),boga_ops.withdraw_loss(uuid) to boga_incident_fence;
