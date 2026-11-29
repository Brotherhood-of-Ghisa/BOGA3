-- Group predictions: the v2 member readers and the figure so far. Rules:
-- docs/specs/tech/group-predictions-contract.md ("Markets", "Member
-- screens"). Settlement's outcome is split into a figure step and an outcome
-- step, and the figure step also gives an in-play week's figure so far, so
-- the live and the settled figure come from the same functions. The v1 board
-- and market keep their exact shapes (shipped apps reject unknown keys): each
-- reader now builds from a clock-taking body, and v2 is that body's v1 JSON
-- plus keys. Members only; no walk-away price is selected.

-- ---------------------------------------------------------------------------
-- Settlement, split (plain invokers, no client execute).
-- ---------------------------------------------------------------------------

-- One market's figure over the week's start up to p_to (settlement passes the
-- week's end). is_void when the market has no figure to settle on (contract
-- "Markets"); a cow_top figure is the final CoW's place, whatever p_to is.
create function app_public.group_prediction_market_figure(p_market app_public.group_prediction_markets,
  p_board app_public.group_prediction_boards, p_to timestamptz,
  out is_void boolean, out figure numeric, out figure_unit text)
language plpgsql stable set search_path = app_public, pg_temp as $$
declare _from bigint := app_public.group_prediction_ms(p_board.starts_at);
  _to bigint := app_public.group_prediction_ms(p_to);
  _best record; _cow app_public.group_cows; _ranking jsonb;
begin
  is_void := true;
  if p_market.template = 'e1rm_line' then
    if p_market.baseline_value is null then return; end if;
    -- A comparison rule change in the window retires the baseline's
    -- revision: its frozen scores cover only part of the week.
    if exists (select 1 from app_public.group_rule_revisions r where r.group_exercise_id = p_market.group_exercise_id
        and r.revision = p_market.baseline_rules_revision and r.retired_at < p_to) then
      return;
    end if;
    select b.value, b.unit into _best from app_public.group_prediction_best_e1rm(p_market.group_id,
      p_market.group_exercise_id, p_market.baseline_rules_revision, p_market.member_user_id, _from, _to) b;
    if _best.value is null or _best.unit is distinct from p_market.baseline_unit then return; end if;
    figure := _best.value; figure_unit := _best.unit;
  elsif p_market.template = 'sets_line' then
    figure := app_public.group_prediction_week_sets(p_market.group_id, p_market.member_user_id, _from, _to);
    figure_unit := 'sets';
  elsif p_market.template = 'records_line' then
    figure := app_public.group_prediction_week_records(p_market.group_id, _from, _to);
    figure_unit := 'records';
  elsif p_market.template = 'lead_change' then
    figure := app_public.group_prediction_week_lead_changes(p_market.group_id, p_market.group_exercise_id,
      p_market.metric, _from, _to);
    figure_unit := 'lead_changes';
  elsif p_market.template = 'cow_top' then
    -- A cancel voids the week's cow_top markets, even when a replacement was
    -- scheduled.
    if exists (select 1 from app_public.group_cows c where c.group_id = p_market.group_id
        and c.week_start = p_market.week_start and c.cancelled_at is not null) then
      return;
    end if;
    _cow := app_public.group_prediction_week_cow(p_market.group_id, p_market.week_start);
    if _cow.id is null or _cow.final_outcome is distinct from 'ready' or not (p_market.metric = any(_cow.metrics)) then
      return;
    end if;
    select r into _ranking from jsonb_array_elements(_cow.final_rankings) r where r ->> 'metric' = p_market.metric;
    -- Nobody ranked, the member not in the CoW's roster, or the member's
    -- figure unavailable: the result is unknown.
    if _ranking is null or jsonb_array_length(_ranking -> 'entries') = 0
       or (_ranking -> 'unavailableMemberIds') ? p_market.member_user_id::text
       or not exists (select 1 from app_public.group_cow_participants p
         where p.cow_id = _cow.id and p.member_user_id = p_market.member_user_id) then
      return;
    end if;
    -- A rostered member missing from the entries has no place: not void, a no.
    figure := (select (e ->> 'rank')::numeric from jsonb_array_elements(_ranking -> 'entries') e
      where e ->> 'memberId' = p_market.member_user_id::text);
    figure_unit := case when figure is not null then 'place' end;
  else
    return;
  end if;
  is_void := false;
end $$;

-- The outcome a figure settles a market on.
create function app_public.group_prediction_figure_outcome(p_market app_public.group_prediction_markets,
  p_is_void boolean, p_figure numeric) returns text
language sql stable set search_path = app_public, pg_temp as $$
  select case when p_is_void then 'void'
    when p_market.template = 'e1rm_line'
      then case when p_figure * 100 >= p_market.baseline_value * p_market.line then 'yes' else 'no' end
    when p_market.template in ('sets_line', 'records_line') then case when p_figure >= p_market.line then 'yes' else 'no' end
    when p_market.template = 'lead_change' then case when p_figure > 0 then 'yes' else 'no' end
    when p_market.template = 'cow_top' then case when p_figure = 1 then 'yes' else 'no' end
    else 'void' end;
$$;

-- Settlement's outcome (group_prediction_settle_at calls this): the figure
-- step over the whole week, then the outcome step. Same results as before.
create or replace function app_public.group_prediction_market_outcome(p_market app_public.group_prediction_markets,
  p_board app_public.group_prediction_boards, out outcome text, out result_value numeric, out result_unit text)
language plpgsql stable set search_path = app_public, pg_temp as $$
declare _f record;
begin
  select * into strict _f from app_public.group_prediction_market_figure(p_market, p_board, p_board.ends_at);
  outcome := app_public.group_prediction_figure_outcome(p_market, _f.is_void, _f.figure);
  result_value := _f.figure;
  result_unit := _f.figure_unit;
end $$;

-- ---------------------------------------------------------------------------
-- Reader helpers (plain invokers, no client execute). The readers do the
-- caller checks; each body takes the clock, so tests can move time.
-- ---------------------------------------------------------------------------

-- Whether co-members may see an e1RM line's live best now
-- ([[groups.kg-disclosure]], as the boards and the agent form apply it): only
-- in the exercise's current board unit; and a kg figure not when the source
-- exercise of a set scoring that best in the window is hidden
-- (group_competition_redacts_exercise: its live links, or without one the
-- member's own exercise). A %BW figure carries no kg.
create function app_public.group_prediction_reader_kg_shown(p_market app_public.group_prediction_markets,
  p_board app_public.group_prediction_boards, p_to timestamptz, p_value numeric, p_unit text) returns boolean
language sql stable set search_path = app_public, pg_temp as $$
  with n as (select coalesce(app_public.group_prediction_normalized(p_market.group_id, p_market.group_exercise_id),
      false) as normalized)
  select p_unit is not distinct from app_public.group_competition_unit('e1rm', n.normalized)
    and (n.normalized or not exists (select 1 from app_public.group_metric_set_scores s
      join app_public.group_prediction_sessions(p_market.group_id, p_market.member_user_id,
        app_public.group_prediction_ms(p_board.starts_at), app_public.group_prediction_ms(p_to)) ws on ws.session_id = s.session_id
     where s.group_exercise_id = p_market.group_exercise_id and s.rules_revision = p_market.baseline_rules_revision
       and s.member_user_id = p_market.member_user_id and s.metric = 'e1rm' and s.counting and s.value = p_value
       and app_public.group_competition_redacts_exercise(array[p_market.group_id], p_market.member_user_id,
         s.performance ->> 'exercise_definition_id')))
  from n;
$$;

-- A market's figure so far, `{value, unit}`: from its week's start up to
-- least(now, end), while the week is in play (started, not settled). Null
-- before the start, once settled, for cow_top (the CoW ranking is final only
-- at the week's end), and while the market has no figure (an e1RM line with
-- no baseline, no counting set yet, or a retired baseline revision), and for
-- an e1RM line whose kg the current setup hides from co-members.
create function app_public.group_prediction_reader_figure_so_far(p_market_id uuid, p_now timestamptz) returns jsonb
language plpgsql stable set search_path = app_public, pg_temp as $$
declare _m app_public.group_prediction_markets; _b app_public.group_prediction_boards; _f record;
begin
  select * into _m from app_public.group_prediction_markets m where m.id = p_market_id;
  select * into _b from app_public.group_prediction_boards b where b.group_id = _m.group_id and b.week_start = _m.week_start;
  if _b.group_id is null or _m.template = 'cow_top' or p_now < _b.starts_at
     or _b.settled_at is not null or _m.settled_at is not null then
    return null;
  end if;
  select * into strict _f from app_public.group_prediction_market_figure(_m, _b, least(p_now, _b.ends_at));
  if _f.is_void or _f.figure is null then
    return null;
  end if;
  if _m.template = 'e1rm_line' and not app_public.group_prediction_reader_kg_shown(_m, _b, least(p_now, _b.ends_at),
      _f.figure, _f.figure_unit) then
    return null;
  end if;
  return jsonb_build_object('value', _f.figure, 'unit', _f.figure_unit);
end $$;

-- A next-week market's book: its live offers (as the thread shows them, at
-- their open remainder) and its bets, oldest first.
create function app_public.group_prediction_reader_book_json(p_market_id uuid, p_group uuid) returns jsonb
language sql stable set search_path = app_public, pg_temp as $$
  select jsonb_build_object(
    'offers', coalesce((select jsonb_agg(o.offer order by o.seq)
      from (select x.seq, app_public.group_prediction_reader_offer_json(x, p_group) as offer
          from app_public.group_prediction_offers x where x.market_id = p_market_id) o
      where (o.offer ->> 'live')::boolean), '[]'::jsonb),
    'bets', coalesce((select jsonb_agg(app_public.group_prediction_reader_match_json(x, p_group) order by x.seq)
      from app_public.group_prediction_matches x where x.market_id = p_market_id), '[]'::jsonb));
$$;

-- The v1 board at a clock: next week's open markets (best resting prices,
-- open stake and matched bets per market) and this week's matched bets
-- awaiting a result. A group without a zone has no weeks.
create function app_public.group_prediction_reader_board_at(p_now timestamptz, p_group uuid) returns jsonb
language plpgsql stable set search_path = app_public, pg_temp as $$
declare _zone text; _this date; _next date;
begin
  select g.cow_time_zone into _zone from app_public.groups g where g.id = p_group;
  if _zone is null then
    return jsonb_build_object('group_id', p_group, 'time_zone', null, 'this_week', null, 'next_week', null);
  end if;
  _this := app_public.group_cow_week(_zone, p_now);
  _next := _this + 7;
  return jsonb_build_object('group_id', p_group, 'time_zone', _zone,
    'this_week', app_public.group_prediction_reader_week_json(p_group, _this, _zone, p_now)
      || jsonb_build_object('markets', app_public.group_prediction_matched_markets_json(p_group, _this)),
    'next_week', app_public.group_prediction_reader_week_json(p_group, _next, _zone, p_now)
      || jsonb_build_object('markets', coalesce((
        select jsonb_agg(jsonb_build_object('market', app_public.group_prediction_reader_market_json(m),
          'open_offers', s.open_offers, 'best_yes', s.best_yes, 'best_no', s.best_no,
          'open_stake', app_public.group_prediction_points(s.open_cents), 'matched_bets', s.matched_bets,
          'last_price', s.last_price) order by m.created_at, m.id)
        from app_public.group_prediction_markets m
        cross join lateral (
          select count(*) filter (where o.live)::integer as open_offers,
            max(o.price) filter (where o.live and o.side = 'yes') as best_yes,
            min(o.price) filter (where o.live and o.side = 'no') as best_no,
            coalesce(sum(o.remaining_cents) filter (where o.live), 0) as open_cents,
            (select count(*) from app_public.group_prediction_matches x where x.market_id = m.id)::integer as matched_bets,
            (select x.price from app_public.group_prediction_matches x where x.market_id = m.id
              order by x.seq desc limit 1) as last_price
          from (select o2.side, o2.price, o2.remaining_cents,
              o2.release_reason is null and o2.remaining_cents > 0
                and app_public.group_prediction_offer_live(o2, p_group) as live
            from app_public.group_prediction_offers o2 where o2.market_id = m.id) o) s
        where m.group_id = p_group and m.week_start = _next and (s.open_offers > 0 or s.matched_bets > 0)), '[]'::jsonb)));
end $$;

-- The v2 board: the v1 board, each next-week market plus its book (`offers`,
-- `bets`) and each this-week market plus its `figure_so_far`.
create function app_public.group_prediction_reader_board_v2_at(p_now timestamptz, p_group uuid) returns jsonb
language plpgsql stable set search_path = app_public, pg_temp as $$
declare _board jsonb := app_public.group_prediction_reader_board_at(p_now, p_group);
begin
  if jsonb_typeof(_board -> 'this_week') = 'null' then
    return _board;
  end if;
  _board := jsonb_set(_board, '{this_week,markets}', (
    select coalesce(jsonb_agg(e.item || jsonb_build_object('figure_so_far',
        app_public.group_prediction_reader_figure_so_far((e.item #>> '{market,market_id}')::uuid, p_now)) order by e.ord),
      '[]'::jsonb)
    from jsonb_array_elements(_board #> '{this_week,markets}') with ordinality e(item, ord)));
  return jsonb_set(_board, '{next_week,markets}', (
    select coalesce(jsonb_agg(e.item || app_public.group_prediction_reader_book_json(
        (e.item #>> '{market,market_id}')::uuid, p_group) order by e.ord), '[]'::jsonb)
    from jsonb_array_elements(_board #> '{next_week,markets}') with ordinality e(item, ord)));
end $$;

-- The v1 market thread at a clock: every offer (counters, notes, withdrawals
-- and expiries included) and every match, oldest first, with its week.
create function app_public.group_prediction_reader_thread_at(p_now timestamptz, p_group uuid, p_market_id uuid)
returns jsonb
language plpgsql stable set search_path = app_public, pg_temp as $$
declare _market app_public.group_prediction_markets; _zone text;
begin
  select m.* into _market from app_public.group_prediction_markets m where m.id = p_market_id and m.group_id = p_group;
  if not found then
    raise exception 'NOT_FOUND: market not found' using errcode = 'P0001';
  end if;
  select b.time_zone into strict _zone from app_public.group_prediction_boards b
   where b.group_id = p_group and b.week_start = _market.week_start;
  return jsonb_build_object('group_id', p_group,
    'market', app_public.group_prediction_reader_market_json(_market),
    'week', app_public.group_prediction_reader_week_json(p_group, _market.week_start, _zone, p_now),
    'offers', coalesce((select jsonb_agg(app_public.group_prediction_reader_offer_json(o, p_group) order by o.seq)
      from app_public.group_prediction_offers o where o.market_id = _market.id), '[]'::jsonb),
    'matches', coalesce((select jsonb_agg(app_public.group_prediction_reader_match_json(x, p_group) order by x.seq)
      from app_public.group_prediction_matches x where x.market_id = _market.id), '[]'::jsonb));
end $$;

-- The v2 thread: the v1 thread plus its `figure_so_far`.
create function app_public.group_prediction_reader_thread_v2_at(p_now timestamptz, p_group uuid, p_market_id uuid)
returns jsonb
language sql stable set search_path = app_public, pg_temp as $$
  select app_public.group_prediction_reader_thread_at(p_now, p_group, p_market_id)
    || jsonb_build_object('figure_so_far', app_public.group_prediction_reader_figure_so_far(p_market_id, p_now));
$$;

-- ---------------------------------------------------------------------------
-- Readers: v1 rebuilt on the shared bodies (same shapes), and v2.
-- ---------------------------------------------------------------------------

create or replace function app_public.group_prediction_board(p_group_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = app_public, pg_temp as $$
declare _uid uuid := app_public.group_require_app_user();
begin
  perform app_public.group_prediction_require_reader(p_group_id, _uid);
  return app_public.group_prediction_reader_board_at(clock_timestamp(), p_group_id);
end $$;

create function app_public.group_prediction_board_v2(p_group_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = app_public, pg_temp as $$
declare _uid uuid := app_public.group_require_app_user();
begin
  perform app_public.group_prediction_require_reader(p_group_id, _uid);
  return app_public.group_prediction_reader_board_v2_at(clock_timestamp(), p_group_id);
end $$;

create or replace function app_public.group_prediction_market(p_group_id uuid, p_market_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = app_public, pg_temp as $$
declare _uid uuid := app_public.group_require_app_user();
begin
  perform app_public.group_prediction_require_reader(p_group_id, _uid);
  return app_public.group_prediction_reader_thread_at(clock_timestamp(), p_group_id, p_market_id);
end $$;

create function app_public.group_prediction_market_v2(p_group_id uuid, p_market_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = app_public, pg_temp as $$
declare _uid uuid := app_public.group_require_app_user();
begin
  perform app_public.group_prediction_require_reader(p_group_id, _uid);
  return app_public.group_prediction_reader_thread_v2_at(clock_timestamp(), p_group_id, p_market_id);
end $$;

-- ---------------------------------------------------------------------------
-- Posture: every new function is closed to the API roles except the two v2
-- readers, which the signed-in app calls (a client token is refused inside).
-- The replaced functions keep their grants.
-- ---------------------------------------------------------------------------

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as signature, p.proname from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'app_public' and p.proname in ('group_prediction_market_figure',
       'group_prediction_figure_outcome', 'group_prediction_reader_kg_shown', 'group_prediction_reader_figure_so_far', 'group_prediction_reader_book_json',
       'group_prediction_reader_board_at', 'group_prediction_reader_board_v2_at', 'group_prediction_reader_thread_at',
       'group_prediction_reader_thread_v2_at', 'group_prediction_board_v2', 'group_prediction_market_v2') loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.signature);
    if f.proname in ('group_prediction_board_v2', 'group_prediction_market_v2') then
      execute format('grant execute on function %s to anon, authenticated', f.signature);
    end if;
  end loop;
end $$;
