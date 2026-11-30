-- Exercise selection for meets. A round identifies the candidate slate, while
-- the version also changes when an organizer edits the cutoff or slot count.
create table app_public.group_meet_ballots (
  meet_id uuid primary key references app_public.group_meets(id) on delete cascade,
  version bigint not null default 1,
  round_id uuid not null,
  candidate_ids uuid[] not null,
  winner_count integer not null check (winner_count between 0 and 20),
  cutoff_at timestamptz not null,
  default_cutoff boolean not null,
  opened_at timestamptz,
  closed_at timestamptz,
  result_order uuid[] not null default '{}',
  no_votes boolean not null default false
);

create table app_public.group_meet_ballot_votes (
  meet_id uuid not null references app_public.group_meet_ballots(meet_id) on delete cascade,
  round_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  ranking uuid[] check (coalesce(array_ndims(ranking), 1) = 1),
  primary key (meet_id, round_id, user_id)
);

alter table app_public.group_meet_ballots enable row level security;
alter table app_public.group_meet_ballot_votes enable row level security;
revoke all on app_public.group_meet_ballots, app_public.group_meet_ballot_votes
  from public, anon, authenticated;
create index group_meet_ballots_due on app_public.group_meet_ballots(cutoff_at)
  where winner_count > 0 and opened_at is not null and closed_at is null;

create function app_public.group_meet_ballot_electors(p_meet app_public.group_meets, p_round uuid, p_at timestamptz)
returns table(user_id uuid) language sql stable set search_path = app_public, pg_temp as $$
  select v.user_id from app_public.group_meet_ballot_votes v
  where v.meet_id = p_meet.id and v.round_id = p_round and exists (
    select 1 from app_public.group_memberships m where m.group_id = p_meet.group_id and m.user_id = v.user_id
      and m.joined_at <= p_at and (m.ended_at is null or m.ended_at > p_at)
  );
$$;

create function app_public.group_meet_ballot_ready(
  p_meet app_public.group_meets, p_ballot app_public.group_meet_ballots, p_now timestamptz
) returns boolean language sql stable set search_path = app_public, pg_temp as $$
  select p_ballot.winner_count > 0 and p_ballot.opened_at is not null and p_ballot.closed_at is null and (
    p_ballot.cutoff_at <= p_now or (
      exists (select 1 from app_public.group_meet_ballot_electors(p_meet, p_ballot.round_id, p_now))
      and not exists (
        select 1 from app_public.group_meet_ballot_electors(p_meet, p_ballot.round_id, p_now) e
        where not exists (
          select 1 from app_public.group_meet_ballot_votes v
          where v.meet_id = p_meet.id and v.round_id = p_ballot.round_id and v.user_id = e.user_id and v.ranking is not null
        )
      )
    )
  );
$$;

-- Keep surviving challenges and their metrics when a ballot is recounted.
create function app_public.group_meet_ballot_challenges(p_meet app_public.group_meets,
  p_winners uuid[], p_now timestamptz) returns void
language plpgsql set search_path = app_public, pg_temp as $$
begin
  update app_public.group_meet_challenges
    set removed_at = p_now, updated_at = p_now, version = version + 1
    where meet_id = p_meet.id and removed_at is null and not (group_exercise_id = any(p_winners));

  insert into app_public.group_meet_challenges(id, meet_id, group_exercise_id, metric, create_key, created_at, updated_at)
    select gen_random_uuid(), p_meet.id, e.id,
      case when e.default_metric = 'seconds' then 'seconds' else 'e1rm' end,
      'ballot', p_now, p_now
    from unnest(p_winners) winners(exercise_id)
    join app_public.group_exercises e on e.id = winners.exercise_id
    where not exists (
      select 1 from app_public.group_meet_challenges c
      where c.meet_id = p_meet.id and c.group_exercise_id = e.id and c.removed_at is null
    );
end $$;

-- Call under the group write lock. The draw is secret until settlement, and
-- the saved order also handles later changes to the number of slots.
create function app_public.group_meet_ballot_close(p_meet app_public.group_meets,
  p_ballot app_public.group_meet_ballots, p_now timestamptz) returns void
language plpgsql set search_path = app_public, pg_temp as $$
declare _winners uuid[]; _no_votes boolean; _draw_seed uuid := gen_random_uuid();
  _settles_at timestamptz := least(p_now, p_ballot.cutoff_at);
begin
  if p_meet.cancelled_at is not null or not app_public.group_meet_ballot_ready(p_meet, p_ballot, p_now) then
    return;
  end if;

  with votes as (
    select ranked.exercise_id, ranked.rank
    from app_public.group_meet_ballot_votes vote
    join app_public.group_meet_ballot_electors(p_meet, p_ballot.round_id, _settles_at) e on e.user_id = vote.user_id
    cross join lateral unnest(vote.ranking) with ordinality ranked(exercise_id, rank)
    where vote.meet_id = p_meet.id and vote.round_id = p_ballot.round_id
  ), scores as (
    select ge.id, coalesce(sum(cardinality(p_ballot.candidate_ids) + 1 - v.rank), 0) as score,
      coalesce(array_agg(v.rank order by v.rank) filter (where v.rank is not null), '{}') as preferences,
      md5(_draw_seed::text || ge.id::text) as draw
    from app_public.group_exercises ge
    left join votes v on v.exercise_id = ge.id
    where ge.group_id = p_meet.group_id and ge.id = any(p_ballot.candidate_ids)
      and (ge.archived_at is null or ge.archived_at > _settles_at)
    group by ge.id
  )
  -- Equal points imply that neither rank list is a strict prefix of the other.
  -- The smaller list therefore has more votes at the first differing rank.
  select not exists (select 1 from scores where score > 0),
    coalesce((select array_agg(id order by score desc, preferences, draw, id) from scores), '{}')
    into _no_votes, _winners;

  if _no_votes then _winners := '{}'; end if;
  update app_public.group_meet_ballots
    set closed_at = _settles_at, result_order = _winners, no_votes = _no_votes
    where meet_id = p_meet.id;
  perform app_public.group_meet_ballot_challenges(p_meet, _winners[1:p_ballot.winner_count], p_now);
end $$;

-- The projection includes the caller's own receipt and no other votes.
create function app_public.group_meet_ballot_json(p_meet app_public.group_meets, p_uid uuid)
returns jsonb language sql stable set search_path = app_public, pg_temp as $$
  select jsonb_build_object('version', coalesce(b.version, 0), 'ballot',
    case when b.winner_count > 0 then jsonb_build_object(
      'round_id', b.round_id, 'winner_count', b.winner_count,
      'cutoff_at_ms', app_public.group_meet_ms(b.cutoff_at), 'default_cutoff', b.default_cutoff,
      'opened_at_ms', app_public.group_meet_ms(b.opened_at),
      'closed_at_ms', app_public.group_meet_ms(b.closed_at),
      'no_votes', b.no_votes, 'winner_ids', b.result_order[1:b.winner_count],
      'eligible', exists (select 1 from app_public.group_meet_ballot_electors(p_meet, b.round_id, clock_timestamp()) where user_id = p_uid),
      'ranking', (select to_jsonb(v.ranking) from app_public.group_meet_ballot_votes v
        where v.meet_id = p_meet.id and v.round_id = b.round_id and v.user_id = p_uid),
      'candidates', coalesce((select jsonb_agg(jsonb_build_object(
          'exercise_id', ge.id, 'name', ge.name, 'archived', ge.archived_at is not null) order by ge.name, ge.id)
        from app_public.group_exercises ge where ge.group_id = p_meet.group_id and ge.id = any(b.candidate_ids)), '[]'::jsonb)
    ) end)
  from (select p_meet.id as meet_id) m left join app_public.group_meet_ballots b using(meet_id);
$$;

create function app_public.group_meet_ballot_get(p_group_id uuid, p_meet_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = app_public, pg_temp as $$
declare _uid uuid := app_public.group_require_app_user(); _meet app_public.group_meets;
  _ballot app_public.group_meet_ballots;
begin
  perform app_public.group_meet_require_member(p_group_id, _uid, false);
  select * into _meet from app_public.group_meets where id = p_meet_id and group_id = p_group_id;
  if not found then raise exception 'NOT_FOUND: meet not found' using errcode = 'P0001'; end if;
  select * into _ballot from app_public.group_meet_ballots where meet_id = p_meet_id;
  if found and _meet.cancelled_at is null and app_public.group_meet_ballot_ready(_meet, _ballot, clock_timestamp()) then
    perform app_public.group_meet_require_member(p_group_id, _uid, true);
    select * into _meet from app_public.group_meets where id = p_meet_id and group_id = p_group_id;
    if not found then raise exception 'NOT_FOUND: meet not found' using errcode = 'P0001'; end if;
    select * into _ballot from app_public.group_meet_ballots where meet_id = p_meet_id;
    perform app_public.group_meet_ballot_close(_meet, _ballot, clock_timestamp());
  else
    perform app_public.group_meet_require_reader(p_group_id, _uid);
  end if;
  return app_public.group_meet_ballot_json(_meet, _uid);
end $$;

create function app_public.group_meet_ballot_set(p_group_id uuid, p_meet_id uuid, p_expected_version bigint,
  p_candidate_ids uuid[], p_winner_count integer, p_cutoff_at_ms bigint) returns jsonb
language plpgsql volatile security definer set search_path = app_public, pg_temp as $$
declare _uid uuid := app_public.group_require_app_user(); _meet app_public.group_meets;
  _prior app_public.group_meet_ballots; _ballot app_public.group_meet_ballots;
  _ids uuid[]; _cutoff timestamptz; _round uuid; _opened timestamptz; _closed timestamptz; _now timestamptz;
begin
  perform app_public.group_meet_require_manager(p_group_id, _uid);
  select * into _meet from app_public.group_meets where id = p_meet_id and group_id = p_group_id for update;
  if not found then raise exception 'NOT_FOUND: meet not found' using errcode = 'P0001'; end if;
  if _meet.cancelled_at is not null then raise exception 'CONFLICT: this meet was cancelled' using errcode = 'P0001'; end if;
  select * into _prior from app_public.group_meet_ballots where meet_id = p_meet_id;
  _now := clock_timestamp();
  if app_public.group_meet_ballot_ready(_meet, _prior, _now) then
    perform app_public.group_meet_ballot_close(_meet, _prior, _now);
    select * into _prior from app_public.group_meet_ballots where meet_id = p_meet_id;
  end if;

  if p_winner_count is null or p_winner_count not between 0 and 20 then
    raise exception 'VALIDATION: choose up to 20 exercises' using errcode = 'P0001';
  end if;
  if p_cutoff_at_ms is not null and p_cutoff_at_ms not between 0 and 100000000000000 then
    raise exception 'VALIDATION: invalid voting cutoff' using errcode = 'P0001';
  end if;
  _cutoff := coalesce(app_public.group_meet_at(p_cutoff_at_ms),
    case when _prior.default_cutoff and _prior.closed_at is not null then _prior.cutoff_at end, _meet.starts_at);
  select coalesce(array_agg(id order by id), '{}') into _ids
    from (select distinct unnest(p_candidate_ids) id) candidates;
  if p_winner_count = 0 then
    _ids := '{}';
    if coalesce(_prior.winner_count, 0) = 0 then
      return app_public.group_meet_ballot_json(_meet, _uid);
    end if;
  elsif cardinality(_ids) <> cardinality(p_candidate_ids)
      or array_position(_ids, null) is not null then
    raise exception 'VALIDATION: choose distinct candidates for every slot' using errcode = 'P0001';
  elsif _prior.winner_count = p_winner_count and _prior.candidate_ids = _ids and _prior.cutoff_at = _cutoff
      and _prior.default_cutoff = (p_cutoff_at_ms is null) then
    return app_public.group_meet_ballot_json(_meet, _uid);
  end if;
  if coalesce(_prior.version, 0) is distinct from p_expected_version then
    raise exception 'CONFLICT: voting settings changed; refresh before saving' using errcode = 'P0001';
  end if;

  _round := _prior.round_id;
  _opened := _prior.opened_at;
  _closed := _prior.closed_at;
  if p_winner_count > 0 and (coalesce(_prior.winner_count, 0) = 0 or _prior.candidate_ids <> _ids) then
    if exists (select 1 from unnest(_ids) candidate(id) where not exists (
      select 1 from app_public.group_exercises ge where ge.id = candidate.id
        and ge.group_id = p_group_id and ge.archived_at is null
    )) then raise exception 'VALIDATION: candidates must be active group exercises' using errcode = 'P0001'; end if;
    _round := gen_random_uuid();
    _opened := null;
    _closed := null;
    if p_cutoff_at_ms is null then _cutoff := _meet.starts_at; end if;
  end if;

  insert into app_public.group_meet_ballots(meet_id, version, round_id, candidate_ids, winner_count, cutoff_at,
      default_cutoff, opened_at, closed_at, result_order, no_votes)
    values (p_meet_id, coalesce(_prior.version, 0) + 1, _round, _ids, p_winner_count, _cutoff,
      p_cutoff_at_ms is null, _opened, _closed,
      case when _closed is null then '{}' else _prior.result_order end, _closed is not null and _prior.no_votes)
  on conflict (meet_id) do update set version = excluded.version, round_id = excluded.round_id,
    candidate_ids = excluded.candidate_ids, winner_count = excluded.winner_count, cutoff_at = excluded.cutoff_at,
    default_cutoff = excluded.default_cutoff, opened_at = excluded.opened_at, closed_at = excluded.closed_at,
    result_order = excluded.result_order, no_votes = excluded.no_votes
  returning * into _ballot;
  if p_winner_count > 0 then
    if _ballot.closed_at is not null then
      perform app_public.group_meet_ballot_challenges(_meet, _ballot.result_order[1:p_winner_count], _now);
    elsif app_public.group_meet_ballot_ready(_meet, _ballot, _now) then
      perform app_public.group_meet_ballot_close(_meet, _ballot, _now);
    else
      perform app_public.group_meet_ballot_challenges(_meet, '{}', _now);
    end if;
  end if;
  return app_public.group_meet_ballot_json(_meet, _uid);
end $$;

create function app_public.group_meet_ballot_open(p_group_id uuid, p_meet_id uuid, p_expected_version bigint)
returns jsonb language plpgsql volatile security definer set search_path = app_public, pg_temp as $$
declare _uid uuid := app_public.group_require_app_user(); _meet app_public.group_meets;
  _ballot app_public.group_meet_ballots; _now timestamptz;
begin
  perform app_public.group_meet_require_manager(p_group_id, _uid);
  select * into _meet from app_public.group_meets where id = p_meet_id and group_id = p_group_id;
  if not found then raise exception 'NOT_FOUND: meet not found' using errcode = 'P0001'; end if;
  select * into _ballot from app_public.group_meet_ballots where meet_id = p_meet_id;
  if found and _meet.cancelled_at is null and _ballot.winner_count > 0 and _ballot.opened_at is not null
      and p_expected_version in (_ballot.version, _ballot.version - 1) then
    return app_public.group_meet_ballot_json(_meet, _uid);
  end if;
  if not found or _meet.cancelled_at is not null or _ballot.winner_count = 0
      or _ballot.version is distinct from p_expected_version then
    raise exception 'CONFLICT: voting settings changed; refresh before opening' using errcode = 'P0001';
  end if;
  _now := clock_timestamp();
  if _ballot.cutoff_at <= _now then
    raise exception 'VALIDATION: set a future voting cutoff before opening' using errcode = 'P0001';
  end if;
  if (select count(*) from app_public.group_exercises ge where ge.id = any(_ballot.candidate_ids)
      and ge.group_id = p_group_id and ge.archived_at is null) < _ballot.winner_count then
    raise exception 'VALIDATION: choose enough active candidates before opening' using errcode = 'P0001';
  end if;
  insert into app_public.group_meet_ballot_votes(meet_id, round_id, user_id)
    select p_meet_id, _ballot.round_id, r.user_id from app_public.group_meet_roster r
    where r.meet_id = p_meet_id and exists (
      select 1 from app_public.group_memberships m where m.group_id = p_group_id and m.user_id = r.user_id and m.ended_at is null
    );
  if not found then
    raise exception 'VALIDATION: at least one athlete must join the meet before voting opens' using errcode = 'P0001';
  end if;
  update app_public.group_meet_ballots set opened_at = _now, version = version + 1 where meet_id = p_meet_id;
  return app_public.group_meet_ballot_json(_meet, _uid);
end $$;

create function app_public.group_meet_ballot_vote(p_group_id uuid, p_meet_id uuid, p_round_id uuid, p_ranking uuid[])
returns jsonb language plpgsql volatile security definer set search_path = app_public, pg_temp as $$
declare _uid uuid := app_public.group_require_app_user(); _meet app_public.group_meets;
  _ballot app_public.group_meet_ballots; _vote uuid[]; _now timestamptz;
begin
  perform app_public.group_meet_require_member(p_group_id, _uid, true);
  select * into _meet from app_public.group_meets where id = p_meet_id and group_id = p_group_id;
  if not found then raise exception 'NOT_FOUND: meet not found' using errcode = 'P0001'; end if;
  select * into _ballot from app_public.group_meet_ballots where meet_id = p_meet_id;
  if not found or _meet.cancelled_at is not null or _ballot.winner_count = 0
      or _ballot.round_id is distinct from p_round_id then
    raise exception 'CONFLICT: this ballot is no longer active' using errcode = 'P0001';
  end if;
  _now := clock_timestamp();
  if _ballot.opened_at is null then
    raise exception 'CONFLICT: voting is not open' using errcode = 'P0001';
  end if;
  if not exists (select 1 from app_public.group_meet_ballot_electors(_meet, p_round_id, _now) where user_id = _uid) then
    raise exception 'FORBIDDEN: you are not eligible to vote' using errcode = 'P0001';
  end if;
  select ranking into _vote from app_public.group_meet_ballot_votes
    where meet_id = p_meet_id and round_id = p_round_id and user_id = _uid;
  if _vote is not null then
    if _vote = p_ranking then return app_public.group_meet_ballot_json(_meet, _uid); end if;
    raise exception 'CONFLICT: you already submitted a ballot' using errcode = 'P0001';
  end if;
  if _ballot.closed_at is not null or _now >= _ballot.cutoff_at then
    raise exception 'CONFLICT: voting has closed' using errcode = 'P0001';
  end if;
  if p_ranking is null or coalesce(array_ndims(p_ranking), 1) <> 1 or cardinality(p_ranking) <> (select count(distinct id) from unnest(p_ranking) ranked(id))
      or exists (select 1 from unnest(p_ranking) ranked(id) where not exists (
        select 1 from app_public.group_exercises ge where ge.id = ranked.id and ge.id = any(_ballot.candidate_ids)
          and ge.group_id = p_group_id and ge.archived_at is null
      )) then raise exception 'VALIDATION: rank each active candidate once' using errcode = 'P0001'; end if;
  update app_public.group_meet_ballot_votes set ranking = p_ranking
    where meet_id = p_meet_id and round_id = p_round_id and user_id = _uid;
  perform app_public.group_meet_ballot_close(_meet, _ballot, _now);
  return app_public.group_meet_ballot_json(_meet, _uid);
end $$;

create function app_public.group_meet_ballot_sweep() returns void
language plpgsql set search_path = app_public, pg_temp as $$
declare _picked record; _meet app_public.group_meets; _ballot app_public.group_meet_ballots;
begin
  for _picked in select b.meet_id, m.group_id from app_public.group_meet_ballots b
    join app_public.group_meets m on m.id = b.meet_id
    where b.winner_count > 0 and b.opened_at is not null and b.closed_at is null and b.cutoff_at <= clock_timestamp()
      and m.cancelled_at is null order by b.cutoff_at
  loop
    perform 1 from app_public.groups where id = _picked.group_id and deleted_at is null for update skip locked;
    if not found then continue; end if;
    select * into _meet from app_public.group_meets where id = _picked.meet_id;
    select * into _ballot from app_public.group_meet_ballots where meet_id = _picked.meet_id;
    perform app_public.group_meet_ballot_close(_meet, _ballot, clock_timestamp());
  end loop;
end $$;

-- A cutoff left at its default follows a rescheduled meet until voting closes.
create function app_public.group_meet_ballot_follow_start() returns trigger
language plpgsql set search_path = app_public, pg_temp as $$
begin
  update app_public.group_meet_ballots set cutoff_at = new.starts_at
    where meet_id = new.id and default_cutoff and closed_at is null
      and (opened_at is null or cutoff_at > clock_timestamp());
  return new;
end $$;

create trigger group_meet_ballot_follow_start
  after update of starts_at on app_public.group_meets
  for each row when (old.starts_at is distinct from new.starts_at)
  execute function app_public.group_meet_ballot_follow_start();

select cron.schedule('group-meet-ballot-cutoffs', '0 * * * *', 'select app_public.group_meet_ballot_sweep()');

-- All challenge mutation entry points use this guard. Fixed meets keep the
-- existing challenge editor and author permissions.
create or replace function app_public.group_meet_for_challenge(p_group uuid, p_meet uuid) returns app_public.group_meets
language plpgsql set search_path = app_public, pg_temp as $$
declare _meet app_public.group_meets;
begin
  select * into _meet from app_public.group_meets where id = p_meet and group_id = p_group;
  if not found then raise exception 'NOT_FOUND: meet not found' using errcode = 'P0001'; end if;
  if _meet.cancelled_at is not null then raise exception 'CONFLICT: this meet was cancelled' using errcode = 'P0001'; end if;
  if exists (select 1 from app_public.group_meet_ballots where meet_id = p_meet and winner_count > 0) then
    raise exception 'CONFLICT: challenges are set by the ballot' using errcode = 'P0001';
  end if;
  return _meet;
end $$;

do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on p.pronamespace = n.oid
    where n.nspname = 'app_public' and p.proname like 'group_meet_ballot_%'
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
  end loop;
end $$;
grant execute on function app_public.group_meet_ballot_get(uuid, uuid),
  app_public.group_meet_ballot_set(uuid, uuid, bigint, uuid[], integer, bigint),
  app_public.group_meet_ballot_open(uuid, uuid, bigint),
  app_public.group_meet_ballot_vote(uuid, uuid, uuid, uuid[]) to anon, authenticated;

-- Versioned by request header so older builds keep the same closed wire shape.
do $$
declare _definition text; _anchor text := '  _role := app_public.group_meet_require_reader(p_group_id, _uid);';
begin
  _definition := pg_get_functiondef('app_public.group_meet_get(uuid,uuid)'::regprocedure);
  if strpos(_definition, _anchor) = 0 then raise exception 'meet ballot read patch anchor missing'; end if;
  _definition := replace(_definition, _anchor, $patch$
  if coalesce(nullif(current_setting('request.headers', true), '')::jsonb->>'x-boga-group-meet-ballot', '') = '1' then
    _selection := jsonb_build_object('selection', app_public.group_meet_ballot_get(p_group_id, p_meet_id));
  end if;
$patch$ || _anchor);
  _definition := replace(_definition, '_meet app_public.group_meets;',
    '_meet app_public.group_meets; _selection jsonb := ''{}'';');
  _definition := replace(_definition, 'and r.user_id = _uid)));', 'and r.user_id = _uid))) || _selection;');
  execute _definition;
end $$;
