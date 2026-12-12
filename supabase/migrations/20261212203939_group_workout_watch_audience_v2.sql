-- The lifter can receive cheers through several shares of the same workout.
-- Keep the original audience RPC's exact payload for installed clients.
create function app_public.group_workout_watch_audience_v2(p_session_id text)
returns jsonb language plpgsql stable security definer set search_path = app_public, pg_temp as $$
declare
  audience jsonb := app_public.group_workout_watch_audience(p_session_id);
  lifter uuid := auth.uid();
  cheers jsonb;
begin
  -- The original read authorizes the lifter and selects the five recent cheers.
  if jsonb_array_length(audience->'cheers') = 0 then return audience; end if;

  with visible_shares as materialized (
    select g.id, g.name
    from app_public.group_session_shares sh
    join app_public.groups g on g.id = sh.group_id and g.deleted_at is null
    join app_public.group_memberships m on m.group_id = g.id and m.user_id = lifter and m.ended_at is null
    where sh.member_user_id = lifter and sh.session_id = p_session_id
  )
  select jsonb_agg(c.cheer || jsonb_build_object('group_name', origin.name) order by c.position)
    into cheers
    from jsonb_array_elements(audience->'cheers') with ordinality as c(cheer, position)
    left join app_public.group_workout_watches w on w.lifter_user_id = lifter and w.session_id = p_session_id
      and w.cheer_id = (c.cheer->>'id')::uuid
    left join visible_shares origin on origin.id = w.group_id
      and exists (select 1 from visible_shares other where other.id <> origin.id);
  return jsonb_set(audience, '{cheers}', cheers);
end;
$$;

revoke all on function app_public.group_workout_watch_audience_v2(text) from public, anon, authenticated, service_role;
grant execute on function app_public.group_workout_watch_audience_v2(text) to anon, authenticated;
