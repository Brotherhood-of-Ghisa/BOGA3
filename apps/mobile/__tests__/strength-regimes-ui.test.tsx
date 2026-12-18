import { act, fireEvent, render, renderHook, screen } from '@testing-library/react-native';
import { RmCurveContent } from '@/components/rm-curve/content';
import { periodLabel, selectedPeriod } from '@/components/rm-curve/regimes';
import { RmCurveChart } from '@/components/rm-curve/chart';
import { comparisonFigures } from '@/components/rm-curve/comparison';
import { curveGeometry } from '@/components/rm-curve/geometry';
import { buildRmCurveModel } from '@/src/rm-curve/model';
import type { RmCurveRow } from '@/src/data/rm-curve';
import { assessRegimes, assessSingleCurve, regimeCurve } from '@/src/strength-regimes/assessment';
import { fitStrengthRegimes, fitStrengthTrajectory, iterateStrengthRegimes, iterateStrengthTrajectory, prepareRegimePoints, FitWorkLimitError } from '@/src/strength-regimes/fit';
import { useRegimeAssessment } from '@/src/strength-regimes/use-assessment';
import { generateRegimeHistory } from './helpers/regime-reliability-research';
import { waveGraph } from './helpers/rm-curve-history';

const graph = waveGraph();
const query = { start: new Date(2026, 0, 1), end: new Date(2027, 0, 1), historyLookbackWeeks: 52 };
const model = () => buildRmCurveModel(graph, query);

afterEach(() => jest.useRealTimers());

it('pools gyms without duplicates and samples one qualifying set per visible session after effort selection', () => {
  const g = waveGraph(), first = g.rows.find(r => r.setOrder === 0 && r.completedAt >= query.start)!;
  g.rows.filter(r => r.sessionId === first.sessionId).forEach(r => { r.gymId = null; r.gymName = null; });
  first.setType = null;
  const all = buildRmCurveModel(g, query);
  const one = buildRmCurveModel(g, { ...query, gymId: 'synthetic-gym' });
  expect(all.observations.length).toBeGreaterThan(one.observations.length);
  expect(new Set(all.observations.map(p => p.setId)).size).toBe(all.observations.length);
  expect(all.inferenceSessions.find(s => s.sessionId === first.sessionId)?.selectedSet?.setId).toBeDefined();
  expect(one.inferenceSessions.some(s => s.sessionId === first.sessionId)).toBe(false);
  const filtered = buildRmCurveModel(g, { ...query, rir: 0 });
  expect(filtered.inferenceSessions).toHaveLength(new Set(filtered.observations.map(p => p.sessionId)).size);
  for (const s of filtered.inferenceSessions) {
    expect(s.selectedSet?.rir).toBe(0);
    expect(filtered.observations.some(p => p.setId === s.selectedSet?.setId)).toBe(true);
  }
});

function selectionGraph(rows: Partial<RmCurveRow>[]) {
  const base = graph.rows.find(r => r.completedAt >= query.start)!;
  return { definition: graph.definition, rows: rows.map((row, i) => ({ ...base,
    setId: `set-${i}`, blockOrder: 0, setOrder: i, weightValue: '100', repsValue: '1', setType: 'rir_0', ...row })) };
}

it('ranks by unrounded logged-rep 1RM rather than heaviest load or RIR-adjusted RM', () => {
  const m = buildRmCurveModel(selectionGraph([
    { weightValue: '100', setType: 'rir_4' },
    { weightValue: '89.999', repsValue: '5' },
    { weightValue: '90', repsValue: '5' },
  ]), query);
  expect(m.inferenceSessions[0].selectedSet).toEqual({ setId: 'set-2', reps: 5, rir: 0, load: 90 });
  expect(m.observations[0].analyticalTotalRm).toBeGreaterThan(m.observations[1].analyticalTotalRm);
  expect(m.observations).toHaveLength(3);
});

it('applies RIR before choosing the maximum across repeated exercise blocks', () => {
  const g = selectionGraph([
    { weightValue: '100', setType: 'rir_4' },
    { weightValue: '90', repsValue: '5' },
    { weightValue: '95', repsValue: '5', setType: 'rir_4', blockOrder: 1, setOrder: 0 },
  ]);
  expect(buildRmCurveModel(g, query).inferenceSessions[0].selectedSet?.setId).toBe('set-2');
  expect(buildRmCurveModel(g, { ...query, rir: 0 }).inferenceSessions[0].selectedSet?.setId).toBe('set-1');
  expect(buildRmCurveModel(g, { ...query, rir: 3 }).inferenceSessions).toEqual([]);
});

it('uses a later qualifying set when earlier sets are unusable and omits sessions without a qualifying set', () => {
  const m = buildRmCurveModel(selectionGraph([
    { weightValue: '1000', setType: null }, { weightValue: '1000', setType: 'unknown' },
    { weightValue: 'bad' }, { weightValue: '1000', setType: 'warm_up' },
    { performanceStatus: 'planned' }, { weightValue: '80' },
    { sessionId: 'missing-only', setType: null },
    { sessionId: 'future', completedAt: query.end },
    { sessionId: 'prior', completedAt: new Date(query.start.getTime() - 1) },
  ]), query);
  expect(m.inferenceSessions).toHaveLength(1);
  expect(m.inferenceSessions[0].selectedSet?.setId).toBe('set-5');
});

it('breaks exact 1RM ties by block, set order and binary set ID independently of input order', () => {
  const g = selectionGraph([
    { setId: 'later-block', blockOrder: 1, setOrder: 0 },
    { setId: 'later-set', setOrder: 1 }, { setId: 'b', setOrder: 0 }, { setId: 'a', setOrder: 0 },
  ]);
  expect(buildRmCurveModel(g, query).inferenceSessions[0].selectedSet?.setId).toBe('a');
  expect(buildRmCurveModel({ ...g, rows: g.rows.slice().reverse() }, query).inferenceSessions[0].selectedSet?.setId).toBe('a');
});

it.each(['fixed', 'joint'] as const)('preserves the reviewed %s fitter results across yielding boundaries and free strength increments', method => {
  const sessions = generateRegimeHistory('step10', 37201).sessions;
  const expected = fitStrengthRegimes(sessions, { method });
  const iterator = iterateStrengthRegimes(sessions, { method });
  let next = iterator.next(), chunks = 0;
  while (!next.done) { chunks++; next = iterator.next(); }
  expect(chunks).toBeGreaterThan(expected.noBreakFits.length + expected.cutProfile.length);
  expect(next.value).toEqual(expected);
  const assessment = assessRegimes(model(), expected);
  expect(assessment.evidence).toBe(expected.evidence);
  if (expected.status === 'fitted') {
    expect(assessment.boundary).toBe(expected.candidate!.rightTime);
    expect(assessment.curves.map(c => c.totalRm)).toEqual(expected.candidate!.controls);
    expect(assessment.message).toBe('Exploratory fit');
    expect(assessment.uncertainty).toEqual({ correctProbability: expected.candidate!.correctProbability, loadSd: expected.candidate!.loadSd });
  }
});

it('does not draw unsupported results, historical fallbacks or probability claims', () => {
  const m = model();
  const fit = fitStrengthRegimes(generateRegimeHistory('step10', 37201).sessions, { method: 'fixed' });
  expect(assessRegimes(m, { ...fit, status: 'unresolved' }).curves).toEqual([]);
  expect(assessRegimes(m, { ...fit, status: 'unresolved' }).uncertainty).toBeNull();
  expect(assessRegimes(m, { ...fit, status: 'insufficient' }).uncertainty).toBeNull();
  expect(assessRegimes(m, { ...fit, status: 'insufficient' }).message).toBe('More sessions needed');
  expect(assessSingleCurve({ ...m, inferenceSessions: [] }, 'fixed').curves).toEqual([]);
  const single = assessSingleCurve(m, 'fixed');
  expect(single.curves).toHaveLength(1);
  const plot = curveGeometry(m, 320, single.curves);
  expect(plot.lines).toHaveLength(1);
  expect(plot.lines[0].totalRm).not.toBe(m.reference.totalRm);
});

it.each(['fixed', 'joint'] as const)('exposes the same %s observation errors as the single-curve fit', method => {
  const m = model();
  const expected = fitStrengthTrajectory(prepareRegimePoints(m.inferenceSessions), 'constant', { method });
  const assessment = assessSingleCurve(m, method);
  expect(assessment.curves).toHaveLength(1);
  expect(assessment.uncertainty).toEqual({ correctProbability: expected.correctProbability, loadSd: expected.loadSd });
  expect(assessSingleCurve({ ...m, inferenceSessions: [] }, method).uncertainty).toBeNull();
});

it('cancels queued fits and never exposes another snapshot or method result', () => {
  jest.useFakeTimers();
  const m = model(), sparse = { ...m, inferenceSessions: [] };
  const hook = renderHook(({ current, method }: { current: ReturnType<typeof model>; method: 'fixed' | 'joint' }) => useRegimeAssessment(current, 'two', method),
    { initialProps: { current: m, method: 'fixed' as 'fixed' | 'joint' } });
  act(() => { jest.advanceTimersToNextTimer(); });
  hook.rerender({ current: sparse, method: 'joint' });
  expect(hook.result.current).toBeNull();
  act(() => { jest.runAllTimers(); });
  expect(hook.result.current?.data?.message).toBe('More sessions needed');
  expect(hook.result.current?.model).toBe(sparse);
  hook.rerender({ current: m, method: 'fixed' });
  expect(hook.result.current).toBeNull();
  hook.unmount();
  expect(jest.getTimerCount()).toBe(0);
});

it('contains fitting failure and retries on a new input snapshot without leaking an old curve', () => {
  jest.useFakeTimers();
  const m = model(), bad = { ...m, inferenceSessions: [{ sessionId: 'bad', time: 1,
    selectedSet: { setId: 'bad', reps: 1, rir: NaN, load: 10 } }] };
  const hook = renderHook(({current}: {current: ReturnType<typeof model>}) => useRegimeAssessment(current, 'one', 'fixed'), { initialProps: { current: bad } });
  act(() => { jest.runAllTimers(); });
  expect(hook.result.current?.error).toBe(true);
  expect(hook.result.current?.data).toBeNull();
  hook.rerender({ current: m });
  expect(hook.result.current).toBeNull();
  act(() => { jest.runAllTimers(); });
  expect(hook.result.current?.data?.curves).toHaveLength(1);
});

it('defaults to One curve and Parsimonious, keeps controls on failure, and offers All gyms', () => {
  jest.useFakeTimers();
  const onScope = jest.fn();
  const props = { read: { status: 'ready' as const, data: model(), retry: jest.fn() },
    scope: { range: 'history' as const, gym: { gymId: 'synthetic-gym' }, rir: null }, onScope,
    dateFormat: 'YYYY-MM-DD' as const, historyWeeks: 52, progressWeeks: 4 };
  const component = render(<RmCurveContent {...props} />);
  expect(screen.getByTestId('rm-mode-one').props.accessibilityState.selected).toBe(true);
  expect(screen.getByTestId('rm-method-fixed').props.accessibilityState.selected).toBe(true);
  act(() => { jest.runAllTimers(); });
  expect(screen.getByTestId('rm-fit-all')).toBeTruthy();
  expect(screen.queryByText(/Reference/)).toBeNull();
  fireEvent.press(screen.getByLabelText('gym: Synthetic gym'));
  fireEvent.press(screen.getByRole('radio', { name: 'All gyms' }));
  expect(onScope).toHaveBeenCalledWith(expect.objectContaining({ gym: {} }));
  fireEvent.press(screen.getByTestId('rm-mode-two'));
  fireEvent.press(screen.getByTestId('rm-method-joint'));
  expect(screen.queryByTestId('rm-fit-all')).toBeNull();
  act(() => { jest.runAllTimers(); });
  component.rerender(<RmCurveContent {...props} read={{...props.read, status: 'error'}} />);
  expect(screen.getByTestId('rm-mode-two').props.accessibilityState.selected).toBe(true);
  expect(screen.getByTestId('rm-method-joint').props.accessibilityState.selected).toBe(true);
  expect(screen.queryByTestId('rm-curve-plot')).toBeNull();
});

it('updates selected-set temporal identity on a changed boundary and removes invalidated identity', () => {
  const m = model(), fit = fitStrengthRegimes(generateRegimeHistory('step10', 37201).sessions, { method: 'fixed' });
  const a = assessRegimes(m, fit);
  expect(a.curves).toHaveLength(2);
  expect(selectedPeriod(new Date(a.boundary! - 1), a)).toBe('older');
  expect(selectedPeriod(new Date(a.boundary!), a)).toBe('newer');
  expect(selectedPeriod(new Date(a.boundary!), { ...a, boundary: a.boundary! + 1 })).toBe('older');
  expect(selectedPeriod(new Date(), null)).toBeUndefined();
  expect(selectedPeriod(new Date(), { ...a, curves: [] })).toBeUndefined();
  expect(periodLabel('all', null, 'YYYY-MM-DD')).toEqual({ visible: 'All dates', spoken: 'All dates' });
  expect(periodLabel('newer', new Date(2026, 9, 15).getTime(), 'YYYY-MM-DD')).toEqual({ visible: 'From 2026 Oct 15', spoken: 'From 2026-10-15' });
});

it('yields within a long trajectory, caps work before the next evaluation, and closes cancelled work', () => {
  const sessions = Array.from({ length: 1000 }, (_, i) => ({ sessionId: `long-${i}`, time: i,
    selectedSet: { setId: `long-set-${i}`, reps: 5, rir: i % 4, load: 80 + i % 3 } }));
  const points = prepareRegimePoints(sessions), budget = { remaining: 20_000 };
  const fit = iterateStrengthTrajectory(points, 'quadratic', { method: 'joint' }, undefined, budget);
  expect(fit.next().done).toBe(false);
  expect(budget.remaining).toBeGreaterThan(0);
  expect(budget.remaining).toBeLessThan(20_000);
  let chunks = 1;
  expect(() => {
    while (true) {
      const before = budget.remaining, next = fit.next();
      expect(before - budget.remaining).toBeLessThanOrEqual(7000);
      if (next.done) break;
      chunks++;
    }
  }).toThrow(FitWorkLimitError);
  expect(chunks).toBeGreaterThan(1);
  expect(budget.remaining).toBe(0);
  const cancelled = iterateStrengthTrajectory(points, 'constant', { method: 'fixed' }, undefined, { remaining: 20_000 });
  expect(cancelled.next().done).toBe(false);
  expect(cancelled.return(undefined as never).done).toBe(true);
  expect(cancelled.next().done).toBe(true);
  expect(() => fitStrengthRegimes(sessions, { method: 'fixed', maxPointEvaluations: 0 })).toThrow('invalid regime options');
});

it('bounds a thousand-session UI request, retains every plotted point, and recovers after narrowing', () => {
  jest.useFakeTimers();
  const m = model();
  const large = { ...m, inferenceSessions: Array.from({ length: 1000 }, (_, i) => ({ sessionId: `long-${i}`, time: i,
    selectedSet: { setId: `long-set-${i}`, reps: 5, rir: i % 4, load: 80 + i % 3 } })) };
  const props = { read: { status: 'ready' as const, data: large, retry: jest.fn() },
    scope: { range: 'history' as const, gym: { gymId: 'synthetic-gym' }, rir: null }, onScope: jest.fn(),
    dateFormat: 'YYYY-MM-DD' as const, historyWeeks: 520, progressWeeks: 4 };
  const view = render(<RmCurveContent {...props} />);
  fireEvent.press(screen.getByTestId('rm-mode-two'));
  act(() => { jest.runAllTimers(); });
  expect(screen.getByText('Choose a shorter range')).toBeTruthy();
  expect(screen.getAllByTestId(/^rm-point-/)).toHaveLength(m.observations.length);
  expect(screen.queryAllByTestId(/^rm-fit-/)).toHaveLength(1); // Only the state label, never a partial curve.
  expect(screen.queryByTestId('rm-fit-older')).toBeNull();
  expect(screen.queryByTestId('rm-fit-newer')).toBeNull();
  view.rerender(<RmCurveContent {...props} read={{ ...props.read, data: m }} />);
  expect(screen.getByText('Fitting curves')).toBeTruthy();
  act(() => { jest.runAllTimers(); });
  expect(screen.queryByText('Choose a shorter range')).toBeNull();
  expect(screen.getByTestId('rm-fit-older')).toBeTruthy();
  view.unmount();
  expect(jest.getTimerCount()).toBe(0);
});

it('shares the work budget across completed competitors instead of resetting it per trajectory', () => {
  const sessions = generateRegimeHistory('step10', 37201).sessions;
  const budget = { remaining: 1_000_000 };
  const constant = iterateStrengthTrajectory(prepareRegimePoints(sessions), 'constant', { method: 'fixed' }, undefined, budget);
  let constantChunks = 0;
  while (!constant.next().done) constantChunks++;
  const profile = iterateStrengthRegimes(sessions, { method: 'fixed', maxPointEvaluations: 1_000_000 - budget.remaining });
  for (let i = 0; i < constantChunks + 1; i++) expect(profile.next().done).toBe(false);
  expect(() => profile.next()).toThrow(FitWorkLimitError);
});

it('compares on the plotted load scale, including single reps, per-side loads and the final padded tick', () => {
  const base = model();
  const side = { ...base, definition: { ...base.definition, loadInputMode: 'per_side_load' as const } };
  const sample = { ...side, observations: [2, 40].map((equivalentReps, i) => ({ ...side.observations[i], equivalentReps })) };
  const curves = [regimeCurve(sample, 180, 'newer'), regimeCurve(sample, 200, 'older')];
  expect(curveGeometry(sample, 360, curves.slice(1)).comparisons).toHaveLength(0);
  const plot = curveGeometry(sample, 360, curves);
  expect(plot.comparisons.length).toBeGreaterThan(1);
  for (const tick of plot.comparisons) {
    expect(tick.later / tick.earlier).toBeCloseTo(0.9);
    expect(plot.lines[0].line).toContain(`${tick.x},${plot.y(tick.later)}`);
  }
  const narrow = { ...sample, observations: sample.observations.map((row, i) => ({ ...row, equivalentReps: i ? 20 : 2 })) };
  const fine = curveGeometry(narrow, 600, [regimeCurve(narrow, 200, 'older'), regimeCurve(narrow, 180, 'newer')]);
  expect(fine.comparisons[0]).toMatchObject({ reps: 1, earlier: 100, later: 90 });
  expect(fine.comparisons.at(-1)?.reps).toBe(21);
  render(<RmCurveChart model={sample} curves={curves} selectedId={null} onPick={jest.fn()} onCompare={jest.fn()} reps={9} />);
  const spoken = screen.getByTestId('rm-compare-axis').props.accessibilityValue.text;
  expect(spoken).toMatch(/^9RM per side\. Earlier/);
  expect(spoken).toBe(screen.getByTestId('rm-comparison').props.accessibilityLabel);
  expect(fine.lines[0].line).toContain(`${fine.x(21)},${fine.y(fine.comparisons.at(-1)!.earlier)}`);
});

it('flags both off-scale predictions without moving the sets or clamping the comparison values', () => {
  const base = model();
  const sample = { ...base, observations: [200, 202.5].map((loadKg, i) => ({
    ...base.observations[i], equivalentReps: 2, reps: 2, rir: 0, loadKg,
  })) };
  const curves = [regimeCurve(sample, 210.3, 'older'), regimeCurve(sample, 213, 'newer')];
  const plot = curveGeometry(sample, 300, curves);
  expect(plot.yTicks).toEqual(curveGeometry(sample, 300).yTicks);
  expect(plot.y(210.3)).toBeLessThan(0);
  const chart = (reps: number) => <RmCurveChart model={sample} curves={curves} selectedId={null}
    onPick={jest.fn()} onCompare={jest.fn()} reps={reps} />;
  const { rerender } = render(chart(1));
  expect(screen.getByLabelText(/1RM.*Earlier 210\.3.*Later 213\.0/)).toBeTruthy();
  expect(screen.getByTestId('rm-earlier-offscale').props.d).not.toEqual(screen.getByTestId('rm-later-offscale').props.d);
  rerender(chart(2));
  expect(screen.queryAllByTestId(/-offscale$/)).toHaveLength(0);
});

it('uses unrounded curve values for signed load and percentage changes with neutral rounded zero', () => {
  expect(comparisonFigures({ earlier: 100, later: 90 })).toMatchObject({
    change: { text: '−10.0', tone: 'negative' }, percent: '−10.0%',
  });
  expect(comparisonFigures({ earlier: 74.4364, later: 82.8795 })).toMatchObject({
    earlier: '74.4', later: '82.9', change: { text: '+8.4', tone: 'positive' }, percent: '+11.3%',
  });
  expect(comparisonFigures({ earlier: 100, later: 99.99 })).toMatchObject({
    change: { text: '0', tone: 'neutral' }, percent: '0%',
  });
});

it('labels every rep when it fits and compares unlabelled 11RM on a narrow plot without moving observations', () => {
  const base = model();
  const sample = { ...base, observations: [5, 17].map((equivalentReps, i) => ({ ...base.observations[i], equivalentReps })) };
  const curves = [regimeCurve(sample, 100, 'older'), regimeCurve(sample, 110, 'newer')];
  const wide = curveGeometry(sample, 332, curves);
  expect(wide.xTicks).toEqual(Array.from({ length: 15 }, (_, i) => 4 + i));
  const narrow = curveGeometry(sample, 262, curves);
  expect(narrow.xTicks).not.toContain(11);
  expect(narrow.stems).toContain(11);
  const compare = jest.fn();
  const chart = (reps: number | null) => <RmCurveChart model={sample} selectedId={null} onPick={jest.fn()}
    curves={curves} reps={reps} onCompare={compare} />;
  const { rerender } = render(chart(null));
  fireEvent(screen.getByTestId('rm-curve-plot'), 'layout', { nativeEvent: { layout: { width: 262 } } });
  for (const n of [10, 11, 12]) {
    fireEvent.press(screen.getByTestId('rm-compare-axis'), { nativeEvent: { locationX: narrow.x(n) + 1 } });
    expect(compare).toHaveBeenLastCalledWith(n);
    rerender(chart(n));
    expect(screen.getByTestId('rm-active-rep', { includeHiddenElements: true })).toHaveTextContent(String(n));
    expect(screen.getByTestId('rm-compare-guide').props.x1).toBeCloseTo(narrow.x(n));
    expect(screen.getByTestId('rm-comparison').props.accessibilityLabel).toContain('+10.0%');
    expect(screen.getByTestId(`rm-point-${sample.observations[0].setId}`).props.cx).toBe(narrow.points[0].x);
  }
});

it('bounds ruler work and inserts the exact selected knot into both sparsely sampled tails', () => {
  const base = model();
  const sample = { ...base, observations: [1, Number.MAX_SAFE_INTEGER].map((equivalentReps, i) => ({ ...base.observations[i], equivalentReps })) };
  const curves = [regimeCurve(sample, 100, 'older'), regimeCurve(sample, 120, 'newer')];
  const active = 333;
  const plot = curveGeometry(sample, 320, curves, null, { active });
  expect(plot.stems.length).toBeLessThan(20);
  expect(plot.repAt(-20)).toBe(1);
  expect(plot.repAt(400)).toBe(Number.MAX_SAFE_INTEGER);
  const tick = plot.comparisons.find(t => t.reps === active)!;
  expect(plot.lines[0].line).toContain(`${tick.x},${plot.y(tick.earlier)}`);
  expect(plot.lines[1].line).toContain(`${tick.x},${plot.y(tick.later)}`);
});
