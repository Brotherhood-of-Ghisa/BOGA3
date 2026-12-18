-- Direct operator connection to the controller. Read one consistent frozen generation.
begin isolation level repeatable read;
set local search_path=pg_catalog;
set local timezone='UTC';
select 1/((current_user='postgres' and d.phase='hold' and not d.automatic and d.stopped_hash=c.checkpoint
 and d.stopped_at is not null and boga_transfer.bound() and boga_ops.idle()
 and exists(select from boga_ops.incidents where epoch=d.epoch and closed is null
   and destination=case when c.enabled then 'frankfurt' else 'atlas' end))::int)
 from boga_authority.decision d cross join boga_transfer.control c for share;
select jsonb_build_object('epoch',d.epoch,'forward',c.enabled,'receipt',m.receipt,
 'base',cp.manifest,'manifest',boga_transfer.manifest(true),'floors',boga_transfer.next_values(),
 'owners',(select jsonb_agg(binding order by binding) from boga_auto.developer_owners),
 'policy',(select jsonb_agg(jsonb_build_array(tab::text,move) order by pos) from boga_transfer.policy))
 from boga_authority.decision d cross join boga_transfer.control c
 join boga_transfer.checkpoints cp on cp.checkpoint=c.checkpoint join boga_transfer.marks m on m.n=cp.seq where m.final;
select encode(convert_to(boga_transfer.snapshot(p.tab)::text,'UTF8'),'hex')
 from boga_transfer.policy p cross join boga_transfer.control c
 join boga_transfer.checkpoints cp on cp.checkpoint=c.checkpoint
 where p.move and not c.enabled and cp.manifest->>p.tab::text<>boga_transfer.fingerprint(boga_transfer.snapshot(p.tab))
 order by p.tab::text collate "C";
rollback;
