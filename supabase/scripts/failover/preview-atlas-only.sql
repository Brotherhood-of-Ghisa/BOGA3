-- Atlas-only Frankfurt Preview maintenance transaction, after preview.sql and
-- checkpoint.sql. Never install on a production or emergency controller.
set local search_path=pg_catalog;
set local lock_timeout='2s';
lock table boga_preview.trial,boga_preview.admission,boga_ops.permit,boga_authority.decision,boga_ops.renewal,boga_ops.timing in access exclusive mode;
do $$
begin
 if (current_user='postgres' and not pg_is_in_recovery() and boga_transfer.sealed()
   and exists(select from boga_preview.trial where singleton and site='frankfurt' and phase='closed'
     and batch=current_setting('boga.preview_batch',true))
   and not exists(select from boga_auto.enrolled)
   and not exists(select from boga_preview.admission) and not exists(select from auth.sessions)
   and not exists(select from auth.oauth_consents) and not exists(select from cron.job where active)
   and not exists(select from app_public.notification_config where sending_enabled)
   and not exists(select from boga_auto.policy where armed) and not exists(select from boga_transfer.control)
   and not exists(select from boga_ops.renewal) and not exists(select from boga_ops.timing)
   and not exists(select from boga_ops.incidents) and not exists(select from boga_ops.permit)
   and to_regclass('boga_ops.isolation') is null and to_regclass('boga_ops.activations') is null
   and exists(select from pg_roles where rolname='boga_developer_sender' and not rolcanlogin)
   and exists(select from boga_authority.decision where singleton and phase='atlas' and not automatic
     and atlas_until<clock_timestamp() and stopped_at is null)
   and (select count(*) from pg_trigger where tgrelid='boga_authority.decision'::regclass and tgenabled='A'
     and ((tgname='decision_guard' and tgfoid='boga_ops.guard()'::regprocedure)
       or (tgname='checkpoint_guard' and tgfoid='boga_ops.require_checkpoint()'::regprocedure)))=2)
 is not true then raise exception 'Expected closed Frankfurt Preview controller';end if;
end $$;

-- Unknown durability must stay unknown. Even a later timing insertion cannot
-- turn a Preview snapshot into a bounded-loss emergency grant.
alter table boga_ops.timing add constraint preview_no_attestation check(false);
alter table boga_ops.renewal alter column latest_commit_us drop not null,
 add constraint preview_unbounded check(latest_commit_us is null);

-- This controller may suspend Atlas, but cannot transfer the writer role.
-- Keep the standby closed to phones for the lifetime of this installation.
alter table boga_authority.decision add constraint preview_atlas_only
 check((phase in ('atlas','hold') and not automatic) is true);
alter table boga_ops.permit add constraint preview_no_promotion check(false);
alter table boga_preview.trial add constraint preview_standby
 check(site='frankfurt' and phase in ('closed','retired'));
alter table boga_preview.admission add constraint preview_no_admission check(false);

create function boga_preview.standby_closed() returns boolean language sql
set search_path=pg_catalog,pg_temp as $$
 select exists(select from boga_preview.trial where singleton and site='frankfurt' and phase='closed')
   and not exists(select from auth.sessions) and not exists(select from auth.oauth_consents)
   and not exists(select from cron.job where active)
   and not exists(select from app_public.notification_config where sending_enabled)
   and to_regclass('boga_ops.isolation') is null and to_regclass('boga_ops.activations') is null
$$;
revoke all on function boga_preview.standby_closed() from public,anon,authenticated,service_role,boga_developer_sender;

-- Reuse the exact installed exchange, including post-COMMIT proof and replay
-- checks. Refuse drift before specializing the three timing expressions.
do $install$
declare r record; body text; ddl text;
begin
 for r in select * from (values
  ('boga_ops.authorized_sample(bigint,bigint,timestamptz)'::regprocedure,'4f3ab3cee45f8904a8d6186e124787d48704f3eb5ad206881fbc6ff00999763d',
   $old$exists(select from boga_ops.timing where epoch=g and observed<=to_timestamp(captured/1e6)-interval '1 second'
    and valid_until>=to_timestamp(captured/1e6)+interval '60 seconds')$old$,'boga_preview.standby_closed()'),
  ('boga_ops.exchange(bigint,integer,bigint,text,jsonb,jsonb,jsonb,text,text)'::regprocedure,'6ba3bcbb0d83693977697e9d0f3b06eb3b68b4edbd8e176a0291a98477c13ff1',
   'ack,captured,captured+59000000)','ack,captured,null)'),
  ('boga_ops.checkpoint_proof(bigint,bigint,text)'::regprocedure,'cd2227815891f1c6869398ba37f7d41ee5b0e979ebea90a16f981dc91b6163b3',
   'r.latest_commit_us<=r.source_us+59000000','r.latest_commit_us is null')
 ) as patch(proc,digest,original,replacement) loop
  select prosrc,pg_get_functiondef(oid) into strict body,ddl from pg_proc
    where oid=r.proc and proowner='postgres'::regrole;
  if encode(sha256(convert_to(body,'UTF8')),'hex')<>r.digest
    or cardinality(string_to_array(ddl,r.original))<>2 then raise exception 'Unexpected checkpoint contract';end if;
  execute replace(ddl,r.original,r.replacement);
 end loop;
end $install$;
