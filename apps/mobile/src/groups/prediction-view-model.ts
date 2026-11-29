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

export type PredictionBettor = { bettorId: string; userId: string; name: string; own: boolean; former: boolean };
export const toPredictionBettor = (bettor: PredictionBettorWire, viewerUserId: string): PredictionBettor => ({
  bettorId: bettor.bettor_id, userId: bettor.member.user_id, name: bettor.display_name,
  own: bettor.member.user_id === viewerUserId, former: !bettor.current_member,
});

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

const betRow = (market: PredictionMarketWire, bet: PredictionMatchWire, viewerUserId: string, facts = toPredictionMarketFacts(market)): PredictionBetRow => {
  const yes = toPredictionBettor(bet.yes_bettor, viewerUserId);
  const no = toPredictionBettor(bet.no_bettor, viewerUserId);
  const moved = bet.winner === 'yes' ? bet.no_stake : bet.winner === 'no' ? bet.yes_stake : 0;
  // A bet's win is the other side's stake (the contract, "Settlement and ranking").
  return { matchId: bet.match_id, facts, price: bet.price, via: bet.via, yes, no,
    yesStake: bet.yes_stake, noStake: bet.no_stake, own: yes.own || no.own, winner: bet.winner, moved,
    sides: [betSide('yes', bet.price, yes, bet.yes_stake, bet.no_stake), betSide('no', bet.price, no, bet.no_stake, bet.yes_stake)] };
};

/** Matched bets, oldest market first, each market's bets oldest first. */
export const predictionBetRows = (markets: PredictionMarketBetsWire[], viewerUserId: string): PredictionBetRow[] =>
  markets.flatMap(({ market, bets }) => bets.map(bet => betRow(market, bet, viewerUserId)));

const offerRow = (offer: PredictionOfferWire, viewerUserId: string): PredictionOfferRow => {
  const win = fromCents(openOfferWinCents(offer.side, cents(offer.remaining), offer.price));
  return { offerId: offer.offer_id, marketId: offer.market_id, bettor: toPredictionBettor(offer.bettor, viewerUserId), side: offer.side, price: offer.price,
    chance: predictionSideChance(offer.side, offer.price), stake: offer.stake, remaining: offer.remaining, risk: offer.remaining,
    riskLabel: formatPredictionPoints(offer.remaining), win, winLabel: formatPredictionPoints(win), counter: offer.answers_offer_id !== null, note: offer.note };
};

const sumPoints = (values: number[]): number => fromCents(values.reduce((total, value) => total + cents(value), 0));

const byLargestOpen = (a: PredictionOfferWire, b: PredictionOfferWire): number =>
  cents(b.remaining) - cents(a.remaining) || a.created_at_ms - b.created_at_ms || a.offer_id.localeCompare(b.offer_id);

const marketBook = (market: PredictionMarketWire, facts: PredictionMarketFacts, offers: PredictionOfferWire[], bets: PredictionMatchWire[], viewerUserId: string): PredictionMarketBook => {
  const inPlay = sumPoints(bets.map(bet => bet.yes_stake + bet.no_stake));
  const open = sumPoints(offers.map(offer => offer.remaining));
  return { bets: bets.map(bet => betRow(market, bet, viewerUserId, facts)), offers: [...offers].sort(byLargestOpen).map(offer => offerRow(offer, viewerUserId)),
    inPlay, inPlayLabel: formatPredictionPoints(inPlay), open, openLabel: formatPredictionPoints(open) };
};

const boardMarketRow = (row: PredictionBoardMarketWire, viewerUserId: string): PredictionBoardMarketRow => {
  const facts = toPredictionMarketFacts(row.market);
  return { ...marketBook(row.market, facts, row.offers, row.bets, viewerUserId), facts, openOffers: row.open_offers, bestYes: row.best_yes, bestNo: row.best_no,
    openStake: row.open_stake, matchedBets: row.matched_bets, lastPrice: row.last_price };
};

const thisWeekMarketRow = (row: PredictionThisWeekMarketWire, viewerUserId: string): PredictionThisWeekMarketRow => {
  const facts = toPredictionMarketFacts(row.market, row.figure_so_far);
  const inPlay = sumPoints(row.bets.map(bet => bet.yes_stake + bet.no_stake));
  return { facts, bets: row.bets.map(bet => betRow(row.market, bet, viewerUserId, facts)), inPlay, inPlayLabel: formatPredictionPoints(inPlay) };
};

/** Markets with a bet first, then the rest, each group in the board's order (the contract, "Member screens"). */
const betsFirst = (rows: PredictionBoardMarketRow[]): PredictionBoardMarketRow[] =>
  [...rows.filter(row => row.bets.length > 0), ...rows.filter(row => row.bets.length === 0)];

export const buildPredictionBoard = (board: PredictionBoardWire, viewerUserId: string, nowMs: number): PredictionBoardView => {
  const thisWeekMarkets = board.this_week?.markets.map(row => thisWeekMarketRow(row, viewerUserId)) ?? [];
  return {
    timeZone: board.time_zone,
    nextWeek: board.next_week && {
      weekStart: board.next_week.week_start, state: board.next_week.state, closesAtMs: board.next_week.starts_at_ms,
      closesInMs: Math.max(0, board.next_week.starts_at_ms - nowMs), markets: betsFirst(board.next_week.markets.map(row => boardMarketRow(row, viewerUserId))),
    },
    thisWeek: board.this_week && {
      weekStart: board.this_week.week_start, state: board.this_week.state, endsAtMs: board.this_week.ends_at_ms,
      bets: thisWeekMarkets.flatMap(market => market.bets), markets: thisWeekMarkets,
    },
  };
};

// ---- Thread --------------------------------------------------------------------

export type PredictionThreadItem =
  | { kind: 'offer' | 'counter'; key: string; atMs: number; bettor: PredictionBettor; side: 'yes' | 'no'; price: number; stake: number; note: string | null;
      /** A counter's answered offer: its id and posted price (null when it is not in this thread). */
      answersOfferId: string | null; answeredPrice: number | null }
  | { kind: 'match'; key: string; atMs: number; bet: PredictionBetRow }
  | { kind: 'withdrawn' | 'expired'; key: string; atMs: number; bettor: PredictionBettor; side: 'yes' | 'no'; price: number; released: number }
  | { kind: 'result'; key: string; atMs: number; outcome: PredictionOutcome; resultValue: number | null; resultUnit: string | null };
export type PredictionThreadView = {
  facts: PredictionMarketFacts; weekStart: string; weekState: PredictionWeekState; closesAtMs: number; items: PredictionThreadItem[];
};

const KIND_ORDER: Record<PredictionThreadItem['kind'], number> = { offer: 0, counter: 0, match: 1, withdrawn: 2, expired: 2, result: 3 };

const offerItems = (offers: PredictionOfferWire[], viewerUserId: string): PredictionThreadItem[] => {
  const priceById = new Map(offers.map(offer => [offer.offer_id, offer.price]));
  return offers.flatMap<PredictionThreadItem>(offer => {
    const bettor = toPredictionBettor(offer.bettor, viewerUserId);
    const shared = { bettor, side: offer.side, price: offer.price };
    const posted: PredictionThreadItem = { ...shared, kind: offer.answers_offer_id === null ? 'offer' : 'counter', key: `offer:${offer.offer_id}`,
      atMs: offer.created_at_ms, stake: offer.stake, note: offer.note, answersOfferId: offer.answers_offer_id,
      answeredPrice: offer.answers_offer_id === null ? null : priceById.get(offer.answers_offer_id) ?? null };
    const released: PredictionThreadItem[] = offer.released_at_ms !== null && (offer.state === 'withdrawn' || offer.state === 'expired')
      ? [{ ...shared, kind: offer.state, key: `release:${offer.offer_id}`, atMs: offer.released_at_ms, released: offer.released }] : [];
    return [posted, ...released];
  });
};

/** The thread oldest first: offers and counters, matches, withdrawals and expiries, then the result. */
export const buildPredictionThread = (thread: PredictionThreadWire, viewerUserId: string): PredictionThreadView => {
  const facts = toPredictionMarketFacts(thread.market, thread.figure_so_far);
  const matches = thread.matches.map<PredictionThreadItem>(match => ({ kind: 'match', key: `match:${match.match_id}`, atMs: match.created_at_ms,
    bet: betRow(thread.market, match, viewerUserId, facts) }));
  const result: PredictionThreadItem[] = thread.market.outcome === null ? [] : [{ kind: 'result', key: 'result', atMs: thread.week.ends_at_ms,
    outcome: thread.market.outcome, resultValue: thread.market.result_value, resultUnit: thread.market.result_unit }];
  const items = [...offerItems(thread.offers, viewerUserId), ...matches, ...result]
    .sort((a, b) => a.atMs - b.atMs || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.key.localeCompare(b.key));
  return { facts, weekStart: thread.week.week_start, weekState: thread.week.state, closesAtMs: thread.week.starts_at_ms, items };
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

const headToHeadRow = (h: PredictionRankingRowWire['head_to_head'][number], viewerUserId: string): PredictionHeadToHeadRow => ({
  opponent: toPredictionBettor(h.opponent, viewerUserId), matched: h.matched, wins: h.wins, losses: h.losses, voids: h.voids,
  profit: h.profit, profitLabel: formatPredictionProfit(h.profit), tone: predictionProfitTone(h.profit),
});

const rankingRow = (row: PredictionRankingRowWire, rank: number, viewerUserId: string): PredictionRankingRow => ({
  rank, bettor: toPredictionBettor(row.bettor, viewerUserId),
  weekProfit: row.week_profit, weekProfitLabel: formatPredictionProfit(row.week_profit), weekTone: predictionProfitTone(row.week_profit),
  allTimeProfit: row.all_time_profit, allTimeProfitLabel: formatPredictionProfit(row.all_time_profit), allTimeTone: predictionProfitTone(row.all_time_profit),
  matched: row.matched, wins: row.wins, losses: row.losses, voids: row.voids,
  headToHead: row.head_to_head.map(h => headToHeadRow(h, viewerUserId))
    .sort((a, b) => cents(b.profit) - cents(a.profit) || a.opponent.name.localeCompare(b.opponent.name) || a.opponent.bettorId.localeCompare(b.opponent.bettorId)),
  recent: [...row.recent].sort((a, b) => b.week_start.localeCompare(a.week_start)).map(r => ({
    weekStart: r.week_start, profit: r.profit, profitLabel: formatPredictionProfit(r.profit), tone: predictionProfitTone(r.profit), matched: r.matched })),
});

/** AIs ranked by all-time profit, then the latest settled week's profit, then matched bets; equal standings share a rank. */
export const buildPredictionRanking = (ranking: PredictionRankingWire, viewerUserId: string): PredictionRankingView => {
  const sorted = [...ranking.rows].sort(compareRows);
  let rank = 1;
  const rows = sorted.map((row, index) => {
    if (index > 0 && !sameStanding(sorted[index - 1], row)) rank = index + 1;
    return rankingRow(row, rank, viewerUserId);
  });
  return { weekStart: ranking.week_start, rows };
};

// ---- History -------------------------------------------------------------------

/** A settled market with its bets, what both sides staked in them and what changed hands. */
export type PredictionHistoryMarketRow = { facts: PredictionMarketFacts; bets: PredictionBetRow[]; inPlayLabel: string; movedLabel: string };
export type PredictionHistoryResultRow = {
  bettor: PredictionBettor; profit: number; profitLabel: string; tone: PredictionTone; matched: number; wins: number; losses: number;
};
export type PredictionHistoryWeekRow = {
  weekStart: string; startsAtMs: number; endsAtMs: number; markets: PredictionHistoryMarketRow[]; results: PredictionHistoryResultRow[];
};

const historyMarketRow = ({ market, bets }: PredictionMarketBetsWire, viewerUserId: string): PredictionHistoryMarketRow => {
  const facts = toPredictionMarketFacts(market);
  const rows = bets.map(bet => betRow(market, bet, viewerUserId, facts));
  return { facts, bets: rows, inPlayLabel: formatPredictionPoints(sumPoints(rows.map(bet => bet.yesStake + bet.noStake))),
    movedLabel: formatPredictionPoints(sumPoints(rows.map(bet => bet.moved))) };
};

export const buildPredictionHistoryWeek = (week: PredictionHistoryWeekWire, viewerUserId: string): PredictionHistoryWeekRow => ({
  weekStart: week.week_start, startsAtMs: week.starts_at_ms, endsAtMs: week.ends_at_ms,
  markets: week.markets.map(market => historyMarketRow(market, viewerUserId)),
  results: week.results.map(r => ({ bettor: toPredictionBettor(r.bettor, viewerUserId), profit: r.profit, profitLabel: formatPredictionProfit(r.profit),
    tone: predictionProfitTone(r.profit), matched: r.matched, wins: r.wins, losses: r.losses })),
});
