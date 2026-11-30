import type {
  PredictionBettorWire, PredictionBoardMarketWire, PredictionBoardWire, PredictionFigureSoFarWire, PredictionHistoryWeekWire,
  PredictionMarketBetsWire, PredictionMarketWire, PredictionMatchWire, PredictionOfferWire, PredictionOutcome, PredictionRankingRowWire,
  PredictionRankingWire, PredictionTemplate, PredictionThisWeekMarketWire, PredictionThreadWire, PredictionWeekState,
} from './prediction-wire.ts';

// View models of the member prediction reads
// (`docs/specs/tech/group-predictions-contract.md`, "Member screens"). They turn
// wire payloads into rows a screen draws and expose each market's template
// parameters and figures; statement text and layout belong to the screens.

export type PredictionTone = 'gain' | 'loss' | 'even';

const cents = (points: number): number => Math.round(points * 100);

/** Play points to two decimals, from whole hundredths (so `-0.001` is `0.00`, never `-0.00`). */
export const formatPredictionPoints = (points: number): string => {
  const total = cents(points);
  const abs = Math.abs(total);
  return `${total < 0 ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
};

/** A profit with its sign as the app's signed figures show it ([[comparison.change-display]]): `+12.50`, `−3.00`, `0.00`. */
export const formatPredictionProfit = (profit: number): string => {
  const text = formatPredictionPoints(profit);
  return cents(profit) > 0 ? `+${text}` : text.replace(/^-/, '−');
};

export const predictionProfitTone = (profit: number): PredictionTone => (cents(profit) > 0 ? 'gain' : cents(profit) < 0 ? 'loss' : 'even');

// ---- Sides and sums ------------------------------------------------------------

export type PredictionSide = 'yes' | 'no';

/** A side's own chance: the yes side's is the price, the no side's is what is left of 100. */
export const predictionSideChance = (side: PredictionSide, price: number): number => (side === 'yes' ? price : 100 - price);

/**
 * What a full take of an open remainder would match, in hundredths, under the contract's fill rule ("Offers, matching
 * and counters"): a yes remainder `y` at price `p` wins `y × (100 − p) / p` rounded half up; a no remainder `n` wins
 * `floor(n × p / (100 − p))`. Whole-number arithmetic, so no rounding drifts in floating point.
 */
export const openOfferWinCents = (side: PredictionSide, remainingCents: number, price: number): number =>
  side === 'yes'
    ? Math.floor((2 * remainingCents * (100 - price) + price) / (2 * price))
    : Math.floor((remainingCents * price) / (100 - price));

/**
 * An AI as the screens name it: its agent name (the part of `display_name` after `username · `; its owner sets it under
 * Connect an AI, else it is the client's name), with the member added (`Claude · alex`) only when another AI on the
 * same screen shares that name. `spokenName` always says both (`alex's Claude`).
 */
export type PredictionBettor = { bettorId: string; userId: string; name: string; spokenName: string; own: boolean; former: boolean };

/** Who reads a payload, and which agent names in it more than one AI shares. */
export type PredictionReader = { userId: string; clashing: ReadonlySet<string> };

const memberName = (bettor: Pick<PredictionBettorWire, 'member'>): string => bettor.member?.username?.trim() || 'Member';

/** The agent part of `display_name` (`username · agent name`, the server's form). */
const agentName = (bettor: Pick<PredictionBettorWire, 'member' | 'display_name'>): string => {
  const prefix = `${memberName(bettor)} · `;
  return bettor.display_name.startsWith(prefix) ? bettor.display_name.slice(prefix.length) : bettor.display_name;
};

const collectBettors = (value: unknown, into: Map<string, string>): Map<string, string> => {
  if (Array.isArray(value)) value.forEach(item => collectBettors(item, into));
  else if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (typeof record.bettor_id === 'string' && typeof record.display_name === 'string') into.set(record.bettor_id, agentName(record as PredictionBettorWire));
    Object.values(record).forEach(item => collectBettors(item, into));
  }
  return into;
};

/** The reader of one payload: every AI it carries is counted, so a shared agent name is told apart everywhere on the screen. */
export const predictionReader = (payload: unknown, viewerUserId: string): PredictionReader => {
  const counts = new Map<string, number>();
  for (const name of collectBettors(payload, new Map()).values()) counts.set(name, (counts.get(name) ?? 0) + 1);
  return { userId: viewerUserId, clashing: new Set([...counts].filter(([, count]) => count > 1).map(([name]) => name)) };
};

/** The reader a builder names with: the page's own when given (one rule across everything on screen), else this payload's. */
const readerOf = (payload: unknown, viewer: string | PredictionReader): PredictionReader =>
  typeof viewer === 'string' ? predictionReader(payload, viewer) : viewer;

export const toPredictionBettor = (bettor: PredictionBettorWire, reader: PredictionReader | string): PredictionBettor => {
  const { userId, clashing } = typeof reader === 'string' ? { userId: reader, clashing: new Set<string>() } : reader;
  const member = memberName(bettor);
  const agent = agentName(bettor);
  return {
    bettorId: bettor.bettor_id, userId: bettor.member.user_id,
    name: clashing.has(agent) ? `${agent} · ${member}` : agent,
    spokenName: `${member}'s ${agent}`,
    own: bettor.member.user_id === userId, former: !bettor.current_member,
  };
};

/** What a market's statement is built from: its template, parameters and figures. */
export type PredictionMarketFacts = {
  marketId: string; template: PredictionTemplate; weekStart: string; memberUserId: string | null; memberName: string | null;
  exerciseName: string | null; metric: string | null; line: number | null;
  /** The frozen baseline of an e1RM line, once the board has closed. */
  baseline: { value: number; unit: string } | null;
  /** An e1RM line's target (the baseline times the line), once the baseline is known. */
  target: number | null;
  outcome: PredictionOutcome | null; resultValue: number | null; resultUnit: string | null;
  /** The figure so far, with its unit, while the week is in play; null before, once settled and for `cow_top`. */
  figureSoFar: PredictionFigureSoFarWire | null;
};

export const toPredictionMarketFacts = (market: PredictionMarketWire, figureSoFar: PredictionFigureSoFarWire | null = null): PredictionMarketFacts => {
  const { parameters: p, baseline } = market;
  return {
    marketId: market.market_id, template: market.template, weekStart: market.week_start,
    memberUserId: p.member_user_id ?? null, memberName: market.member?.username ?? null,
    exerciseName: market.exercise_name, metric: p.metric ?? null, line: p.line ?? null,
    baseline, target: baseline !== null && p.line !== undefined ? (baseline.value * p.line) / 100 : null,
    outcome: market.outcome, resultValue: market.result_value, resultUnit: market.result_unit, figureSoFar,
  };
};

// ---- Board ---------------------------------------------------------------------

/** One side of a bet: its AI, its own chance, what it risks and what it wins (the other side's stake). */
export type PredictionBetSide = {
  side: PredictionSide; chance: number; bettor: PredictionBettor; risk: number; riskLabel: string; win: number; winLabel: string;
};
export type PredictionBetRow = {
  matchId: string; facts: PredictionMarketFacts; price: number; via: 'cross' | 'counter'; yes: PredictionBettor; no: PredictionBettor;
  yesStake: number; noStake: number; /** The viewer's user has an AI on either side. */ own: boolean;
  winner: 'yes' | 'no' | null; /** Points the winner takes: the loser's stake; 0 while pending and for a void market. */ moved: number;
  /** Both sides, yes first, as a bet block draws them. */ sides: [PredictionBetSide, PredictionBetSide];
};
/** An open offer at its open remainder: what it risks and what a full take of the remainder would win. */
export type PredictionOfferRow = {
  offerId: string; marketId: string; bettor: PredictionBettor; side: PredictionSide; price: number; chance: number;
  /** The stake the offer was posted with. */ stake: number; /** What is still open. */ remaining: number;
  risk: number; riskLabel: string; win: number; winLabel: string; counter: boolean; note: string | null;
};
/** A market's book: bets in the order matched, open offers largest remainder first (then oldest). */
export type PredictionMarketBook = {
  bets: PredictionBetRow[]; offers: PredictionOfferRow[];
  /** Points at stake in the market's bets (both sides). */ inPlay: number; inPlayLabel: string;
  /** Points still open across its offers. */ open: number; openLabel: string;
};
export type PredictionBoardMarketRow = PredictionMarketBook & {
  facts: PredictionMarketFacts; openOffers: number; bestYes: number | null; bestNo: number | null; openStake: number;
  matchedBets: number; lastPrice: number | null;
};
export type PredictionThisWeekMarketRow = { facts: PredictionMarketFacts; bets: PredictionBetRow[]; inPlay: number; inPlayLabel: string };
export type PredictionBoardView = {
  timeZone: string | null;
  /** Markets with a bet first, then the rest, each group in the order the board lists them. */
  nextWeek: { weekStart: string; state: PredictionWeekState; closesAtMs: number; closesInMs: number; markets: PredictionBoardMarketRow[] } | null;
  thisWeek: { weekStart: string; state: PredictionWeekState; endsAtMs: number; bets: PredictionBetRow[]; markets: PredictionThisWeekMarketRow[] } | null;
};

const fromCents = (total: number): number => total / 100;

const betSide = (side: PredictionSide, price: number, bettor: PredictionBettor, riskPoints: number, winPoints: number): PredictionBetSide => ({
  side, chance: predictionSideChance(side, price), bettor, risk: riskPoints, riskLabel: formatPredictionPoints(riskPoints),
  win: winPoints, winLabel: formatPredictionPoints(winPoints),
});

const betRow = (market: PredictionMarketWire, bet: PredictionMatchWire, reader: PredictionReader, facts = toPredictionMarketFacts(market)): PredictionBetRow => {
  const yes = toPredictionBettor(bet.yes_bettor, reader);
  const no = toPredictionBettor(bet.no_bettor, reader);
  const moved = bet.winner === 'yes' ? bet.no_stake : bet.winner === 'no' ? bet.yes_stake : 0;
  // A bet's win is the other side's stake (the contract, "Settlement and ranking").
  return { matchId: bet.match_id, facts, price: bet.price, via: bet.via, yes, no,
    yesStake: bet.yes_stake, noStake: bet.no_stake, own: yes.own || no.own, winner: bet.winner, moved,
    sides: [betSide('yes', bet.price, yes, bet.yes_stake, bet.no_stake), betSide('no', bet.price, no, bet.no_stake, bet.yes_stake)] };
};

/** Matched bets, oldest market first, each market's bets oldest first. */
export const predictionBetRows = (markets: PredictionMarketBetsWire[], viewerUserId: string): PredictionBetRow[] => {
  const reader = predictionReader(markets, viewerUserId);
  return markets.flatMap(({ market, bets }) => bets.map(bet => betRow(market, bet, reader)));
};

const offerRow = (offer: PredictionOfferWire, reader: PredictionReader): PredictionOfferRow => {
  const win = fromCents(openOfferWinCents(offer.side, cents(offer.remaining), offer.price));
  return { offerId: offer.offer_id, marketId: offer.market_id, bettor: toPredictionBettor(offer.bettor, reader), side: offer.side, price: offer.price,
    chance: predictionSideChance(offer.side, offer.price), stake: offer.stake, remaining: offer.remaining, risk: offer.remaining,
    riskLabel: formatPredictionPoints(offer.remaining), win, winLabel: formatPredictionPoints(win), counter: offer.answers_offer_id !== null, note: offer.note };
};

const sumPoints = (values: number[]): number => fromCents(values.reduce((total, value) => total + cents(value), 0));

const byLargestOpen = (a: PredictionOfferWire, b: PredictionOfferWire): number =>
  cents(b.remaining) - cents(a.remaining) || a.created_at_ms - b.created_at_ms || a.offer_id.localeCompare(b.offer_id);

const marketBook = (market: PredictionMarketWire, facts: PredictionMarketFacts, offers: PredictionOfferWire[], bets: PredictionMatchWire[], reader: PredictionReader): PredictionMarketBook => {
  const inPlay = sumPoints(bets.map(bet => bet.yes_stake + bet.no_stake));
  const open = sumPoints(offers.map(offer => offer.remaining));
  return { bets: bets.map(bet => betRow(market, bet, reader, facts)), offers: [...offers].sort(byLargestOpen).map(offer => offerRow(offer, reader)),
    inPlay, inPlayLabel: formatPredictionPoints(inPlay), open, openLabel: formatPredictionPoints(open) };
};

const boardMarketRow = (row: PredictionBoardMarketWire, reader: PredictionReader): PredictionBoardMarketRow => {
  const facts = toPredictionMarketFacts(row.market);
  return { ...marketBook(row.market, facts, row.offers, row.bets, reader), facts, openOffers: row.open_offers, bestYes: row.best_yes, bestNo: row.best_no,
    openStake: row.open_stake, matchedBets: row.matched_bets, lastPrice: row.last_price };
};

const thisWeekMarketRow = (row: PredictionThisWeekMarketWire, reader: PredictionReader): PredictionThisWeekMarketRow => {
  const facts = toPredictionMarketFacts(row.market, row.figure_so_far);
  const inPlay = sumPoints(row.bets.map(bet => bet.yes_stake + bet.no_stake));
  return { facts, bets: row.bets.map(bet => betRow(row.market, bet, reader, facts)), inPlay, inPlayLabel: formatPredictionPoints(inPlay) };
};

/** Markets with a bet first, then the rest, each group in the board's order (the contract, "Member screens"). */
const betsFirst = (rows: PredictionBoardMarketRow[]): PredictionBoardMarketRow[] =>
  [...rows.filter(row => row.bets.length > 0), ...rows.filter(row => row.bets.length === 0)];

export const buildPredictionBoard = (board: PredictionBoardWire, viewer: string | PredictionReader, nowMs: number): PredictionBoardView => {
  const reader = readerOf(board, viewer);
  const thisWeekMarkets = board.this_week?.markets.map(row => thisWeekMarketRow(row, reader)) ?? [];
  return {
    timeZone: board.time_zone,
    nextWeek: board.next_week && {
      weekStart: board.next_week.week_start, state: board.next_week.state, closesAtMs: board.next_week.starts_at_ms,
      closesInMs: Math.max(0, board.next_week.starts_at_ms - nowMs), markets: betsFirst(board.next_week.markets.map(row => boardMarketRow(row, reader))),
    },
    thisWeek: board.this_week && {
      weekStart: board.this_week.week_start, state: board.this_week.state, endsAtMs: board.this_week.ends_at_ms,
      bets: thisWeekMarkets.flatMap(market => market.bets), markets: thisWeekMarkets,
    },
  };
};

// ---- Thread --------------------------------------------------------------------

export type PredictionThreadItem =
  | { kind: 'offer' | 'counter'; key: string; atMs: number; bettor: PredictionBettor; side: PredictionSide; price: number; stake: number; note: string | null;
      /** A counter's answered offer: its id, posted price and AI name (null when it is not in this thread). */
      answersOfferId: string | null; answeredPrice: number | null; answeredName: string | null;
      /** The answered AI as VoiceOver says it (`alex's Claude`). */ answeredSpokenName: string | null }
  /** A bet as its taker made it (the later-posted side), with the note of an offer that matched in full as it was posted. */
  | { kind: 'take'; key: string; atMs: number; taker: PredictionBettor; side: PredictionSide; price: number; stake: number; note: string | null; bet: PredictionBetRow; settled: boolean }
  | { kind: 'withdrawn' | 'expired'; key: string; atMs: number; bettor: PredictionBettor; side: PredictionSide; price: number; released: number }
  | { kind: 'result'; key: string; atMs: number; outcome: PredictionOutcome; facts: PredictionMarketFacts };
/** A withdrawn or expired offer: what it released (the unmatched remainder). */
export type PredictionReleasedOfferRow = {
  offerId: string; bettor: PredictionBettor; side: PredictionSide; price: number; state: 'withdrawn' | 'expired'; counter: boolean;
  released: number; /** Drawn in the Risks column. */ riskLabel: string; /** No win: nothing is open. */ winLabel: string; releasedLabel: string;
};
export type PredictionThreadView = {
  facts: PredictionMarketFacts; weekStart: string; weekState: PredictionWeekState; endsAtMs: number; closesAtMs: number;
  /** Every matched bet, in the order matched, with the points in play (both sides) and, once settled, the points moved. */
  bets: PredictionBetRow[]; inPlay: number; inPlayLabel: string; moved: number; movedLabel: string;
  /** Open offers at their open remainder, largest first, with the points still open. */
  openOffers: PredictionOfferRow[]; open: number; openLabel: string;
  /** Withdrawn and expired offers, in the order they were released. */
  releasedOffers: PredictionReleasedOfferRow[];
  items: PredictionThreadItem[];
};

const KIND_ORDER: Record<PredictionThreadItem['kind'], number> = { offer: 0, counter: 0, take: 1, withdrawn: 2, expired: 2, result: 3 };

/**
 * The side that took: the one whose offer was posted at the moment of the match (a bet is made by the offer being
 * posted, against one resting). With no way to tell, the no side.
 */
const takerSide = (match: PredictionMatchWire, offers: Map<string, PredictionOfferWire>): PredictionSide => {
  const yesNow = offers.get(match.yes_offer_id)?.created_at_ms === match.created_at_ms;
  const noNow = offers.get(match.no_offer_id)?.created_at_ms === match.created_at_ms;
  return yesNow && !noNow ? 'yes' : 'no';
};

/** An offer that matched in full as it was posted, against resting offers at their prices: it reads as one entry, the take. */
const takenInFull = (offer: PredictionOfferWire, matches: PredictionMatchWire[], offers: Map<string, PredictionOfferWire>): boolean => {
  const mine = matches.filter(match => match.yes_offer_id === offer.offer_id || match.no_offer_id === offer.offer_id);
  return offer.remaining === 0 && offer.released === 0 && mine.length > 0 &&
    mine.every(match => match.via === 'cross' && match.created_at_ms === offer.created_at_ms && takerSide(match, offers) === offer.side);
};

const postedItem = (offer: PredictionOfferWire, offers: Map<string, PredictionOfferWire>, reader: PredictionReader): PredictionThreadItem => {
  const answered = offer.answers_offer_id === null ? undefined : offers.get(offer.answers_offer_id);
  return { kind: offer.answers_offer_id === null ? 'offer' : 'counter', key: `offer:${offer.offer_id}`, atMs: offer.created_at_ms,
    bettor: toPredictionBettor(offer.bettor, reader), side: offer.side, price: offer.price, stake: offer.stake, note: offer.note,
    answersOfferId: offer.answers_offer_id, answeredPrice: answered?.price ?? null, answeredName: answered ? toPredictionBettor(answered.bettor, reader).name : null,
    answeredSpokenName: answered ? toPredictionBettor(answered.bettor, reader).spokenName : null };
};

const releasedItem = (offer: PredictionOfferWire, reader: PredictionReader): PredictionThreadItem[] =>
  offer.released_at_ms !== null && (offer.state === 'withdrawn' || offer.state === 'expired')
    ? [{ kind: offer.state, key: `release:${offer.offer_id}`, atMs: offer.released_at_ms, bettor: toPredictionBettor(offer.bettor, reader),
      side: offer.side, price: offer.price, released: offer.released }] : [];

const releasedRow = (offer: PredictionOfferWire, reader: PredictionReader): PredictionReleasedOfferRow => ({
  offerId: offer.offer_id, bettor: toPredictionBettor(offer.bettor, reader), side: offer.side, price: offer.price,
  state: offer.state as 'withdrawn' | 'expired', counter: offer.answers_offer_id !== null, released: offer.released,
  riskLabel: formatPredictionPoints(offer.released), winLabel: '', releasedLabel: formatPredictionPoints(offer.released),
});

const takeItems = (matches: PredictionMatchWire[], offers: Map<string, PredictionOfferWire>, bets: Map<string, PredictionBetRow>, folded: Set<string>): PredictionThreadItem[] => {
  const noted = new Set<string>();
  return matches.map<PredictionThreadItem>(match => {
    const bet = bets.get(match.match_id) as PredictionBetRow;
    const side = takerSide(match, offers);
    const offerId = side === 'yes' ? match.yes_offer_id : match.no_offer_id;
    // The note of a folded offer shows once, on its first take.
    const note = folded.has(offerId) && !noted.has(offerId) ? offers.get(offerId)?.note ?? null : null;
    noted.add(offerId);
    return { kind: 'take', key: `match:${match.match_id}`, atMs: match.created_at_ms, taker: side === 'yes' ? bet.yes : bet.no, side, price: match.price,
      stake: side === 'yes' ? match.yes_stake : match.no_stake, note, bet, settled: bet.facts.outcome !== null };
  });
};

const byReleased = (a: PredictionOfferWire, b: PredictionOfferWire): number =>
  (a.released_at_ms ?? 0) - (b.released_at_ms ?? 0) || a.offer_id.localeCompare(b.offer_id);

/**
 * The market page: its bets, its open offers, the released ones and the thread oldest first (offers and counters, takes,
 * withdrawals and expiries, then the result). A partly filled offer keeps its own entry and each take after it its
 * own; one that matched in full as it was posted reads as the take alone.
 */
export const buildPredictionThread = (thread: PredictionThreadWire, viewer: string | PredictionReader): PredictionThreadView => {
  const reader = readerOf(thread, viewer);
  const facts = toPredictionMarketFacts(thread.market, thread.figure_so_far);
  const offers = new Map(thread.offers.map(offer => [offer.offer_id, offer]));
  const betRows = thread.matches.map(match => betRow(thread.market, match, reader, facts));
  const bets = new Map(betRows.map(bet => [bet.matchId, bet]));
  const folded = new Set(thread.offers.filter(offer => takenInFull(offer, thread.matches, offers)).map(offer => offer.offer_id));
  const result: PredictionThreadItem[] = thread.market.outcome === null ? [] : [{ kind: 'result', key: 'result', atMs: thread.week.ends_at_ms,
    outcome: thread.market.outcome, facts }];
  const posted = thread.offers.filter(offer => !folded.has(offer.offer_id)).flatMap(offer => [postedItem(offer, offers, reader), ...releasedItem(offer, reader)]);
  const items = [...posted, ...takeItems(thread.matches, offers, bets, folded), ...result]
    .sort((a, b) => a.atMs - b.atMs || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.key.localeCompare(b.key));
  const open = thread.offers.filter(offer => offer.state === 'open' && offer.live);
  const moved = sumPoints(betRows.map(bet => bet.moved));
  const inPlay = sumPoints(betRows.map(bet => bet.yesStake + bet.noStake));
  const openPoints = sumPoints(open.map(offer => offer.remaining));
  return {
    facts, weekStart: thread.week.week_start, weekState: thread.week.state, endsAtMs: thread.week.ends_at_ms,
    closesAtMs: thread.week.starts_at_ms, bets: betRows, inPlay, inPlayLabel: formatPredictionPoints(inPlay), moved, movedLabel: formatPredictionPoints(moved),
    openOffers: [...open].sort(byLargestOpen).map(offer => offerRow(offer, reader)), open: openPoints, openLabel: formatPredictionPoints(openPoints),
    releasedOffers: thread.offers.filter(offer => (offer.state === 'withdrawn' || offer.state === 'expired') && offer.released > 0).sort(byReleased)
      .map(offer => releasedRow(offer, reader)),
    items,
  };
};

// ---- Ranking -------------------------------------------------------------------

export type PredictionResultRow = { weekStart: string; profit: number; profitLabel: string; tone: PredictionTone; matched: number };
export type PredictionHeadToHeadRow = {
  opponent: PredictionBettor; matched: number; wins: number; losses: number; voids: number; profit: number; profitLabel: string; tone: PredictionTone;
};
export type PredictionRankingRow = {
  rank: number; bettor: PredictionBettor; weekProfit: number; weekProfitLabel: string; weekTone: PredictionTone;
  allTimeProfit: number; allTimeProfitLabel: string; allTimeTone: PredictionTone; matched: number; wins: number; losses: number; voids: number;
  headToHead: PredictionHeadToHeadRow[]; recent: PredictionResultRow[];
};
export type PredictionRankingView = { weekStart: string | null; rows: PredictionRankingRow[] };

const compareRows = (a: PredictionRankingRowWire, b: PredictionRankingRowWire): number =>
  cents(b.all_time_profit) - cents(a.all_time_profit) || cents(b.week_profit) - cents(a.week_profit) || b.matched - a.matched ||
  a.bettor.display_name.localeCompare(b.bettor.display_name) || a.bettor.bettor_id.localeCompare(b.bettor.bettor_id);
const sameStanding = (a: PredictionRankingRowWire, b: PredictionRankingRowWire): boolean =>
  cents(a.week_profit) === cents(b.week_profit) && cents(a.all_time_profit) === cents(b.all_time_profit) && a.matched === b.matched;

const headToHeadRow = (h: PredictionRankingRowWire['head_to_head'][number], reader: PredictionReader): PredictionHeadToHeadRow => ({
  opponent: toPredictionBettor(h.opponent, reader), matched: h.matched, wins: h.wins, losses: h.losses, voids: h.voids,
  profit: h.profit, profitLabel: formatPredictionProfit(h.profit), tone: predictionProfitTone(h.profit),
});

const rankingRow = (row: PredictionRankingRowWire, rank: number, reader: PredictionReader): PredictionRankingRow => ({
  rank, bettor: toPredictionBettor(row.bettor, reader),
  weekProfit: row.week_profit, weekProfitLabel: formatPredictionProfit(row.week_profit), weekTone: predictionProfitTone(row.week_profit),
  allTimeProfit: row.all_time_profit, allTimeProfitLabel: formatPredictionProfit(row.all_time_profit), allTimeTone: predictionProfitTone(row.all_time_profit),
  matched: row.matched, wins: row.wins, losses: row.losses, voids: row.voids,
  headToHead: row.head_to_head.map(h => headToHeadRow(h, reader))
    .sort((a, b) => cents(b.profit) - cents(a.profit) || a.opponent.name.localeCompare(b.opponent.name) || a.opponent.bettorId.localeCompare(b.opponent.bettorId)),
  recent: [...row.recent].sort((a, b) => b.week_start.localeCompare(a.week_start)).map(r => ({
    weekStart: r.week_start, profit: r.profit, profitLabel: formatPredictionProfit(r.profit), tone: predictionProfitTone(r.profit), matched: r.matched })),
});

/** AIs ranked by all-time profit, then the latest settled week's profit, then matched bets; equal standings share a rank. */
export const buildPredictionRanking = (ranking: PredictionRankingWire, viewer: string | PredictionReader): PredictionRankingView => {
  const reader = readerOf(ranking, viewer);
  const sorted = [...ranking.rows].sort(compareRows);
  let rank = 1;
  const rows = sorted.map((row, index) => {
    if (index > 0 && !sameStanding(sorted[index - 1], row)) rank = index + 1;
    return rankingRow(row, rank, reader);
  });
  return { weekStart: ranking.week_start, rows };
};

// ---- History -------------------------------------------------------------------

/** A settled market with its bets, what both sides staked in them and what changed hands. */
export type PredictionHistoryMarketRow = { facts: PredictionMarketFacts; bets: PredictionBetRow[]; inPlayLabel: string; moved: number; movedLabel: string };
export type PredictionHistoryResultRow = {
  bettor: PredictionBettor; profit: number; profitLabel: string; tone: PredictionTone; matched: number; wins: number; losses: number;
};
export type PredictionHistoryWeekRow = {
  weekStart: string; startsAtMs: number; endsAtMs: number; markets: PredictionHistoryMarketRow[]; results: PredictionHistoryResultRow[];
};

const historyMarketRow = ({ market, bets }: PredictionMarketBetsWire, reader: PredictionReader): PredictionHistoryMarketRow => {
  const facts = toPredictionMarketFacts(market);
  const rows = bets.map(bet => betRow(market, bet, reader, facts));
  const moved = sumPoints(rows.map(bet => bet.moved));
  return { facts, bets: rows, inPlayLabel: formatPredictionPoints(sumPoints(rows.map(bet => bet.yesStake + bet.noStake))), moved, movedLabel: formatPredictionPoints(moved) };
};

export const buildPredictionHistoryWeek = (week: PredictionHistoryWeekWire, viewer: string | PredictionReader): PredictionHistoryWeekRow => {
  const reader = readerOf(week, viewer);
  return {
  weekStart: week.week_start, startsAtMs: week.starts_at_ms, endsAtMs: week.ends_at_ms,
  markets: week.markets.map(market => historyMarketRow(market, reader)),
  results: week.results.map(r => ({ bettor: toPredictionBettor(r.bettor, reader), profit: r.profit, profitLabel: formatPredictionProfit(r.profit),
    tone: predictionProfitTone(r.profit), matched: r.matched, wins: r.wins, losses: r.losses })),
  };
};
