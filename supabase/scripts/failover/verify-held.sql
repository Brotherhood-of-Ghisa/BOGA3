-- Rollback-only regression test for a synthetic, held and fully witnessed
-- controller, before accepting an administrator decision. No live installation.
begin;
set local search_path=pg_catalog;
set local timezone='UTC';
set local lock_timeout='2s';
set local statement_timeout='10s';
do $$
declare
 issue boga_ops.incidents; e jsonb; a uuid:=gen_random_uuid(); key bytea:=extensions.gen_random_bytes(32);
 salt bytea:=extensions.gen_random_bytes(32); ref text; t jsonb; n text; proof text; result jsonb;
 step bigint; mac bytea; k int; code text;
begin
 if (current_user='postgres' and obj_description('supabase_migrations'::regnamespace,'pg_namespace')='boga-frankfurt-archive-sandbox'
   and (select count(*) from auth.users)=5 and (select count(*) from auth.users where email ~ '^lab[1-5]@example[.]invalid$')=5)
   is not true then raise exception 'Expected synthetic exercise';end if;
 select * into strict issue from boga_ops.incidents where closed is null;
 e:=boga_ops.evidence(issue.id);
 if e->>'ready' is distinct from 'true' then raise exception 'Need current witness';end if;
 if exists(select from pg_roles where rolname in ('anon','authenticated','service_role','boga_developer_sender',
   'boga_incident_mail','boga_incident_observer','boga_incident_web') and (
     has_table_privilege(oid,'boga_ops.admins','select,update') or has_table_privilege(oid,'boga_ops.permit','insert')
     or has_function_privilege(oid,'boga_ops.transition(uuid,jsonb,timestamptz)','execute')
     or has_function_privilege(oid,'boga_ops.witness(bigint,bigint,jsonb,jsonb,text)','execute')
     or has_function_privilege(oid,'boga_transfer.promote(bigint)','execute')))
 then raise exception 'Privileged access leaked';end if;
 if issue.destination='frankfurt' then
   begin
     perform boga_transfer.promote(issue.epoch);
     raise exception 'Legacy path missed the authorization guard';
   exception when raise_exception then
     if sqlerrm<>'Fresh administrator approval required' then raise;end if;
   end;
 end if;
 insert into boga_ops.admins(actor,enabled,verifier,totp) values(a,true,key,salt);
 if boga_ops.request(a,issue.id,'review','','','wrong')->>'outcome' is distinct from 'denied'
 then raise exception 'Bad password accepted';end if;
 ref:=boga_transfer.fingerprint(e);
 proof:=encode(extensions.hmac(convert_to(a::text||'|'||issue.id::text||'|challenge|'||ref||'|','UTF8'),key,'sha256'),'hex');
 t:=boga_ops.request(a,issue.id,'challenge',ref,'',proof);
 if t->>'outcome' is distinct from 'issued' then raise exception 'Challenge unavailable';end if;
 n:=t->>'nonce';
 update boga_ops.challenges set issued=clock_timestamp()-interval '61 seconds' where nonce=n::uuid;
 step:=floor(extract(epoch from clock_timestamp())/30);
 mac:=extensions.hmac(int8send(step),salt,'sha256');
 k:=get_byte(mac,31)&15;
 code:=lpad(((('x'||encode(substr(mac,k+1,4),'hex'))::bit(32)::bigint&2147483647)%1000000)::text,6,'0');
 if boga_ops.matches(salt,step,code) is not true then raise exception 'Invalid fixture code';end if;
 proof:=encode(extensions.hmac(convert_to(a::text||'|'||issue.id::text||'|approve|'||n||'|'||code,'UTF8'),key,'sha256'),'hex');
 for attempt in 1..2 loop
   result:=boga_ops.request(a,issue.id,'approve',n,code,proof);
   if result->>'outcome' is distinct from 'denied' then raise exception 'Expired decision accepted';end if;
   update boga_ops.challenges set issued=clock_timestamp() where nonce=n::uuid;
 end loop;
 if floor(extract(epoch from clock_timestamp())/30)<>step then raise exception 'Retry across time boundary';end if;
 if not exists(select from boga_ops.challenges where nonce=n::uuid and spent)
    or (select count(*) from boga_ops.audit where actor=a and action='approve' and outcome='denied')<>2
    or boga_ops.evidence(issue.id) is distinct from e then raise exception 'Invalid rejection state';end if;
 update auth.users set email='wrong@example.invalid' where email='lab1@example.invalid';
 if boga_ops.evidence(issue.id)->>'ready' is distinct from 'false' then raise exception 'Identity drift accepted';end if;
end $$;
rollback;
