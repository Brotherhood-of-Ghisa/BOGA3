-- Keep the established arrival order as an ordinal for paging and older clients.
-- New CoW weeks publish shared places without changing the pinned score arithmetic.
alter table app_public.group_cows add column shared_places boolean not null default false;
update app_public.group_cows set shared_places=true where starts_at>statement_timestamp();
alter table app_public.group_cows alter column shared_places set default true;

create function app_public.group_competition_shared_places() returns boolean
language sql stable set search_path=app_public,pg_temp as $$
  select coalesce(nullif(current_setting('request.headers',true),'')::jsonb->>'x-boga-group-shared-places','')='1';
$$;
revoke all on function app_public.group_competition_shared_places() from public,anon,authenticated,service_role;

create function app_public.group_competition_board_read(p_group_id uuid, p_group_exercise_id uuid, p_metric text, p_certified boolean, p_limit integer, p_cursor text, p_podium boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app_public', 'pg_temp'
AS $function$
declare _uid uuid:=app_public.group_require_app_user(); _ge app_public.group_exercises;
  _shared_places boolean:=app_public.group_competition_shared_places();
  _rules jsonb; _state text; _cursor jsonb; _after integer:=0; _entries jsonb; _me jsonb; _count integer; _last integer; _next text;
begin
  perform app_public.group_competition_require_member(p_group_id,_uid);
  _ge:=app_public.group_board_require_exercise(p_group_id,p_group_exercise_id);
  if p_metric is null or p_metric not in ('volume','e1rm','seconds') or p_certified is null or p_limit is null or p_limit not between 1 and 100 then
    raise exception 'VALIDATION: invalid competition board dimensions' using errcode='P0001';
  end if;
  if (p_metric='seconds') is distinct from (_ge.default_metric='seconds') then
    raise exception 'VALIDATION: metric does not match this comparison' using errcode='P0001';
  end if;
  _rules:=app_public.group_competition_rules_json(_ge);
  _state:=case when _ge.archived_at is not null then 'archived'
    when _ge.published_rules_revision is distinct from _ge.rules_revision then 'rebuilding' else 'ready' end;
  _cursor:=app_public.group_metric_cursor_decode(p_cursor);
  if _cursor is not null then
    if _cursor->>'group_id' is distinct from p_group_id::text or _cursor->>'group_exercise_id' is distinct from _ge.id::text
      or _cursor->>'metric' is distinct from p_metric or _cursor->>'certified' is distinct from p_certified::text
      or _cursor->>'rules_revision' is distinct from _ge.rules_revision::text
      or jsonb_typeof(_cursor->'after_rank') is distinct from 'number' then
      raise exception 'VALIDATION: competition cursor scope mismatch' using errcode='P0001';
    end if;
    begin _after:=(_cursor->>'after_rank')::integer;
    exception when others then raise exception 'VALIDATION: invalid competition cursor rank' using errcode='P0001'; end;
    if _after<0 then raise exception 'VALIDATION: invalid competition cursor rank' using errcode='P0001'; end if;
  end if;
  if _state='rebuilding' then _entries:='[]'; _count:=0;
  else
    -- The ranked entries are built once; the count, the page and the viewer's own row read that one set.
    with ranked as materialized (
      select r.rank as ordinal,r.member_user_id,r.row_json,
        case when _shared_places then rank() over (order by (r.row_json->>'value')::numeric desc)::integer
          else r.rank end as place
        from app_public.group_competition_board_rows(p_group_id,_ge.id,_ge.rules_revision,p_metric,p_certified) r
    ), page as (
      select * from ranked
      where ordinal>_after and (not p_podium or place<=3)
      order by ordinal limit case when p_podium then null else p_limit end
    ) select (select count(*) from ranked),
        (select coalesce(jsonb_agg(jsonb_set(page.row_json,'{rank}',to_jsonb(page.place)) order by page.ordinal),'[]') from page),
        (select max(page.ordinal) from page),
        (select jsonb_set(r.row_json,'{rank}',to_jsonb(r.place)) from ranked r where r.member_user_id=_uid order by r.ordinal limit 1)
      into _count,_entries,_last,_me;
    if not p_podium and _last<_count then _next:=app_public.group_metric_cursor_encode(jsonb_build_object('group_id',p_group_id,'group_exercise_id',_ge.id,
      'metric',p_metric,'certified',p_certified,'rules_revision',_ge.rules_revision,'after_rank',_last)); end if;
  end if;
  return jsonb_build_object('contract_version',4,'group_exercise_id',_ge.id,'rules',_rules,'metric',p_metric,
    'certified',p_certified,'state',_state,'entries',_entries,'entry_count',_count,'me',_me,'next_cursor',_next);
end;
$function$;

revoke all on function app_public.group_competition_board_read(uuid,uuid,text,boolean,integer,text,boolean)
  from public,anon,authenticated,service_role;

create or replace function app_public.group_competition_board(p_group_id uuid,p_group_exercise_id uuid,p_metric text,
  p_certified boolean default true,p_limit integer default 50,p_cursor text default null) returns jsonb
language sql security definer set search_path=app_public,pg_temp as $$
  select app_public.group_competition_board_read(p_group_id,p_group_exercise_id,p_metric,p_certified,p_limit,p_cursor,false);
$$;

create or replace function app_public.group_competition_podiums(p_group_id uuid,p_certified boolean default true)
returns jsonb language plpgsql security definer set search_path=app_public,pg_temp as $$
declare _uid uuid:=app_public.group_require_app_user(); _rows jsonb;
begin
  perform app_public.group_competition_require_member(p_group_id,_uid);
  if p_certified is null then raise exception 'VALIDATION: scope is required' using errcode='P0001'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('exercise',app_public.group_competition_exercise_json(ge),
    'board',app_public.group_competition_board_read(p_group_id,ge.id,ge.default_metric,p_certified,3,null,
      app_public.group_competition_shared_places())) order by ge.name collate "C",ge.id),'[]') into _rows
    from app_public.group_exercises ge where ge.group_id=p_group_id and ge.archived_at is null;
  return jsonb_build_object('contract_version',4,'certified',p_certified,'podiums',_rows);
end $$;

create or replace function app_public.group_cow_store_rankings(p_cow uuid,p_rankings jsonb) returns jsonb
language plpgsql security definer set search_path=app_public,pg_temp as $$
declare ranking jsonb; entry jsonb; entries jsonb; rankings jsonb:='[]';
begin
  perform app_public.group_cow_reject_agent();
  for ranking in select * from jsonb_array_elements(p_rankings) loop
    entries:='[]';
    for entry in select * from jsonb_array_elements(ranking->'entries') loop
      insert into app_public.group_cow_source_refs(cow_id,member_user_id,metric,set_id,definition_id)
        select p_cow,(entry->>'memberId')::uuid,ranking->>'metric',source->>'set_id',source->>'definition_id'
          from jsonb_array_elements(entry->'sources') source on conflict do nothing;
      entries:=entries||jsonb_build_array(entry-'sources');
    end loop;
    -- Derive places only after the worker payload and its provenance have been validated.
    if (select shared_places from app_public.group_cows where id=p_cow) then
      select coalesce(jsonb_agg(jsonb_set(r.entry,'{rank}',to_jsonb(r.place)) order by r.ordinal),'[]')
        into entries
        from (select e.entry,e.ordinal,rank() over (order by (e.entry->>'value')::double precision desc)::integer as place
          from jsonb_array_elements(entries) with ordinality e(entry,ordinal)) r;
    end if;
    rankings:=rankings||jsonb_build_array(ranking||jsonb_build_object('entries',entries));
  end loop;
  return rankings;
end $$;

CREATE OR REPLACE FUNCTION app_public.group_cow_result_rows(p_cow app_public.group_cows, p_metric text)
 RETURNS TABLE(ordinal integer, member_id uuid, row_json jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'app_public', 'pg_temp'
AS $function$
begin
  perform app_public.group_cow_reject_agent();
  if app_public.group_cow_public_state(p_cow)<>'ready' then return; end if;
  return query with ranking as (
    select r from jsonb_array_elements(case when p_cow.finalized_at is not null then p_cow.final_rankings
      else p_cow.live_rankings->'rankings' end) r where r->>'metric'=p_metric
  ), members as (
    select p.member_user_id,e.entry,
      case when p_cow.shared_places and not app_public.group_competition_shared_places()
        then e.ordinal::integer else (e.entry->>'rank')::integer end as place,
      r.r->'unavailableMemberIds' ? p.member_user_id::text as arithmetic_unavailable
      from app_public.group_cow_participants p cross join ranking r
      left join lateral jsonb_array_elements(r.r->'entries') with ordinality e(entry,ordinal)
        on e.entry->>'memberId'=p.member_user_id::text
      where p.cow_id=p_cow.id
  ), sources as materialized (
    -- Materialized, so the rule is not pushed below the distinct to run per set.
    select distinct refs.member_user_id,refs.definition_id from app_public.group_cow_source_refs refs
      where refs.cow_id=p_cow.id and refs.metric=p_metric
  ), disclosure as materialized (
    select m.*,not (p_cow.start_context->>'normalized')::boolean and (exists(
      select 1 from app_public.groups g join app_public.group_exercises ge on ge.group_id=g.id
        where g.id=p_cow.group_id and ge.id=p_cow.group_exercise_id and g.deleted_at is null
          and g.bodyweight_calculations_enabled and ge.bodyweight_contribution>0) or exists(
      select 1 from sources s where s.member_user_id=m.member_user_id and
        app_public.group_competition_redacts_exercise(array[p_cow.group_id],m.member_user_id,nullif(s.definition_id,'')))) as suppressed
      from members m
  ), visible as (
    -- A visible peer's equal score would disclose the suppressed score.
    select d.*, d.suppressed or (p_cow.shared_places and d.entry is not null and
      bool_or(d.suppressed) over (partition by d.entry->>'rank')) as hidden
    from disclosure d
  ) select m.place,m.member_user_id,jsonb_build_object('rank',m.place,
      'member',app_public.group_member_ref_json(m.member_user_id),
      'former',not exists(select 1 from app_public.group_memberships p where p.group_id=p_cow.group_id and p.user_id=m.member_user_id and p.ended_at is null),
      'value',case when not m.hidden then m.entry->'value' end,
      'state',case when m.hidden or m.arithmetic_unavailable then 'unavailable' when m.entry is null then 'unranked' else 'ranked' end)
        ||app_public.group_competition_added_e1rm_json(p_metric,
          app_public.group_competition_unit(p_metric,(p_cow.start_context->>'normalized')::boolean),
          case when not m.hidden and not m.arithmetic_unavailable then m.entry->'value' end,
          (p_cow.start_context->>'bodyweight_contribution')::numeric)
    from visible m;
end $function$;

CREATE OR REPLACE FUNCTION app_public.group_cow_public_result(p_cow app_public.group_cows, p_metrics text[], p_before text, p_limit integer, p_top boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'app_public', 'pg_temp'
AS $function$
declare metric text; state text:=app_public.group_cow_public_state(p_cow); ranks jsonb:='[]'; rows jsonb; page jsonb;
  cursor jsonb; edge integer:=0; edge_id uuid:='00000000-0000-0000-0000-000000000000'; last_row jsonb; total integer; more boolean;
  supports_shared_places boolean:=app_public.group_competition_shared_places();
  all_places boolean:=p_top and supports_shared_places;
  cursor_mode jsonb:=case when p_cow.shared_places and supports_shared_places then 'true'::jsonb end;
  ge app_public.group_exercises; normalized boolean; unit text; publication uuid;
begin
  perform app_public.group_cow_reject_agent();
  select * into ge from app_public.group_exercises where id=p_cow.group_exercise_id and group_id=p_cow.group_id;
  normalized:=case when (p_cow.start_context->>'available')::boolean then (p_cow.start_context->>'normalized')::boolean end;
  publication:=case when state<>'pending' then p_cow.publication_id end;
  if p_before is not null then
    begin
      cursor:=p_before::jsonb;
      if cardinality(p_metrics)<>1 or not (cursor ?& array['group','cow','revision','metric','publication','rank','member']) or
        cursor-array['group','cow','revision','metric','publication','rank','member','shared_places']<>'{}'::jsonb or
        cursor->'shared_places' is distinct from cursor_mode or
        cursor->>'group' is distinct from p_cow.group_id::text or cursor->>'cow' is distinct from p_cow.id::text or
        cursor->>'metric' is distinct from p_metrics[1] or (cursor->>'revision')::bigint is distinct from p_cow.revision then raise exception 'bad scope'; end if;
      edge:=(cursor->>'rank')::integer; edge_id:=(cursor->>'member')::uuid;
      if edge is null or edge<1 or edge_id is null then raise exception 'bad edge'; end if;
    exception when others then raise exception 'VALIDATION: invalid CoW cursor' using errcode='P0001'; end;
    if cursor->>'publication' is distinct from publication::text then raise exception 'CONFLICT: CoW changed; refresh results' using errcode='P0001'; end if;
  end if;
  foreach metric in array p_metrics loop
    unit:=case when normalized is null then null when metric='improvement' then 'percent'
      else app_public.group_competition_unit(metric,normalized) end;
    with r as materialized (select * from app_public.group_cow_result_rows(p_cow,metric))
    select (select count(*)::integer from r),coalesce(jsonb_agg(x.row_json order by coalesce(x.ordinal,2147483647),x.member_id),'[]'),not all_places and count(*)>p_limit
      into total,rows,more
      from (select * from r where (not p_top or r.ordinal<=case when all_places then p_limit else 3 end) and (coalesce(r.ordinal,2147483647),r.member_id)>(edge,edge_id)
        order by coalesce(r.ordinal,2147483647),r.member_id limit case when all_places then null else p_limit+1 end) x;
    if more then rows:=rows-(jsonb_array_length(rows)-1); end if;
    last_row:=rows->(jsonb_array_length(rows)-1);
    page:=jsonb_build_object('metric',metric,'unit',unit,'entries',rows,'entry_count',total,'next_cursor',case when more then
      (jsonb_build_object('group',p_cow.group_id,'cow',p_cow.id,'revision',p_cow.revision,'metric',metric,'publication',publication,
        'rank',coalesce((last_row->>'rank')::integer,2147483647),'member',last_row->'member'->>'user_id') ||
        case when cursor_mode is null then '{}'::jsonb else jsonb_build_object('shared_places',cursor_mode) end)::text end);
    ranks:=ranks||jsonb_build_array(page);
  end loop;
  return jsonb_build_object('cow',app_public.group_cow_json(p_cow),'exercise',case when ge.id is not null then app_public.group_competition_exercise_json(ge) end,
    'bodyweight_calculations_enabled',(select bodyweight_calculations_enabled from app_public.groups where id=p_cow.group_id),
    'state',state,'normalized',normalized,'publication_id',publication,'rankings',ranks);
end $function$;
