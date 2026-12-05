-- Per-exercise sprite animation: a synced, user-owned, nullable text on the
-- definition. Null means the exercise plays no animation, so existing rows
-- need no backfill. The animation list is enforced by the app, never by a
-- server CHECK (a rejection would wedge a client's push backlog, and a newer
-- app may add animations); readers ignore a value they do not know.
--
-- The column is additive, so the sync protocol does not move (see
-- docs/specs/05-data-model.md, "Client schema drift rule"). This migration
-- deploys before the app release that writes it. The agent API neither reads
-- nor writes it; its exercise update sets named columns only, so the value
-- survives an agent edit.

alter table app_public.exercise_definitions
  add column sprite_animation text;

-- Patch the installed sync functions in place so historical migrations stay
-- immutable. Each replacement must match exactly once, so a future baseline
-- edit fails this migration instead of silently leaving an asymmetric wire
-- contract.
create function pg_temp.replace_once(definition text, old text, new text, label text)
returns text
language plpgsql
as $fn$
begin
  if (length(definition) - length(replace(definition, old, ''))) / length(old) <> 1 then
    raise exception 'sprite_animation failed to patch %', label;
  end if;
  return replace(definition, old, new);
end
$fn$;

do $migration$
declare
  definition text;
begin
  select pg_get_functiondef('app_public.sync_push(jsonb)'::regprocedure) into definition;

  definition := pg_temp.replace_once(definition,
    $old$split_by_gym,rest_timer_sec,$old$,
    $new$split_by_gym,rest_timer_sec,sprite_animation,$new$,
    'sync_push: exercise_definitions insert columns');

  -- A writer that omits the key inserts null (no animation).
  definition := pg_temp.replace_once(definition,
    $old$(_fields->>'rest_timer_sec')::integer,$old$,
    $new$(_fields->>'rest_timer_sec')::integer,
        _fields->>'sprite_animation',$new$,
    'sync_push: exercise_definitions insert values');

  -- Omitted-field preservation: only a payload that carried the key may replace
  -- a stored value, so a writer predating the field cannot clear it for a
  -- device that set it.
  definition := pg_temp.replace_once(definition,
    $old$else app_public.exercise_definitions.rest_timer_sec end,$old$,
    $new$else app_public.exercise_definitions.rest_timer_sec end,
        sprite_animation=case when _fields ? 'sprite_animation' then excluded.sprite_animation
          else app_public.exercise_definitions.sprite_animation end,$new$,
    'sync_push: exercise_definitions omitted-field preservation');

  execute definition;
end
$migration$;

do $migration$
declare
  definition text;
begin
  select pg_get_functiondef('app_public.sync_pull(jsonb)'::regprocedure) into definition;
  definition := pg_temp.replace_once(definition,
    $old$'rest_timer_sec', ed.rest_timer_sec,$old$,
    $new$'rest_timer_sec', ed.rest_timer_sec,
             'sprite_animation', ed.sprite_animation,$new$,
    'sync_pull: exercise_definitions pull fields');
  execute definition;
end
$migration$;

drop function pg_temp.replace_once(text, text, text, text);
