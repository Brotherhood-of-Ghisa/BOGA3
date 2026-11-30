/* eslint-disable import/first */
const mockRpc = jest.fn();
jest.mock('@/src/auth/supabase', () => ({ getRequiredSupabaseMobileClient: () => ({ schema: () => ({ rpc: (...args: unknown[]) => {
  const result = mockRpc(...args); return Object.assign(result, { setHeader: () => result });
} }) }) }));
import * as api from '@/src/groups/api';
import { evictGroup, groupCacheKeys, readGroupCache, writeGroupCache } from '@/src/groups/cache';
import { isCompetitionCachePayload } from '@/src/groups/competition-cache-guards';
import { buildPredictionBoard, buildPredictionHistoryWeek, buildPredictionRanking, buildPredictionThread, formatPredictionPoints,
  formatPredictionProfit, openOfferWinCents, predictionProfitTone, predictionReader, predictionSideChance, toPredictionBettor, toPredictionMarketFacts } from '@/src/groups/prediction-view-model';
import { isPredictionBettorWire, isPredictionBoardWire, isPredictionHistoryWire, isPredictionMarketWire, isPredictionMatchWire, isPredictionOfferWire,
  isPredictionRankingWire, isPredictionSettingWire, isPredictionThreadWire } from '@/src/groups/prediction-wire';
import { createInMemoryDatabase, type InMemoryDatabaseFixture } from './helpers/in-memory-db';
import { bettorFixture, boardFixture, e1rmMarketFixture, historyFixture, marketFixture, matchFixture, offerFixture, rankingFixture,
  threadFixture } from './helpers/prediction-fixtures';

const respond = (data: unknown) => mockRpc.mockResolvedValueOnce({ data, error: null, status: 200 });
beforeEach(() => mockRpc.mockReset());

describe('wire guards reject unknown keys, wrong types and contradictions', () => {
  const withKey = (v: object) => ({ ...v, walk_away_price: 70 });
  it('accepts the fixtures', () => {
    expect(isPredictionBoardWire(boardFixture())).toBe(true);
    expect(isPredictionBoardWire(boardFixture({ time_zone: null, this_week: null, next_week: null }))).toBe(true);
    expect(isPredictionThreadWire(threadFixture())).toBe(true);
    expect(isPredictionRankingWire(rankingFixture())).toBe(true);
    expect(isPredictionRankingWire(rankingFixture({ week_start: null, rows: [] }))).toBe(true);
    expect(isPredictionHistoryWire(historyFixture())).toBe(true);
    expect(isPredictionSettingWire({ group_id: 'g1', enabled: false })).toBe(true);
  });
  it.each([
    ['board', isPredictionBoardWire, boardFixture()], ['thread', isPredictionThreadWire, threadFixture()],
    ['ranking', isPredictionRankingWire, rankingFixture()], ['history', isPredictionHistoryWire, historyFixture()],
    ['market', isPredictionMarketWire, marketFixture()], ['offer', isPredictionOfferWire, offerFixture()],
    ['match', isPredictionMatchWire, matchFixture()], ['bettor', isPredictionBettorWire, bettorFixture('alex')],
    ['setting', isPredictionSettingWire, { group_id: 'g1', enabled: true }],
  ] as const)('%s: an extra key (a walk-away price) or a missing key fails', (_name, guard, value) => {
    expect(guard(withKey(value))).toBe(false);
    const { [Object.keys(value)[0]]: _dropped, ...rest } = value as Record<string, unknown>;
    expect(guard(rest)).toBe(false);
    expect(guard(null)).toBe(false);
    expect(guard([])).toBe(false);
  });
  it('nested extra keys fail every parent', () => {
    const board = boardFixture();
    const leaky = { ...board, next_week: { ...board.next_week!, markets: [{ ...board.next_week!.markets[0], market: withKey(board.next_week!.markets[0].market) }] } };
    expect(isPredictionBoardWire(leaky)).toBe(false);
    expect(isPredictionThreadWire(threadFixture({ offers: [withKey(offerFixture())] as never }))).toBe(false);
    expect(isPredictionThreadWire(threadFixture({ matches: [withKey(matchFixture())] as never }))).toBe(false);
    expect(isPredictionHistoryWire(historyFixture({ weeks: [{ ...historyFixture().weeks[0], results: [withKey(historyFixture().weeks[0].results[0])] }] as never }))).toBe(false);
    expect(isPredictionRankingWire(rankingFixture({ rows: [{ ...rankingFixture().rows[0], head_to_head: [withKey(rankingFixture().rows[0].head_to_head[0])] }] as never }))).toBe(false);
  });
  it.each([
    ['an unknown template', marketFixture({ template: 'coin_flip' as never })],
    ['a missing line', marketFixture({ parameters: {} })],
    ['an e1RM line off its step', e1rmMarketFixture({ parameters: { group_exercise_id: 'ge1', line: 101, member_user_id: 'u-alex' } })],
    ['an e1RM line out of range', e1rmMarketFixture({ parameters: { group_exercise_id: 'ge1', line: 125, member_user_id: 'u-alex' } })],
    ['a sets line off its step', marketFixture({ template: 'sets_line', parameters: { line: 7, member_user_id: 'u-alex' }, member: { user_id: 'u-alex', username: 'A' } })],
    ['a fractional records line', marketFixture({ parameters: { line: 2.5 } })],
    ['a bad CoW metric', marketFixture({ template: 'cow_top', parameters: { member_user_id: 'u-alex', metric: 'weight' }, member: { user_id: 'u-alex', username: 'A' } })],
    ['a member that differs from the parameters', e1rmMarketFixture({ member: { user_id: 'u-other', username: 'O' } })],
    ['a member on a memberless template', marketFixture({ member: { user_id: 'u-alex', username: 'A' } })],
    ['an exercise name on a template without an exercise', marketFixture({ exercise_name: 'Squat' })],
    ['a baseline on another template', marketFixture({ baseline: { value: 100, unit: 'kg' } })],
    ['a result without an outcome', marketFixture({ result_value: 3, result_unit: 'records' })],
    ['an unknown outcome', marketFixture({ outcome: 'maybe' as never })],
    ['a result value without its unit', marketFixture({ outcome: 'no', result_value: 3, result_unit: null })],
    ['a week that is not a date', marketFixture({ week_start: 'next week' })],
  ])('a market with %s fails', (_label, market) => expect(isPredictionMarketWire(market)).toBe(false));
  it('a settled market keeps its outcome and a void one may carry no figure', () => {
    expect(isPredictionMarketWire(marketFixture({ outcome: 'void' }))).toBe(true);
    expect(isPredictionMarketWire(marketFixture({ outcome: 'yes', result_value: 4, result_unit: 'records' }))).toBe(true);
    expect(isPredictionMarketWire(e1rmMarketFixture({ baseline: { value: 140, unit: 'kg' } }))).toBe(true);
  });
  it.each([
    ['stakes that do not add up', offerFixture({ remaining: 5 })],
    ['an unknown state', offerFixture({ state: 'gone' as never })],
    ['a withdrawal without its time', offerFixture({ state: 'withdrawn', remaining: 0, matched: 6, released: 4, released_at_ms: null })],
    ['a price of 100', offerFixture({ price: 100 })],
    ['a fractional price', offerFixture({ price: 50.5 })],
    ['a negative stake', offerFixture({ stake: -1 })],
    ['a non-string note', offerFixture({ note: 3 as never })],
  ])('an offer with %s fails', (_label, offer) => expect(isPredictionOfferWire(offer)).toBe(false));
  it('a withdrawn offer carries its time', () => expect(isPredictionOfferWire(offerFixture({ state: 'withdrawn', remaining: 0, released: 4, released_at_ms: 3_000 }))).toBe(true));
  it('a match between one AI and itself fails', () => expect(isPredictionMatchWire(matchFixture({ no_bettor: bettorFixture('alex') }))).toBe(false));
  it('board scope: a matched market of another week, an empty market and a duplicate market fail', () => {
    const board = boardFixture();
    const next = board.next_week!;
    expect(isPredictionBoardWire({ ...board, next_week: { ...next, markets: [{ ...next.markets[0], market: marketFixture({ week_start: '2026-12-07' }) }] } })).toBe(false);
    expect(isPredictionBoardWire({ ...board, next_week: { ...next, markets: [{ ...next.markets[0], open_offers: 0, matched_bets: 0, last_price: null }] } })).toBe(false);
    expect(isPredictionBoardWire({ ...board, next_week: { ...next, markets: [next.markets[0], next.markets[0]] } })).toBe(false);
    expect(isPredictionBoardWire({ ...board, next_week: { ...next, markets: [{ ...next.markets[0], last_price: null }] } })).toBe(false);
    expect(isPredictionBoardWire({ ...board, next_week: null })).toBe(false);
    expect(isPredictionBoardWire({ ...board, this_week: { ...board.this_week!, markets: [{ market: marketFixture({ week_start: '2026-11-23' }), bets: [] }] } })).toBe(false);
  });
  it('thread scope: an offer of another market, a week that is not the market\'s and a bad state fail', () => {
    expect(isPredictionThreadWire(threadFixture({ offers: [offerFixture({ market_id: 'other' })] }))).toBe(false);
    expect(isPredictionThreadWire(threadFixture({ matches: [matchFixture({ market_id: 'other' })] }))).toBe(false);
    const thread = threadFixture();
    expect(isPredictionThreadWire({ ...thread, week: { ...thread.week, week_start: '2026-12-07' } })).toBe(false);
    expect(isPredictionThreadWire({ ...thread, week: { ...thread.week, state: 'done' } })).toBe(false);
  });
  it('ranking and history: record sums, duplicate AIs, empty weeks and orphan cursors fail', () => {
    const ranking = rankingFixture();
    expect(isPredictionRankingWire({ ...ranking, rows: [{ ...ranking.rows[0], matched: 5 }] })).toBe(false);
    expect(isPredictionRankingWire({ ...ranking, rows: [ranking.rows[0], ranking.rows[0]] })).toBe(false);
    expect(isPredictionRankingWire({ ...ranking, week_start: null })).toBe(false);
    const history = historyFixture();
    expect(isPredictionHistoryWire({ ...history, next_cursor: '{}', weeks: [] })).toBe(false);
    expect(isPredictionHistoryWire({ ...history, weeks: [history.weeks[0], history.weeks[0]] })).toBe(false);
    expect(isPredictionHistoryWire({ ...history, weeks: [{ ...history.weeks[0], results: [{ ...history.weeks[0].results[0], matched: 9 }] }] })).toBe(false);
  });
});

describe('api wrappers', () => {
  it('send the exact arguments and decode', async () => {
    respond({ group_id: 'g1', enabled: true }); expect(await api.getPredictionSetting('g1')).toEqual({ group_id: 'g1', enabled: true });
    expect(mockRpc).toHaveBeenLastCalledWith('group_prediction_settings_get', { p_group_id: 'g1' });
    respond({ group_id: 'g1', enabled: false }); await api.setPredictionSetting('g1', false);
    expect(mockRpc).toHaveBeenLastCalledWith('group_prediction_settings_set', { p_group_id: 'g1', p_enabled: false });
    respond(boardFixture()); await api.getPredictionBoard('g1');
    expect(mockRpc).toHaveBeenLastCalledWith('group_prediction_board_v2', { p_group_id: 'g1' });
    respond(threadFixture()); await api.getPredictionThread('g1', 'mk-1');
    expect(mockRpc).toHaveBeenLastCalledWith('group_prediction_market_v2', { p_group_id: 'g1', p_market_id: 'mk-1' });
    respond(rankingFixture()); await api.getPredictionRanking('g1');
    expect(mockRpc).toHaveBeenLastCalledWith('group_prediction_ranking', { p_group_id: 'g1' });
    respond(historyFixture({ next_cursor: 'opaque' })); await api.listPredictionHistory('g1', 'cur');
    expect(mockRpc).toHaveBeenLastCalledWith('group_prediction_history', { p_group_id: 'g1', p_before: 'cur', p_limit: 4 });
    respond(historyFixture()); await api.listPredictionHistory('g1');
    expect(mockRpc).toHaveBeenLastCalledWith('group_prediction_history', { p_group_id: 'g1', p_before: null, p_limit: 4 });
  });
  it('refuse a payload for another group, market or setting', async () => {
    const internal = { code: 'INTERNAL', invalidPayload: true };
    respond({ group_id: 'other', enabled: true }); await expect(api.getPredictionSetting('g1')).rejects.toMatchObject(internal);
    respond({ group_id: 'g1', enabled: true }); await expect(api.setPredictionSetting('g1', false)).rejects.toMatchObject(internal);
    respond(boardFixture({ group_id: 'other' })); await expect(api.getPredictionBoard('g1')).rejects.toMatchObject(internal);
    respond(boardFixture({ this_week: { ...boardFixture().this_week!, markets: [{ market: marketFixture({ group_id: 'other', week_start: '2026-11-23' }), bets: [matchFixture()], figure_so_far: null }] } }));
    await expect(api.getPredictionBoard('g1')).rejects.toMatchObject(internal);
    respond(threadFixture()); await expect(api.getPredictionThread('g1', 'mk-other')).rejects.toMatchObject(internal);
    respond(threadFixture({ market: marketFixture({ group_id: 'other' }) })); await expect(api.getPredictionThread('g1', 'mk-1')).rejects.toMatchObject(internal);
    respond(rankingFixture({ group_id: 'other' })); await expect(api.getPredictionRanking('g1')).rejects.toMatchObject(internal);
    respond(historyFixture({ group_id: 'other' })); await expect(api.listPredictionHistory('g1')).rejects.toMatchObject(internal);
    respond({ ...historyFixture(), walk_away_price: 70 }); await expect(api.listPredictionHistory('g1')).rejects.toMatchObject(internal);
  });
  it('map the server tokens and tell a missing market from a lost group', async () => {
    for (const [token, call] of [['AGENT_FORBIDDEN', () => api.getPredictionBoard('g1')], ['FORBIDDEN', () => api.setPredictionSetting('g1', true)],
      ['VALIDATION', () => api.listPredictionHistory('g1', 'bad')], ['UPDATE_REQUIRED', () => api.getPredictionRanking('g1')]] as const) {
      mockRpc.mockResolvedValueOnce({ data: null, error: { message: `${token}: refused` }, status: 400 });
      await expect(call()).rejects.toMatchObject({ code: token });
    }
    mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'NOT_FOUND: market not found' }, status: 400 });
    const missing = await api.getPredictionThread('g1', 'mk-1').catch(e => e);
    expect(api.isPredictionMarketNotFound(missing)).toBe(true);
    expect(api.isGroupNotFound(missing)).toBe(false);
    mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'NOT_FOUND: group not found' }, status: 400 });
    const lost = await api.getPredictionThread('g1', 'mk-1').catch(e => e);
    expect(api.isPredictionMarketNotFound(lost)).toBe(false);
    expect(api.isGroupNotFound(lost)).toBe(true);
  });
});

describe('cache keys', () => {
  let fixture: InMemoryDatabaseFixture;
  beforeEach(() => { fixture = createInMemoryDatabase(); });
  afterEach(() => fixture.close());
  it('are versioned per group and read through the closed guards', () => {
    expect(groupCacheKeys.predictionSetting('g1')).toBe('prediction-setting:v10:g1:v1');
    expect(groupCacheKeys.predictionBoard('g1')).toBe('prediction-board:v10:g1:v2');
    expect(groupCacheKeys.predictionRanking('g1')).toBe('prediction-ranking:v10:g1:v1');
    expect(groupCacheKeys.predictionThread('g1', 'mk-1')).toBe('prediction-thread:v10:g1:mk-1:v2');
    const ok: [string, unknown][] = [[groupCacheKeys.predictionSetting('g1'), { group_id: 'g1', enabled: true }], [groupCacheKeys.predictionBoard('g1'), boardFixture()],
      [groupCacheKeys.predictionRanking('g1'), rankingFixture()], [groupCacheKeys.predictionThread('g1', 'mk-1'), threadFixture()]];
    for (const [key, payload] of ok) {
      expect(isCompetitionCachePayload(key, payload)).toBe(true);
      const [from, to] = key.startsWith('prediction-board') || key.startsWith('prediction-thread') ? [':v2', ':v1'] : [':v1', ':v2'];
      expect(isCompetitionCachePayload(key.replace(from, to), payload)).toBe(false);
      expect(isCompetitionCachePayload(key.replace('g1', 'g2'), payload)).toBe(false);
      expect(isCompetitionCachePayload(`${key}:extra`, payload)).toBe(false);
      expect(isCompetitionCachePayload(key.replace(':v10:', ':v9:'), payload)).toBe(false);
    }
    expect(isCompetitionCachePayload(groupCacheKeys.predictionThread('g1', 'mk-other'), threadFixture())).toBe(false);
    expect(isCompetitionCachePayload(groupCacheKeys.predictionBoard('g1'), rankingFixture())).toBe(false);
    expect(isCompetitionCachePayload('prediction-history:v10:g1:v1', historyFixture())).toBe(false);
    expect(isCompetitionCachePayload('prediction-board:v10:g1', boardFixture())).toBe(false);
  });
  it('are written, read back, and evicted with the group (only that group)', () => {
    const entries: [string, unknown][] = [[groupCacheKeys.predictionSetting('g1'), { group_id: 'g1', enabled: true }], [groupCacheKeys.predictionBoard('g1'), boardFixture()],
      [groupCacheKeys.predictionRanking('g1'), rankingFixture()], [groupCacheKeys.predictionThread('g1', 'mk-1'), threadFixture()],
      [groupCacheKeys.predictionBoard('g2'), boardFixture({ group_id: 'g2', this_week: null, next_week: null, time_zone: null })]];
    for (const [cacheKey, payload] of entries) writeGroupCache(fixture.database, { cacheKey, userId: 'u1', payload, fetchedAtMs: 5 });
    expect(readGroupCache(fixture.database, groupCacheKeys.predictionBoard('g1'), 'u1')?.payload).toEqual(boardFixture());
    expect(readGroupCache(fixture.database, groupCacheKeys.predictionBoard('g1'), 'u2')).toBeNull();
    evictGroup(fixture.database, 'g1');
    for (const [cacheKey] of entries.slice(0, 4)) expect(readGroupCache(fixture.database, cacheKey, 'u1')).toBeNull();
    expect(readGroupCache(fixture.database, groupCacheKeys.predictionBoard('g2'), 'u1')).not.toBeNull();
  });
  it('refuse to cache a payload that fails its guard', () => {
    expect(() => writeGroupCache(fixture.database, { cacheKey: groupCacheKeys.predictionBoard('g1'), userId: 'u1', payload: { ...boardFixture(), walk_away_price: 7 }, fetchedAtMs: 1 }))
      .toThrow('Unsafe group cache payload.');
  });
});

describe('points and profits', () => {
  it('round to hundredths and carry their sign', () => {
    expect(formatPredictionPoints(4)).toBe('4.00');
    expect(formatPredictionPoints(1.665)).toBe('1.67');
    expect(formatPredictionPoints(-0.001)).toBe('0.00');
    expect(formatPredictionProfit(6)).toBe('+6.00');
    expect(formatPredictionProfit(-7.66)).toBe('−7.66');
    expect(formatPredictionProfit(0)).toBe('0.00');
    expect(formatPredictionProfit(0.004)).toBe('0.00');
    expect([6, -7.66, 0, 0.004, -0.004].map(predictionProfitTone)).toEqual(['gain', 'loss', 'even', 'even', 'even']);
  });
});

describe('market facts', () => {
  it('expose parameters and the e1RM target once the baseline is frozen', () => {
    expect(toPredictionMarketFacts(marketFixture())).toMatchObject({ template: 'records_line', line: 3, memberName: null, exerciseName: null, baseline: null, target: null });
    expect(toPredictionMarketFacts(e1rmMarketFixture())).toMatchObject({ memberUserId: 'u-alex', memberName: 'Alex', exerciseName: 'Squat', line: 102.5, target: null });
    expect(toPredictionMarketFacts(e1rmMarketFixture({ baseline: { value: 140, unit: 'kg' }, outcome: 'yes', result_value: 145, result_unit: 'kg' })))
      .toMatchObject({ baseline: { value: 140, unit: 'kg' }, target: 143.5, outcome: 'yes', resultValue: 145, resultUnit: 'kg' });
    expect(toPredictionMarketFacts(marketFixture({ template: 'cow_top', parameters: { member_user_id: 'u-b', metric: 'volume' }, member: { user_id: 'u-b', username: null } })))
      .toMatchObject({ metric: 'volume', line: null, memberName: null, memberUserId: 'u-b' });
  });
});

describe('board view', () => {
  const view = buildPredictionBoard(boardFixture(), 'u-alex', 1_795_996_800_000 - 90_000);
  it('counts down to the close and lists next week\'s markets with their prices', () => {
    expect(view.nextWeek).toMatchObject({ weekStart: '2026-11-30', state: 'open', closesAtMs: 1_795_996_800_000, closesInMs: 90_000 });
    expect(view.nextWeek!.markets.map(m => [m.facts.marketId, m.bestYes, m.bestNo, m.openStake, m.matchedBets, m.lastPrice, m.openOffers]))
      .toEqual([['mk-1', 60, null, 4, 1, 60, 1], ['mk-e1rm', 55, 70, 9.5, 0, null, 2]]);
  });
  it('never counts down below zero', () => expect(buildPredictionBoard(boardFixture(), 'u-alex', 1_800_000_000_000).nextWeek!.closesInMs).toBe(0));
  it('lists this week\'s matched bets, flagging the viewer\'s own AIs', () => {
    expect(view.thisWeek).toMatchObject({ weekStart: '2026-11-23', state: 'closed' });
    expect(view.thisWeek!.bets).toHaveLength(1);
    expect(view.thisWeek!.bets[0]).toMatchObject({ own: true, price: 60, yesStake: 6, noStake: 4, winner: null, moved: 0 });
    expect(view.thisWeek!.bets[0].yes).toMatchObject({ name: 'Claude · Alex', own: true });
    expect(view.thisWeek!.bets[0].no).toMatchObject({ name: 'Claude · Blair', own: false });
    expect(buildPredictionBoard(boardFixture(), 'u-cleo', 0).thisWeek!.bets[0].own).toBe(false);
  });
  it('has no weeks for a group without a zone', () =>
    expect(buildPredictionBoard(boardFixture({ time_zone: null, this_week: null, next_week: null }), 'u-alex', 0)).toEqual({ timeZone: null, nextWeek: null, thisWeek: null }));
  it('moves the loser\'s stake to the winner, and nothing for a void or pending bet', () => {
    const bets = (winner: 'yes' | 'no' | null) => buildPredictionBoard(boardFixture({ this_week: { ...boardFixture().this_week!, markets: [{ market: marketFixture({ week_start: '2026-11-23' }),
      bets: [matchFixture({ winner })], figure_so_far: null }] } }), 'u-alex', 0).thisWeek!.bets[0].moved;
    expect([bets('yes'), bets('no'), bets(null)]).toEqual([4, 6, 0]);
  });
});

describe('thread view', () => {
  it('orders offers, matches, withdrawals and the result, tagging the viewer\'s own AI', () => {
    const answered = offerFixture({ offer_id: 'of-3', bettor: bettorFixture('cleo', 'Codex'), side: 'no', price: 30, stake: 5, remaining: 0, matched: 0, released: 5,
      state: 'withdrawn', live: false, note: null, created_at_ms: 2_500, released_at_ms: 4_000 });
    const counter = offerFixture({ offer_id: 'of-4', bettor: bettorFixture('alex', 'Codex'), side: 'yes', price: 25, stake: 3, remaining: 3, matched: 0, state: 'open',
      answers_offer_id: 'of-3', note: null, created_at_ms: 3_000 });
    const thread = threadFixture({ market: marketFixture({ outcome: 'no', result_value: 0, result_unit: 'records' }),
      offers: [...threadFixture().offers, answered, counter], matches: [matchFixture({ winner: 'no' })] });
    const view = buildPredictionThread(thread, 'u-alex');
    expect(view.items.map(i => i.kind)).toEqual(['offer', 'offer', 'take', 'offer', 'counter', 'withdrawn', 'result']);
    expect(view.items.map(i => i.atMs)).toEqual([1_000, 1_500, 2_000, 2_500, 3_000, 4_000, thread.week.ends_at_ms]);
    expect(view.items[0]).toMatchObject({ kind: 'offer', note: 'Quiet week', bettor: { own: true, name: 'Claude · Alex' }, answeredPrice: null });
    expect(view.items[1]).toMatchObject({ bettor: { own: false }, note: null, side: 'no', price: 50 });
    expect(view.items[2]).toMatchObject({ kind: 'take', side: 'no', stake: 4, taker: { name: 'Claude · Blair' }, bet: { winner: 'no', moved: 6 } });
    expect(view.items[4]).toMatchObject({ kind: 'counter', answersOfferId: 'of-3', answeredPrice: 30, answeredName: 'Codex · Cleo', price: 25 });
    expect(view.items[5]).toMatchObject({ kind: 'withdrawn', released: 5, price: 30 });
    expect(view.items[6]).toMatchObject({ kind: 'result', outcome: 'no', facts: { resultValue: 0, resultUnit: 'records' } });
    expect(view).toMatchObject({ weekStart: '2026-11-30', weekState: 'open', closesAtMs: thread.week.starts_at_ms, facts: { marketId: 'mk-1', outcome: 'no' } });
  });
  it('keeps an offer before the match it made when they share a moment, and has no result while pending', () => {
    const view = buildPredictionThread(threadFixture({ matches: [matchFixture({ created_at_ms: 1_000 })] }), 'u-alex');
    expect(view.items.map(i => i.kind)).toEqual(['offer', 'take', 'offer']);
    // The offer posted at the moment of the match is the one that took.
    expect(view.items[1]).toMatchObject({ taker: { name: 'Claude · Alex' }, side: 'yes', stake: 6, note: null });
    expect(view.items.some(i => i.kind === 'result')).toBe(false);
  });
  it('shows an expired remainder and a counter whose answered offer is not in the thread', () => {
    const expired = offerFixture({ offer_id: 'of-5', state: 'expired', remaining: 0, released: 4, live: false, released_at_ms: 9_000, answers_offer_id: 'of-missing' });
    const view = buildPredictionThread(threadFixture({ offers: [expired], matches: [] }), 'u-alex');
    expect(view.items.map(i => i.kind)).toEqual(['counter', 'expired']);
    expect(view.items[0]).toMatchObject({ answersOfferId: 'of-missing', answeredPrice: null, answeredName: null });
  });
});

describe('market page view', () => {
  // Blair rests Yes 40% for 5.00; Alex then posts No 60% at that moment and takes all of it.
  const resting = offerFixture({ offer_id: 'o-rest', bettor: bettorFixture('blair', 'ChatGPT'), side: 'yes', price: 40, stake: 5, remaining: 0, matched: 5, state: 'filled',
    live: false, note: null, created_at_ms: 1_000 });
  const taker = (over = {}) => offerFixture({ offer_id: 'o-take', bettor: bettorFixture('alex'), side: 'no', price: 40, stake: 7.5, remaining: 0, matched: 7.5, state: 'filled',
    live: false, note: 'Take it', created_at_ms: 2_000, ...over });
  const take = (over = {}) => matchFixture({ match_id: 'ma-t', price: 40, via: 'cross', yes_offer_id: 'o-rest', no_offer_id: 'o-take', yes_bettor: bettorFixture('blair', 'ChatGPT'),
    no_bettor: bettorFixture('alex'), yes_stake: 5, no_stake: 7.5, created_at_ms: 2_000, ...over });

  it('reads an offer that matched in full as it was posted as one entry, the take, keeping its note', () => {
    const view = buildPredictionThread(threadFixture({ offers: [resting, taker()], matches: [take()] }), 'u-alex');
    expect(view.items.map(i => i.kind)).toEqual(['offer', 'take']);
    expect(view.items[1]).toMatchObject({ kind: 'take', side: 'no', price: 40, stake: 7.5, note: 'Take it', taker: { name: 'Claude', own: true } });
  });
  it('keeps an offer that only partly filled as posted as its own entry, each take after it with no note', () => {
    const partly = taker({ stake: 10, remaining: 2.5, state: 'open', live: true });
    const view = buildPredictionThread(threadFixture({ offers: [resting, partly], matches: [take()] }), 'u-alex');
    expect(view.items.map(i => i.kind)).toEqual(['offer', 'offer', 'take']);
    expect(view.items[2]).toMatchObject({ kind: 'take', note: null, stake: 7.5 });
  });
  it('gives each fill of a full take its own entry and shows the note once', () => {
    const second = offerFixture({ offer_id: 'o-rest2', bettor: bettorFixture('cleo'), side: 'yes', price: 40, stake: 2, remaining: 0, matched: 2, state: 'filled', live: false, note: null, created_at_ms: 1_500 });
    const both = taker({ stake: 11.25, matched: 11.25 });
    const view = buildPredictionThread(threadFixture({ offers: [resting, second, both],
      matches: [take(), take({ match_id: 'ma-t2', yes_offer_id: 'o-rest2', yes_bettor: bettorFixture('cleo'), yes_stake: 2, no_stake: 3.75, created_at_ms: 2_000 })] }), 'u-alex');
    const takes = view.items.filter(i => i.kind === 'take');
    expect(takes.map(i => i.kind === 'take' && i.note)).toEqual(['Take it', null]);
    expect(view.items.filter(i => i.kind === 'offer')).toHaveLength(2);
  });
  it('does not fold a counter that matched inside its walk-away price, nor an offer that rested before it filled', () => {
    const counter = taker({ answers_offer_id: 'o-rest', note: null });
    expect(buildPredictionThread(threadFixture({ offers: [resting, counter], matches: [take({ via: 'counter' })] }), 'u-alex').items.map(i => i.kind)).toEqual(['offer', 'counter', 'take']);
    const rested = taker({ created_at_ms: 500 });
    expect(buildPredictionThread(threadFixture({ offers: [resting, rested], matches: [take()] }), 'u-alex').items.map(i => i.kind)).toEqual(['offer', 'offer', 'take']);
  });
  it('lists the bets with their sums, the open offers at their remainder and the released ones with what they released', () => {
    const open = offerFixture({ offer_id: 'o-open', bettor: bettorFixture('alex'), side: 'no', price: 40, stake: 10, remaining: 2.5, matched: 7.5, state: 'open', live: true });
    const bigger = offerFixture({ offer_id: 'o-big', bettor: bettorFixture('cleo'), side: 'yes', price: 50, stake: 6, remaining: 6, matched: 0, state: 'open', live: true, answers_offer_id: 'o-open', note: null, created_at_ms: 3_000 });
    const expired = offerFixture({ offer_id: 'o-exp', bettor: bettorFixture('alex'), side: 'yes', price: 30, stake: 4, remaining: 0, matched: 0, released: 4, state: 'expired', live: false, created_at_ms: 4_000, released_at_ms: 9_000 });
    const withdrawn = offerFixture({ offer_id: 'o-wd', bettor: bettorFixture('blair'), side: 'no', price: 30, stake: 3, remaining: 0, matched: 1, released: 2, state: 'withdrawn', live: false, created_at_ms: 4_500, released_at_ms: 5_000 });
    const view = buildPredictionThread(threadFixture({ offers: [resting, taker(), open, bigger, expired, withdrawn], matches: [take()] }), 'u-alex');
    expect(view.bets.map(b => b.matchId)).toEqual(['ma-t']);
    expect([view.inPlayLabel, view.movedLabel, view.openLabel]).toEqual(['12.50', '0.00', '8.50']);
    expect(view.openOffers.map(o => [o.offerId, o.riskLabel, o.counter])).toEqual([['o-big', '6.00', true], ['o-open', '2.50', false]]);
    // A 2.50 no at 40 would win 1.66 on a full take.
    expect(view.openOffers[1].winLabel).toBe('1.66');
    expect(view.releasedOffers.map(o => [o.offerId, o.state, o.releasedLabel, o.winLabel])).toEqual([['o-wd', 'withdrawn', '2.00', ''], ['o-exp', 'expired', '4.00', '']]);
  });
  it('sums what moved once the market is settled', () => {
    const view = buildPredictionThread(threadFixture({ market: marketFixture({ outcome: 'no', result_value: 1, result_unit: 'records' }), offers: [resting, taker()], matches: [take({ winner: 'no' })] }), 'u-alex');
    expect([view.moved, view.movedLabel]).toEqual([5, '5.00']);
    expect(view.items.find(i => i.kind === 'take')).toMatchObject({ settled: true });
    expect(view.items.find(i => i.kind === 'result')).toMatchObject({ outcome: 'no', facts: { resultValue: 1 } });
  });
});

describe('ranking view', () => {
  it('orders by all-time profit, then week profit, then matched bets, and ties share a rank', () => {
    const ranking = rankingFixture();
    const mk = (n: 'alex' | 'blair' | 'cleo', client: string, week: number, all: number, matched: number) => ({ ...ranking.rows[0], bettor: bettorFixture(n, client),
      week_profit: week, all_time_profit: all, matched, wins: matched, losses: 0, voids: 0 });
    const rows = [mk('blair', 'Codex', 1.66, 3, 2), mk('alex', 'Claude', 6, 6, 1), mk('cleo', 'Claude', 1.66, 9, 1), mk('cleo', 'Codex', 1.66, 3, 2), mk('alex', 'Codex', -7.66, -7.66, 2)];
    const view = buildPredictionRanking(rankingFixture({ rows }), 'u-alex');
    expect(view.weekStart).toBe('2026-11-23');
    expect(view.rows.map(r => [r.bettor.name, r.rank])).toEqual([['Claude · Cleo', 1], ['Claude · Alex', 2], ['Codex · Blair', 3], ['Codex · Cleo', 3], ['Codex · Alex', 5]]);
  });
  it('breaks an all-time tie by week profit, then by matched bets', () => {
    const base = rankingFixture().rows[0];
    const mk = (n: 'alex' | 'blair' | 'cleo', client: string, week: number, matched: number) => ({ ...base, bettor: bettorFixture(n, client),
      week_profit: week, all_time_profit: 3, matched, wins: matched, losses: 0, voids: 0 });
    const rows = [mk('alex', 'Claude', 2, 1), mk('blair', 'Claude', 5, 1), mk('cleo', 'Claude', 2, 4)];
    expect(buildPredictionRanking(rankingFixture({ rows }), 'u-alex').rows.map(r => [r.bettor.name, r.rank]))
      .toEqual([['Claude · Blair', 1], ['Claude · Cleo', 2], ['Claude · Alex', 3]]);
  });
  it('labels profits with their sign and tone, flags the viewer, and orders head-to-head by profit and recent weeks', () => {
    const ranking = rankingFixture();
    const row = { ...ranking.rows[0], week_profit: -7.66, all_time_profit: 6, matched: 3, wins: 1, losses: 2, voids: 0,
      head_to_head: [{ opponent: bettorFixture('cleo', 'Codex', false), matched: 3, wins: 0, losses: 3, voids: 0, profit: -1.66 },
        { opponent: bettorFixture('blair'), matched: 2, wins: 1, losses: 1, voids: 0, profit: 3 }],
      recent: [{ week_start: '2026-11-16', profit: 2, matched: 1, wins: 1, losses: 0, voids: 0 }, { week_start: '2026-11-23', profit: -7.66, matched: 2, wins: 0, losses: 2, voids: 0 }] };
    const [view] = buildPredictionRanking(rankingFixture({ rows: [row] }), 'u-alex').rows;
    expect(view).toMatchObject({ rank: 1, weekProfitLabel: '−7.66', weekTone: 'loss', allTimeProfitLabel: '+6.00', allTimeTone: 'gain', bettor: { own: true } });
    expect(view.headToHead.map(h => [h.opponent.name, h.profitLabel, h.tone, h.opponent.former])).toEqual([['Claude · Blair', '+3.00', 'gain', false], ['Codex', '−1.66', 'loss', true]]);
    expect(view.recent.map(r => [r.weekStart, r.profitLabel])).toEqual([['2026-11-23', '−7.66'], ['2026-11-16', '+2.00']]);
  });
  it('has no rows before a week settles', () => expect(buildPredictionRanking(rankingFixture({ week_start: null, rows: [] }), 'u-alex')).toEqual({ weekStart: null, rows: [] }));
});

describe('history view', () => {
  it('lists each settled week\'s markets, bets with who won what, and every AI\'s result', () => {
    const [week] = historyFixture().weeks;
    const view = buildPredictionHistoryWeek(week, 'u-blair');
    expect(view).toMatchObject({ weekStart: '2026-11-23', startsAtMs: week.starts_at_ms, endsAtMs: week.ends_at_ms });
    expect(view.markets[0].facts).toMatchObject({ marketId: 'mk-old', outcome: 'no', resultValue: 0, resultUnit: 'records' });
    expect(view.markets[0].bets[0]).toMatchObject({ winner: 'no', moved: 6, own: true });
    expect(view.results.map(r => [r.bettor.name, r.profitLabel, r.tone, r.bettor.own])).toEqual([['Claude · Blair', '+6.00', 'gain', true], ['Claude · Alex', '−6.00', 'loss', false]]);
  });
  it('carries each AI\'s won and lost counts and each market\'s stakes and moved points in hundredths', () => {
    const [week] = historyFixture().weeks;
    const view = buildPredictionHistoryWeek({ ...week, markets: [{ ...week.markets[0], bets: [
      matchFixture({ market_id: 'mk-old', match_id: 'a', winner: 'no', yes_stake: 0.1, no_stake: 0.2 }),
      matchFixture({ market_id: 'mk-old', match_id: 'b', winner: 'yes', yes_stake: 1.25, no_stake: 2.5 }),
      matchFixture({ market_id: 'mk-old', match_id: 'c', winner: null, yes_stake: 3, no_stake: 3 })] }] }, 'u-blair');
    expect(view.results.map(r => [r.wins, r.losses])).toEqual([[1, 0], [0, 1]]);
    expect(view.markets[0]).toMatchObject({ inPlayLabel: '10.05', moved: 2.6, movedLabel: '2.60' });
    expect(view.markets[0].bets.map(bet => bet.facts)).toEqual([view.markets[0].facts, view.markets[0].facts, view.markets[0].facts]);
  });
  it('has no stakes or moved points for a market with no bets', () => {
    const [week] = historyFixture().weeks;
    expect(buildPredictionHistoryWeek({ ...week, markets: [{ ...week.markets[0], bets: [] }] }, 'u-alex').markets[0]).toMatchObject({ bets: [], inPlayLabel: '0.00', moved: 0, movedLabel: '0.00' });
  });
});

// ---- The v2 readers --------------------------------------------------------------

const setsMarket = marketFixture({ market_id: 'mk-sets', template: 'sets_line', parameters: { line: 45, member_user_id: 'u-casey' },
  member: { user_id: 'u-casey', username: 'Casey' }, week_start: '2026-11-23' });
const withThisWeek = (markets: unknown[]) => boardFixture({ this_week: { ...boardFixture().this_week!, markets: markets as never } });
const withNextWeek = (markets: unknown[]) => boardFixture({ next_week: { ...boardFixture().next_week!, markets: markets as never } });
const nextRow = () => boardFixture().next_week!.markets[0];

describe('v2 wire guards', () => {
  it('accept a figure so far for each template and refuse a mismatched one', () => {
    const inPlay = (market: ReturnType<typeof marketFixture>, figure: unknown) =>
      isPredictionBoardWire(withThisWeek([{ market: { ...market, week_start: '2026-11-23' }, bets: [matchFixture({ market_id: market.market_id })], figure_so_far: figure }]));
    expect(inPlay(setsMarket, { value: 32, unit: 'sets' })).toBe(true);
    expect(inPlay(setsMarket, null)).toBe(true);
    expect(inPlay(marketFixture({ market_id: 'mk-r' }), { value: 2, unit: 'records' })).toBe(true);
    const lead = marketFixture({ market_id: 'mk-l', template: 'lead_change', parameters: { group_exercise_id: 'ge1', metric: 'e1rm' }, exercise_name: 'Squat' });
    expect(inPlay(lead, { value: 1, unit: 'lead_changes' })).toBe(true);
    const e1rm = e1rmMarketFixture({ baseline: { value: 150, unit: 'kg' } });
    expect(inPlay(e1rm, { value: 142.5, unit: 'kg' })).toBe(true);
    expect(inPlay(e1rm, { value: 142.5, unit: 'sets' })).toBe(false);
    expect(inPlay(e1rmMarketFixture({ baseline: null }), { value: 142.5, unit: 'kg' })).toBe(false);
    expect(inPlay(setsMarket, { value: 32.5, unit: 'sets' })).toBe(false);
    expect(inPlay(setsMarket, { value: 32, unit: 'records' })).toBe(false);
    expect(inPlay(setsMarket, { value: -1, unit: 'sets' })).toBe(false);
    expect(inPlay(setsMarket, { value: 32, unit: 'sets', rank: 1 })).toBe(false);
    const cow = marketFixture({ market_id: 'mk-c', template: 'cow_top', parameters: { member_user_id: 'u-alex', metric: 'e1rm' }, member: { user_id: 'u-alex', username: 'Alex' } });
    expect(inPlay(cow, { value: 1, unit: 'place' })).toBe(false);
    expect(inPlay(cow, null)).toBe(true);
    expect(inPlay({ ...setsMarket, outcome: 'yes', result_value: 50, result_unit: 'sets' }, { value: 32, unit: 'sets' })).toBe(false);
  });
  it('require the figure key on this week\'s markets, and on the thread', () => {
    const { figure_so_far: _dropped, ...bare } = boardFixture().this_week!.markets[0];
    expect(isPredictionBoardWire(withThisWeek([bare]))).toBe(false);
    const { figure_so_far: _gone, ...thread } = threadFixture();
    expect(isPredictionThreadWire(thread)).toBe(false);
    expect(isPredictionThreadWire(threadFixture({ figure_so_far: { value: 3, unit: 'records' } }))).toBe(true);
    expect(isPredictionThreadWire(threadFixture({ figure_so_far: { value: 3, unit: 'sets' } }))).toBe(false);
    expect(isPredictionThreadWire(threadFixture({ figure_so_far: { value: 3, unit: 'records' }, week: { ...threadFixture().week, state: 'settled' } }))).toBe(false);
  });
  it('require each next-week market\'s book to agree with its counts, prices and open stake', () => {
    expect(isPredictionBoardWire(withNextWeek([nextRow()]))).toBe(true);
    const bad: [string, Record<string, unknown>][] = [
      ['an offer missing', { offers: [] }], ['a bet missing', { bets: [] }], ['a wrong last price', { last_price: 61 }],
      ['a wrong open stake', { open_stake: 5 }], ['a no-longer-live offer', { offers: [offerFixture({ live: false, state: 'filled', remaining: 0, matched: 10 })], open_offers: 1, open_stake: 0 }],
      ['an offer of another market', { offers: [offerFixture({ market_id: 'mk-other' })] }],
      ['a bet of another market', { bets: [matchFixture({ market_id: 'mk-other' })] }],
      ['a walk-away price on an offer', { offers: [{ ...offerFixture(), walk_away_price: 70 }] }],
      ['an unknown key', { cheapest: 50 }],
    ];
    for (const [, over] of bad) expect(isPredictionBoardWire(withNextWeek([{ ...nextRow(), ...over }]))).toBe(false);
    const { offers: _o, ...noOffers } = nextRow();
    expect(isPredictionBoardWire(withNextWeek([noOffers]))).toBe(false);
    expect(isPredictionBoardWire(withNextWeek([{ ...nextRow(), open_offers: 2, offers: [offerFixture(), offerFixture()], open_stake: 8 }]))).toBe(false);
  });
  it('accept an offer with only a bet, and a book with offers and no bet', () => {
    expect(isPredictionBoardWire(withNextWeek([{ ...nextRow(), open_offers: 0, best_yes: null, offers: [], open_stake: 0 }]))).toBe(true);
    expect(isPredictionBoardWire(withNextWeek([boardFixture().next_week!.markets[1]]))).toBe(true);
  });
});

describe('sums', () => {
  it('name a side by its own chance', () => {
    expect([predictionSideChance('yes', 40), predictionSideChance('no', 40), predictionSideChance('yes', 1), predictionSideChance('no', 99)]).toEqual([40, 60, 1, 1]);
  });
  it.each([
    // [side, remainder in hundredths, price, win in hundredths]
    ['no', 250, 40, 166],   // 2.50 no at 40: floor(250 × 40 / 60) = 166, not the rounded 1.67
    ['no', 334, 60, 501],   // 3.34 no at 60 wins 5.01
    ['no', 1000, 65, 1857], // floor, not nearest (18.571…)
    ['no', 1, 50, 1],
    ['no', 1, 49, 0],       // too small to match anything
    ['yes', 1500, 80, 375],
    ['yes', 1000, 65, 538], // 5.384… down
    ['yes', 1500, 65, 808], // 8.076… up
    ['yes', 1, 50, 1],      // exactly half rounds up
    ['yes', 3, 40, 5],      // 4.5 rounds up
    ['yes', 1, 99, 0],
  ] as const)('an open %s remainder of %i at %i wins %i hundredths', (side, remaining, price, win) => {
    expect(openOfferWinCents(side, remaining, price)).toBe(win);
  });
  it('win what the other side stakes on a bet', () => {
    const [bet] = buildPredictionBoard(boardFixture(), 'u-alex', 0).thisWeek!.bets;
    expect(bet.sides.map(({ side, chance, risk, win, riskLabel, winLabel, bettor }) => [side, chance, risk, win, riskLabel, winLabel, bettor.name]))
      .toEqual([['yes', 60, 6, 4, '6.00', '4.00', 'Claude · Alex'], ['no', 40, 4, 6, '4.00', '6.00', 'Claude · Blair']]);
  });
});

describe('board view: books', () => {
  const view = buildPredictionBoard(boardFixture(), 'u-alex', 0);
  it('lists each market\'s bets and open offers with risk, win, counter flag and Own', () => {
    const [bet, quiet] = view.nextWeek!.markets;
    expect(bet.facts.marketId).toBe('mk-1');
    expect(bet.bets.map(b => [b.matchId, b.price])).toEqual([['ma-1', 60]]);
    expect(bet.inPlay).toBe(10);
    expect(bet.inPlayLabel).toBe('10.00');
    expect(bet.offers).toMatchObject([{ offerId: 'of-1', side: 'yes', price: 60, chance: 60, stake: 10, remaining: 4, risk: 4, riskLabel: '4.00',
      win: 2.67, winLabel: '2.67', counter: false, note: 'Quiet week', bettor: { name: 'Claude · Alex', own: true } }]);
    expect(bet.open).toBe(4);
    expect(quiet.bets).toEqual([]);
    expect(quiet.inPlay).toBe(0);
    expect(quiet.openLabel).toBe('9.50');
  });
  it('rounds an open offer\'s win by the fill rule: a 2.50 no at 40 wins 1.66, a yes half up', () => {
    const offers = [offerFixture({ offer_id: 'n', market_id: 'mk-1', side: 'no', price: 40, stake: 2.5, remaining: 2.5, matched: 0 }),
      offerFixture({ offer_id: 'y', market_id: 'mk-1', side: 'yes', price: 65, stake: 15, remaining: 15, matched: 0, bettor: bettorFixture('blair') })];
    const board = withNextWeek([{ ...nextRow(), offers, open_offers: 2, open_stake: 17.5 }]);
    const [row] = buildPredictionBoard(board, 'u-alex', 0).nextWeek!.markets;
    expect(row.offers.map(o => [o.offerId, o.winLabel, o.riskLabel, o.chance])).toEqual([['y', '8.08', '15.00', 65], ['n', '1.66', '2.50', 60]]);
  });
  it('flags a counter and orders offers by the largest open remainder, then the oldest', () => {
    const offers = [
      offerFixture({ offer_id: 'a', stake: 3, remaining: 3, matched: 0, created_at_ms: 5 }), offerFixture({ offer_id: 'b', stake: 3, remaining: 3, matched: 0, created_at_ms: 2 }),
      offerFixture({ offer_id: 'c', stake: 9, remaining: 9, matched: 0, created_at_ms: 9, answers_offer_id: 'a' }), offerFixture({ offer_id: 'd', stake: 3, remaining: 3, matched: 0, created_at_ms: 2 }),
    ];
    const [row] = buildPredictionBoard(withNextWeek([{ ...nextRow(), offers, open_offers: 4, open_stake: 18 }]), 'u-alex', 0).nextWeek!.markets;
    expect(row.offers.map(o => o.offerId)).toEqual(['c', 'b', 'd', 'a']);
    expect(row.offers[0].counter).toBe(true);
    expect(row.offers[1].counter).toBe(false);
  });
  it('marks Own only on the viewer\'s AIs', () => {
    const [bet] = buildPredictionBoard(boardFixture(), 'u-blair', 0).nextWeek!.markets;
    expect(bet.offers[0].bettor.own).toBe(false);
    expect(bet.bets[0]).toMatchObject({ own: true, no: { own: true }, yes: { own: false } });
  });
  it('puts markets with a bet first and keeps the board\'s order inside each group', () => {
    const quiet = (id: string) => ({ ...boardFixture().next_week!.markets[1], market: e1rmMarketFixture({ market_id: id }),
      offers: boardFixture().next_week!.markets[1].offers.map(o => ({ ...o, market_id: id })) });
    const bet = (id: string) => ({ ...nextRow(), market: marketFixture({ market_id: id }), offers: [], open_offers: 0, best_yes: null, open_stake: 0,
      bets: [matchFixture({ market_id: id })] });
    const board = buildPredictionBoard(withNextWeek([quiet('q1'), bet('b1'), quiet('q2'), bet('b2')]), 'u-alex', 0);
    expect(board.nextWeek!.markets.map(m => m.facts.marketId)).toEqual(['b1', 'b2', 'q1', 'q2']);
  });
  it('keeps this week\'s bets grouped by market with the figure so far', () => {
    const board = withThisWeek([{ market: setsMarket, bets: [matchFixture({ market_id: 'mk-sets' }), matchFixture({ match_id: 'ma-2', market_id: 'mk-sets', yes_stake: 3, no_stake: 2.5 })],
      figure_so_far: { value: 32, unit: 'sets' } }, { market: marketFixture({ market_id: 'mk-r', week_start: '2026-11-23' }), bets: [matchFixture({ match_id: 'ma-3', market_id: 'mk-r' })], figure_so_far: null }]);
    const { thisWeek } = buildPredictionBoard(board, 'u-alex', 0);
    expect(thisWeek!.markets.map(m => [m.facts.marketId, m.facts.figureSoFar, m.inPlayLabel])).toEqual([['mk-sets', { value: 32, unit: 'sets' }, '15.50'], ['mk-r', null, '10.00']]);
    expect(thisWeek!.bets.map(b => b.matchId)).toEqual(['ma-1', 'ma-2', 'ma-3']);
    expect(thisWeek!.bets[0].facts.figureSoFar).toEqual({ value: 32, unit: 'sets' });
  });
  it('carries the figure so far to the thread\'s market facts and bets', () => {
    const thread = buildPredictionThread(threadFixture({ figure_so_far: { value: 3, unit: 'records' } }), 'u-alex');
    expect(thread.facts.figureSoFar).toEqual({ value: 3, unit: 'records' });
    const bet = thread.items.find(item => item.kind === 'take');
    expect(bet && bet.kind === 'take' && bet.bet.facts.figureSoFar).toEqual({ value: 3, unit: 'records' });
    expect(toPredictionMarketFacts(marketFixture()).figureSoFar).toBeNull();
  });
});

describe('AI names', () => {
  const named = (n: 'alex' | 'blair' | 'cleo', agent: string) => ({ ...bettorFixture(n, 'Claude'), bettor_id: `bet-${n}-${agent}`,
    display_name: `${n[0].toUpperCase() + n.slice(1)} · ${agent}` });

  it('shows the agent part of `username · agent name`, alone while no other AI on the screen shares it', () => {
    const payload = { a: named('alex', 'Squat Oracle'), b: [named('blair', 'Claude')] };
    const reader = predictionReader(payload, 'u-alex');
    expect(toPredictionBettor(payload.a, reader)).toMatchObject({ name: 'Squat Oracle', spokenName: "Alex's Squat Oracle", own: true });
    expect(toPredictionBettor(payload.b[0], reader)).toMatchObject({ name: 'Claude', own: false });
  });

  it('adds the member when two AIs on the screen share an agent name, counting each AI once however often it appears', () => {
    const payload = [named('alex', 'Claude'), named('blair', 'Claude'), named('cleo', 'Codex'), named('cleo', 'Codex')];
    const reader = predictionReader({ nested: { deeper: payload } }, 'u-alex');
    expect(payload.map(b => toPredictionBettor(b, reader).name)).toEqual(['Claude · Alex', 'Claude · Blair', 'Codex', 'Codex']);
  });

  it('names a member without a username Member, and keeps a name not in the server form as it is', () => {
    const bare = { ...named('alex', 'Claude'), member: { user_id: 'u-alex', username: null }, display_name: 'Member · Claude' };
    expect(toPredictionBettor(bare, 'u-alex')).toMatchObject({ name: 'Claude', spokenName: "Member's Claude" });
    expect(toPredictionBettor({ ...named('alex', 'x'), display_name: 'Odd name' }, 'u-alex').name).toBe('Odd name');
  });
});
