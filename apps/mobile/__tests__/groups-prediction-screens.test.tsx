/* eslint-disable import/first */

/**
 * The members' Predictions screens (group predictions contract, "Member screens"): the pager page, the AI
 * sheet, the market thread and past weeks. The readers are mocked; the group cache, hooks and screens are real.
 */

import * as mockReact from 'react';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { createInMemoryDatabase, type InMemoryDatabaseFixture } from './helpers/in-memory-db';
import { renderWithTheme } from './helpers/theme';
import { bettorFixture, boardFixture, e1rmMarketFixture, historyFixture, marketFixture, matchFixture, offerFixture, rankingFixture, threadFixture } from './helpers/prediction-fixtures';

let mockFixture: InMemoryDatabaseFixture;
let mockParams: Record<string, string> = { groupId: 'g1', marketId: 'mk-1' };
let mockOnline = true;
const mockListeners = new Set<(v: { isConnected: boolean; isInternetReachable: boolean }) => void>();
const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn() };
let mockUser: { id: string } | null = { id: 'u-alex' };
jest.mock('@/src/data/bootstrap', () => ({ bootstrapLocalDataLayer: () => Promise.resolve(mockFixture.database) }));
jest.mock('@/src/auth', () => ({ useAuth: () => ({ isConfigured: true, user: mockUser }) }));
jest.mock('@react-native-community/netinfo', () => ({ __esModule: true, default: { addEventListener: (listener: (v: { isConnected: boolean; isInternetReachable: boolean }) => void) => {
  mockListeners.add(listener); listener({ isConnected: mockOnline, isInternetReachable: mockOnline }); return () => mockListeners.delete(listener);
} } }));
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, useLocalSearchParams: () => mockParams, Stack: { Screen: () => null },
  useFocusEffect: (callback: () => void | (() => void)) => mockReact.useEffect(callback, [callback]) }));
jest.mock('@/src/groups/api', () => ({ ...jest.requireActual('@/src/groups/api'), getPredictionBoard: jest.fn(), getPredictionRanking: jest.fn(),
  getPredictionThread: jest.fn(), listPredictionHistory: jest.fn() }));

import * as groupApi from '@/src/groups/api';
import { GroupApiError } from '@/src/groups';
import { forgetGroupCacheMemory, groupCacheKeys, writeGroupCache } from '@/src/groups/cache';
import { GroupPredictionsPage } from '@/components/groups/group-predictions-page';
import PredictionHistoryRoute from '@/app/group/[groupId]/predictions/history';
import PredictionMarketRoute from '@/app/group/[groupId]/predictions/[marketId]';
import { predictionThreadTime } from '@/src/groups/prediction-presentation';

const api = groupApi as jest.Mocked<typeof groupApi>;
const GROUP_ID = 'g1';
const notFound = () => new GroupApiError('NOT_FOUND', 'group not found');
const GENDERED = /\b(he|she|his|her|hers|him|himself|herself)\b/i;
const settle = () => act(async () => undefined);

// The fixtures' next week starts at 1_795_996_800_000; two days and four hours earlier it reads `Closes in 2d 4h`.
const NEXT_STARTS = 1_795_996_800_000;
let dateNow: jest.SpyInstance;

beforeEach(() => {
  mockFixture = createInMemoryDatabase(); forgetGroupCacheMemory(); jest.clearAllMocks(); mockListeners.clear(); mockOnline = true;
  mockUser = { id: 'u-alex' }; mockParams = { groupId: GROUP_ID, marketId: 'mk-1' };
  dateNow = jest.spyOn(Date, 'now').mockReturnValue(NEXT_STARTS - (2 * 86_400_000 + 4 * 3_600_000));
  api.getPredictionBoard.mockResolvedValue(boardFixture());
  api.getPredictionRanking.mockResolvedValue(rankingFixture());
  api.getPredictionThread.mockResolvedValue(threadFixture());
  api.listPredictionHistory.mockResolvedValue(historyFixture());
});
afterEach(() => { dateNow.mockRestore(); mockFixture.close(); });

const online = (value: boolean) => act(() => { mockOnline = value; mockListeners.forEach(listener => listener({ isConnected: value, isInternetReachable: value })); });
const page = () => renderWithTheme(<GroupPredictionsPage groupId={GROUP_ID} userId="u-alex" embedded />);

describe('the Predictions page', () => {
  it('draws the ranking, this week, next week and Past weeks', async () => {
    page();
    expect(await screen.findByTestId('prediction-ranking')).toBeTruthy();
    const ranking = within(screen.getByTestId('prediction-ranking'));
    // Ranking, This week and Next week are the page's section headers, not card titles.
    expect(ranking.queryByText('Ranking')).toBeNull();
    expect(screen.getAllByRole('header').map(node => node.props.children)).toEqual(['Ranking', 'This week', 'Next week']);
    expect(ranking.getByText('Claude · Alex')).toBeTruthy();
    // Blair's Codex is the only Codex, so it goes by its agent name alone; two Claudes add their members.
    expect(ranking.getByText('Codex')).toBeTruthy();
    expect(ranking.getAllByText('+6.00')).toHaveLength(2);
    expect(ranking.getByText('+1.66')).toBeTruthy();
    expect(ranking.getByText('+3.00')).toBeTruthy();
    const thisWeek = within(screen.getByTestId('prediction-this-week'));
    expect(thisWeek.getByText('Group sets 3+ records')).toBeTruthy();
    expect(thisWeek.getByText('60%')).toBeTruthy();
    expect(thisWeek.getByText('10.00 in play')).toBeTruthy();
    // Everything under This week is a bet, so it carries no kind pill.
    expect(thisWeek.queryByText('Bet')).toBeNull();
    const nextWeek = within(screen.getByTestId('prediction-next-week'));
    expect(nextWeek.getByText('Alex beats 102.5% of their squat best')).toBeTruthy();
    expect(within(screen.getByTestId('prediction-market-mk-e1rm')).getByText('Offer')).toBeTruthy();
    expect(within(screen.getByTestId('prediction-market-mk-1')).getByText('Bet')).toBeTruthy();
    expect(screen.getByTestId('prediction-next-week-caption')).toHaveTextContent('Closes in 2d 4h');
    expect(screen.getByText('Past weeks')).toBeTruthy();
    expect(screen.queryByTestId('prediction-this-week-empty')).toBeNull();
  });

  it('names AIs by one rule across the page: a name the ranking shares adds the member on the cards too', async () => {
    // Alone, the board's bettors (Alex's and Blair's Claude) clash among themselves; give Blair's a distinct name on the
    // board and a clash only through the ranking (Cleo's Gemini) to prove the page counts both payloads together.
    const gemini = (n: 'alex' | 'cleo') => ({ ...bettorFixture(n, 'Gemini'), display_name: `${n[0].toUpperCase() + n.slice(1)} · Gemini` });
    const board = boardFixture();
    api.getPredictionBoard.mockResolvedValue({ ...board, this_week: { ...board.this_week!, markets: [{ ...board.this_week!.markets[0],
      bets: [matchFixture({ market_id: 'mk-now', yes_bettor: gemini('alex'), no_bettor: bettorFixture('blair', 'Codex') })] }] } });
    const ranking = rankingFixture();
    api.getPredictionRanking.mockResolvedValue({ ...ranking, rows: [...ranking.rows, { ...ranking.rows[0], bettor: gemini('cleo'), head_to_head: [] }] });
    page();
    const card = within(await screen.findByTestId('prediction-market-mk-now'));
    expect(card.getByText('Gemini · Alex')).toBeTruthy();
    expect(card.getByText('Codex')).toBeTruthy();
    expect(within(screen.getByTestId('prediction-ranking')).getByText('Gemini · Cleo')).toBeTruthy();
    // VoiceOver hears the lines through the card, each AI in full.
    expect(screen.getByTestId('prediction-market-mk-now').props.accessibilityLabel).toContain("Yes 60%, Alex's Gemini, stakes 6.00; No 40%, Blair's Codex, stakes 4.00");
  });

  it('shows each section\'s empty state', async () => {
    api.getPredictionBoard.mockResolvedValue(boardFixture({ time_zone: null, this_week: null, next_week: null }));
    api.getPredictionRanking.mockResolvedValue(rankingFixture({ week_start: null, rows: [] }));
    page();
    expect(await screen.findByTestId('prediction-ranking-empty')).toHaveTextContent('No results yet');
    expect(screen.getByTestId('prediction-this-week-empty')).toHaveTextContent('No matched bets');
    expect(screen.getByTestId('prediction-next-week-empty')).toHaveTextContent('No offers yet');
    expect(screen.queryByTestId('prediction-next-week-caption')).toBeNull();
    expect(screen.getByTestId('predictions-history-link')).toBeTruthy();
  });

  it('shows a closed board as Closed instead of a countdown', async () => {
    const board = boardFixture();
    api.getPredictionBoard.mockResolvedValue({ ...board, next_week: { ...board.next_week!, state: 'closed' } });
    page();
    expect(await screen.findByTestId('prediction-next-week-caption')).toHaveTextContent('Closed');
  });

  it('lets a long market statement wrap on the board rows', async () => {
    page();
    await screen.findByTestId('prediction-ranking');
    const statements = [...screen.getAllByText('Group sets 3+ records'), screen.getByText('Alex beats 102.5% of their squat best')];
    expect(statements).toHaveLength(3);
    for (const statement of statements) expect(statement.props.numberOfLines).toBeUndefined();
  });

  it('opens the market thread from anywhere on its card, and past weeks', async () => {
    page();
    await screen.findByTestId('prediction-market-mk-now');
    // A press on a bet line inside the card opens the card's market.
    fireEvent.press(within(screen.getByTestId('prediction-next-week')).getByTestId('prediction-bet-ma-1'));
    expect(mockRouter.push).toHaveBeenLastCalledWith('/group/g1/predictions/mk-1');
    fireEvent.press(screen.getByTestId('prediction-market-mk-now'));
    expect(mockRouter.push).toHaveBeenLastCalledWith('/group/g1/predictions/mk-now');
    fireEvent.press(screen.getByTestId('prediction-market-mk-e1rm'));
    expect(mockRouter.push).toHaveBeenLastCalledWith('/group/g1/predictions/mk-e1rm');
    fireEvent.press(screen.getByTestId('predictions-history-link'));
    expect(mockRouter.push).toHaveBeenLastCalledWith('/group/g1/predictions/history');
  });

  it('opens an AI sheet with its figures, head-to-head and recent results', async () => {
    page();
    fireEvent.press(await screen.findByTestId('prediction-ranking-row-bet-blair-Codex'));
    const sheet = within(await screen.findByTestId('prediction-ai-sheet'));
    expect(sheet.getAllByText('Codex').length).toBeGreaterThan(0);
    expect(within(screen.getByTestId('prediction-ai-week')).getByText('+1.66')).toBeTruthy();
    expect(within(screen.getByTestId('prediction-ai-all-time')).getByText('+3.00')).toBeTruthy();
    expect(within(screen.getByTestId('prediction-ai-bets')).getByText('2')).toBeTruthy();
    expect(sheet.getByText('Head to head')).toBeTruthy();
    expect(sheet.getByText('Claude · Cleo')).toBeTruthy();
    expect(sheet.getByText('2 won · 0 lost · 0 void')).toBeTruthy();
    expect(sheet.getByText('Recent results')).toBeTruthy();
    expect(screen.getByTestId('prediction-ai-recent-2026-11-23')).toBeTruthy();
  });

  it('says so when an AI has no head-to-head or settled week', async () => {
    const ranking = rankingFixture();
    api.getPredictionRanking.mockResolvedValue({ ...ranking, rows: [{ ...ranking.rows[0], head_to_head: [], recent: [] }] });
    page();
    fireEvent.press(await screen.findByTestId('prediction-ranking-row-bet-alex-Claude'));
    expect(await screen.findByTestId('prediction-ai-h2h-empty')).toBeTruthy();
    expect(screen.getByTestId('prediction-ai-recent-empty')).toBeTruthy();
  });

  it('draws a loss with its sign', async () => {
    const ranking = rankingFixture();
    api.getPredictionRanking.mockResolvedValue({ ...ranking, rows: [{ ...ranking.rows[1], week_profit: -3.5, all_time_profit: -3.5 }] });
    page();
    expect((await screen.findAllByText('−3.50')).length).toBe(2);
  });

  it('says predictions are unavailable, and tells the pager, when the server refuses the reads', async () => {
    api.getPredictionBoard.mockRejectedValue(notFound());
    const onUnavailable = jest.fn();
    renderWithTheme(<GroupPredictionsPage groupId={GROUP_ID} userId="u-alex" onUnavailable={onUnavailable} />);
    expect(await screen.findByTestId('predictions-unavailable')).toBeTruthy();
    expect(onUnavailable).toHaveBeenCalled();
    expect(screen.queryByTestId('prediction-ranking')).toBeNull();
  });

  it('offers Retry when nothing is cached and a read failed', async () => {
    api.getPredictionBoard.mockRejectedValue(new GroupApiError('INTERNAL', 'boom'));
    page();
    fireEvent.press(await screen.findByTestId('predictions-error-state-retry'));
    await settle();
    expect(api.getPredictionBoard.mock.calls.length).toBeGreaterThan(1);
  });

  it('renders the cached page offline with its banner and reads nothing on refresh', async () => {
    writeGroupCache(mockFixture.database, { cacheKey: groupCacheKeys.predictionBoard(GROUP_ID), userId: 'u-alex', payload: boardFixture(), fetchedAtMs: Date.now() });
    writeGroupCache(mockFixture.database, { cacheKey: groupCacheKeys.predictionRanking(GROUP_ID), userId: 'u-alex', payload: rankingFixture(), fetchedAtMs: Date.now() });
    mockOnline = false;
    page();
    expect(await screen.findByTestId('prediction-ranking')).toBeTruthy();
    expect(await screen.findByText(/Offline/)).toBeTruthy();
    const count = api.getPredictionBoard.mock.calls.length;
    fireEvent(screen.getByTestId('predictions-screen'), 'refresh');
    await settle();
    expect(api.getPredictionBoard).toHaveBeenCalledTimes(count);
  });

  it('refreshes both reads on pull', async () => {
    page();
    await screen.findByTestId('prediction-ranking');
    const board = api.getPredictionBoard.mock.calls.length;
    const ranking = api.getPredictionRanking.mock.calls.length;
    await act(async () => { screen.getByTestId('predictions-screen').props.refreshControl.props.onRefresh(); });
    await waitFor(() => expect(api.getPredictionBoard.mock.calls.length).toBeGreaterThan(board));
    expect(api.getPredictionRanking.mock.calls.length).toBeGreaterThan(ranking);
    await online(true);
  });
});

// An e1RM line with: Alex's open offer (part of it matched), Blair's counter (part matched, rest open), a withdrawn
// offer, and a take (Blair took Cleo's resting offer in full as it was posted).
const threadWith = () => threadFixture({
  market: e1rmMarketFixture({ market_id: 'mk-1', baseline: { value: 100, unit: 'kg' }, parameters: { group_exercise_id: 'ge1', line: 105, member_user_id: 'u-alex' } }),
  offers: [
    offerFixture({ offer_id: 'o1', market_id: 'mk-1', bettor: bettorFixture('alex'), side: 'yes', price: 62, stake: 20, remaining: 15, matched: 5, note: 'Form looks strong', created_at_ms: 1_000 }),
    offerFixture({ offer_id: 'o2', market_id: 'mk-1', bettor: bettorFixture('blair', 'Codex'), side: 'no', price: 70, stake: 12.4, remaining: 10.26, matched: 2.14, answers_offer_id: 'o1', note: null, created_at_ms: 2_000 }),
    offerFixture({ offer_id: 'o3', market_id: 'mk-1', bettor: bettorFixture('cleo'), side: 'yes', price: 55, stake: 6, remaining: 0, matched: 0, released: 6, state: 'withdrawn', live: false, note: null, created_at_ms: 3_000, released_at_ms: 4_000 }),
    offerFixture({ offer_id: 'o5', market_id: 'mk-1', bettor: bettorFixture('cleo', 'Codex'), side: 'yes', price: 40, stake: 4, remaining: 0, matched: 4, state: 'filled', live: false, note: null, created_at_ms: 500 }),
    offerFixture({ offer_id: 'o6', market_id: 'mk-1', bettor: bettorFixture('blair'), side: 'no', price: 40, stake: 6, remaining: 0, matched: 6, state: 'filled', live: false, note: 'Fair price', created_at_ms: 3_500 }),
  ],
  matches: [
    matchFixture({ match_id: 'ma-1', market_id: 'mk-1', price: 70, via: 'counter', yes_offer_id: 'o1', no_offer_id: 'o2', yes_bettor: bettorFixture('alex'), no_bettor: bettorFixture('blair', 'Codex'), yes_stake: 5, no_stake: 2.14, created_at_ms: 2_000 }),
    matchFixture({ match_id: 'ma-2', market_id: 'mk-1', price: 40, via: 'cross', yes_offer_id: 'o5', no_offer_id: 'o6', yes_bettor: bettorFixture('cleo', 'Codex'), no_bettor: bettorFixture('blair'), yes_stake: 4, no_stake: 6, created_at_ms: 3_500 }),
  ],
});

describe('the Predictions overview cards', () => {
  const nextWeekMarket = (id: string, n: number, over: Record<string, unknown> = {}) => ({
    market: marketFixture({ market_id: id, template: 'sets_line', parameters: { line: 5 * n, member_user_id: 'u-casey' }, member: { user_id: 'u-casey', username: 'Casey' } }),
    open_offers: 0, best_yes: null, best_no: null, open_stake: 0, matched_bets: 0, last_price: null, offers: [], bets: [], ...over,
  });
  const manyOffers = Array.from({ length: 8 }, (_, k) => offerFixture({ offer_id: `of-m${k}`, market_id: 'mk-many', bettor: bettorFixture(k % 2 ? 'blair' : 'cleo', 'Codex'),
    side: k % 2 ? 'no' : 'yes', price: 40, stake: 2.5, remaining: 2.5, matched: 0, note: null, created_at_ms: 100 + k }));

  it('lists every open offer at its open remainder with no cap, and puts markets with a bet first', async () => {
    const bet = matchFixture({ match_id: 'ma-late', market_id: 'mk-bet', price: 40, yes_bettor: bettorFixture('blair', 'ChatGPT'), no_bettor: bettorFixture('alex'), yes_stake: 5, no_stake: 7.5 });
    const board = boardFixture();
    api.getPredictionBoard.mockResolvedValue({ ...board, next_week: { ...board.next_week!, markets: [
      nextWeekMarket('mk-many', 9, { open_offers: 8, open_stake: 20, offers: manyOffers }),
      nextWeekMarket('mk-bet', 8, { open_offers: 1, open_stake: 2.5, matched_bets: 1, last_price: 40, best_no: 40, bets: [bet], offers: [offerFixture({ offer_id: 'of-no', market_id: 'mk-bet', side: 'no', price: 40, stake: 10, remaining: 2.5, matched: 7.5 })] }),
    ] } });
    page();
    await screen.findByTestId('prediction-next-week');
    const cards = within(screen.getByTestId('prediction-next-week')).getAllByTestId(/^prediction-market-mk-[a-z]+$/);
    expect(cards.map(node => node.props.testID)).toEqual(['prediction-market-mk-bet', 'prediction-market-mk-many']);
    expect(screen.getAllByTestId(/^prediction-offer-of-m\d$/)).toHaveLength(8);
    expect(screen.getByTestId('prediction-market-mk-many-amount')).toHaveTextContent('20.00 open');
    expect(within(screen.getByTestId('prediction-market-mk-many')).getByText('Offer')).toBeTruthy();
    // A market with a bet is a Bet, its amount what is in play and its caption what is still open.
    expect(within(screen.getByTestId('prediction-market-mk-bet')).getByText('Bet')).toBeTruthy();
    expect(screen.getByTestId('prediction-market-mk-bet-amount')).toHaveTextContent('12.50 in play');
    expect(screen.getByTestId('prediction-market-mk-bet-caption')).toHaveTextContent('2.50 open');
    // The no offer's open remainder of 2.50 at 40 would match 1.66 from a yes taker.
    expect(screen.getByTestId('prediction-offer-of-no')).toHaveTextContent('40%Open1.66Claude · Alex2.50');
    expect(screen.getByTestId('prediction-bet-ma-late')).toHaveTextContent('40%ChatGPT5.00Claude · Alex7.50');
    expect(screen.queryByText('Own')).toBeNull();
  });

  it('shows This week markets with their figure so far, target and bets', async () => {
    const board = boardFixture();
    api.getPredictionBoard.mockResolvedValue({ ...board, this_week: { ...board.this_week!, markets: [
      { market: marketFixture({ market_id: 'mk-sets', week_start: '2026-11-23', template: 'sets_line', parameters: { line: 45, member_user_id: 'u-casey' }, member: { user_id: 'u-casey', username: 'Casey' } }),
        bets: [matchFixture({ match_id: 'ma-s', market_id: 'mk-sets', price: 40, yes_bettor: bettorFixture('blair', 'ChatGPT'), no_bettor: bettorFixture('alex'), yes_stake: 5, no_stake: 7.5 })],
        figure_so_far: { value: 32, unit: 'sets' } },
      { market: e1rmMarketFixture({ market_id: 'mk-lift', week_start: '2026-11-23', baseline: { value: 140, unit: 'kg' }, parameters: { group_exercise_id: 'ge1', line: 120, member_user_id: 'u-blair' },
        member: { user_id: 'u-blair', username: 'Blair' }, exercise_name: 'Deadlift' }),
        bets: [matchFixture({ match_id: 'ma-l', market_id: 'mk-lift' })], figure_so_far: { value: 150, unit: 'kg' } },
    ] } });
    page();
    const thisWeek = within(await screen.findByTestId('prediction-this-week'));
    expect(thisWeek.getByText('32 sets so far')).toBeTruthy();
    expect(thisWeek.getByText('Best so far 150.0 · Target 168.0')).toBeTruthy();
    expect(screen.getByTestId('prediction-market-mk-sets-amount')).toHaveTextContent('12.50 in play');
    expect(within(thisWeek.getByTestId('prediction-bet-ma-s-yes')).getByText('5.00')).toBeTruthy();
    expect(within(thisWeek.getByTestId('prediction-bet-ma-s-no')).getByText('7.50')).toBeTruthy();
    expect(thisWeek.getByText('Casey logs 45+ sets')).toBeTruthy();
    fireEvent.press(thisWeek.getByTestId('prediction-market-mk-sets'));
    expect(mockRouter.push).toHaveBeenLastCalledWith('/group/g1/predictions/mk-sets');
  });

  it('names the Yes and No columns once per card, never decimal odds, `no p%` or a gendered pronoun', async () => {
    page();
    await screen.findByTestId('prediction-next-week');
    for (const id of ['prediction-market-mk-now', 'prediction-market-mk-1', 'prediction-market-mk-e1rm']) {
      expect(within(screen.getByTestId(id)).getAllByTestId('prediction-sides-header', { includeHiddenElements: true })).toHaveLength(1);
    }
    expect(screen.queryByText('Risks')).toBeNull();
    expect(screen.queryAllByText(/\bno \d+%/)).toHaveLength(0);
    expect(screen.queryAllByText(/\d\.\d+x\b/)).toHaveLength(0);
    expect(screen.queryAllByText(GENDERED)).toHaveLength(0);
  });

  it('leaves the columns out of an empty section', async () => {
    api.getPredictionBoard.mockResolvedValue(boardFixture({ time_zone: null, this_week: null, next_week: null }));
    page();
    await screen.findByTestId('prediction-this-week-empty');
    expect(screen.queryByTestId('prediction-sides-header', { includeHiddenElements: true })).toBeNull();
  });
});

describe('the market thread', () => {
  it('shows the header: the statement, the target, the week state and when it closes', async () => {
    api.getPredictionThread.mockResolvedValue(threadWith());
    renderWithTheme(<PredictionMarketRoute />);
    expect(await screen.findByTestId('prediction-thread-statement')).toHaveTextContent('Alex beats 105% of their squat best');
    expect(screen.getByTestId('prediction-thread-statement').props.children).not.toMatch(GENDERED);
    expect(screen.getByTestId('prediction-thread-figure')).toHaveTextContent('Target 105.0');
    expect(screen.getByTestId('prediction-thread-week-state')).toHaveTextContent('Open');
    expect(screen.getByTestId('prediction-thread-caption')).toHaveTextContent('Closes in 2d 4h');
    // The market has bets, so its pill says Bet beside the statement.
    expect(screen.getByTestId('prediction-thread-kind')).toHaveTextContent('Bet');
  });

  it('draws every bet as one line on the Yes / No grid, with no Own tag', async () => {
    api.getPredictionThread.mockResolvedValue(threadWith());
    renderWithTheme(<PredictionMarketRoute />);
    const bets = within(await screen.findByTestId('prediction-thread-bets'));
    expect(bets.getAllByText('Bets')).toHaveLength(1);
    expect(screen.getByTestId('prediction-thread-bets-caption')).toHaveTextContent('17.14 in play');
    // One line per bet: the yes chance once, then each side's AI and stake (what the other side wins).
    expect(screen.getByTestId('prediction-bet-ma-1')).toHaveTextContent('70%Claude · Alex5.00Codex · Blair2.14');
    expect(screen.getByTestId('prediction-bet-ma-2')).toHaveTextContent('40%Codex · Cleo4.00Claude · Blair6.00');
    expect(bets.queryByText('Own')).toBeNull();
  });

  it('lists the open offers at their remainder, then the withdrawn one with what it released', async () => {
    api.getPredictionThread.mockResolvedValue(threadWith());
    renderWithTheme(<PredictionMarketRoute />);
    const offers = within(await screen.findByTestId('prediction-thread-offers'));
    // The card is titled Offers, so a plain offer carries no pill; a counter is named.
    expect(offers.queryByText('Offer')).toBeNull();
    expect(offers.getByText('15.00 open of 20.00')).toBeTruthy();
    expect(offers.getByText('10.26 open of 12.40')).toBeTruthy();
    expect(offers.getByText('Counter')).toBeTruthy();
    expect(offers.getByText('6.00 released')).toBeTruthy();
    expect(offers.getByText('Withdrawn')).toBeTruthy();
    // A yes remainder of 15.00 at 62 wins 9.19; a no remainder of 10.26 at 30% wins 23.94.
    expect(screen.getByTestId('prediction-offer-o1')).toHaveTextContent('62%Claude · Alex15.00Open9.19');
    expect(screen.getByTestId('prediction-offer-o2')).toHaveTextContent('70%Open23.94Codex · Blair10.26');
    expect(screen.getByTestId('prediction-offer-o3')).toHaveTextContent('55%Claude · Cleo6.00');
    // Largest open remainder first, then the released ones.
    const order = screen.getAllByTestId(/^prediction-offer-o\d$/).map(node => node.props.testID);
    expect(order).toEqual(['prediction-offer-o1', 'prediction-offer-o2', 'prediction-offer-o3']);
  });

  it('reads the thread oldest first, in the side wording, with notes and a full fill on posting as one take', async () => {
    api.getPredictionThread.mockResolvedValue(threadWith());
    renderWithTheme(<PredictionMarketRoute />);
    const thread = within(await screen.findByTestId('prediction-thread'));
    const labels = ['Codex · Cleo offered Yes 40% · 4.00', 'Claude · Alex offered Yes 62% · 20.00', 'Codex · Blair countered with No 30% · 12.40', 'Codex · Blair took No 30% · 2.14',
      'Claude · Cleo offered Yes 55% · 6.00', 'Claude · Blair took No 60% · 6.00', 'Withdrawn: 6.00 of Claude · Cleo\'s Yes 55%'];
    const shown = screen.getAllByTestId(/^prediction-thread-item-/).map(node => node.props.testID);
    expect(shown).toEqual(['offer:o5', 'offer:o1', 'offer:o2', 'match:ma-1', 'offer:o3', 'match:ma-2', 'release:o3'].map(key => `prediction-thread-item-${key}`));
    for (const label of labels) expect(thread.getByText(label)).toBeTruthy();
    expect(thread.getByText(/“Form looks strong”/)).toBeTruthy();
    expect(thread.getByText('Answers Yes 62% from Claude · Alex')).toBeTruthy();
    expect(thread.getByText('Bet: 7.14 in play')).toBeTruthy();
    // Blair's offer that matched in full as it was posted is the take alone, and keeps its note.
    expect(thread.queryByText(/Claude · Blair offered/)).toBeNull();
    expect(thread.getByText(/“Fair price”/)).toBeTruthy();
    expect(thread.getByText(/Bet: 10.00 in play/)).toBeTruthy();
    // No entry is tagged Own; each carries its local time.
    expect(thread.queryByText('Own')).toBeNull();
    expect(screen.getByTestId('prediction-thread-time-offer:o1')).toHaveTextContent(predictionThreadTime(1_000, 'DD-MM-YYYY'));
    const text = [...screen.getAllByTestId(/^prediction-thread-item-/)].map(node => JSON.stringify(node.props.accessibilityLabel)).join('\n');
    expect(text).not.toMatch(GENDERED);
    expect(text).not.toMatch(/\b(no|yes) \d+%|\bodds\b/);
  });

  it('lets long statements and thread lines wrap instead of cutting them to one line', async () => {
    api.getPredictionThread.mockResolvedValue(threadWith());
    renderWithTheme(<PredictionMarketRoute />);
    const row = await screen.findByText('Claude · Alex offered Yes 62% · 20.00');
    expect(row.props.numberOfLines).toBeUndefined();
    expect(screen.getByText(/Form looks strong/).props.numberOfLines).toBeUndefined();
  });

  it('shows a week in play with its figure so far, its dates and no closes-in', async () => {
    api.getPredictionThread.mockResolvedValue(threadFixture({
      market: marketFixture({ market_id: 'mk-1', week_start: '2026-11-30', template: 'sets_line', parameters: { line: 45, member_user_id: 'u-casey' }, member: { user_id: 'u-casey', username: 'Casey' } }),
      week: { week_start: '2026-11-30', starts_at_ms: 1_795_996_800_000, ends_at_ms: 1_796_601_600_000, state: 'closed' }, figure_so_far: { value: 32, unit: 'sets' },
    }));
    renderWithTheme(<PredictionMarketRoute />);
    expect(await screen.findByTestId('prediction-thread-statement')).toHaveTextContent('Casey logs 45+ sets');
    expect(screen.getByTestId('prediction-thread-figure')).toHaveTextContent('32 sets so far');
    expect(screen.getByTestId('prediction-thread-week-state')).toHaveTextContent('In play');
    expect(screen.getByTestId('prediction-thread-caption')).toHaveTextContent('30 Nov – 6 Dec 2026');
    expect(screen.getByTestId('prediction-thread-caption').props.accessibilityLabel).toMatch(/2026/);
  });

  it('shows a settled market with its result, Risked and Result, the winner signed and the loser faint', async () => {
    api.getPredictionThread.mockResolvedValue(threadFixture({
      market: marketFixture({ market_id: 'mk-1', week_start: '2026-11-23', template: 'sets_line', parameters: { line: 45, member_user_id: 'u-casey' }, member: { user_id: 'u-casey', username: 'Casey' },
        outcome: 'no', result_value: 38, result_unit: 'sets' }),
      week: { week_start: '2026-11-23', starts_at_ms: 1_795_392_000_000, ends_at_ms: 1_795_996_800_000, state: 'settled' },
      offers: [
        offerFixture({ offer_id: 'o1', market_id: 'mk-1', bettor: bettorFixture('alex'), side: 'no', price: 40, stake: 10, remaining: 0, matched: 7.5, released: 2.5, state: 'expired', live: false, note: null, created_at_ms: 1_000, released_at_ms: 9_000 }),
        offerFixture({ offer_id: 'o2', market_id: 'mk-1', bettor: bettorFixture('blair', 'ChatGPT'), side: 'yes', price: 40, stake: 5, remaining: 0, matched: 5, state: 'filled', live: false, note: null, created_at_ms: 2_000 }),
      ],
      matches: [matchFixture({ match_id: 'ma-1', market_id: 'mk-1', price: 40, via: 'cross', yes_offer_id: 'o2', no_offer_id: 'o1', yes_bettor: bettorFixture('blair', 'ChatGPT'),
        no_bettor: bettorFixture('alex'), yes_stake: 5, no_stake: 7.5, winner: 'no', created_at_ms: 2_000 })],
    }));
    renderWithTheme(<PredictionMarketRoute />);
    expect(await screen.findByTestId('prediction-thread-figure')).toHaveTextContent('No won · 38 sets');
    expect(screen.getByTestId('prediction-thread-week-state')).toHaveTextContent('Settled');
    expect(screen.getByTestId('prediction-thread-bets-caption')).toHaveTextContent('12.50 · 5.00 moved');
    // Settled, each side shows its signed result in place of its stake.
    expect(screen.getByTestId('prediction-bet-ma-1')).toHaveTextContent('40%ChatGPT−5.00Claude+5.00');
    const offers = within(screen.getByTestId('prediction-thread-offers'));
    expect(offers.getByText('Expired')).toBeTruthy();
    expect(offers.getByText('2.50 released')).toBeTruthy();
    const thread = within(screen.getByTestId('prediction-thread'));
    expect(thread.getByText('Result: No won · 38 sets')).toBeTruthy();
    expect(thread.getByText('Bet: 12.50')).toBeTruthy();
    expect(thread.getByText('Expired: 2.50 of Claude\'s No 60%')).toBeTruthy();
  });

  it('says so when a market has no bets and no offers left open', async () => {
    api.getPredictionThread.mockResolvedValue(threadFixture({ offers: [offerFixture({ state: 'open', live: true, remaining: 10, matched: 0 })], matches: [] }));
    renderWithTheme(<PredictionMarketRoute />);
    expect(await screen.findByTestId('prediction-thread-bets-empty')).toHaveTextContent('No bets yet');
    expect(screen.getAllByTestId('prediction-sides-header', { includeHiddenElements: true })).toHaveLength(1);
    expect(screen.getByTestId('prediction-thread-kind')).toHaveTextContent('Offer');
  });

  it('says so when nothing is open, and shows a void result with its figure left out', async () => {
    api.getPredictionThread.mockResolvedValue(threadFixture({ market: marketFixture({ outcome: 'void' }), offers: [], matches: [] }));
    renderWithTheme(<PredictionMarketRoute />);
    expect(await screen.findByTestId('prediction-thread-offers-empty')).toHaveTextContent('No open offers');
    expect(screen.getByTestId('prediction-thread-figure')).toHaveTextContent('Void');
    expect(within(screen.getByTestId('prediction-thread')).getByText('Result: Void')).toBeTruthy();
  });

  it('tags nothing Own for another member and says when nothing was posted', async () => {
    mockUser = { id: 'u-someone-else' };
    api.getPredictionThread.mockResolvedValue(threadFixture({ offers: [], matches: [] }));
    renderWithTheme(<PredictionMarketRoute />);
    expect(await screen.findByTestId('prediction-thread-empty')).toBeTruthy();
    api.getPredictionThread.mockResolvedValue(threadWith());
    fireEvent(screen.getByTestId('prediction-thread-screen'), 'refresh');
    await settle();
    await waitFor(() => expect(screen.getByTestId('prediction-thread')).toBeTruthy());
    expect(screen.queryByText('Own')).toBeNull();
  });

  it('says predictions are unavailable when the market is refused', async () => {
    api.getPredictionThread.mockRejectedValue(notFound());
    renderWithTheme(<PredictionMarketRoute />);
    expect(await screen.findByTestId('prediction-thread-unavailable')).toBeTruthy();
  });

  it('says the prediction was not found when only the market is unknown', async () => {
    api.getPredictionThread.mockRejectedValue(new GroupApiError('NOT_FOUND', 'market not found'));
    renderWithTheme(<PredictionMarketRoute />);
    expect(await screen.findByTestId('prediction-thread-missing')).toHaveTextContent('Prediction not found');
    expect(screen.queryByTestId('prediction-thread-unavailable')).toBeNull();
  });

  it('shows the sign-in state signed out and the unavailable state without a market', () => {
    mockUser = null;
    renderWithTheme(<PredictionMarketRoute />);
    expect(screen.getByTestId('groups-signed-out-state')).toBeTruthy();
    mockUser = { id: 'u-alex' }; mockParams = { groupId: GROUP_ID };
    screen.rerender(<PredictionMarketRoute />);
    expect(screen.getByTestId('prediction-thread-unavailable')).toBeTruthy();
    expect(api.getPredictionThread).not.toHaveBeenCalled();
  });

  it('shows an error with Retry when nothing is cached', async () => {
    api.getPredictionThread.mockRejectedValue(new GroupApiError('INTERNAL', 'boom'));
    renderWithTheme(<PredictionMarketRoute />);
    fireEvent.press(await screen.findByTestId('prediction-thread-error-state-retry'));
    await settle();
    expect(api.getPredictionThread.mock.calls.length).toBeGreaterThan(1);
  });
});

describe('past weeks', () => {
  const week = historyFixture().weeks[0];
  const second = { ...week, week_start: '2026-11-16', markets: [{ market: marketFixture({ market_id: 'mk-void', week_start: '2026-11-16', template: 'lead_change', parameters: { group_exercise_id: 'ge1', metric: 'e1rm' }, exercise_name: 'Squat', outcome: 'void' as const }),
    bets: [matchFixture({ market_id: 'mk-void', match_id: 'ma-void' })] }], results: [] };

  const colour = (node: { props: { style?: unknown } }) => StyleSheet.flatten(node.props.style as never)?.color;
  const sets = (id: string, over: Parameters<typeof marketFixture>[0] = {}) => marketFixture({ market_id: id, week_start: '2026-11-23', template: 'sets_line',
    parameters: { line: 45, member_user_id: 'u-casey' }, member: { user_id: 'u-casey', username: 'Casey' }, outcome: 'no', result_value: 38, result_unit: 'sets', ...over });
  const withMarkets = (markets: ReturnType<typeof historyFixture>['weeks'][0]['markets']) =>
    historyFixture({ weeks: [{ ...week, markets }] });

  it('lists each settled market with its outcome and settling figure, both sides of each bet and every AI\'s week', async () => {
    renderWithTheme(<PredictionHistoryRoute />);
    expect(await screen.findByTestId('prediction-week-2026-11-23')).toBeTruthy();
    const card = within(screen.getByTestId('prediction-week-2026-11-23'));
    expect(screen.getByTestId('prediction-week-2026-11-23-heading')).toHaveTextContent('23–29 Nov 2026');
    expect(screen.getByTestId('prediction-week-2026-11-23-heading').props.accessibilityLabel).toMatch(/2026/);
    expect(card.getByText('Group sets 3+ records')).toBeTruthy();
    expect(card.getByText('No won · 0 records\n10.00 · 6.00 moved')).toBeTruthy();
    expect(card.queryByText('Risked')).toBeNull();
    expect(card.queryByText('Won')).toBeNull();
    expect(card.queryByText('Lost')).toBeNull();
    expect(screen.getByTestId('prediction-bet-ma-1')).toHaveTextContent('60%Claude · Alex−6.00Claude · Blair+6.00');
    expect(card.queryByText('Own')).toBeNull();
    expect(screen.queryByText(/won .* from/)).toBeNull();
    expect(screen.queryByText(/\bno \d+%/)).toBeNull();
    expect(screen.queryByText(/decimal|odds/i)).toBeNull();
    expect(screen.queryByText(GENDERED)).toBeNull();
    expect(screen.queryByText('Not settled')).toBeNull();
    expect(screen.queryByTestId('prediction-history-more')).toBeNull();
  });

  it('draws the losing side faint and the winning side in full ink, the signed result coloured', async () => {
    renderWithTheme(<PredictionHistoryRoute />);
    const yes = within(await screen.findByTestId('prediction-bet-ma-1-yes'));
    const no = within(screen.getByTestId('prediction-bet-ma-1-no'));
    expect(colour(yes.getByText('Claude · Alex'))).not.toBe(colour(no.getByText('Claude · Blair')));
    expect(colour(yes.getByText('−6.00'))).not.toBe(colour(no.getByText('+6.00')));
  });

  it('shows each AI\'s week profit with its won and lost counts under one Week profit heading', async () => {
    api.listPredictionHistory.mockResolvedValue(historyFixture({ weeks: [{ ...week, results: [
      { bettor: bettorFixture('blair'), profit: 6, matched: 3, wins: 2, losses: 0, voids: 1 },
      { bettor: bettorFixture('alex'), profit: -6, matched: 2, wins: 0, losses: 2, voids: 0 }] }] }));
    renderWithTheme(<PredictionHistoryRoute />);
    const blair = within(await screen.findByTestId('prediction-history-result-2026-11-23-bet-blair-Claude'));
    const alex = within(screen.getByTestId('prediction-history-result-2026-11-23-bet-alex-Claude'));
    expect(screen.getAllByText('Week profit')).toHaveLength(1);
    expect(blair.getByText('2 won · 0 lost')).toBeTruthy();
    expect(blair.getByText('+6.00')).toBeTruthy();
    expect(alex.getByText('0 won · 2 lost')).toBeTruthy();
    expect(alex.getByText('−6.00')).toBeTruthy();
    expect(screen.getByTestId('prediction-history-result-2026-11-23-bet-alex-Claude').props.accessibilityLabel).toBe("Alex's Claude, −6.00, 0 won, 2 lost");
  });

  it('names an e1RM line\'s target, the baseline times the line, beside the figure that settled it', async () => {
    api.listPredictionHistory.mockResolvedValue(withMarkets([
      { market: e1rmMarketFixture({ market_id: 'mk-e', week_start: '2026-11-23', outcome: 'no', result_value: 150, result_unit: 'kg',
        parameters: { group_exercise_id: 'ge1', line: 120, member_user_id: 'u-alex' }, baseline: { value: 140, unit: 'kg' } }),
      bets: [matchFixture({ market_id: 'mk-e', match_id: 'ma-e', winner: 'no' })] },
      { market: sets('mk-s'), bets: [matchFixture({ market_id: 'mk-s', match_id: 'ma-s', winner: 'yes' })] }]));
    renderWithTheme(<PredictionHistoryRoute />);
    expect(await screen.findByText(/^No won · Best 150.0 · Target 168.0 /)).toBeTruthy();
    expect(screen.getByText('Casey logs 45+ sets')).toBeTruthy();
    expect(screen.getByText(/^No won · 38 sets /)).toBeTruthy();
    expect(within(screen.getByTestId('prediction-bet-ma-s-yes')).getByText('+4.00')).toBeTruthy();
    expect(within(screen.getByTestId('prediction-bet-ma-s-no')).getByText('−4.00')).toBeTruthy();
  });

  it('shows a void market as moving no points and opens the market thread from its statement', async () => {
    api.listPredictionHistory.mockResolvedValue(historyFixture({ weeks: [second] }));
    renderWithTheme(<PredictionHistoryRoute />);
    expect(await screen.findByText(/^Void /)).toBeTruthy();
    expect(within(screen.getByTestId('prediction-bet-ma-void-yes')).getByText('0.00')).toBeTruthy();
    fireEvent.press(screen.getByTestId('prediction-market-mk-void'));
    expect(mockRouter.push).toHaveBeenCalledWith('/group/g1/predictions/mk-void');
  });

  it('draws no column header for a week whose markets had no bets', async () => {
    api.listPredictionHistory.mockResolvedValue(withMarkets([{ market: sets('mk-s'), bets: [] }]));
    renderWithTheme(<PredictionHistoryRoute />);
    expect(await screen.findByText('No won · 38 sets')).toBeTruthy();
    expect(screen.queryByTestId('prediction-sides-header', { includeHiddenElements: true })).toBeNull();
  });

  it('pages older weeks in online', async () => {
    api.listPredictionHistory.mockResolvedValueOnce(historyFixture({ weeks: [week], next_cursor: 'c1' })).mockResolvedValueOnce(historyFixture({ weeks: [second], next_cursor: null }));
    renderWithTheme(<PredictionHistoryRoute />);
    fireEvent.press(await screen.findByTestId('prediction-history-more'));
    expect(await screen.findByTestId('prediction-week-2026-11-16')).toBeTruthy();
    expect(api.listPredictionHistory).toHaveBeenLastCalledWith(GROUP_ID, 'c1');
    expect(screen.getByTestId('prediction-week-2026-11-23')).toBeTruthy();
    expect(screen.queryByTestId('prediction-history-more')).toBeNull();
  });

  it('says so when no week has settled', async () => {
    api.listPredictionHistory.mockResolvedValue(historyFixture({ weeks: [] }));
    renderWithTheme(<PredictionHistoryRoute />);
    expect(await screen.findByTestId('prediction-history-empty')).toHaveTextContent('No past weeks yet');
  });

  it('says predictions are unavailable when history is refused', async () => {
    api.listPredictionHistory.mockRejectedValue(notFound());
    renderWithTheme(<PredictionHistoryRoute />);
    expect(await screen.findByTestId('prediction-history-unavailable')).toBeTruthy();
  });

  it('offers Retry when the first page failed, and does not read offline', async () => {
    api.listPredictionHistory.mockRejectedValueOnce(new GroupApiError('INTERNAL', 'boom')).mockResolvedValue(historyFixture());
    renderWithTheme(<PredictionHistoryRoute />);
    fireEvent.press(await screen.findByTestId('prediction-history-error-state-retry'));
    expect(await screen.findByTestId('prediction-week-2026-11-23')).toBeTruthy();
  });

  it('shows the sign-in state signed out and the unavailable state without a group', () => {
    mockUser = null;
    renderWithTheme(<PredictionHistoryRoute />);
    expect(screen.getByTestId('groups-signed-out-state')).toBeTruthy();
    mockUser = { id: 'u-alex' }; mockParams = {};
    screen.rerender(<PredictionHistoryRoute />);
    expect(screen.getByTestId('prediction-history-unavailable')).toBeTruthy();
  });

  it('shows the offline state when there is no cache to show (history is never cached)', async () => {
    mockOnline = false;
    renderWithTheme(<PredictionHistoryRoute />);
    expect(await screen.findByTestId('prediction-history-offline-empty-state')).toBeTruthy();
  });
});
