-- Only for a fresh, independently isolated replacement. Never use a
-- returned source as a target. The empty baseline prevents overwriting it.
begin isolation level repeatable read;
set local search_path=pg_catalog;
set local timezone='UTC';
select 1/((current_user='postgres' and boga_ops.rebuild_anchor() is not null
 and boga_transfer.bound() and boga_ops.idle())::int)
 from boga_authority.decision where singleton for share;
select jsonb_build_object('epoch',i.epoch,'incident',i.id,'anchor',boga_ops.rebuild_anchor(),
 'forward',false,'manifest',boga_transfer.manifest(true),'floors',boga_transfer.next_values(),
 'base',(select jsonb_object_agg(tab::text,boga_transfer.fingerprint(jsonb_build_object(tab::text,'[]'::jsonb)))
   from boga_transfer.policy where move),
 'owners',(select jsonb_agg(binding order by binding) from boga_auto.developer_owners),
 'policy',(select jsonb_agg(jsonb_build_array(tab::text,move) order by pos) from boga_transfer.policy))
 from boga_ops.incidents i where i.closed is null;
select encode(convert_to(boga_transfer.snapshot(p.tab)::text,'UTF8'),'hex')
 from boga_transfer.policy p where p.move
 and boga_transfer.snapshot(p.tab)<>jsonb_build_object(p.tab::text,'[]'::jsonb)
 order by p.tab::text collate "C";
rollback;
