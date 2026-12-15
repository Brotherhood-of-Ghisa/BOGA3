-- The choice travels with the occurrence, including offline creations. Never
-- infer it from a workout date, a sync timestamp or the viewer's app version.
alter table app_public.session_exercises
  add column share_incognito_name boolean not null default false;

-- Keep both choices fixed on edits, tombstones, restores and merge upserts.
create or replace function app_public.guard_block_visibility() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_table_name = 'session_exercises' then
    new.exclude_from_groups := old.exclude_from_groups;
    new.share_incognito_name := old.share_incognito_name;
  elsif old.session_exercise_id is distinct from new.session_exercise_id then
    if not exists (
      select 1 from app_public.session_exercises a join app_public.session_exercises b
        on a.exclude_from_groups = b.exclude_from_groups
      where a.owner_user_id = old.owner_user_id and a.id = old.session_exercise_id
        and b.owner_user_id = new.owner_user_id and b.id = new.session_exercise_id
    ) then
      raise exception 'VALIDATION: incompatible exercise blocks' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
create or replace trigger keep_block_visibility
  before update of exclude_from_groups, share_incognito_name on app_public.session_exercises
  for each row execute function app_public.guard_block_visibility();

-- Preserve the deployed sync signatures, access checks and version protocol.
-- A missing flag (including an old saved conflict) always means anonymous.
do $migration$
declare change record; definition text;
begin
  for change in select * from (values
    ('app_public.sync_push(jsonb)',
      'machine_name, exclude_from_groups,',
      'machine_name, exclude_from_groups, share_incognito_name,'),
    ('app_public.sync_push(jsonb)',
      $old$coalesce((_fields ->> 'exclude_from_groups')::boolean, false),$old$,
      $new$coalesce((_fields ->> 'exclude_from_groups')::boolean, false),
        coalesce(_fields->'share_incognito_name' = 'true'::jsonb, false),$new$),
    ('app_public.sync_pull(jsonb)',
      $old$'exclude_from_groups', sx.exclude_from_groups,$old$,
      $new$'exclude_from_groups', sx.exclude_from_groups, 'share_incognito_name', sx.share_incognito_name,$new$),
    ('app_public.workout_resolve_missing(text,boolean,text)',
      $old$candidate:='{"exclude_from_groups":false}'::jsonb$old$,
      $new$candidate:='{"exclude_from_groups":false,"share_incognito_name":false}'::jsonb$new$)
  ) as changes(target, anchor, replacement) loop
    definition := pg_get_functiondef(change.target::regprocedure);
    if (length(definition) - length(replace(definition,change.anchor,''))) <> length(change.anchor) then
      raise exception 'Unexpected source in % at %', change.target, change.anchor;
    end if;
    execute replace(definition,change.anchor,change.replacement);
  end loop;
end;
$migration$;

-- Legacy readers validate the exact three-field card. Only a capable reader
-- and a newly named occurrence together can add the logged name. The ordinary
-- builder still omits all Incognito sources before joining any sets.
create or replace function app_public.group_competition_session_exercises_v2(p_groups uuid[],p_member uuid,p_session text)
returns jsonb language sql stable set search_path = '' as $$
  with ordinary as materialized (
    select app_public.group_ordinary_session_exercises(p_groups,p_member,p_session) as items,
      nullif(current_setting('request.headers',true),'')::jsonb as headers
  )
  select case when headers->>'x-boga-group-incognito'='1'
    then (select coalesce(jsonb_agg(item order by position,block_id collate "C"),'[]'::jsonb) from (
      select v as item,(v->>'order_index')::int as position,v->>'session_exercise_id' as block_id
        from jsonb_array_elements(items) v
      union all
      select jsonb_build_object('visibility','incognito','size',b.size,'variant',b.variant)
          || case when se.share_incognito_name and headers->>'x-boga-group-incognito-names'='1'
                  and btrim(se.name)<>''
             then jsonb_build_object('name',se.name) else '{}'::jsonb end,
        se.order_index,se.id
        from app_public.group_incognito_blocks b join app_public.session_exercises se
          on se.owner_user_id=b.member_user_id and se.id=b.block_id and se.session_id=b.session_id
        where b.member_user_id=p_member and b.session_id=p_session and b.size is not null
          and se.exclude_from_groups and se.deleted_at is null
    ) ordered)
    else items end from ordinary;
$$;
