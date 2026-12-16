-- Group reads take no lock on the group row.
--
-- Every group read held the row KEY SHARE for its call (the member check), a
-- tuple lock per read: it made readers wait for rule changes and management
-- (FOR UPDATE), and it made those wait for every reader in flight. A read now
-- takes none. Each statement of a read sees its own snapshot, so a read of
-- several statements may mix rows from either side of a concurrent publication
-- or rule change; the next read is consistent. Each statement reads one
-- rules revision.
--
-- Mutating RPCs keep their own locks: management, rule changes and
-- certification take the row FOR UPDATE through group_require_member(…, true),
-- the comparison publishers take it FOR NO KEY UPDATE, CoW and the
-- notification fences take theirs, and a prediction write (group_prediction_enter)
-- keeps its KEY SHARE. The one call of the member check that also writes,
-- group_workout_watch, writes a lease row whose foreign keys take the same
-- KEY SHARE for that statement, and the audience filters ended memberships.
--
-- Patched in place over the live definitions.

do $reads$
declare
  _definition text;
  _statement constant text := '[ \t]*perform 1 from app_public\.groups[^;]* for key share;[ \t]*\n';
  _fn regprocedure;
begin
  -- The competition readers' member check (the screens, the CoW and watch reads).
  _definition := pg_get_functiondef('app_public.group_competition_require_member(uuid,uuid)'::regprocedure);
  if (select count(*) from regexp_matches(_definition, _statement, 'g')) <> 1 then
    raise exception 'group_competition_require_member: row lock not found exactly once';
  end if;
  _definition := regexp_replace(_definition,
    '[ \t]*-- Readers wait for rule changes[^\n]*\n[ \t]*-- publisher \(FOR NO KEY UPDATE\)[^\n]*\n', '');
  execute regexp_replace(_definition, _statement,
    E'  -- No lock on the group row: a read waits for no publisher, rule change or\n'
    || E'  -- management call, and none waits for it.\n');

  -- The meet and prediction readers: the lock's result is unused.
  foreach _fn in array array[
    'app_public.group_meet_require_reader(uuid,uuid)'::regprocedure,
    'app_public.group_prediction_require_reader(uuid,uuid)'::regprocedure,
    'app_public.group_prediction_settings_get(uuid)'::regprocedure,
    'app_public.agent_group_prediction_groups_at(timestamp with time zone,uuid,text)'::regprocedure]
  loop
    _definition := pg_get_functiondef(_fn);
    if (select count(*) from regexp_matches(_definition, _statement, 'g')) <> 1 then
      raise exception '%: row lock not found exactly once', _fn;
    end if;
    _definition := regexp_replace(_definition, '[ \t]*-- KEY SHARE, like a single-group read[^\n]*\n', '');
    execute regexp_replace(_definition, _statement, '');
  end loop;

  -- The agent read gate tests whether the group is live (`found`): keep the
  -- plain read, without its lock.
  _definition := pg_get_functiondef('app_public.group_prediction_read_enter(uuid,text,uuid)'::regprocedure);
  if (select count(*) from regexp_matches(_definition, ' for key share;', 'g')) <> 1 then
    raise exception 'group_prediction_read_enter: row lock not found exactly once';
  end if;
  execute replace(_definition, ' for key share;', ';');
end
$reads$;

-- A removal can now commit between a caller's member check and its own read
-- of the membership. The callers that read it into a variable answer
-- NOT_FOUND then, as the check would have, not a raw "no rows" or NOT NULL
-- error.
do $membership$
declare
  _cases constant text[][] := array[
    array['app_public.group_technique_access(uuid,uuid,uuid,boolean,boolean)',
      E'select m.id into strict membership_id from app_public.group_memberships m\n'
      || E'    where m.group_id = p_group_id and m.user_id = p_user_id and m.ended_at is null;\n',
      'membership_id'],
    array['app_public.group_shared_technique_access(uuid,uuid,uuid,boolean)',
      E'select m.id into strict membership_id from app_public.group_memberships m\n'
      || E'    where m.group_id = p_group_id and m.user_id = p_user_id and m.ended_at is null;\n',
      'membership_id'],
    array['app_public.group_workout_watch(uuid,uuid,text,text,uuid,text)',
      E'select m.id into membership from app_public.group_memberships m\n'
      || E'    where m.group_id = p_group_id and m.user_id = viewer and m.ended_at is null;\n',
      'membership']];
  _definition text;
  _i int;
begin
  for _i in 1 .. array_length(_cases, 1) loop
    _definition := pg_get_functiondef(_cases[_i][1]::regprocedure);
    if (length(_definition) - length(replace(_definition, _cases[_i][2], ''))) <> length(_cases[_i][2]) then
      raise exception '%: membership read not found exactly once', _cases[_i][1];
    end if;
    execute replace(_definition, _cases[_i][2],
      replace(_cases[_i][2], 'into strict', 'into')
      || '  if ' || _cases[_i][3] || E' is null then\n'
      || E'    raise exception ''NOT_FOUND: group not found'' using errcode = ''P0001'';\n'
      || E'  end if;\n');
  end loop;
end
$membership$;
