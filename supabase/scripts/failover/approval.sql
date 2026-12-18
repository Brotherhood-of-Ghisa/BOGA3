-- All internal helpers run as the installer, reachable only through the grants below.
create function boga_ops.idle() returns boolean language sql set search_path=pg_catalog,pg_temp as $$
 select not pg_is_in_recovery() and not exists(select from pg_catalog.pg_prepared_xacts)
 and not exists(select from cron.job where active)
 and not exists(select from cron.job_run_details where end_time is null)
 and not exists(select from net.http_request_queue)
 and not exists(select from app_public.notification_config where sending_enabled)
 and not exists(select from app_public.group_eval_queue)
 and not exists(select from app_public.group_metric_eval_queue)
 and not exists(select from app_public.notification_moment_queue)
 and not exists(select from app_public.notification_deliveries
   where state is null or state not in ('receipt_ok','expired','cancelled','failed')
   or lease_until>clock_timestamp() or receipt_lease_until>clock_timestamp())
$$;

-- Called over the separately authenticated maintenance channel, after reading
-- the fenced Atlas database directly. No observer, web or mail grant.
create function boga_ops.witness(expected bigint, captured bigint, hashes jsonb, floors jsonb, receipt text)
returns void language plpgsql set search_path=pg_catalog,pg_temp as $$
declare d boga_authority.decision; i boga_ops.incidents; c boga_transfer.control; ts timestamptz;
begin
 if pg_catalog.pg_my_temp_schema()<>0 then raise insufficient_privilege;end if;
 select * into strict d from boga_authority.decision where singleton for update;
 select * into strict i from boga_ops.incidents where closed is null for update;
 select * into strict c from boga_transfer.control where singleton for update;
 ts:=clock_timestamp();
 if (current_user='postgres' and d.epoch=expected and d.phase='hold' and not d.automatic
   and i.epoch=d.epoch and c.enabled=(i.destination='frankfurt') and d.stopped_hash=c.checkpoint
   and to_timestamp(captured/1e6) between greatest(ts-interval '15 seconds',i.opened,d.stopped_at) and ts
   and exists(select from boga_transfer.marks where n=(select max(seq) from boga_transfer.checkpoints)
    and marks.receipt=witness.receipt and final)
   and boga_transfer.bound() and boga_ops.idle() and hashes=boga_transfer.manifest(true)
   and floors=boga_transfer.next_values()) is not true then raise exception 'Incomplete fence or copy';end if;
 update boga_ops.incidents set proof=jsonb_build_object('snapshot',boga_transfer.fingerprint(jsonb_build_array(hashes,floors)),
    'receipt',receipt,'us',captured),proof_at=ts,revision=revision+1 where id=i.id;
end $$;

create function boga_ops.evidence(issue uuid) returns jsonb language plpgsql set search_path=pg_catalog,pg_temp as $$
declare d boga_authority.decision; p boga_auto.policy; i boga_ops.incidents; h boga_ops.probe;
 c boga_transfer.control; cp boga_transfer.checkpoints; m boga_transfer.marks; ts timestamptz;
 forward boolean; valid boolean; ack boolean; workers boolean; owners boolean; fenced boolean; online boolean;
 digest text; hashes jsonb; floors jsonb; captured timestamptz;
begin
 if pg_catalog.pg_my_temp_schema()<>0 then raise insufficient_privilege;end if;
 select * into strict d from boga_authority.decision where singleton for update;
 select * into strict p from boga_auto.policy where singleton for update;
 select * into strict h from boga_ops.probe where singleton for update;
 select * into i from boga_ops.incidents where id=issue and closed is null for update;
 if not found or i.epoch<>d.epoch or d.phase<>'hold' then return null;end if;
 select * into strict c from boga_transfer.control where singleton for update;
 select * into strict cp from boga_transfer.checkpoints order by seq desc limit 1;
 select * into strict m from boga_transfer.marks where n=cp.seq;
 forward:=i.destination='frankfurt';
 hashes:=boga_transfer.manifest(true);
 floors:=boga_transfer.next_values();
 digest:=boga_transfer.fingerprint(jsonb_build_array(hashes,floors));
 owners:=boga_transfer.bound();
 workers:=boga_ops.idle();
 captured:=to_timestamp(c.source_us/1e6);
 ts:=clock_timestamp();
 online:=h.online and h.contact between ts-interval '90 seconds' and ts and p.last_tick between ts-interval '90 seconds' and ts;
 fenced:=not d.automatic and p.armed and p.incident=d.epoch and p.route_epoch+1=d.epoch
   and d.atlas_until=i.lease_end and d.atlas_until+interval '30 seconds'<=ts
   and p.armed_at<=p.held_at and p.held_at>=d.changed_at and p.held_at<=ts
   and (not forward or (p.misses>=3 and p.held_at+interval '120 seconds'<=ts))
   and exists(select from pg_catalog.pg_trigger where tgrelid='boga_authority.decision'::regclass
     and tgname='decision_guard' and tgenabled='A' and tgfoid='boga_ops.guard()'::regprocedure);
 ack:=m.final and m.receipt=i.proof->>'receipt' and m.source_us=c.source_us and d.stopped_hash=c.checkpoint
   and d.stopped_at between c.verified_at and ts and c.enabled=forward
   and cp.checkpoint=c.checkpoint and cp.source_epoch=c.drained_epoch and cp.origin='atlas'
   and cp.applied between captured and c.verified_at and captured>=c.drained_at
   and case when forward then c.drained_epoch=d.epoch and c.drained_at>=d.changed_at
      and captured>=p.checkpoint_at and captured between ts-interval '12 minutes' and ts
     else c.drained_epoch+2=d.epoch and p.method='confirmed_drain' and p.checkpoint_hash=c.checkpoint end;
 valid:=digest=i.proof->>'snapshot' and i.proof_at between ts-interval '90 seconds' and ts
   and (not forward or (hashes=cp.manifest and floors=m.floors))
   and cp.checkpoint=boga_transfer.fingerprint(jsonb_build_array(cp.origin,cp.source_epoch,cp.seq,cp.previous,cp.manifest))
   and exists(select from boga_transfer.checkpoints where seq=cp.seq-1 and checkpoint=cp.previous)
   and exists(select from boga_transfer.state where epoch=cp.seq) and not exists(select from boga_transfer.inbox)
   and (select count(*) from boga_transfer.policy)=98 and (select count(*) from jsonb_object_keys(hashes))=91
   and (select count(*) from jsonb_object_keys(floors))=10;
 return jsonb_build_object('id',i.id,'epoch',i.epoch::text,'destination',i.destination,'revision',i.revision,
   'lastContact',i.last_contact,'leaseEnd',i.lease_end,'verifiedAt',c.verified_at,'sourceAt',captured,
   'checkpoint',cp.checkpoint,'snapshot',digest,'proofAt',i.proof_at,'receipt',m.receipt,
   'accounts',owners is true,'workers',workers is true,'integrity',valid is true,'ack',ack is true,
   'fenced',fenced is true,'online',online is true,'ready',(owners and workers and valid and ack and fenced and online) is true);
end $$;

create function boga_ops.resume_atlas(i boga_ops.incidents) returns void language plpgsql set search_path=pg_catalog,pg_temp as $$
declare n integer; prior text; cp text; hashes jsonb; floors jsonb; us bigint:=(i.proof->>'us')::bigint;
 ts timestamptz; generation bigint:=i.epoch+1;
begin
 select seq+1,checkpoint into strict n,prior from boga_transfer.checkpoints order by seq desc limit 1;
 hashes:=boga_transfer.manifest(true);
 floors:=boga_transfer.next_values();
 cp:=boga_transfer.fingerprint(jsonb_build_array('atlas',generation,n,prior,hashes));
 insert into boga_transfer.checkpoints(seq,source_epoch,origin,previous,checkpoint,manifest,affected)
 values(n,generation,'atlas',prior,cp,hashes,0);
 insert into boga_transfer.marks values(n,us,floors,boga_transfer.fingerprint(jsonb_build_array(i.proof,cp)),false);
 ts:=clock_timestamp();
 update boga_transfer.state set epoch=n;
 update boga_transfer.control set enabled=true,checkpoint=cp,source_us=us,verified_at=ts,drained_epoch=null,drained_at=null;
 update boga_authority.decision set phase='atlas',epoch=generation,changed_at=ts,stopped_at=null,stopped_hash=null,
   last_issued=ts,atlas_until=ts,automatic=false where singleton;
 insert into boga_authority.history values(generation,'atlas',ts);
 update boga_auto.policy set route_epoch=generation,method='primary',activated=ts,misses=0,incident=null,held_at=null,
  checkpoint_at=to_timestamp(us/1e6),checkpoint_hash=cp,reason='approved_return';
 update boga_ops.probe set started=false,online=false,contact=null,last_sample=null;
end $$;

-- Default to the final-copy protocol. Only the separate checkpoint installation
-- can replace these hooks, and ordinary approval cannot authorize loss.
create function boga_ops.review_state(issue uuid) returns jsonb language sql set search_path=pg_catalog,pg_temp as $$
 select boga_ops.evidence(issue)
$$;
create function boga_ops.emergency_promote(evidence jsonb) returns void language plpgsql set search_path=pg_catalog,pg_temp as $$
begin raise exception 'Emergency activation unavailable';end $$;

create function boga_ops.transition(issue uuid, evidence jsonb, expires timestamptz) returns void
language plpgsql set search_path=pg_catalog,pg_temp as $$
declare i boga_ops.incidents; r record;
begin
 select * into strict i from boga_ops.incidents where id=issue and closed is null for update;
 lock table auth.users,auth.identities,boga_auto.developer_owners in share mode;
 for r in select tab from boga_transfer.policy order by pos loop
   execute format('lock table %s in share mode',r.tab);
 end loop;
 if evidence is distinct from boga_ops.review_state(issue) or (evidence->>'ready') is distinct from 'true'
 then raise exception 'Conditions changed';end if;
 insert into boga_ops.permit values(pg_current_xact_id(),i.id,i.destination,i.epoch,least(expires,(evidence->>'proofAt')::timestamptz+interval '90 seconds'));
 if evidence->>'mode'='emergency' then
   perform boga_ops.emergency_promote(evidence);
 elsif i.destination='frankfurt' then
   if boga_transfer.promote(i.epoch) is not true then raise exception 'Promotion refused';end if;
 else perform boga_ops.resume_atlas(i);end if;
 if exists(select from boga_ops.permit where tx=pg_current_xact_id()) or boga_transfer.bound() is not true or boga_ops.idle() is not true
 then raise exception 'Transition unverified';end if;
 update boga_ops.incidents set closed=clock_timestamp() where id=issue;
 insert into boga_ops.outbox(incident,event) values(issue,'resolved');
end $$;

-- RFC 6238 SHA-256, six digits. The seed never leaves this database.
create function boga_ops.matches(seed bytea, step bigint, code text) returns boolean
language plpgsql immutable strict set search_path=pg_catalog,pg_temp as $$
declare mac bytea:=extensions.hmac(int8send(step),seed,'sha256'); k int:=get_byte(mac,31)&15; n bigint;
begin
 n:=((get_byte(mac,k)&127)<<24)+(get_byte(mac,k+1)<<16)+(get_byte(mac,k+2)<<8)+get_byte(mac,k+3);
 return sha256(convert_to(lpad((n%1000000)::text,6,'0'),'UTF8'))=sha256(convert_to(code,'UTF8'));
end $$;

create function boga_ops.request(who uuid, issue uuid, operation text, ref text, code text, signature text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp set timezone='UTC' set lock_timeout='3s' as $$
declare a boga_ops.admins; t boga_ops.challenges; e jsonb; ts timestamptz; step bigint; outcome text:='denied';
 result jsonb:='{}'; authorized boolean; review text;
begin
 if pg_catalog.pg_my_temp_schema()<>0 then raise insufficient_privilege;end if;
 if (operation in ('review','wait','challenge','approve','challenge_loss','accept_loss') and length(ref)<=64 and length(code)<=6) is not true
 then return null;end if;
 perform 1 from boga_authority.decision where singleton for update;
 select * into a from boga_ops.admins where actor=who for update;
 authorized:=a.enabled and signature=encode(extensions.hmac(convert_to(
  who::text||'|'||issue::text||'|'||operation||'|'||ref||'|'||code,'UTF8'),a.verifier,'sha256'),'hex');
 if not exists(select from boga_ops.incidents where id=issue) then return null;end if;
 if (select count(*) from boga_ops.audit where actor=who and audit.outcome='denied'
     and at_time>clock_timestamp()-interval '5 minutes')>=5 then return null;end if;
 if operation in ('approve','accept_loss') then
   update boga_ops.challenges set spent=true where actor=who and incident=issue and nonce::text=ref and not spent
     returning * into t;
 end if;
 if authorized is true then
   ts:=clock_timestamp();
   step:=floor(extract(epoch from ts)/30);
   if operation in ('approve','accept_loss') then
     authorized:=t.issued between ts-interval '60 seconds' and ts and step>a.last_step
       and boga_ops.matches(a.totp,step,code);
     if authorized is true then update boga_ops.admins set last_step=step where actor=who;end if;
   end if;
   if authorized is true then
     begin
       e:=boga_ops.review_state(issue);
       review:=boga_transfer.fingerprint(e);
       if e is null then outcome:='closed';
       elsif operation='wait' then
         update boga_ops.challenges set spent=true where incident=issue and not spent;
         outcome:='held';
       elsif operation='review' then
         outcome:='reviewed';
         result:=jsonb_build_object('evidence',e,'review',review);
       elsif operation=(case when e->>'mode'='emergency' then 'challenge_loss' else 'challenge' end)
         and ref=review and e->>'ready'='true' then
         update boga_ops.challenges set spent=true where incident=issue and actor=who and not spent;
         insert into boga_ops.challenges(incident,actor,evidence) values(issue,who,e) returning * into t;
         result:=jsonb_build_object('nonce',t.nonce,'expires',least(t.issued+interval '60 seconds',(e->>'proofAt')::timestamptz+interval '90 seconds'));
         outcome:='issued';
       elsif operation=(case when e->>'mode'='emergency' then 'accept_loss' else 'approve' end)
         and t.evidence=e and e->>'ready'='true' then
         perform boga_ops.transition(issue,e,least(t.issued+interval '60 seconds',to_timestamp((step+1)*30)));
         if floor(extract(epoch from clock_timestamp())/30)<>step then raise exception 'Code expired';end if;
         outcome:='approved';
       else outcome:='blocked';end if;
     exception when others then
       outcome:='blocked';
     end;
   end if;
 end if;
 insert into boga_ops.audit(actor,incident,action,evidence,outcome)
   values(who,issue,operation,jsonb_strip_nulls(jsonb_build_object('observed',e,'requested',t.evidence)),outcome);
 return result||jsonb_build_object('outcome',outcome);
end $$;
create index audit_failures on boga_ops.audit(actor,at_time) where outcome='denied';
revoke all on all functions in schema boga_ops from public,anon,authenticated,service_role;
