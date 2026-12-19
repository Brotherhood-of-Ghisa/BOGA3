-- Optional controller extension after emergency.sql, before provisioning.
-- Rebuild only a replacement cluster. Never turn a non-final mark into a drain.
set local search_path=pg_catalog;
do $$
begin
 if (current_user='postgres' and not pg_is_in_recovery() and boga_transfer.sealed()
     and not exists(select from auth.users) and not exists(select from boga_auto.policy where armed)
     and not exists(select from boga_transfer.control) and not exists(select from boga_ops.activations)
     and exists(select from pg_roles where rolname='boga_incident_fence' and not rolcanlogin)) is not true
 then raise exception 'Expected closed emergency installation';end if;
end $$;

-- Carry the original authorization through the return hold. A stale restore,
-- changed receipt, withdrawn fence or controller restart invalidates the chain.
create function boga_ops.rebuild_anchor() returns text language sql stable set search_path=pg_catalog as $$
 select boga_transfer.fingerprint(a.accepted)
 from boga_authority.decision d join boga_ops.activations a on a.writer_epoch=d.epoch-1
 join boga_ops.incidents old on old.id=a.incident and old.epoch=a.writer_epoch-1
 join boga_ops.isolation f on f.incident=a.incident
 join boga_ops.incidents i on i.epoch=d.epoch and i.closed is null
 cross join boga_auto.policy p cross join boga_transfer.control c
 join boga_transfer.checkpoints cp on cp.checkpoint=c.checkpoint
 join boga_transfer.marks m on m.n=cp.seq
 where d.singleton and p.singleton and c.singleton and d.phase='hold' and not d.automatic
 and d.stopped_hash is null and d.stopped_at is null and not c.enabled
 and c.drained_epoch is null and c.drained_at is null and not m.final
 and cp.seq=(select max(seq) from boga_transfer.checkpoints) and cp.origin='atlas'
 and cp.source_epoch=a.writer_epoch-2 and cp.checkpoint=a.accepted->>'checkpoint'
 and m.receipt=a.accepted->>'receipt' and c.source_us=m.source_us
 and p.armed and p.method='emergency' and p.incident=d.epoch and p.route_epoch=a.writer_epoch
 and p.checkpoint_hash=c.checkpoint and p.checkpoint_at=to_timestamp(c.source_us/1e6)
 and p.activated=a.activated and a.activated<i.opened and old.closed is not null
 and i.destination='atlas' and old.destination='frankfurt' and a.boot=pg_postmaster_start_time()
 and not f.withdrawn and f.generation::text=a.accepted->>'generation' and f.proof->'risk'=a.accepted->'risk'
 and f.proof->>'seal'=a.accepted->>'seal'
 and exists(select from boga_ops.audit where incident=a.incident and outcome='approved' and action='accept_loss'
   and evidence->'observed'=a.accepted and evidence->'requested'=a.accepted)
$$;

-- Invalidate the previous proof before inspecting a new target or ledger.
-- An interrupted copy or failing verification must leave nothing approvable.
create function boga_ops.begin_rebuild(issue uuid, expected bigint, anchor text)
returns bigint language plpgsql set search_path=pg_catalog,pg_temp as $$
declare attempt bigint;
begin
 if current_user<>'postgres' or pg_my_temp_schema()<>0 then raise insufficient_privilege;end if;
 perform 1 from boga_authority.decision where singleton for update;
 if anchor is null or boga_ops.rebuild_anchor() is distinct from anchor then raise exception 'Stale activation';end if;
 update boga_ops.incidents set proof=null,proof_at=null,revision=revision+1
   where id=issue and epoch=expected and closed is null and destination='atlas'
   returning revision into strict attempt;
 update boga_ops.challenges set spent=true where incident=issue and not spent;
 return attempt;
end $$;

-- The maintenance runner has independently read both held databases. Pin its
-- observed copy, the replacement identity and the external reconciliation record.
create function boga_ops.record_rebuild(doc jsonb) returns text language plpgsql set search_path=pg_catalog,pg_temp as $$
declare i boga_ops.incidents; ts timestamptz; stamp jsonb; snapshot text;
begin
 if current_user<>'postgres' or pg_my_temp_schema()<>0 then raise insufficient_privilege;end if;
 perform 1 from boga_authority.decision where singleton for update;
 select * into strict i from boga_ops.incidents where closed is null for update;
 snapshot:=boga_transfer.fingerprint(jsonb_build_array(boga_transfer.manifest(true),boga_transfer.next_values()));
 ts:=clock_timestamp();
 if (i.id=(doc->>'incident')::uuid and i.epoch=(doc->>'epoch')::bigint and i.destination='atlas'
  and i.proof is null and i.revision=(doc->>'attempt')::bigint
  and boga_ops.rebuild_anchor()=doc->>'anchor' and boga_transfer.bound() and boga_ops.idle()
  and snapshot=boga_transfer.fingerprint(jsonb_build_array(doc->'hashes',doc->'floors'))
  and doc->>'target'~'^[a-f0-9]{64}$' and doc->>'ledger'~'^[a-f0-9]{64}$'
  and to_timestamp((doc->>'us')::bigint/1e6) between greatest(i.opened,ts-interval '15 seconds') and ts
  and exists(select from boga_ops.probe where online and contact between i.opened and ts)
  and doc->'owners'=(select jsonb_agg(binding order by binding) from boga_auto.developer_owners)) is not true
 then raise exception 'Unverified replacement';end if;
 stamp:=jsonb_build_object('incident',i.id,'revision',i.revision+1,'snapshot',snapshot,'anchor',doc->>'anchor',
    'target',doc->>'target','ledger',doc->>'ledger','us',(doc->>'us')::bigint,'owners',doc->'owners');
 update boga_ops.challenges set spent=true where incident=i.id and not spent;
 update boga_ops.incidents set proof=stamp,proof_at=ts,revision=revision+1 where id=i.id;
 return boga_transfer.fingerprint(stamp);
end $$;

-- The independent witness checks the actual replacement and retained history,
-- then authenticates this one proof. Only a later admin decision can resume.
create function boga_ops.certify_rebuild(issue uuid, observed_us bigint, certificate jsonb)
returns void language plpgsql security definer set search_path=pg_catalog,pg_temp set lock_timeout='2s' as $$
declare i boga_ops.incidents; sampled timestamptz; ts timestamptz;
begin
 if session_user<>'boga_incident_fence' or pg_my_temp_schema()<>0 then raise insufficient_privilege;end if;
 perform 1 from boga_authority.decision where singleton for update;
 select * into strict i from boga_ops.incidents where id=issue and closed is null for update;
 sampled:=to_timestamp(observed_us/1e6); ts:=clock_timestamp();
 if (boga_ops.rebuild_anchor()=i.proof->>'anchor' and not (i.proof?'certificate')
   and sampled between greatest(i.proof_at,ts-interval '15 seconds') and ts
   and i.proof_at>=ts-interval '90 seconds'
   and certificate=jsonb_build_object('copy',boga_transfer.fingerprint(i.proof),
    'originalQuarantined',true,'freshReplacement',true,'divergencePreserved',true,'phonesReconciled',true,
    'coachReconciled',true,'deliveriesReconciled',true,'workersStopped',true,'rollbackProtected',true)) is not true
 then raise exception 'Rebuild verification required';end if;
 update boga_ops.incidents set proof=proof||jsonb_build_object('certificate',certificate) where id=issue;
end $$;

alter function boga_ops.review_state(uuid) rename to activation_state;
create function boga_ops.review_state(issue uuid) returns jsonb language plpgsql
set search_path=pg_catalog,pg_temp set timezone='UTC' as $$
declare e jsonb; r jsonb; certified boolean;
begin
 e:=boga_ops.activation_state(issue);
 if e is null or e->>'destination'<>'atlas' or not exists(select from boga_auto.policy where method='emergency')
 then return e;end if;
 select proof into r from boga_ops.incidents where id=issue and closed is null;
 certified:=boga_ops.rebuild_anchor()=r->>'anchor' and r->>'incident'=issue::text
  and r->>'revision'=e->>'revision' and r->'certificate'->>'copy'=boga_transfer.fingerprint(r-'certificate')
  and r->'owners'=(select jsonb_agg(binding order by binding) from boga_auto.developer_owners);
 return e||jsonb_build_object('mode','rebuild','target',r->>'target','ledger',r->>'ledger',
   'activation',r->>'anchor','certified',certified is true,
   'ready',(certified and e @> '{"fenced":true,"online":true,"accounts":true,"integrity":true,"workers":true,"ack":false}') is true);
end $$;
revoke all on all functions in schema boga_ops from public,anon,authenticated,service_role;
grant execute on function boga_ops.certify_rebuild(uuid,bigint,jsonb) to boga_incident_fence;
