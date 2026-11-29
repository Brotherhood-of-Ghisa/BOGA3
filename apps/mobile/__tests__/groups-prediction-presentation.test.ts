import {
  PREDICTION_OUTCOME_LABELS, predictionBetDetail, predictionSettledCaption, predictionBoardDetail, predictionClosesIn, predictionFigure,
  predictionFigureSoFar, predictionHistoryHref, predictionMarketHref, predictionSideText, predictionStatement, predictionThreadLine,
  predictionWeekLabel, predictionWeekSpoken,
} from '@/src/groups/prediction-presentation';
import { buildPredictionBoard, buildPredictionThread, toPredictionMarketFacts, type PredictionMarketFacts } from '@/src/groups/prediction-view-model';
import { bettorFixture, boardFixture, e1rmMarketFixture, marketFixture, matchFixture, offerFixture, threadFixture } from './helpers/prediction-fixtures';

const facts = (over: Parameters<typeof marketFixture>[0] = {}): PredictionMarketFacts => toPredictionMarketFacts(marketFixture(over));
const alex = { user_id: 'u-alex', username: 'Alex' };
const GENDERED = /\b(he|she|his|her|hers|him|himself|herself)\b/i;

describe('statements from template parameters', () => {
  it.each<[string, PredictionMarketFacts, string]>([
    ['an e1RM line names the member, the line and the exercise', toPredictionMarketFacts(e1rmMarketFixture({ parameters: { group_exercise_id: 'ge1', line: 100, member_user_id: 'u-alex' } })), 'Alex beats 100% of their squat best'],
    ['an e1RM line keeps a fractional step', toPredictionMarketFacts(e1rmMarketFixture({ parameters: { group_exercise_id: 'ge1', line: 97.5, member_user_id: 'u-alex' } })), 'Alex beats 97.5% of their squat best'],
    ['an e1RM line keeps an acronym in the exercise name', toPredictionMarketFacts(e1rmMarketFixture({ exercise_name: 'OHP' })), 'Alex beats 102.5% of their OHP best'],
    ['an e1RM line lower-cases a plain exercise name', toPredictionMarketFacts(e1rmMarketFixture({ exercise_name: 'Back Squat' })), 'Alex beats 102.5% of their back squat best'],
    ['working sets', facts({ template: 'sets_line', parameters: { line: 40, member_user_id: 'u-alex' }, member: alex }), 'Alex logs 40+ sets'],
    ['group records', facts({ template: 'records_line', parameters: { line: 3 } }), 'Group sets 3+ records'],
    ['a CoW top', facts({ template: 'cow_top', parameters: { member_user_id: 'u-alex', metric: 'e1rm' }, member: alex }), 'Alex tops the CoW 1RM'],
    ['a CoW top on volume', facts({ template: 'cow_top', parameters: { member_user_id: 'u-alex', metric: 'volume' }, member: alex }), 'Alex tops the CoW volume'],
    ['a CoW top on improvement', facts({ template: 'cow_top', parameters: { member_user_id: 'u-alex', metric: 'improvement' }, member: alex }), 'Alex tops the CoW improvement'],
    ['a lead change', facts({ template: 'lead_change', parameters: { group_exercise_id: 'ge1', metric: 'e1rm' }, exercise_name: 'Squat' }), 'The squat 1RM lead changes hands'],
    ['a hold lead change', facts({ template: 'lead_change', parameters: { group_exercise_id: 'ge1', metric: 'seconds' }, exercise_name: 'Plank' }), 'The plank time lead changes hands'],
  ])('%s', (_label, input, expected) => {
    expect(predictionStatement(input)).toBe(expected);
    expect(predictionStatement(input)).not.toMatch(GENDERED);
  });

  it('falls back to neutral words when the member or exercise is unknown', () => {
    expect(predictionStatement({ ...facts({ template: 'sets_line', parameters: { line: 5, member_user_id: 'u-x' }, member: null }), memberName: null })).toBe('A member logs 5+ sets');
    const e1rm = { ...toPredictionMarketFacts(e1rmMarketFixture()), memberName: null, exerciseName: null };
    expect(predictionStatement(e1rm)).toBe('A member beats 102.5% of their exercise best');
    const lead = { ...toPredictionMarketFacts(e1rmMarketFixture()), template: 'lead_change' as const, exerciseName: null, metric: 'weird' };
    expect(predictionStatement(lead)).toBe('The exercise score lead changes hands');
    expect(Object.values([lead, e1rm]).map(predictionStatement).join(' ')).not.toMatch(GENDERED);
  });

  it('never uses a gendered pronoun whatever the member is called', () => {
    for (const name of ['Dino', 'Sam', 'Alex']) {
      for (const input of [
        facts({ template: 'sets_line', parameters: { line: 10, member_user_id: 'u' }, member: { user_id: 'u', username: name } }),
        toPredictionMarketFacts(e1rmMarketFixture({ member: { user_id: 'u-alex', username: name } })),
        facts({ template: 'cow_top', parameters: { member_user_id: 'u', metric: 'volume' }, member: { user_id: 'u', username: name } }),
      ]) expect(predictionStatement(input)).not.toMatch(GENDERED);
    }
  });
});

describe('the current figure', () => {
  it('is an e1RM line target while the market is open and the baseline known', () => {
    const open = toPredictionMarketFacts(e1rmMarketFixture({ parameters: { group_exercise_id: 'ge1', line: 105, member_user_id: 'u-alex' }, baseline: { value: 100, unit: 'kg' } }));
    expect(predictionFigure(open)).toBe('Target 105.0');
    expect(predictionFigure(toPredictionMarketFacts(e1rmMarketFixture({ baseline: { value: 100, unit: '%BW' }, parameters: { group_exercise_id: 'ge1', line: 100, member_user_id: 'u-alex' } })))).toBe('Target 100.0 %BW');
  });
  it('is unknown before the baseline freezes and for the other templates', () => {
    expect(predictionFigure(toPredictionMarketFacts(e1rmMarketFixture()))).toBeNull();
    expect(predictionFigure(facts())).toBeNull();
  });
  it.each<[string, number, string, string]>([
    ['sets', 42, 'sets', '42 sets'], ['records', 3, 'records', '3 records'], ['lead_changes', 1, 'lead_changes', '1 lead changes'],
    ['place', 1, 'place', 'Place 1'], ['an e1RM best', 104.25, 'kg', 'Best 104.3'], ['a bodyweight best', 140.5, '%BW', 'Best 140.5 %BW'],
  ])('is the settled figure for %s', (_label, value, unit, expected) => {
    expect(predictionFigure(facts({ outcome: 'yes', result_value: value, result_unit: unit }))).toBe(expected);
  });
  it('is absent for a void market that settled on nothing', () => {
    expect(predictionFigure(facts({ outcome: 'void' }))).toBeNull();
  });
});

describe('captions and routes', () => {
  it.each<[number, string]>([
    [3 * 86_400_000 + 4 * 3_600_000 + 59_000, 'Closes in 3d 4h'], [2 * 3_600_000 + 20 * 60_000, 'Closes in 2h 20m'], [12 * 60_000, 'Closes in 12m'],
    [59_000, 'Closing'], [0, 'Closing'], [-5_000, 'Closing'],
  ])('closes in %d ms reads %s', (ms, expected) => expect(predictionClosesIn(1_000_000 + ms, 1_000_000)).toBe(expected));
  it('names a week as a calendar-week heading, and speaks it in full numeric dates', () => {
    expect(predictionWeekLabel('2026-11-30', 'DD-MM-YYYY')).toBe('30 Nov – 6 Dec 2026');
    expect(predictionWeekLabel('2026-11-30', 'MM-DD-YYYY')).toBe('Nov 30 – Dec 6 2026');
    expect(predictionWeekSpoken('2026-11-30', 'DD-MM-YYYY')).toBe('30-11-2026 – 06-12-2026');
  });
  it('routes to the thread and to history, encoding ids', () => {
    expect(predictionMarketHref('g 1', 'm/1')).toBe('/group/g%201/predictions/m%2F1');
    expect(predictionHistoryHref('g1')).toBe('/group/g1/predictions/history');
  });
  it('labels outcomes', () => expect(PREDICTION_OUTCOME_LABELS).toEqual({ yes: 'Yes', no: 'No', void: 'Void' }));
});

describe('board and bet lines', () => {
  it('counts offers and bets and gives the best prices, pluralising', () => {
    expect(predictionBoardDetail({ openOffers: 3, matchedBets: 1, bestYes: 60, bestNo: 55 })).toBe('3 offers · 1 bet · Yes 60% · No 45%');
    expect(predictionBoardDetail({ openOffers: 1, matchedBets: 2, bestYes: null, bestNo: null })).toBe('1 offer · 2 bets');
    expect(predictionBoardDetail({ openOffers: 0, matchedBets: 0, bestYes: null, bestNo: null })).toBe('');
  });
  it('describes a matched bet', () => {
    const [bet] = buildPredictionBoard(boardFixture(), 'u-alex', 0).thisWeek!.bets;
    expect(predictionBetDetail(bet)).toBe('Yes 60% Alex · Claude · No 40% Blair · Claude · 6.00 / 4.00');
  });
});

describe('settled caption', () => {
  const settled = (over: Parameters<typeof marketFixture>[0]) => facts({ outcome: 'no', ...over });
  it('names the outcome and the figure that settled each market type', () => {
    expect(predictionSettledCaption(settled({ template: 'sets_line', parameters: { line: 45, member_user_id: 'u-alex' }, member: alex, result_value: 38, result_unit: 'sets' }))).toBe('No won · 38 sets');
    expect(predictionSettledCaption(settled({ outcome: 'yes', result_value: 4, result_unit: 'records' }))).toBe('Yes won · 4 records');
    expect(predictionSettledCaption(settled({ template: 'lead_change', parameters: { group_exercise_id: 'ge1', metric: 'e1rm' }, result_value: 2, result_unit: 'lead_changes' }))).toBe('No won · 2 lead changes');
    expect(predictionSettledCaption(settled({ template: 'cow_top', parameters: { member_user_id: 'u-alex', metric: 'e1rm' }, result_value: 2, result_unit: 'place' }))).toBe('No won · Place 2');
  });
  it('adds an e1RM line\'s target, the baseline times the line, in the baseline\'s unit', () => {
    const e1rm = e1rmMarketFixture({ outcome: 'no', result_value: 150, result_unit: 'kg', parameters: { group_exercise_id: 'ge1', line: 120, member_user_id: 'u-alex' }, baseline: { value: 140, unit: 'kg' } });
    expect(predictionSettledCaption(toPredictionMarketFacts(e1rm))).toBe('No won · Best 150.0 · target 168.0');
    const bodyweight = e1rmMarketFixture({ outcome: 'yes', result_value: 130, result_unit: '%BW', parameters: { group_exercise_id: 'ge1', line: 100, member_user_id: 'u-alex' }, baseline: { value: 120, unit: '%BW' } });
    expect(predictionSettledCaption(toPredictionMarketFacts(bodyweight))).toBe('Yes won · Best 130.0 %BW · target 120.0 %BW');
  });
  it('keeps the outcome when the figure or baseline is unknown, and says a void market moved no points', () => {
    expect(predictionSettledCaption(settled({ result_value: null, result_unit: null }))).toBe('No won');
    expect(predictionSettledCaption(settled({ outcome: 'void' }))).toBe('Void · no points moved');
    expect(predictionSettledCaption(facts({ outcome: null }))).toBe('Not settled');
  });
});

describe('thread lines', () => {
  const thread = threadFixture({
    offers: [
      offerFixture({ offer_id: 'o1', created_at_ms: 1, note: 'Quiet week' }),
      offerFixture({ offer_id: 'o2', bettor: bettorFixture('blair'), side: 'no', price: 70, stake: 5, remaining: 0, matched: 0, released: 5, state: 'withdrawn', live: false, answers_offer_id: 'o1', note: null, created_at_ms: 2, released_at_ms: 3 }),
      offerFixture({ offer_id: 'o3', bettor: bettorFixture('cleo'), side: 'yes', price: 40, stake: 2.5, remaining: 0, matched: 0, released: 2.5, state: 'expired', live: false, note: null, created_at_ms: 4, released_at_ms: 5 }),
    ],
    matches: [matchFixture({ created_at_ms: 3 })], market: marketFixture({ outcome: 'yes', result_value: 4, result_unit: 'records' }),
  });
  const lines = buildPredictionThread(thread, 'u-alex').items.map(predictionThreadLine);
  it('reads an offer, a counter, a match, a withdrawal, an expiry and the result', () => {
    expect(lines.map(line => line.label)).toEqual([
      'Alex · Claude offered Yes 60%', 'Blair · Claude countered No 30%', 'Matched at Yes 60% · No 40%', 'Blair · Claude withdrew',
      'Cleo · Claude offered Yes 40%', "Cleo · Claude's offer expired", 'Result: Yes',
    ]);
    const byLabel = Object.fromEntries(lines.map(line => [line.label, line.detail]));
    expect(byLabel['Alex · Claude offered Yes 60%']).toBe('Stake 10.00');
    expect(byLabel['Blair · Claude countered No 30%']).toBe('Stake 5.00 · answers Yes 60%');
    expect(byLabel['Matched at Yes 60% · No 40%']).toBe('Alex · Claude Yes 6.00 · Blair · Claude No 4.00');
    expect(byLabel["Cleo · Claude's offer expired"]).toBe('Yes 40% · 2.50 released');
    expect(byLabel['Blair · Claude withdrew']).toBe('No 30% · 5.00 released');
    expect(byLabel['Result: Yes']).toBeNull();
  });
  it('a counter that answers an offer outside the thread omits the answered price', () => {
    const [counter] = buildPredictionThread(threadFixture({ offers: [offerFixture({ answers_offer_id: 'elsewhere', note: null })], matches: [] }), 'u-x').items;
    expect(predictionThreadLine(counter).detail).toBe('Stake 10.00');
  });
});

describe('side wording', () => {
  it('names a side by its own chance, from the price, never decimal odds', () => {
    expect([predictionSideText('yes', 40), predictionSideText('no', 40), predictionSideText('yes', 1), predictionSideText('no', 99)])
      .toEqual(['Yes 40%', 'No 60%', 'Yes 1%', 'No 1%']);
  });
  it('is the only side wording on every line the data layer words', () => {
    const board = buildPredictionBoard(boardFixture(), 'u-alex', 0);
    const thread = buildPredictionThread(threadFixture({
      offers: [offerFixture({ offer_id: 'o1', side: 'no', price: 40, created_at_ms: 1 }),
        offerFixture({ offer_id: 'o2', bettor: bettorFixture('blair'), side: 'yes', price: 40, answers_offer_id: 'o1', created_at_ms: 2 }),
        offerFixture({ offer_id: 'o3', bettor: bettorFixture('cleo'), side: 'no', price: 25, remaining: 0, matched: 0, released: 10, state: 'expired', live: false, created_at_ms: 3, released_at_ms: 4 })],
      matches: [matchFixture({ price: 40, created_at_ms: 3 })],
    }), 'u-alex');
    const lines = [
      ...thread.items.flatMap(item => { const line = predictionThreadLine(item); return [line.label, line.detail ?? '', line.spoken]; }),
      ...board.thisWeek!.bets.map(predictionBetDetail), ...board.nextWeek!.markets.map(predictionBoardDetail),
      predictionBoardDetail({ openOffers: 1, matchedBets: 0, bestYes: 40, bestNo: 40 }),
    ];
    const text = lines.join('\n');
    // A lower-case `no 40%` or `yes 60%` is the old price wording; an odds figure would read `2.5x` or `odds`.
    expect(text).not.toMatch(/\b(no|yes) \d+%/);
    expect(text).not.toMatch(/\bat \d+%/);
    expect(text).not.toMatch(/\d\.\d+x|\bodds\b/i);
    expect(text).not.toMatch(GENDERED);
    // Every `No n%` names the no side's chance: 100 minus the price it posted at.
    expect(predictionThreadLine(thread.items.find(i => i.kind === 'offer')!).label).toBe('Alex · Claude offered No 60%');
    expect(text).toContain('Blair · Claude countered Yes 40%');
  });
});

describe('figure so far', () => {
  const so = (figureSoFar: PredictionMarketFacts['figureSoFar']) => predictionFigureSoFar({ figureSoFar });
  it.each([
    [{ value: 32, unit: 'sets' }, '32 sets so far'], [{ value: 1, unit: 'sets' }, '1 set so far'], [{ value: 0, unit: 'sets' }, '0 sets so far'],
    [{ value: 3, unit: 'records' }, '3 records so far'], [{ value: 1, unit: 'records' }, '1 record so far'],
    [{ value: 2, unit: 'lead_changes' }, '2 lead changes so far'], [{ value: 1, unit: 'lead_changes' }, '1 lead change so far'],
    [{ value: 150, unit: 'kg' }, 'Best so far 150.0'], [{ value: 142.5, unit: 'kg' }, 'Best so far 142.5'],
    [{ value: 92.5, unit: '%BW' }, 'Best so far 92.5 %BW'], [{ value: 92.5, unit: 'percent_bw' }, 'Best so far 92.5 %BW'],
  ])('%j reads %s', (figure, caption) => expect(so(figure)).toBe(caption));
  it('is absent when there is no figure (before the week, once settled, cow_top, or no baseline)', () => expect(so(null)).toBeNull());
  it('is captioned so far and carries no pronoun', () => {
    for (const figure of [{ value: 3, unit: 'sets' }, { value: 3, unit: 'records' }, { value: 3, unit: 'lead_changes' }, { value: 100, unit: 'kg' }]) {
      expect(so(figure)).toMatch(/so far/);
      expect(so(figure)).not.toMatch(GENDERED);
    }
  });
  it('reads from a board\'s market facts for an in-play market', () => {
    const board = buildPredictionBoard(boardFixture({ this_week: { ...boardFixture().this_week!, markets: [{ ...boardFixture().this_week!.markets[0], figure_so_far: { value: 2, unit: 'records' } }] } }), 'u-alex', 0);
    expect(predictionFigureSoFar(board.thisWeek!.markets[0].facts)).toBe('2 records so far');
  });
});
