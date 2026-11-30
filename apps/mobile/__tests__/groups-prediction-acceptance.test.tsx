/* eslint-disable import/first */

/**
 * The members' Predictions screens end to end over one group's open, in-play and settled week (group predictions
 * contract, "Member screens"). The payloads are what the readers returned in
 * `supabase/tests/groups-predictions-acceptance.sh` (`fixtures/prediction-acceptance/`, written by that run with
 * `PREDICTION_ACCEPTANCE_FIXTURES` set): the app's real RPC wrappers, closed wire guards, cache, hooks and screens
 * read them through a mocked Supabase client. The viewer is Alex, whose two AIs (Claude, Codex) play Blair's Claude.
 *
 * To regenerate the payloads (the run's week moves with them):
 *   PREDICTION_ACCEPTANCE_FIXTURES="$PWD/apps/mobile/__tests__/fixtures/prediction-acceptance" \
 *     ./supabase/scripts/run-suite.sh groups-predictions-acceptance.sh
 */

import * as mockReact from 'react';
import { act, screen, within } from '@testing-library/react-native';
import { StyleSheet, Text } from 'react-native';

import { createInMemoryDatabase, type InMemoryDatabaseFixture } from './helpers/in-memory-db';
import { renderWithTheme } from './helpers/theme';

type Payloads = Record<string, unknown>;
let mockPayloads: Payloads = {};
const mockRpc = jest.fn((name: string, args: Record<string, unknown>) => {
  const key = name === 'group_prediction_market_v2' ? `${name}:${String(args.p_market_id)}` : name;
  const data = mockPayloads[key];
  return Promise.resolve(data === undefined ? { data: null, error: { code: 'P0001', message: 'NOT_FOUND: market not found' }, status: 400 }
    : { data, error: null, status: 200 });
});
let mockFixture: InMemoryDatabaseFixture;
let mockParams: Record<string, string> = { groupId: 'g1' };
const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn() };
jest.mock('@/src/auth/supabase', () => ({ ...jest.requireActual('@/src/auth/supabase'), getRequiredSupabaseMobileClient: () => ({ schema: () => ({ rpc: (name: string, args: Record<string, unknown>) => {
  const result = mockRpc(name, args); return Object.assign(result, { setHeader: () => result });
} }) }) }));
jest.mock('@/src/data/bootstrap', () => ({ bootstrapLocalDataLayer: () => Promise.resolve(mockFixture.database) }));
jest.mock('@/src/auth', () => ({ useAuth: () => ({ isConfigured: true, user: { id: 'u-alex' } }) }));
jest.mock('@react-native-community/netinfo', () => ({ __esModule: true, default: { addEventListener: (listener: (v: { isConnected: boolean; isInternetReachable: boolean }) => void) => {
  listener({ isConnected: true, isInternetReachable: true }); return () => undefined;
} } }));
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, useLocalSearchParams: () => mockParams, Stack: { Screen: () => null },
  useFocusEffect: (callback: () => void | (() => void)) => mockReact.useEffect(callback, [callback]) }));

import { forgetGroupCacheMemory } from '@/src/groups/cache';
import { GroupPredictionsPage } from '@/components/groups/group-predictions-page';
import PredictionHistoryRoute from '@/app/group/[groupId]/predictions/history';
import PredictionMarketRoute from '@/app/group/[groupId]/predictions/[marketId]';
import { formatPredictionPoints, predictionReader, toPredictionBettor } from '@/src/groups/prediction-view-model';
import { predictionWeekLabel } from '@/src/groups/prediction-presentation';
import { DEFAULT_ACCOUNT_LOCAL_PREFERENCES } from '@/src/preferences/model';
import type { PredictionBettorWire, PredictionBoardWire, PredictionHistoryWire, PredictionMatchWire, PredictionOfferWire, PredictionThreadWire } from '@/src/groups/prediction-wire';
import { isPredictionBoardWire, isPredictionHistoryWire, isPredictionRankingWire, isPredictionThreadWire } from '@/src/groups/prediction-wire';
import boardOpenJson from './fixtures/prediction-acceptance/board-open.json';
import boardInPlayJson from './fixtures/prediction-acceptance/board-in-play.json';
import boardSettledJson from './fixtures/prediction-acceptance/board-settled.json';
import rankingOpenJson from './fixtures/prediction-acceptance/ranking-open.json';
import rankingSettledJson from './fixtures/prediction-acceptance/ranking-settled.json';
import historyOpenJson from './fixtures/prediction-acceptance/history-open.json';
import historySettledJson from './fixtures/prediction-acceptance/history-settled.json';
import recordsOpenJson from './fixtures/prediction-acceptance/thread-records-open.json';
import recordsInPlayJson from './fixtures/prediction-acceptance/thread-records-in-play.json';
import recordsSettledJson from './fixtures/prediction-acceptance/thread-records-settled.json';
import e1rmInPlayJson from './fixtures/prediction-acceptance/thread-e1rm-in-play.json';
import e1rmSettledJson from './fixtures/prediction-acceptance/thread-e1rm-settled.json';

// Typed by the guards the first test runs on them.
const wire = <T,>(payload: unknown): T => payload as T;
const FIXTURES = {
  boardOpen: wire<PredictionBoardWire>(boardOpenJson),
  boardInPlay: wire<PredictionBoardWire>(boardInPlayJson),
  boardSettled: wire<PredictionBoardWire>(boardSettledJson),
  rankingOpen: wire<unknown>(rankingOpenJson),
  rankingSettled: wire<unknown>(rankingSettledJson),
  historyOpen: wire<PredictionHistoryWire>(historyOpenJson),
  historySettled: wire<PredictionHistoryWire>(historySettledJson),
  recordsOpen: wire<PredictionThreadWire>(recordsOpenJson),
  recordsInPlay: wire<PredictionThreadWire>(recordsInPlayJson),
  recordsSettled: wire<PredictionThreadWire>(recordsSettledJson),
  e1rmInPlay: wire<PredictionThreadWire>(e1rmInPlayJson),
  e1rmSettled: wire<PredictionThreadWire>(e1rmSettledJson),
};

const DAY = 86_400_000;
const HOUR = 3_600_000;
const W_STARTS = FIXTURES.boardOpen.next_week!.starts_at_ms;
/** The run's week as the screens name it (`30 Nov – 6 Dec 2026`), in the default date format. */
const WEEK_LABEL = predictionWeekLabel(FIXTURES.boardOpen.next_week!.week_start, DEFAULT_ACCOUNT_LOCAL_PREFERENCES.dateFormat);
const GENDERED = /\b(he|she|his|her|hers|him|himself|herself)\b/i;
const settle = () => act(async () => undefined);
let dateNow: jest.SpyInstance;

/** The three week states: the readers' payloads and the clock each was read at. */
const STATES = {
  open: { nowMs: W_STARTS - (2 * DAY + 4 * HOUR), board: FIXTURES.boardOpen, ranking: FIXTURES.rankingOpen, history: FIXTURES.historyOpen,
    threads: { 'mk-records': FIXTURES.recordsOpen } },
  inPlay: { nowMs: W_STARTS + 3 * DAY, board: FIXTURES.boardInPlay, ranking: FIXTURES.rankingOpen, history: FIXTURES.historyOpen,
    threads: { 'mk-records': FIXTURES.recordsInPlay, 'mk-e1rm': FIXTURES.e1rmInPlay } },
  settled: { nowMs: W_STARTS + 7 * DAY + 3 * HOUR, board: FIXTURES.boardSettled, ranking: FIXTURES.rankingSettled, history: FIXTURES.historySettled,
    threads: { 'mk-records': FIXTURES.recordsSettled, 'mk-e1rm': FIXTURES.e1rmSettled } },
} as const;

const atState = (state: keyof typeof STATES) => {
  const s = STATES[state];
  dateNow.mockReturnValue(s.nowMs);
  mockPayloads = { group_prediction_board_v2: s.board, group_prediction_ranking: s.ranking, group_prediction_history: s.history,
    ...Object.fromEntries(Object.entries(s.threads).map(([id, thread]) => [`group_prediction_market_v2:${id}`, thread])) };
};

beforeEach(() => {
  mockFixture = createInMemoryDatabase(); forgetGroupCacheMemory(); jest.clearAllMocks(); mockParams = { groupId: 'g1' };
  dateNow = jest.spyOn(Date, 'now');
});
afterEach(() => { dateNow.mockRestore(); mockFixture.close(); });

/** The payload the screen under test names its AIs from: a shared agent name adds the member there. */
let onScreen: unknown = null;
const shown = (bettor: PredictionBettorWire) => toPredictionBettor(bettor, predictionReader(onScreen, 'u-alex')).name;
const spoken = (bettor: PredictionBettorWire) => toPredictionBettor(bettor, predictionReader(onScreen, 'u-alex')).spokenName;

const overview = async () => {
  onScreen = mockPayloads.group_prediction_board_v2;
  renderWithTheme(<GroupPredictionsPage groupId="g1" userId="u-alex" embedded />);
  await screen.findByTestId('prediction-ranking');
  await settle();
};
const marketPage = async (marketId: string) => {
  mockParams = { groupId: 'g1', marketId };
  onScreen = mockPayloads[`group_prediction_market_v2:${marketId}`];
  renderWithTheme(<PredictionMarketRoute />);
  await screen.findByTestId('prediction-thread-header');
};
const pastWeeks = async () => {
  onScreen = (mockPayloads.group_prediction_history as PredictionHistoryWire).weeks[0];
  renderWithTheme(<PredictionHistoryRoute />);
  await screen.findByTestId('prediction-history-screen');
  await settle();
};

/** Every string a Text on screen draws (a figure split across children too). */
const texts = (): string[] => screen.UNSAFE_getAllByType(Text)
  .map(node => ([] as unknown[]).concat(node.props.children).filter(child => typeof child === 'string' || typeof child === 'number').join(''));
const colour = (node: { props: { style?: unknown } }) => StyleSheet.flatten(node.props.style as never)?.color;
const points = (value: number) => formatPredictionPoints(value);
const chance = (side: 'yes' | 'no', price: number) => (side === 'yes' ? `Yes ${price}%` : `No ${100 - price}%`);

/** The prices of every offer and bet a payload carries. */
const pricesOf = (payload: unknown): number[] => {
  const found: number[] = [];
  const walk = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      if (typeof o.price === 'number' && ('offer_id' in o || 'match_id' in o)) found.push(o.price);
      Object.values(o).forEach(walk);
    }
  };
  walk(payload);
  return found;
};

/**
 * One wording on whatever is on screen ([[copy.prediction-sides]]): every `Yes n%` / `No n%` is a chance of a price the
 * payload carries (a no side at price p is `No (100 − p)%`), never decimal odds, and no gendered pronoun. A backstop for
 * stray text: each side line's own chance is proved line by line (`expectOpenBet`, the offer and Past weeks loops).
 */
const expectOneWording = () => {
  const all = texts();
  const prices = pricesOf(mockPayloads);
  const chances = new Set(prices.flatMap(p => [chance('yes', p), chance('no', p)]));
  const named = all.flatMap(t => [...t.matchAll(/\b(?:yes|no) \d+%/gi)].map(m => m[0]));
  expect(named.filter(c => !chances.has(c))).toEqual([]);
  expect(all.filter(t => /\bodds\b|decimal|\d\.\d+x\b/i.test(t))).toEqual([]);
  expect(all.filter(t => GENDERED.test(t))).toEqual([]);
};

/** A bet's one grid line: the yes chance once, then each side's AI and stake (what the other side wins), no `Own`. */
const expectOpenBet = (bet: PredictionMatchWire) => {
  const line = screen.getByTestId(`prediction-bet-${bet.match_id}`);
  expect(within(line).getByText(`${bet.price}%`)).toBeTruthy();
  for (const side of ['yes', 'no'] as const) {
    const cell = within(screen.getByTestId(`prediction-bet-${bet.match_id}-${side}`));
    const bettor = side === 'yes' ? bet.yes_bettor : bet.no_bettor;
    expect(cell.getByText(shown(bettor))).toBeTruthy();
    expect(cell.getByText(points(side === 'yes' ? bet.yes_stake : bet.no_stake))).toBeTruthy();
  }
  expect(line.props.accessibilityLabel).toContain(`${chance('yes', bet.price)}, ${spoken(bet.yes_bettor)}`);
  expect(line.props.accessibilityLabel).toContain(`${chance('no', bet.price)}, ${spoken(bet.no_bettor)}`);
  expect(within(line).queryByText('Own')).toBeNull();
};

describe('the acceptance payloads', () => {
  it('pass the app\'s closed wire guards at every week state', () => {
    for (const board of [FIXTURES.boardOpen, FIXTURES.boardInPlay, FIXTURES.boardSettled]) expect(isPredictionBoardWire(board)).toBe(true);
    for (const thread of [FIXTURES.recordsOpen, FIXTURES.recordsInPlay, FIXTURES.recordsSettled, FIXTURES.e1rmInPlay, FIXTURES.e1rmSettled]) {
      expect(isPredictionThreadWire(thread)).toBe(true);
    }
    for (const ranking of [FIXTURES.rankingOpen, FIXTURES.rankingSettled]) expect(isPredictionRankingWire(ranking)).toBe(true);
    for (const history of [FIXTURES.historyOpen, FIXTURES.historySettled]) expect(isPredictionHistoryWire(history)).toBe(true);
    expect(JSON.stringify(FIXTURES)).not.toMatch(/walk_away/);
  });

  it('cover the week states the screens are proved on', () => {
    expect([FIXTURES.boardOpen.next_week!.state, FIXTURES.boardInPlay.this_week!.state, FIXTURES.recordsSettled.week.state]).toEqual(['open', 'closed', 'settled']);
    expect(FIXTURES.boardInPlay.this_week!.week_start).toBe(FIXTURES.boardOpen.next_week!.week_start);
    expect(FIXTURES.historySettled.weeks.map(w => w.week_start)).toEqual([FIXTURES.boardOpen.next_week!.week_start]);
  });
});

describe('the open week', () => {
  beforeEach(() => atState('open'));
  const nextWeek = FIXTURES.boardOpen.next_week!;

  it('overview: Next week lists each market\'s bets and every open offer at its remainder, markets with a bet first, a card each', async () => {
    await overview();
    const sections = within(screen.getByTestId('prediction-next-week')).getAllByTestId(/^prediction-market-mk-[a-z0-9-]+$/)
      .map(node => node.props.testID.replace('prediction-market-', '')).filter((id: string) => !/-(kind|caption|amount)$/.test(id));
    const withBets = nextWeek.markets.filter(m => m.bets.length > 0).map(m => m.market.market_id);
    expect(sections).toEqual([...withBets, ...nextWeek.markets.filter(m => m.bets.length === 0).map(m => m.market.market_id)]);
    expect(sections.at(-1)).toBe('mk-records-5');
    for (const id of sections) {
      const kind = nextWeek.markets.find(m => m.market.market_id === id)!.bets.length > 0 ? 'Bet' : 'Offer';
      expect(screen.getByTestId(`prediction-market-${id}-kind`)).toHaveTextContent(kind);
    }
    expect(screen.getByTestId('prediction-next-week-caption')).toHaveTextContent('Closes in 2d 4h');
    for (const market of nextWeek.markets) market.bets.forEach(expectOpenBet);
    const offers = nextWeek.markets.flatMap(m => m.offers);
    expect(offers).toHaveLength(6);
    expect(screen.getAllByTestId(/^prediction-offer-id-\d+$/)).toHaveLength(offers.length);
    for (const offer of offers) {
      const line = within(screen.getByTestId(`prediction-offer-${offer.offer_id}`));
      expect(line.getByText(`${offer.price}%`)).toBeTruthy();
      const seat = within(screen.getByTestId(`prediction-offer-${offer.offer_id}-${offer.side}`));
      expect(seat.getByText(shown(offer.bettor))).toBeTruthy();
      expect(seat.getByText(points(offer.remaining))).toBeTruthy();
      expect(line.getByText('Open')).toBeTruthy();
      expect(line.queryByText('Own')).toBeNull();
    }
    expect(within(screen.getByTestId('prediction-this-week')).getByTestId('prediction-this-week-empty')).toHaveTextContent('No matched bets');
  });

  it('overview: an offer wins what a full take of its remainder would match under the fill rule', async () => {
    await overview();
    const win = (offer: PredictionOfferWire) => within(screen.getByTestId(`prediction-offer-${offer.offer_id}`));
    const find = (side: 'yes' | 'no', price: number) => nextWeek.markets.flatMap(m => m.offers).find(o => o.side === side && o.price === price)!;
    // The 2.50 no at 40 wins 1.66 (floor), the 4.91 yes at 45 wins 6.00 (half up), the 1.00 no at 45 wins 0.81.
    expect(win(find('no', 40)).getByText('2.50')).toBeTruthy();
    expect(win(find('no', 40)).getByText('1.66')).toBeTruthy();
    expect(win(find('yes', 45)).getByText('6.00')).toBeTruthy();
    expect(win(find('no', 45)).getByText('0.81')).toBeTruthy();
    expect(win(find('yes', 30)).getByText('7.00')).toBeTruthy();
    // A market with a bet leads with what is in play; what is still open is its caption.
    expect(screen.getByTestId('prediction-market-mk-lead-caption')).toHaveTextContent('6.00 open');
    expectOneWording();
  });

  it('market page: header, Bets, Offers with the withdrawn one\'s released stake, and a full take as one entry', async () => {
    await marketPage('mk-records');
    expect(screen.getByTestId('prediction-thread-statement')).toHaveTextContent('Group sets 1+ records');
    expect(screen.queryByTestId('prediction-thread-figure')).toBeNull();
    expect(screen.getByTestId('prediction-thread-week-state')).toHaveTextContent('Open');
    expect(screen.getByTestId('prediction-thread-caption')).toHaveTextContent('Closes in 2d 4h');
    FIXTURES.recordsOpen.matches.forEach(expectOpenBet);
    expect(screen.getByTestId('prediction-thread-bets-caption')).toHaveTextContent('2.00 in play');
    const offers = within(screen.getByTestId('prediction-thread-offers'));
    expect(offers.getByText('4.00 open of 5.00')).toBeTruthy();
    expect(offers.getByText('5.00 released')).toBeTruthy();
    expect(offers.getByText('Withdrawn')).toBeTruthy();
    const thread = within(screen.getByTestId('prediction-thread'));
    expect(thread.getByText('Claude · Alex offered Yes 50% · 5.00')).toBeTruthy();
    expect(thread.getByText('Claude · Alex offered No 60% · 5.00')).toBeTruthy();
    expect(thread.getByText('Withdrawn: 5.00 of Claude · Alex\'s No 60%')).toBeTruthy();
    expect(thread.getByText('Claude · Blair took No 50% · 1.00')).toBeTruthy();
    expect(thread.queryByText(/^Claude · Blair offered/)).toBeNull();
    expectOneWording();
  });

  it('Past weeks: none yet', async () => {
    await pastWeeks();
    expect(screen.getByTestId('prediction-history-empty')).toHaveTextContent('No past weeks yet');
  });
});

describe('the week in play', () => {
  beforeEach(() => atState('inPlay'));
  const thisWeek = FIXTURES.boardInPlay.this_week!;

  it('overview: This week shows every matched market with its bets and figure so far; none for cow_top or a retired revision', async () => {
    await overview();
    const card = within(screen.getByTestId('prediction-this-week'));
    for (const { market } of thisWeek.markets) expect(card.getByTestId(`prediction-market-${market.market_id}`)).toBeTruthy();
    expect(card.queryByText('Bet')).toBeNull();
    for (const market of thisWeek.markets) market.bets.forEach(expectOpenBet);
    expect(card.getByText('Alex beats 105% of their bench best')).toBeTruthy();
    expect(card.getByText('Best so far 128.2 · Target 122.4')).toBeTruthy();
    expect(card.getByText('Blair logs 5+ sets')).toBeTruthy();
    expect(card.getByText('5 sets so far')).toBeTruthy();
    expect(card.getByText('4 records so far')).toBeTruthy();
    expect(card.getByText('1 lead change so far')).toBeTruthy();
    for (const id of ['mk-cow', 'mk-squat', 'mk-void']) {
      expect(screen.getByTestId(`prediction-market-${id}`).props.accessibilityLabel).not.toMatch(/so far/);
    }
    expect(within(screen.getByTestId('prediction-next-week')).getByTestId('prediction-next-week-empty')).toHaveTextContent('No offers yet');
    expectOneWording();
  });

  it('market page: In play with the figure so far; the expired remainder and the withdrawn offer with what each released', async () => {
    await marketPage('mk-records');
    expect(screen.getByTestId('prediction-thread-figure')).toHaveTextContent('4 records so far');
    expect(screen.getByTestId('prediction-thread-week-state')).toHaveTextContent('In play');
    expect(screen.getByTestId('prediction-thread-caption')).toHaveTextContent(WEEK_LABEL);
    const offers = within(screen.getByTestId('prediction-thread-offers'));
    expect(offers.getByText('Expired')).toBeTruthy();
    expect(offers.getByText('4.00 released')).toBeTruthy();
    expect(offers.getByText('5.00 released')).toBeTruthy();
    expect(offers.queryByText(/ open/)).toBeNull();
    expect(within(screen.getByTestId('prediction-thread')).getByText('Expired: 4.00 of Claude · Alex\'s Yes 50%')).toBeTruthy();
    expectOneWording();
  });

  it('market page: an e1RM line\'s best so far beside its target, and the AI that took in full as one entry', async () => {
    await marketPage('mk-e1rm');
    expect(screen.getByTestId('prediction-thread-statement')).toHaveTextContent('Alex beats 105% of their bench best');
    expect(screen.getByTestId('prediction-thread-figure')).toHaveTextContent('Best so far 128.2 · Target 122.4');
    const thread = within(screen.getByTestId('prediction-thread'));
    // Only Alex's two AIs are in this thread, so neither name needs the member.
    expect(thread.getByText('Claude offered Yes 60% · 6.00')).toBeTruthy();
    expect(thread.getByText(/Alex is on a streak/)).toBeTruthy();
    expect(thread.getByText('Codex took No 40% · 4.00')).toBeTruthy();
    expect(thread.queryByText(/^Codex offered/)).toBeNull();
    FIXTURES.e1rmInPlay.matches.forEach(expectOpenBet);
    expectOneWording();
  });
});

describe('the settled week', () => {
  beforeEach(() => atState('settled'));
  const week = FIXTURES.historySettled.weeks[0];

  it('overview: the ranking carries the week; the board has moved on', async () => {
    await overview();
    const ranking = within(screen.getByTestId('prediction-ranking'));
    expect(ranking.getAllByText('+9.00').length).toBeGreaterThanOrEqual(1);
    expect(ranking.getAllByText('−15.00').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByTestId('prediction-this-week-empty')).toBeTruthy();
    expect(screen.getByTestId('prediction-next-week-empty')).toBeTruthy();
    expectOneWording();
  });

  it('market page: the result, Risked and Result signed with the losing side faint, and the result entry', async () => {
    await marketPage('mk-records');
    expect(screen.getByTestId('prediction-thread-figure')).toHaveTextContent('Yes won · 4 records');
    expect(screen.getByTestId('prediction-thread-week-state')).toHaveTextContent('Settled');
    expect(screen.getByTestId('prediction-thread-bets-caption')).toHaveTextContent('2.00 · 1.00 moved');
    const [bet] = FIXTURES.recordsSettled.matches;
    const yes = within(screen.getByTestId(`prediction-bet-${bet.match_id}-yes`));
    const no = within(screen.getByTestId(`prediction-bet-${bet.match_id}-no`));
    expect(yes.getByText('+1.00')).toBeTruthy();
    expect(no.getByText('−1.00')).toBeTruthy();
    expect(colour(no.getByText(shown(bet.no_bettor)))).not.toBe(colour(yes.getByText(shown(bet.yes_bettor))));
    expect(within(screen.getByTestId('prediction-thread')).getByText('Result: Yes won · 4 records')).toBeTruthy();
    expectOneWording();
  });

  it('market page: an e1RM line\'s result with the figure that settled it and its target, with no figure so far', async () => {
    await marketPage('mk-e1rm');
    expect(screen.getByTestId('prediction-thread-figure')).toHaveTextContent('Yes won · Best 128.2 · Target 122.4');
    expect(screen.queryByText(/so far/)).toBeNull();
    expectOneWording();
  });

  it('Past weeks: each market\'s outcome and settling figure, signed results with the losing side faint, and each AI\'s week', async () => {
    await pastWeeks();
    const card = within(screen.getByTestId(`prediction-week-${week.week_start}`));
    expect(screen.getByTestId(`prediction-week-${week.week_start}-heading`)).toHaveTextContent(WEEK_LABEL);
    // The statement and its result; the staked and moved points follow, spoken last.
    const settledText = (id: string) => (screen.getByTestId(`prediction-market-${id}`).props.accessibilityLabel as string).replace(/, [\d.]+( · [\d.]+ moved)?$/, '');
    expect(settledText('mk-e1rm')).toBe('Alex beats 105% of their bench best, Yes won · Best 128.2 · Target 122.4');
    expect(settledText('mk-records')).toBe('Group sets 1+ records, Yes won · 4 records');
    expect(settledText('mk-sets')).toBe('Blair logs 5+ sets, Yes won · 5 sets');
    expect(settledText('mk-lead')).toBe('The bench 1RM lead changes hands, Yes won · 1 lead change');
    expect(settledText('mk-cow')).toBe('Blair tops the CoW 1RM, Yes won · Place 1');
    expect(settledText('mk-squat')).toBe('Alex beats 80% of their squat best, Void');
    expect(settledText('mk-void')).toBe('Owner beats 100% of their bench best, Void');
    expect(card.queryByText('Risked')).toBeNull();
    for (const { market, bets } of week.markets) {
      for (const bet of bets) {
        for (const side of ['yes', 'no'] as const) {
          const node = screen.getByTestId(`prediction-bet-${bet.match_id}-${side}`);
          const stake = side === 'yes' ? bet.yes_stake : bet.no_stake;
          const other = side === 'yes' ? bet.no_stake : bet.yes_stake;
          const result = bet.winner === null ? '0.00' : bet.winner === side ? `+${points(other)}` : `−${points(stake)}`;
          expect(within(node).getByText(result)).toBeTruthy();
          const name = (s: 'yes' | 'no') => shown(s === 'yes' ? bet.yes_bettor : bet.no_bettor);
          const line = within(node).getByText(name(side));
          if (bet.winner !== null && name('yes') !== name('no')) {
            expect(colour(line) === colour(within(screen.getByTestId(`prediction-bet-${bet.match_id}-${bet.winner}`)).getByText(name(bet.winner)))).toBe(bet.winner === side);
          }
        }
      }
      expect(market.outcome).not.toBeNull();
    }
    expect(within(screen.getByTestId(`prediction-history-result-${week.week_start}-bet-alex-claude`)).getByText('3 won · 2 lost')).toBeTruthy();
    expect(within(screen.getByTestId(`prediction-history-result-${week.week_start}-bet-alex-claude`)).getByText('+9.00')).toBeTruthy();
    expect(within(screen.getByTestId(`prediction-history-result-${week.week_start}-bet-alex-codex`)).getByText('2 won · 1 lost')).toBeTruthy();
    expect(within(screen.getByTestId(`prediction-history-result-${week.week_start}-bet-blair-claude`)).getByText('2 won · 4 lost')).toBeTruthy();
    expect(within(screen.getByTestId(`prediction-history-result-${week.week_start}-bet-blair-claude`)).getByText('−15.00')).toBeTruthy();
    expect(card.queryByText('Won')).toBeNull();
    expect(card.queryByText('Lost')).toBeNull();
    expectOneWording();
  });
});
