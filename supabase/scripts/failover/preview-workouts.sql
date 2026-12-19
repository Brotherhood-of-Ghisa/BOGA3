-- Atlas only. Install under the maintenance lock after the updated authorize()
-- definition, before advancing the trial. No authority is issued by this script.
set local search_path=pg_catalog;
set local lock_timeout='2s';
lock table boga_preview.trial in access exclusive mode;
do $$
begin
 if (current_user='postgres' and not pg_is_in_recovery()
     and exists(select from boga_preview.trial where singleton and site='atlas' and phase='compare'
                and ends_at>clock_timestamp() and batch=current_setting('boga.preview_batch',true))
     and not exists(select from auth.sessions) and not exists(select from auth.oauth_consents)
     and not exists(select from cron.job where active)
     and not exists(select from app_public.notification_config where sending_enabled)
     and boga_authority.checkpoint_owners() is not null and boga_authority.bounded()
     and exists(select from boga_authority.checkpoint_boot where started=pg_postmaster_start_time())
     and exists(select from boga_authority.status where protected and not writable and not last_grant and epoch=0))
 is not true then raise exception 'Expected enrolled, fenced Atlas Preview';end if;
end $$;

-- A phone reconciles once per epoch. Capture the first accepted source cutoff
-- and activation, never a moving cutoff or the older comparison timestamp.
create table boga_preview.activation (
 epoch bigint primary key, checkpoint bigint not null, activated bigint not null,
 owners text not null, check(checkpoint>0 and activated between checkpoint and checkpoint+12000)
);
alter table boga_preview.activation enable row level security;
revoke all on boga_preview.activation from public, anon, authenticated, service_role;

create function boga_preview.pin_activation() returns trigger language plpgsql security definer
set search_path=pg_catalog,pg_temp as $$
begin
 if new.allowed and not old.allowed then
   if not exists(select from boga_preview.trial where site='atlas' and phase='exercise' and ends_at>clock_timestamp())
   then raise exception 'Inactive Preview';end if;
   insert into boga_preview.activation values(new.epoch,new.issued_us/1000,
     floor(extract(epoch from new.received_at)*1000)::bigint,boga_authority.checkpoint_owners());
 end if;
 return new;
end $$;
revoke all on function boga_preview.pin_activation() from public,anon,authenticated,service_role;
create trigger preview_activation after update on boga_authority.local_grant
for each row execute function boga_preview.pin_activation();

-- Frankfurt's committed checkpoint is the only source of an accepted lease.
-- Never give a phone the final ten seconds reserved for the database fence.
create function boga_preview.atlas_route() returns jsonb language plpgsql security definer
set search_path=pg_catalog,pg_temp as $$
declare ts timestamptz; ms bigint; deadline bigint; t boga_preview.trial;
 l boga_authority.local_grant; a boga_preview.activation;
begin
 perform boga_preview.authorize();
 select * into strict t from boga_preview.trial where singleton and site='atlas' and phase='exercise';
 select * into strict l from boga_authority.local_grant where singleton;
 select * into a from boga_preview.activation where epoch=l.epoch;
 if (a.owners=boga_authority.checkpoint_owners() and boga_authority.bounded() and
     exists(select from boga_authority.checkpoint_boot where started=pg_postmaster_start_time()))
 is not true then return null;end if;
 ts:=clock_timestamp();
 ms:=floor(extract(epoch from ts)*1000)::bigint;
 if boga_authority.valid(l,ts) is not true or ms<a.activated then return null;end if;
 deadline:=least(ms+15000,l.expires_us/1000-10000,floor(extract(epoch from t.ends_at)*1000)::bigint);
 if deadline<=ms then return null;end if;
 return jsonb_build_object('version',2,'preview_batch',t.batch,'writer','atlas','epoch',l.epoch,
   'owner',auth.uid(),'checkpoint',a.checkpoint,'activated',a.activated,'now',ms,'until',deadline);
end $$;
create function app_public.preview_recovery_route() returns jsonb language sql security invoker
set search_path=pg_catalog as $$select boga_preview.atlas_route()$$;
revoke all on function boga_preview.atlas_route(),app_public.preview_recovery_route() from public,anon,authenticated,service_role;
grant execute on function boga_preview.atlas_route(),app_public.preview_recovery_route() to authenticated;
