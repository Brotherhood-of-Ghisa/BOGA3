-- Supplied over stdin by reconcile.py to the fenced Atlas owner, never installed.
-- The psql binding is a single base64 JSON value. Everything, including sequence
-- restarts and trigger changes, rolls back together on any mismatch.
begin;
set local search_path=pg_catalog;
set local timezone='UTC';
set local lock_timeout='3s';
set local statement_timeout='30s';
create temporary table frame on commit drop as select convert_from(decode($1,'base64'),'UTF8')::jsonb as data
\bind 'FRAME'
\g
do $$
declare
 f jsonb; r record; k text; col record; v bigint; target bigint; expected bigint;
 fields text; assignments text; keys text; pk name[]; original text; wanted text;
 count_changed int; removed int:=0; initial jsonb; actual jsonb; boot bigint;
begin
 select data into strict f from pg_temp.frame;
 expected:=(f->>'epoch')::bigint;
 if (current_user='postgres' and not pg_is_in_recovery() and expected>2 and
  jsonb_array_length(f->'policy')=98 and (select count(*) from jsonb_object_keys(f->'manifest'))=91
  and (select count(*) from jsonb_object_keys(f->'floors'))=10) is not true then raise exception 'Invalid scope';end if;
 perform 1 from boga_authority.local_grant where singleton for update;
 create temporary table plan on commit drop as
 select ord, (entry->>0)::regclass as tab,(entry->>1)::boolean as move
 from jsonb_array_elements(f->'policy') with ordinality q(entry,ord);
 if (select count(distinct tab) from pg_temp.plan where tab in
   (select oid from pg_class where relkind='r' and relnamespace in ('app_public'::regnamespace,'public'::regnamespace)))<>98
   or (select count(*) from pg_temp.plan where move)<>91 then raise exception 'Scope drift';end if;
 for r in select * from pg_temp.plan order by ord loop
   execute format('lock table %s in access exclusive mode',r.tab);
 end loop;
 if (boga_authority.bounded() and exists(select from boga_authority.status where protected and not writable
     and not last_grant and epoch in (expected-2,expected)) and not exists(select from pg_prepared_xacts)
   and not exists(select from pg_trigger t join pg_temp.plan p on t.tgrelid=p.tab where not t.tgisinternal and
     t.tgenabled<>case when t.tgname in ('boga_atlas_writer','boga_atlas_commit') then 'A' else 'O' end::"char")
   and not exists(select from cron.job where active) and not exists(select from cron.job_run_details where end_time is null)
   and not exists(select from net.http_request_queue) and not exists(select from app_public.notification_config where sending_enabled)
   and not exists(select from app_public.notification_deliveries where state not in ('receipt_ok','expired','cancelled','failed')
       or lease_until>clock_timestamp() or receipt_lease_until>clock_timestamp())
   and not exists(select from app_public.group_eval_queue) and not exists(select from app_public.group_metric_eval_queue)
   and not exists(select from app_public.notification_moment_queue)) is not true then raise exception 'Atlas is not drained';end if;
 create temporary table changed(ord bigint,tab regclass,payload jsonb) on commit drop;
 for r in select * from pg_temp.plan where move order by ord loop
   k:=r.tab::text;
   execute format('select jsonb_build_object($1,coalesce(jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text collate "C"),''[]''::jsonb)) from %s x',r.tab)
    into initial using k;
   original:=encode(sha256(convert_to(initial::text,'UTF8')),'hex');
   wanted:=f->'manifest'->>k;
   if original=wanted then continue;end if;
   if (original=f->'base'->>k and wanted=encode(sha256(convert_to((f->'frames'->k)::text,'UTF8')),'hex')
     and jsonb_typeof(f->'frames'->k->k)='array') is not true then raise exception 'Divergent Atlas copy';end if;
   insert into pg_temp.changed values(r.ord,r.tab,f->'frames'->k->k);
   execute format('alter table %s disable trigger user',r.tab);
 end loop;
 set constraints all deferred;
 for r in select * from pg_temp.changed order by ord loop
   select array_agg(a.attname order by u.ord),string_agg(quote_ident(a.attname),',' order by u.ord)
    into pk,keys from pg_index i cross join lateral unnest(i.indkey) with ordinality u(num,ord)
    join pg_attribute a on a.attrelid=i.indrelid and a.attnum=u.num
    where i.indrelid=r.tab and i.indisvalid and (i.indisprimary or
     (i.indexrelid::regclass::text='app_public.group_metric_eval_delta_key' and i.indisunique and i.indnullsnotdistinct));
   if pk is null then raise exception 'Missing key';end if;
   select string_agg(quote_ident(attname),',' order by attnum),
    string_agg(format('%1$I=excluded.%1$I',attname),',') filter(where attname<>all(pk) and attidentity='')
    into fields,assignments from pg_attribute where attrelid=r.tab and attnum>0 and not attisdropped and attgenerated='';
   execute format('insert into %1$s as dst (%2$s) overriding system value select %2$s from jsonb_populate_recordset(null::%1$s,$1)
     on conflict (%3$s) do %4$s',r.tab,fields,keys,case when assignments is null then 'nothing'
     else 'update set '||assignments||' where to_jsonb(dst) is distinct from to_jsonb(excluded)' end) using r.payload;
 end loop;
 for r in select * from pg_temp.changed order by ord desc loop
   execute format('delete from %s x where to_jsonb(x) not in (select value from jsonb_array_elements($1))',r.tab) using r.payload;
   get diagnostics count_changed=row_count;
   removed:=removed+count_changed;
   if removed>10 then raise exception 'Removal limit';end if;
 end loop;
 set constraints all immediate;
 for r in select * from pg_temp.changed order by ord loop
   execute format('alter table %s enable trigger user',r.tab);
   execute format('alter table %s enable always trigger boga_atlas_writer',r.tab);
   execute format('alter table %s enable always trigger boga_atlas_commit',r.tab);
   execute format('select coalesce(jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text collate "C"),''[]''::jsonb) from %s x',r.tab) into actual;
   if actual is distinct from r.payload then raise exception 'Reverse copy mismatch';end if;
 end loop;
 boot:=0;
 for col in select s.oid::regclass seq,p.tab,a.attname from pg_class s
   join pg_depend d on d.objid=s.oid and d.classid='pg_class'::regclass and d.refclassid=d.classid and d.deptype in ('i','a')
   join pg_temp.plan p on p.tab=d.refobjid and p.move
   join pg_attribute a on a.attrelid=p.tab and a.attnum=d.refobjsubid
   join pg_sequence q on q.seqrelid=s.oid where s.relkind='S' and s.relnamespace='app_public'::regnamespace
   and not q.seqcycle and q.seqincrement=1 and q.seqcache=1 loop
   target:=(f->'floors'->>col.seq::text)::bigint;
   execute format('select greatest(last_value+is_called::int,(select max(%I)+1 from %s)) from %s',col.attname,col.tab,col.seq) into v;
   if (target>=v) is not true then raise exception 'Sequence reversal';end if;
   execute format('alter sequence %s restart with %s',col.seq,target);
   boot:=boot+1;
 end loop;
 if boot<>10 or boga_authority.bounded() is not true then raise exception 'Guard or sequence drift';end if;
 if exists(select from boga_authority.local_grant where epoch=expected-2) then
   if boga_authority.accept(expected,floor(extract(epoch from clock_timestamp())*1e6)::bigint,0,false) is not true
   then raise exception 'Surrender failed';end if;
 end if;
end $$;
commit;
