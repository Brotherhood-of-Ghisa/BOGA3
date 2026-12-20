-- Private Frankfurt maintenance transaction. One reviewed Atlas-only incident.
-- The operator supplies a fresh observation from the separately fenced source.
-- No reusable permit, no phone access, no permission to write at commit.
set local search_path=pg_catalog;
set local timezone='UTC';
set local lock_timeout='3s';
set local statement_timeout='12s';
set local synchronous_commit=on;
do $restart$
declare
 v jsonb := 'OBSERVATION'::jsonb;
 d boga_authority.decision;
 i boga_ops.incidents;
 h jsonb;
 t timestamptz;
 capture timestamptz;
 r record;
 original text;
 body text;
 decision bigint;
 anchor constant text := ' delete from boga_ops.permit where tx=pg_current_xact_id() returning * into ticket;';
 -- Dedicated authorization for the same site, never a promotion permit.
 -- Installed only inside the locked maintenance transaction. The ordinary
 -- decision and checkpoint triggers stay enabled for the entire operation.
 restart_rule constant text := $rule$
 if session_user='postgres' and old.phase='hold' and new.phase='atlas'
    and old.automatic is false and new.automatic is false
    and new.atlas_until=new.changed_at and new.last_issued=new.changed_at
    and new.atlas_until<=clock_timestamp() and new.sid is null and new.permit_until is null
    and exists(select from boga_ops.audit a join boga_ops.incidents i on i.id=a.incident
      where i.epoch=old.epoch and i.closed is null and i.destination='frankfurt'
        and a.action='preview_restart' and a.outcome='authorized'
        and a.seq=%s and a.evidence->>'tx'=pg_current_xact_id()::text
        and a.evidence->>'epoch'=old.epoch::text and a.evidence->>'writer'='atlas'
        and a.at_time between clock_timestamp()-interval '10 seconds' and clock_timestamp())
    and boga_preview.standby_closed() and boga_transfer.bound()
 then return new;end if;
$rule$;
begin
 if (session_user='postgres' and current_user='postgres' and not pg_is_in_recovery()
     and pg_my_temp_schema()=0 and current_setting('fsync')='on'
     and current_setting('transaction_isolation')='read committed'
     and v->>'operation'='restart_same_atlas' and v->>'writer'='atlas'
     and v->>'approval_sha256' ~ '^[0-9a-f]{64}$'
     and jsonb_typeof(v->'approved_us')='number')
    is not true then raise exception 'Explicit Preview operator authorization required';end if;
 lock table boga_authority.decision,boga_auto.policy,boga_ops.incidents,boga_ops.probe,
   boga_ops.admins,boga_ops.challenges,boga_ops.audit,boga_auto.developer_owners,boga_preview.trial,
   boga_transfer.control,boga_ops.renewal,boga_transfer.state,boga_ops.permit in exclusive mode;
 select * into strict d from boga_authority.decision where singleton;
 select * into strict i from boga_ops.incidents where closed is null;
 if (d.phase='hold' and not d.automatic and d.epoch=i.epoch and d.epoch=(v->>'held')::bigint
   and to_timestamp((v->>'approved_us')::bigint/1e6) between i.opened and clock_timestamp()
   and not exists(select from boga_ops.audit where action='preview_restart'
     and (incident=i.id or evidence->>'approval_sha256'=v->>'approval_sha256'))
   and d.epoch between 2 and 9007199254740990 and i.id=(v->>'incident')::uuid
   and i.destination='frankfurt' and i.lease_end=d.atlas_until and i.proof is null
   and d.stopped_at is null and d.stopped_hash is null and d.sid is null and d.permit_until is null
   and d.atlas_until+interval '30 seconds'<=clock_timestamp()
   and exists(select from boga_auto.policy where armed and incident=d.epoch and route_epoch=d.epoch-1
     and held_at between d.changed_at and clock_timestamp()-interval '120 seconds'
     and misses>=3 and reason='administrator_review' and method='primary')
   and exists(select from boga_ops.audit where incident=i.id and action='hold' and outcome='held'
     and evidence->>'source'='atlas')
   and not exists(select from boga_ops.challenges where not spent)
   and not exists(select from boga_ops.permit) and not exists(select from boga_ops.timing)
   and not exists(select from boga_ops.admins) and not exists(select from boga_authority.history where phase='frankfurt' and epoch>=d.epoch-1)
   and exists(select from boga_preview.trial where site='frankfurt' and phase='closed'
     and encode(sha256(convert_to(batch,'UTF8')),'hex')=v->>'batch_hash')
   and boga_preview.standby_closed() and boga_transfer.bound()
   and (select count(*)=6 and bool_and(convalidated) from pg_constraint
     where connamespace in ('boga_ops'::regnamespace,'boga_preview'::regnamespace,'boga_authority'::regnamespace)
     and conname in ('preview_no_attestation','preview_unbounded','preview_atlas_only',
       'preview_no_promotion','preview_standby','preview_no_admission'))
   and exists(select from pg_constraint where conrelid='boga_ops.permit'::regclass
     and conname='preview_no_promotion' and pg_get_constraintdef(oid)='CHECK (false)')
   and (select count(*)=2 from pg_trigger where tgrelid='boga_authority.decision'::regclass and tgenabled='A'
      and ((tgname='decision_guard' and tgfoid='boga_ops.guard()'::regprocedure)
       or (tgname='checkpoint_guard' and tgfoid='boga_ops.require_checkpoint()'::regprocedure))))
 is not true then raise exception 'Expected isolated expired Atlas-only hold';end if;

 for r in select tab from boga_transfer.policy order by pos loop
   execute format('lock table %s in share mode',r.tab);
 end loop;
 h:=boga_transfer.head();
 capture:=to_timestamp((v->>'us')::bigint/1e6);
 t:=clock_timestamp();
 if (h->>'phase'='hold' and h->>'drained'='false' and h->>'final'='false'
   and h->>'checkpoint'=v->>'checkpoint' and h->>'receipt'=v->>'receipt' and h->>'n'=v->>'n'
   and exists(select from boga_ops.renewal where epoch=d.epoch-1 and seq=(h->>'n')::int
     and checkpoint=h->>'checkpoint' and receipt=h->>'receipt' and latest_commit_us is null
     and source_us=(h->>'source_us')::bigint and to_timestamp((source_us+50000000)/1e6)=d.atlas_until)
   and (select count(*)=91 from jsonb_object_keys(h->'manifest'))
   and (select count(*)=10 from jsonb_object_keys(h->'floors'))
   and h->'manifest'=v->'manifest' and h->'manifest'=boga_transfer.manifest(true)
   and h->'floors'=v->'floors' and h->'floors'=boga_transfer.next_values()
   and v->>'owners'=(select encode(sha256(convert_to(string_agg(binding,'' order by binding collate "C"),'UTF8')),'hex')
     from boga_auto.developer_owners)
   and capture between greatest(t-interval '15 seconds',i.opened) and t
   and exists(select from boga_ops.probe where online and contact between t-interval '90 seconds' and t)
   and not exists(select from pg_prepared_xacts)
   and not exists(select from cron.job_run_details where end_time is null)
   and not exists(select from net.http_request_queue)
   and not exists(select from app_public.group_eval_queue where claimed_until>t)
   and not exists(select from app_public.group_metric_eval_queue where claimed_until>t)
   and not exists(select from app_public.notification_deliveries where state is null
     or state not in ('receipt_ok','expired','cancelled','failed') or lease_until>t or receipt_lease_until>t))
 is not true then raise exception 'Stale observation, active work or divergent checkpoint';end if;
 select pg_get_functiondef(oid),prosrc into strict original,body from pg_proc
    where oid='boga_ops.guard()'::regprocedure and proowner='postgres'::regrole;
 if encode(sha256(convert_to(body,'UTF8')),'hex')<>'e915346d849f189fc0f33c309457e4789c67d8df1a9a9c53150dd8559532e94c'
    or cardinality(string_to_array(original,anchor))<>2
    or not exists(select from pg_proc where oid='boga_ops.resume_atlas(boga_ops.incidents)'::regprocedure
      and encode(sha256(convert_to(prosrc,'UTF8')),'hex')='6816afebc114c27283cdca32e040e8109bde90bc2a55ea2f84c8a02be819c963')
 then raise exception 'Unexpected controller version';end if;

 i.proof:=jsonb_build_object('us',(v->>'us')::bigint,'receipt',h->>'receipt',
    'approval_sha256',v->>'approval_sha256','approved_us',v->'approved_us','batch_hash',v->>'batch_hash',
    'snapshot',boga_transfer.fingerprint(jsonb_build_array(h->'manifest',h->'floors')),
    'epoch',d.epoch::text,'writer','atlas','tx',pg_current_xact_id()::text,'operator',session_user);
 insert into boga_ops.audit(incident,action,evidence,outcome) values(i.id,'preview_restart',i.proof,'authorized')
    returning seq into strict decision;
 execute replace(original,anchor,format(restart_rule,decision)||anchor);
 perform boga_ops.resume_atlas(i);
 execute original;
 update boga_ops.incidents set closed=clock_timestamp() where id=i.id and closed is null;
 insert into boga_ops.outbox(incident,event) values(i.id,'resolved');
 if (pg_get_functiondef('boga_ops.guard()'::regprocedure)=original
    and boga_preview.standby_closed() and boga_transfer.bound()
    and exists(select from boga_authority.decision where phase='atlas' and epoch=d.epoch+1
      and not automatic and atlas_until<=clock_timestamp() and stopped_at is null)
    and not exists(select from boga_ops.probe where online or started)
    and not exists(select from boga_ops.renewal where epoch=d.epoch+1)
    and not exists(select from boga_ops.permit)
    and boga_transfer.head()->'manifest'=h->'manifest' and boga_transfer.head()->'floors'=h->'floors')
 is not true then raise exception 'Restart did not leave both writers closed';end if;
end $restart$;
