import { evaluateCompetitionGraph, type CompetitionEvaluationGraph,
  type CompetitionSourceSet } from '@/src/groups/competition-evaluation';
import { scoreCompetitionPerformance } from '@/src/groups/competition-score';

const source: CompetitionSourceSet = {
  member_user_id: 'member-a', session_id: 'session', session_exercise_id: 'block',
  exercise_definition_id: 'pull-up', set_id: 'set', weight_value: '20', reps_value: '5',
  set_type: 'rir_1', performance_status: null, live: true, counting: true,
  source_load_input_mode: 'total_load', body_weight_kg: 80, body_weight_source: 'reading',
  body_weight_measurement_id: 'reading', body_weight_measured_at_ms: 1000,
  achieved_at_ms: 2000, exercise_order_index: 1, set_order_index: 2, set_created_at_ms: 3000,
  observed_set_pin: 'private-observation', reading_pin: 'private-reading',
  fingerprints: { volume: 'volume-pin', e1rm: 'rm-pin' },
};
const graph: CompetitionEvaluationGraph = {
  contract_version: 4, group_id: 'group', group_exercise_id: 'comparison',
  name: 'Pull-up', source_token: 'source-hash', sets: [source],
  rules: { load_input_mode: 'total_load', bodyweight_calculations_enabled: true,
    bodyweight_contribution: 1, default_metric: 'e1rm', rules_revision: 7 },
};
const evaluate = (change: Partial<CompetitionSourceSet>) => evaluateCompetitionGraph({ ...graph, sets: [{ ...source, ...change }] });

it('publishes the unaffected metric and an explicit overflow for a working-set aggregator', () => {
  const extreme = { ...source, weight_value: `1${'0'.repeat(307)}`, reps_value: '2' };
  const ordinary = { ...graph, rules: { ...graph.rules, bodyweight_calculations_enabled: false } };
  const result = evaluateCompetitionGraph({ ...ordinary, sets: [extreme] });
  expect(result.scores).toEqual([]);
  expect(result.score_exceptions).toEqual([
    { member_user_id: 'member-a', set_id: 'set', metric: 'volume', value: 2e307 },
    { member_user_id: 'member-a', set_id: 'set', metric: 'e1rm', value: null },
  ]);
  expect(evaluateCompetitionGraph({ ...ordinary, sets: [{ ...extreme, set_type: 'warm_up' }] }).score_exceptions).toEqual([]);
  expect(evaluateCompetitionGraph({ ...ordinary, sets: [{ ...extreme, counting: false }] }).score_exceptions).toEqual([]);
});

it('publishes the complete versioned service evaluation with unrounded shared-kernel scores', () => {
  const result = evaluateCompetitionGraph({ ...graph,
    sets: [Object.assign({}, source, { source_mode_generation: 3 })] });
  expect(result).toMatchObject({ contract_version: 4, group_id: 'group', group_exercise_id: 'comparison',
    rules_revision: 7, source_token: 'source-hash' });
  const expected = scoreCompetitionPerformance({ weightValue: '20', repsValue: '5', performanceStatus: null,
    live: true, source: { loadInputMode: 'total_load' }, bodyWeightKg: 80, bodyWeightSource: 'reading',
    bodyWeightMeasurementId: 'reading', bodyWeightMeasuredAt: new Date(1000) }, {
    name: 'Pull-up', loadInputMode: 'total_load', bodyweightCalculationsEnabled: true,
    bodyweightContribution: 1, defaultMetric: 'e1rm' });
  expect(result.scores.map(({ metric, value, unit }) => ({ metric, value, unit }))).toEqual(expected);
  expect(result.scores[1].value).not.toEqual(Number(result.scores[1].value.toFixed(6)));
  expect(result.scores).toEqual([
    expect.objectContaining({ metric: 'volume', value: 625, unit: 'percent_bw_reps', fingerprint: 'volume-pin' }),
    expect.objectContaining({ metric: 'e1rm', unit: 'percent_bw', fingerprint: 'rm-pin' }),
  ]);
  expect(result.scores[0]).toMatchObject({ member_user_id: 'member-a', set_id: 'set', counting: true, working: true,
    achieved_at_ms: 2000, exercise_order_index: 1, set_order_index: 2, set_created_at_ms: 3000,
    performance: { weight_value: '20', reps_value: '5', reps: 5 } });
  // Raw kg is service-only audit, not a public projection; reading/pin facts never copy into it.
  expect(JSON.stringify(result)).not.toMatch(/private-observation|private-reading|observed_set_pin|reading_pin|body_weight|source_mode_generation/);
});

it('compares two members by relative physical load, independently of source/target distribution', () => {
  const result = evaluateCompetitionGraph({ ...graph, sets: [source,
    { ...source, member_user_id: 'member-b', source_load_input_mode: 'per_side_load', body_weight_kg: 120 }] });
  const values = result.scores.filter(score => score.metric === 'volume');
  expect(values.map(score => score.value)).toEqual([625, (160 * 5) / 120 * 100]);
  expect(evaluateCompetitionGraph({ ...graph, rules: { ...graph.rules, load_input_mode: 'per_side_load' } })
    .scores.map(score => score.value)).toEqual(evaluateCompetitionGraph(graph).scores.map(score => score.value));
});

it.each([['total_load', '20'], ['per_side_load', '10']] as const)(
  'rescores an old %s winner separately before comparing a genuine decrease', (source_load_input_mode, weight_value) => {
    const previous = { member_user_id: source.member_user_id, set_id: source.set_id, fingerprint: 'old-winner', metric: 'volume' as const,
      performance: { ...source, source_load_input_mode, weight_value, reps_value: '8', reps: 8 } };
    const result = evaluateCompetitionGraph({ ...graph,
      rules: { ...graph.rules, bodyweight_calculations_enabled: false, load_input_mode: 'per_side_load' },
      sets: [{ ...source, source_load_input_mode, weight_value: source_load_input_mode === 'total_load' ? '18' : '9', reps_value: '8' }], ordinary_baselines: [previous],
    });
    expect(result.baseline_scores).toEqual([{ metric: 'volume', value: 160, unit: 'kg_reps',
      member_user_id: source.member_user_id, set_id: source.set_id, fingerprint: 'old-winner' }]);
    expect(result.scores[0]).toMatchObject({ metric: 'volume', value: 144, fingerprint: 'volume-pin' });
    expect(previous.performance.weight_value).toBe(weight_value);
  });

it('does not inspect ordinary baseline snapshots during normalized evaluation', () => {
  const previous = { member_user_id: source.member_user_id, set_id: source.set_id, fingerprint: 'old-winner', metric: 'volume' as const,
    get performance(): never { throw new Error('absolute snapshot read'); } };
  expect(evaluateCompetitionGraph({ ...graph, ordinary_baselines: [previous] }).baseline_scores).toEqual([]);
});

it('calibrates previous Volume and 1RM to the current member source mode before a new lift', () => {
  const performance = { ...source, weight_value: '10', reps_value: '8', reps: 8,
    source_load_input_mode: 'per_side_load' as const };
  const result = evaluateCompetitionGraph({ ...graph,
    rules: { ...graph.rules, bodyweight_calculations_enabled: false },
    sets: [{ ...source, member_user_id: 'other', source_load_input_mode: 'per_side_load' },
      { ...source, weight_value: '10', reps_value: '8' },
      { ...source, set_id: 'new', weight_value: '11', reps_value: '8' }],
    ordinary_baselines: (['volume', 'e1rm'] as const).map(metric => ({
      member_user_id: source.member_user_id, set_id: source.set_id, metric, fingerprint: `old-${metric}`, performance,
    })),
  });
  expect(result.baseline_scores[0]).toMatchObject({ metric: 'volume', value: 80 });
  const improved = result.scores.filter(score => score.member_user_id === source.member_user_id && score.set_id === 'new');
  expect(improved[0]).toMatchObject({ metric: 'volume', value: 88 });
  expect(improved[1].value).toBeGreaterThan(result.baseline_scores[1].value);
  expect(performance.source_load_input_mode).toBe('per_side_load');
});

it.each([{ bodyweight_calculations_enabled: false }, { bodyweight_contribution: 0 }])(
  'never touches private source fields under ordinary rules %p', change => {
    const row = { ...source };
    for (const key of ['body_weight_kg','body_weight_source','body_weight_measurement_id','body_weight_measured_at_ms']) {
      Object.defineProperty(row, key, { get: () => { throw new Error('private lookup'); } });
    }
    const result = evaluateCompetitionGraph({ ...graph, rules: { ...graph.rules, ...change, load_input_mode: 'per_side_load' }, sets: [row] });
    expect(result.scores[0]).toMatchObject({ metric: 'volume', value: 100, unit: 'kg_reps' });
    expect(result.scores[1].unit).toBe('kg');
  });

it.each([{ body_weight_kg: null }, { body_weight_kg: NaN }, { body_weight_kg: Infinity },
  { body_weight_source: 'unknown' }, { body_weight_measurement_id: null },
  { body_weight_measured_at_ms: NaN }, { live: false }, { performance_status: 'planned' }])(
  'omits both dependent scores for %p', change => expect(evaluate(change).scores).toEqual([]));

it.each([null, 'rir_0', 'unknown'])('retains shared working-set eligibility for %p', setType => {
  expect(evaluate({ set_type: setType }).scores.every(score => score.working)).toBe(true);
});

it('keeps warm-up/unlinked observations available for validation without ranking them', () => {
  expect(evaluate({ set_type: 'warm_up', counting: false }).scores).toEqual(
    evaluateCompetitionGraph(graph).scores.map(score => ({ ...score, working: false, counting: false })));
});

it('fails whole publication on unsupported rules, incomplete sources, missing pins or duplicate identity', () => {
  for (const changed of [
    { ...graph, contract_version: 5 }, { ...graph, source_token: '' },
    { ...graph, rules: { ...graph.rules, rules_revision: 0 } },
    { ...graph, rules: { ...graph.rules, default_metric: 'weight' } },
    { ...graph, sets: [source, source] },
  ]) expect(() => evaluateCompetitionGraph(changed as CompetitionEvaluationGraph)).toThrow();
  expect(() => evaluate({ fingerprints: {} })).toThrow('fingerprint');
  expect(() => evaluate({ counting: undefined } as unknown as CompetitionSourceSet)).toThrow('eligibility');
  expect(() => evaluate({ set_type: undefined } as unknown as CompetitionSourceSet)).toThrow('set type');
});


it('publishes no strength or certification candidate for a hold, even with malformed reps', () => {
  for (const reps_value of ['', '5']) {
    const hold = { ...source, recording_mode: 'hold' as const, duration_sec: 38, reps_value };
    Object.defineProperty(hold, 'body_weight_kg', { get: () => { throw new Error('private lookup'); } });
    expect(evaluateCompetitionGraph({ ...graph, sets: [hold] }).scores).toEqual([]);
  }
});

describe('a delta evaluation scores the sets it ships exactly as the whole graph scores them', () => {
  const members = ['member-a', 'member-b', 'member-c'];
  const whole: CompetitionSourceSet[] = members.flatMap((member_user_id, m) => [0, 1, 2].map(n => ({
    ...source, member_user_id, set_id: `set-${n}`, weight_value: String(20 + 5 * m + n), reps_value: String(3 + n),
    source_load_input_mode: m === 1 ? 'per_side_load' as const : 'total_load' as const,
    body_weight_kg: 70 + 10 * m, set_type: n === 0 ? 'warm_up' : 'rir_1', counting: n !== 0,
    fingerprints: { volume: `volume-${m}-${n}`, e1rm: `rm-${m}-${n}` },
  })));
  const baselines = members.map(member_user_id => ({ member_user_id, set_id: 'set-1', metric: 'volume' as const,
    fingerprint: `old-${member_user_id}`, performance: { ...source, member_user_id, weight_value: '15', reps_value: '6', reps: 6 } }));
  const key = (row: { member_user_id: string; set_id: string }) => `${row.member_user_id}/${row.set_id}`;

  it.each([
    ['one logged set', ['member-b/set-2']],
    ['a member\'s whole reach', ['member-c/set-0', 'member-c/set-1', 'member-c/set-2']],
    ['sets of two members', ['member-a/set-1', 'member-c/set-0']],
  ])('%s', (_name, keys) => {
    for (const rules of [graph.rules, { ...graph.rules, bodyweight_calculations_enabled: false, load_input_mode: 'per_side_load' as const }]) {
      const full = evaluateCompetitionGraph({ ...graph, rules, sets: whole, ordinary_baselines: baselines });
      const shipped = whole.filter(row => keys.includes(key(row)));
      const shippedMembers = new Set(shipped.map(row => row.member_user_id));
      const partial = evaluateCompetitionGraph({ ...graph, rules, sets: shipped,
        ordinary_baselines: baselines.filter(row => shippedMembers.has(row.member_user_id)) });
      expect(partial.scores).toEqual(full.scores.filter(score => keys.includes(key(score))));
      expect(partial.baseline_scores).toEqual(full.baseline_scores.filter(score => shippedMembers.has(score.member_user_id)));
    }
  });
});
