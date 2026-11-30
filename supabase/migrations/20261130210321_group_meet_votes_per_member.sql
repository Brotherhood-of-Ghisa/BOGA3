-- A missing limit keeps existing ballots and votes valid.
alter table app_public.group_meet_ballots
  add column votes_per_member integer check (votes_per_member > 0);

create or replace function app_public.group_meet_ballot_json(p_meet app_public.group_meets, p_uid uuid)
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
    ) || case when nullif(current_setting('request.headers', true), '')::jsonb->>'x-boga-group-meet-vote-limit' = '1'
      then jsonb_build_object('votes_per_member', b.votes_per_member) else '{}'::jsonb end end)
  from (select p_meet.id as meet_id) m left join app_public.group_meet_ballots b using(meet_id);
$$;

-- Keep the existing named arguments callable for older clients.
drop function app_public.group_meet_ballot_set(uuid, uuid, bigint, uuid[], integer, bigint);

create function app_public.group_meet_ballot_set(p_group_id uuid, p_meet_id uuid, p_expected_version bigint,
  p_candidate_ids uuid[], p_winner_count integer, p_cutoff_at_ms bigint, p_votes_per_member integer default null) returns jsonb
language plpgsql volatile security definer set search_path = app_public, pg_temp as $$
declare _uid uuid := app_public.group_require_app_user(); _meet app_public.group_meets;
  _prior app_public.group_meet_ballots; _ballot app_public.group_meet_ballots;
  _ids uuid[]; _limit integer; _replace boolean; _cutoff timestamptz; _round uuid; _opened timestamptz; _closed timestamptz; _now timestamptz;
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
  end if;

  _replace := p_winner_count > 0 and (coalesce(_prior.winner_count, 0) = 0 or _prior.candidate_ids <> _ids);
  if p_winner_count > 0 and p_votes_per_member < 0 then
    raise exception 'VALIDATION: votes per member must be positive' using errcode = 'P0001';
  end if;
  -- Omitted by older clients. Zero explicitly restores access to every candidate.
  _limit := case
    when p_winner_count = 0 or p_votes_per_member = 0 then null
    when p_votes_per_member is not null then p_votes_per_member
    when _replace and _prior.votes_per_member is not null then nullif(least(_prior.votes_per_member, cardinality(_ids)), 0)
    else _prior.votes_per_member
  end;
  if _limit > cardinality(_ids) then
    raise exception 'VALIDATION: votes per member cannot exceed the number of candidates' using errcode = 'P0001';
  end if;
  if _prior.winner_count = p_winner_count and _prior.candidate_ids = _ids and _prior.cutoff_at = _cutoff
      and _prior.default_cutoff = (p_cutoff_at_ms is null)
      and _prior.votes_per_member is not distinct from _limit then
    return app_public.group_meet_ballot_json(_meet, _uid);
  end if;
  if coalesce(_prior.version, 0) is distinct from p_expected_version then
    raise exception 'CONFLICT: voting settings changed; refresh before saving' using errcode = 'P0001';
  end if;

  _round := _prior.round_id;
  _opened := _prior.opened_at;
  _closed := _prior.closed_at;
  if p_winner_count > 0 and not _replace and _opened is not null
      and _prior.votes_per_member is distinct from _limit then
    raise exception 'CONFLICT: votes per member cannot change after voting opens' using errcode = 'P0001';
  end if;
  if _replace then
    if exists (select 1 from unnest(_ids) candidate(id) where not exists (
      select 1 from app_public.group_exercises ge where ge.id = candidate.id
        and ge.group_id = p_group_id and ge.archived_at is null
    )) then raise exception 'VALIDATION: candidates must be active group exercises' using errcode = 'P0001'; end if;
    _round := gen_random_uuid();
    _opened := null;
    _closed := null;
    if p_cutoff_at_ms is null then _cutoff := _meet.starts_at; end if;
  end if;

  insert into app_public.group_meet_ballots(meet_id, version, round_id, candidate_ids, winner_count, votes_per_member, cutoff_at,
      default_cutoff, opened_at, closed_at, result_order, no_votes)
    values (p_meet_id, coalesce(_prior.version, 0) + 1, _round, _ids, p_winner_count, _limit, _cutoff,
      p_cutoff_at_ms is null, _opened, _closed,
      case when _closed is null then '{}' else _prior.result_order end, _closed is not null and _prior.no_votes)
  on conflict (meet_id) do update set version = excluded.version, round_id = excluded.round_id,
    candidate_ids = excluded.candidate_ids, winner_count = excluded.winner_count, votes_per_member = excluded.votes_per_member, cutoff_at = excluded.cutoff_at,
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

revoke all on function app_public.group_meet_ballot_set(uuid, uuid, bigint, uuid[], integer, bigint, integer)
  from public, anon, authenticated, service_role;
grant execute on function app_public.group_meet_ballot_set(uuid, uuid, bigint, uuid[], integer, bigint, integer)
  to anon, authenticated;

create or replace function app_public.group_meet_ballot_open(p_group_id uuid, p_meet_id uuid, p_expected_version bigint)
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
      and ge.group_id = p_group_id and ge.archived_at is null) < greatest(_ballot.winner_count, _ballot.votes_per_member) then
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

create or replace function app_public.group_meet_ballot_vote(p_group_id uuid, p_meet_id uuid, p_round_id uuid, p_ranking uuid[])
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
  if cardinality(p_ranking) > _ballot.votes_per_member then
    raise exception 'VALIDATION: rank at most % candidates', _ballot.votes_per_member using errcode = 'P0001';
  end if;
  update app_public.group_meet_ballot_votes set ranking = p_ranking
    where meet_id = p_meet_id and round_id = p_round_id and user_id = _uid;
  perform app_public.group_meet_ballot_close(_meet, _ballot, _now);
  return app_public.group_meet_ballot_json(_meet, _uid);
end $$;
