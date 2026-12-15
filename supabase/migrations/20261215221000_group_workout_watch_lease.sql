-- A watch lease sized to the 15 s poll.
--
-- The lease was 40 s, renewed by any refresh with 30 s or less left, so every
-- 15 s refresh wrote the row. It is now 90 s, renewed by a refresh with 45 s
-- or less left: a steady viewer writes about once per 45 s (every third
-- refresh), and a viewer that misses a poll (30 s) still holds at least 15 s
-- of lease. A poll backed off to 60 s is renewed by the recovery refresh, as
-- before. Joining, leaving, cheering, expiry, recovery and the audience are
-- unchanged. An abandoned lease shows the viewer to the lifter for up to 90 s.
--
-- Patched in place over the live definition.

do $lease$
declare
  _fn constant regprocedure := 'app_public.group_workout_watch(uuid,uuid,text,text,uuid,text)'::regprocedure;
  _definition text := pg_get_functiondef(_fn);
begin
  if (length(_definition) - length(replace(_definition, 'interval ''40 seconds''', ''))) <> 2 * length('interval ''40 seconds''')
    or (length(_definition) - length(replace(_definition, 'interval ''30 seconds''', ''))) <> length('interval ''30 seconds''') then
    raise exception 'group_workout_watch: lease anchors not found as expected';
  end if;
  execute replace(replace(_definition, 'interval ''40 seconds''', 'interval ''90 seconds'''),
    'interval ''30 seconds''', 'interval ''45 seconds''');
end
$lease$;
