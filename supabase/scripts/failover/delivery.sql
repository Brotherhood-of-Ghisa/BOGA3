-- FIFO leasing. A delivery receipt has no authority over a writer.
create function boga_ops.claim() returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare item boga_ops.outbox;
begin
 select * into item from boga_ops.outbox where delivered is null order by created,id limit 1 for update;
 if not found or item.leased_until>clock_timestamp() then return null;end if;
 update boga_ops.outbox set claim=gen_random_uuid(),leased_until=clock_timestamp()+interval '3 minutes'
 where id=item.id returning * into item;
 return jsonb_build_object('event',item.event,'id',item.id,'claim',item.claim,'incident',item.incident,'created',item.created,'risk',item.risk);
end $$;
create function boga_ops.ack(event_id uuid, token uuid) returns boolean language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
 update boga_ops.outbox set delivered=clock_timestamp(),claim=null,leased_until=null
 where id=event_id and claim=token and delivered is null and leased_until>clock_timestamp();
 return found;
end $$;
revoke all on all functions in schema boga_ops from public,anon,authenticated,service_role;
revoke all on all tables in schema boga_ops from public,anon,authenticated,service_role;
grant usage on schema boga_ops to boga_incident_web,boga_incident_observer,boga_incident_mail;
grant execute on function boga_ops.request(uuid,uuid,text,text,text,text) to boga_incident_web;
grant execute on function boga_ops.epoch(),boga_ops.tick(bigint,timestamptz,boolean) to boga_incident_observer;
grant execute on function boga_ops.claim(),boga_ops.ack(uuid,uuid) to boga_incident_mail;
