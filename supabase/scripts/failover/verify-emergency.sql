-- Roll back a complete administrator decision in a synthetic, isolated,
-- independently fenced hold. No contact with the missing site is required.
begin;
set local search_path=pg_catalog;
set local timezone='UTC';
set local lock_timeout='2s';
set local statement_timeout='10s';
do $test$
declare issue uuid; e jsonb; a uuid:=gen_random_uuid(); key bytea:=extensions.gen_random_bytes(32);
 seed bytea:=extensions.gen_random_bytes(32); ref text; nonce_id text; mac bytea; k int; step bigint; code text;
 proof text; action text; result jsonb;
begin
 if (current_user='postgres' and obj_description('supabase_migrations'::regnamespace,'pg_namespace')='boga-frankfurt-archive-sandbox'
  and (select count(*) from auth.users)=5 and (select count(*) from auth.users where email ~ '^lab[1-5]@example[.]invalid$')=5
  and not exists(select from boga_ops.activations)) is not true then raise exception 'Expected synthetic exercise';end if;
 select id into strict issue from boga_ops.incidents where closed is null;
 e:=boga_ops.review_state(issue);
 if (e->>'mode'='emergency' and e->>'ready'='true' and e->>'ack'='false'
  and (e->'risk'->>'lossUs')::bigint between 1 and 60000000 and boga_coach.current_writer() is null) is not true
 then raise exception 'Expected independently verified hold';end if;
 if exists(select from pg_roles where rolname in ('anon','authenticated','service_role','boga_incident_web',
    'boga_incident_mail','boga_incident_observer','boga_developer_sender')
    and (has_function_privilege(oid,'boga_ops.certify_loss(uuid,bigint,bigint,jsonb)','execute')
    or has_function_privilege(oid,'boga_ops.emergency_promote(jsonb)','execute')
    or has_table_privilege(oid,'boga_ops.isolation','insert,update')))
 then raise exception 'Privilege leak';end if;
 -- A transient reconnection cannot reuse the isolation certificate. The
 -- checkpoint can still be evaluated again after a subsequent failed probe.
 begin
   update boga_ops.probe set contact=clock_timestamp(),online=true;
   if boga_ops.review_state(issue)->>'ready' is distinct from 'false' then raise exception 'Online approval';end if;
   update boga_ops.probe set online=false,last_sample=clock_timestamp();
   if boga_ops.loss_window(issue) is null or boga_ops.review_state(issue)->>'ready' is distinct from 'false'
   then raise exception 'Re-attestation required';end if;
   raise division_by_zero;
 exception when division_by_zero then null;
 end;
 insert into boga_ops.admins(actor,enabled,verifier,totp) values(a,true,key,seed);
 ref:=boga_transfer.fingerprint(e);
 foreach action in array array['challenge','challenge_loss'] loop
   proof:=encode(extensions.hmac(convert_to(concat_ws('|',a,issue,action,ref,''),'UTF8'),key,'sha256'),'hex');
   result:=boga_ops.request(a,issue,action,ref,'',proof);
   if result->>'outcome' is distinct from (case when action='challenge' then 'blocked' else 'issued' end)
   then raise exception 'Wrong decision type';end if;
 end loop;
 nonce_id:=result->>'nonce';
 step:=floor(extract(epoch from clock_timestamp())/30);
 mac:=extensions.hmac(int8send(step),seed,'sha256');
 k:=get_byte(mac,31)&15;
 code:=lpad(((('x'||encode(substr(mac,k+1,4),'hex'))::bit(32)::bigint&2147483647)%1000000)::text,6,'0');
 proof:=encode(extensions.hmac(convert_to(concat_ws('|',a,issue,'accept_loss',nonce_id,code),'UTF8'),key,'sha256'),'hex');
 -- Invalidate evidence after review. The subtransaction undoes this test only.
 begin
   update boga_ops.renewal set latest_commit_us=latest_commit_us+1;
   if boga_ops.request(a,issue,'accept_loss',nonce_id,code,proof)->>'outcome' is distinct from 'blocked'
    or boga_coach.current_writer() is not null then raise exception 'Changed evidence accepted';end if;
   raise division_by_zero;
 exception when division_by_zero then null;
 end;
 if boga_ops.request(a,issue,'accept_loss',nonce_id,code,proof)->>'outcome' is distinct from 'approved'
 then raise exception 'Explicit acceptance failed or code expired';end if;
 if boga_ops.request(a,issue,'accept_loss',nonce_id,code,proof)->>'outcome' is distinct from 'denied'
  or boga_coach.current_writer()->>'writer' is distinct from 'frankfurt'
  or exists(select from boga_ops.permit)
  or exists(select from boga_transfer.marks where n=(select max(seq) from boga_transfer.checkpoints) and final)
 then raise exception 'Unsafe decision or fabricated final receipt';end if;
end $test$;
rollback;
