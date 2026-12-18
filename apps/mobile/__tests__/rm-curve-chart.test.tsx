import { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { eq } from 'drizzle-orm';
import { Platform, View, type ViewInstance } from 'react-native';
import { RmCurveChart } from '@/components/rm-curve/chart';
import { RmCurveContent, type CurveScope } from '@/components/rm-curve/content';
import { browseCurve, indexCurve } from '@/components/rm-curve/navigation';
import { setDescription } from '@/components/rm-curve/details';
import { axisLabel, curveGeometry, pointsAt, PLOT_HEIGHT } from '@/components/rm-curve/geometry';
import { formatOneRepMax, formatWeight } from '@/src/exercise-calculations/format';
import { assessSingleCurve } from '@/src/strength-regimes/assessment';
import { buildRmCurveModel } from '@/src/rm-curve/model';
import { loadRmCurve } from '@/src/rm-curve/repository';
import { exerciseSets, sessions } from '@/src/data/schema';
import { createInMemoryDatabase, type InMemoryDatabaseFixture } from './helpers/in-memory-db';
import { seedWaveHistory, waveGraph } from './helpers/rm-curve-history';
import wave from './fixtures/rm-curve-weekly-wave.json';
import oracle from './fixtures/rm-curve-weekly-wave-oracle.json';

let mockFixture: InMemoryDatabaseFixture;
jest.mock('@/src/data/bootstrap', () => ({ bootstrapLocalDataLayer: async () => mockFixture.database }));
const query = { exerciseDefinitionId: 'curve', start: new Date(wave.scenarios.plateau[0].startedAt),
  end: new Date(wave.scenarios.plateau.at(-1)!.completedAt + 1), historyLookbackWeeks: 52, gym: { gymId: 'synthetic-gym' } };
const scope: CurveScope = { range: 'history', gym: { gymId: 'synthetic-gym' }, rir: null };
const props = { scope, onScope: jest.fn(), dateFormat: 'YYYY-MM-DD' as const, historyWeeks: 52, progressWeeks: 4 };
const read = (data: Awaited<ReturnType<typeof loadRmCurve>>) => ({ status: 'ready' as const, data, retry: jest.fn() });
beforeEach(() => { mockFixture = createInMemoryDatabase(); seedWaveHistory(mockFixture.database); });
afterEach(() => { mockFixture.close(); jest.restoreAllMocks(); jest.useRealTimers(); });

it.each(['plateau', 'stable', 'gradual'] as const)('renders %s prefix coordinates and recency without gain styling or future points', name => {
  const graph = waveGraph(name);
  for (const expected of oracle.oracle.find(control => control.name === name)!.weekly) {
    const model = buildRmCurveModel(graph, { ...query, end: new Date(wave.scenarios[name][expected.week * 3 - 1].completedAt + 1) });
    const plot = curveGeometry(model, 300);
    expect(plot.points).toHaveLength(expected.sets);
    expect(plot.points.map(p => p.id)).toEqual(model.observations.map(p => p.setId));
    expect(model.curve).toHaveLength(20);
    expect(plot.points.every(p => Number.isFinite(p.x) && Number.isFinite(p.y) && p.recency >= 0 && p.recency <= 3)).toBe(true);
    const p = model.observations[0], mark = plot.points[0];
    expect(mark.x).toBe(plot.x(p.reps + p.rir)); expect(mark.y).toBe(plot.y(p.loadKg));
  }
});

it('walks every set exactly once across point boundaries and reverses the same path', () => {
  const model = buildRmCurveModel(waveGraph(), query);
  const index = indexCurve(model);
  const expected = [...model.observations].sort((a, b) => a.equivalentReps - b.equivalentReps || b.loadKg - a.loadKg);
  expect(expected.length).toBeGreaterThan(index.points.length);
  const steps = (setId?: string) => browseCurve(index, {
    order: 'point', point: model.observations.find(p => p.setId === setId), onSelect: jest.fn(), onOrder: jest.fn(),
  });
  expect(steps().previous).toBe(expected.at(-1)!.setId);
  expect(steps().next).toBe(expected[0].setId);
  expected.forEach((point, i) => {
    const nav = steps(point.setId);
    expect(nav.previous).toBe(expected[i - 1]?.setId);
    expect(nav.next).toBe(expected[i + 1]?.setId);
  });
});

it('selects overlapping marks inline without a set-list popup and preserves actual reps, effort, Weight and existing 1RM', async () => {
  const model = (await loadRmCurve(query))!;
  render(<RmCurveContent {...props} read={read(model)} />);
  expect(screen.queryByTestId('rm-curve-details')).toBeNull();
  const plot = curveGeometry(model, 300), mark = plot.points[0];
  fireEvent.press(screen.getByTestId('rm-curve-plot'), { nativeEvent: { locationX: mark.x, locationY: mark.y } });
  const ids = pointsAt(plot, mark.x, mark.y, 44); expect(ids.length).toBeGreaterThan(1);
  const p = model.observations.find(p => ids[0] === p.setId)!;
  expect(screen.queryByText('View sets')).toBeNull();
  expect(screen.queryByTestId('rm-curve-sheet')).toBeNull();
  expect(screen.getByTestId('rm-curve-details')).toBeTruthy();
  expect(screen.getByText(`${p.reps} / ${p.rir}`)).toBeTruthy();
  expect(screen.getByText(`${formatWeight(p.weightKg)} / ${formatOneRepMax(p.existingOneRepMax)}`)).toBeTruthy();
  expect(screen.queryByLabelText('Previous set at this point')).toBeNull();
  expect(screen.getByTestId('rm-browse-position')).toHaveTextContent(new RegExp(`Set 1 of ${ids.length}$`));
  fireEvent.press(screen.getByTestId('rm-curve-plot'), { nativeEvent: { locationX: mark.x, locationY: mark.y } });
  expect(screen.getByTestId(`rm-halo-${ids[1]}`)).toBeTruthy();
  expect(screen.getByTestId('rm-browse-position')).toHaveTextContent(new RegExp(`Set 2 of ${ids.length}$`));
  for (let i = 1; i < ids.length; i++) fireEvent(screen.getByTestId('rm-curve-plot'), 'accessibilityTap');
  expect(screen.getByTestId(`rm-halo-${ids[0]}`)).toBeTruthy();
  fireEvent.press(screen.getByRole('tab', { name: 'By date' }));
  expect(screen.getByLabelText('Newer set')).toBeDisabled();
  fireEvent.press(screen.getByLabelText('Older set'));
  expect(screen.getByLabelText('Newer set')).not.toBeDisabled();
});

it.each([2, 6, 10, 14, 18, 22])('renders the held-load/RIR and load-step readout at frozen week %s', async week => {
  const model = (await loadRmCurve({ ...query, end: new Date(wave.scenarios.plateau[week * 3 - 1].completedAt + 1) }))!;
  render(<RmCurveContent {...props} read={read(model)} />);
  const p = model.observations.find(p => p.setId === `week-${week}:1`)!;
  await screen.findByTestId('rm-fit-all');
  const mark = curveGeometry(model, 300, assessSingleCurve(model, 'fixed').curves).points.find(mark => mark.id === p.setId)!;
  expect(screen.getByTestId(`rm-point-${p.setId}`).props).toMatchObject({ cx: mark.x, cy: mark.y });
  expect(screen.queryByText(/Reference/)).toBeNull();
  expect(screen.queryByText('Exploratory fit')).toBeNull();
  fireEvent(screen.getByTestId('rm-curve-plot'), 'accessibilityTap');
  expect(screen.getByText(`${p.reps} / ${p.rir}`)).toBeTruthy();
  expect(screen.getByText(`${formatWeight(p.weightKg)} / ${formatOneRepMax(p.existingOneRepMax)}`)).toBeTruthy();
  expect(screen.queryByText(/strength gain|structural break|probability/i)).toBeNull();
});

it('opens inline values on coordinate-free chart activation and can browse every set without a popup', async () => {
  const model = (await loadRmCurve(query))!;
  render(<RmCurveContent {...props} read={read(model)} />);
  fireEvent(screen.getByTestId('rm-curve-plot'), 'accessibilityTap');
  expect(screen.getByTestId('rm-curve-details')).toBeTruthy();
  expect(screen.queryByTestId('rm-curve-sheet')).toBeNull();
  fireEvent.press(screen.getByTestId('rm-order-date'));
  for (let i = 1; i < model.observations.length; i++) fireEvent.press(screen.getByLabelText('Older set'));
  expect(screen.getByLabelText('Older set')).toBeDisabled();
  expect(screen.getByLabelText('Newer set')).not.toBeDisabled();
  const label = setDescription({ ...model.observations[0], loadContext: { ...model.observations[0].loadContext, loadInputMode: 'per_side_load' } }, 'YYYY-MM-DD');
  expect(label.match(/ per side/g)).toHaveLength(3);
  expect(label).not.toMatch(/\bkg\b/);
});

it('uses viewport mouse coordinates after document scrolling instead of shifted page coordinates', async () => {
  jest.replaceProperty(Platform, 'OS', 'web');
  const model = (await loadRmCurve(query))!, pick = jest.fn();
  const geometry = curveGeometry(model, 300), mark = geometry.points[0];
  render(<RmCurveChart model={model} selectedId={null} onPick={pick} />);
  jest.spyOn(screen.UNSAFE_getAllByType(View).find(node => node.props.testID === 'rm-curve-plot')!.instance as ViewInstance, 'measureInWindow')
    .mockImplementation(callback => callback(100, 200, 300, PLOT_HEIGHT));
  fireEvent.press(screen.getByTestId('rm-curve-plot'), { nativeEvent: { clientX: mark.x + 100, clientY: mark.y + 200,
    pageX: mark.x + 100, pageY: mark.y + 400 } });
  expect(pick).toHaveBeenCalledWith(pointsAt(geometry, mark.x, mark.y, 44));
  expect(pick.mock.calls[0][0]).toContain(model.observations[0].setId);
});

it('uses left and right for points and up and down for coincident sets on web without stealing shortcuts', async () => {
  jest.replaceProperty(Platform, 'OS', 'web');
  // These two sessions have a single mark at five reps, then two sets at six.
  const model = (await loadRmCurve({ ...query, start: new Date(wave.scenarios.plateau.at(-6)!.startedAt) }))!;
  render(<RmCurveContent {...props} read={read(model)} />);
  const preventDefault = jest.fn();
  const key = (key: string, metaKey = false) => fireEvent(screen.getByTestId('rm-browse'), 'keyDown', { nativeEvent: { key, metaKey }, preventDefault });
  key('Tab');
  key('ArrowRight', true);
  expect(preventDefault).not.toHaveBeenCalled();
  expect(screen.queryByTestId('rm-curve-details')).toBeNull();
  key('ArrowRight');
  expect(screen.getByTestId('rm-browse-position')).toHaveTextContent(/^Point 1 of /);
  key('ArrowRight');
  expect(screen.getByTestId('rm-browse-position')).toHaveTextContent(/^Point 2 of /);
  key('ArrowDown');
  expect(screen.getByTestId('rm-browse-position')).toHaveTextContent(/Set 2 of /);
  key('ArrowUp');
  expect(screen.getByTestId('rm-browse-position')).toHaveTextContent(/Set 1 of /);
  key('ArrowLeft');
  expect(screen.getByTestId('rm-browse-position')).toHaveTextContent(/^Point 1 of /);
  expect(preventDefault).toHaveBeenCalledTimes(5);
});

it('scales halo spread beyond the marker by fixed errors, keeps RIR0 horizontal spread zero and preserves picking', async () => {
  for (const [index, rir] of [2, 0, 12].entries()) {
    mockFixture.database.update(exerciseSets).set({ repsValue: '8', setType: `rir_${rir}` })
      .where(eq(exerciseSets.id, `week-24:${index + 1}`)).run();
  }
  const model = (await loadRmCurve({ ...query, start: new Date(wave.scenarios.plateau.at(-1)!.startedAt) }))!;
  const pick = jest.fn();
  const chart = (selectedId: string) => <RmCurveChart model={model} selectedId={selectedId} onPick={pick} />;
  const { rerender } = render(chart('week-24:1'));
  // Observed equivalent reps 8–20, one rep of padding on each side.
  const unit = (300 - 38 - 24) / 14;
  const halo = screen.getByTestId('rm-halo-week-24:1');
  expect(halo.props.cx).toBeCloseTo(38 + 3 * unit);
  expect(halo.props.rx - 4).toBeCloseTo(Math.SQRT1_2 * unit);
  const plot = curveGeometry(model, 300, []);
  expect(halo.props.ry - 4).toBeCloseTo(2.5 * (PLOT_HEIGHT - 48) / (plot.maxLoad - plot.minLoad));
  expect(screen.getAllByTestId(/^rm-halo-/)).toHaveLength(1);
  const point = screen.getByTestId('rm-point-week-24:1');
  expect(point.props.cx).toBe(halo.props.cx); expect(point.props.cy).toBe(halo.props.cy);
  fireEvent.press(screen.getByTestId('rm-curve-plot'), { nativeEvent: { locationX: point.props.cx, locationY: point.props.cy } });
  expect(pick.mock.calls[0][0]).toContain('week-24:1');
  rerender(chart('week-24:2'));
  expect(screen.queryByTestId('rm-halo-week-24:1')).toBeNull();
  expect(screen.getByTestId('rm-halo-week-24:2').props.rx).toBe(4);
  rerender(chart('week-24:3'));
  expect(screen.getByTestId('rm-halo-week-24:3').props.cx + unit).toBeCloseTo(276);
  rerender(chart('week-24:1'));
  fireEvent(screen.getByTestId('rm-curve-plot'), 'layout', { nativeEvent: { layout: { width: 420 } } });
  expect(screen.getByTestId('rm-halo-week-24:1').props.rx - 4).toBeCloseTo(Math.SQRT1_2 * (420 - 38 - 24) / 14);
  expect(screen.getByTestId('rm-selection-caret')).toBeTruthy();
  expect(screen.getByLabelText(/selected halo shows modelled spread/)).toBeTruthy();
});

it.each(['total_load', 'per_side_load'] as const)('maps probability endpoints and load error to axis units for %s', loadInputMode => {
  const model = buildRmCurveModel(waveGraph(), query);
  model.definition.loadInputMode = loadInputMode;
  const factor = loadInputMode === 'per_side_load' ? 2 : 1;
  for (const [correctProbability, loadSd] of [[0, 1.5], [0.75, 3], [1, 2.5]]) {
    const plot = curveGeometry(model, 300, [], { correctProbability, loadSd });
    for (const [i, point] of plot.points.entries()) {
      expect(point.halo!.rx / ((300 - 38 - 24) / (plot.maxReps - plot.minReps)))
        .toBeCloseTo(model.observations[i].rir === 0 ? 0 : Math.sqrt(1 - correctProbability));
      expect(point.halo!.ry * (plot.maxLoad - plot.minLoad) / (PLOT_HEIGHT - 48)).toBeCloseTo(loadSd / factor);
    }
  }
  const unidentified = curveGeometry(model, 300, [], { correctProbability: null, loadSd: 2 });
  for (const [i, point] of unidentified.points.entries()) {
    expect(point.halo !== null).toBe(model.observations[i].rir === 0);
  }
  expect(curveGeometry(model, 300, [], null).points.every(point => point.halo === null)).toBe(true);
});

it('switches from given errors to current Rich estimates without retaining a pending halo or losing the selected set', async () => {
  const model = (await loadRmCurve(query))!;
  jest.useFakeTimers();
  render(<RmCurveContent {...props} read={read(model)} />);
  act(() => { jest.runAllTimers(); });
  expect(screen.queryAllByTestId(/^rm-halo-/)).toHaveLength(0);
  fireEvent(screen.getByTestId('rm-curve-plot'), 'accessibilityTap');
  expect(screen.getAllByTestId(/^rm-halo-/)).toHaveLength(1);
  fireEvent.press(screen.getByTestId('rm-method-joint'));
  expect(screen.queryAllByTestId(/^rm-halo-/)).toHaveLength(0);
  expect(screen.getByTestId('rm-curve-details')).toBeTruthy();
  act(() => { jest.runAllTimers(); });
  const rich = assessSingleCurve(model, 'joint');
  expect(rich.uncertainty).not.toBeNull();
  const plot = curveGeometry(model, 300, rich.curves, rich.uncertainty);
  const point = plot.points[0];
  const r = screen.getByTestId(`rm-point-${point.id}`).props.r;
  expect(screen.getAllByTestId(/^rm-halo-/)).toHaveLength(1);
  expect(screen.getByTestId(`rm-halo-${point.id}`).props)
    .toMatchObject({ rx: r + point.halo!.rx, ry: r + point.halo!.ry });
  expect(screen.getByTestId('rm-curve-details')).toBeTruthy();
  fireEvent.press(screen.getByTestId('rm-method-fixed'));
  expect(screen.getAllByTestId(/^rm-halo-/)).toHaveLength(1);
});

it('keeps halos matched to the complete-session period without changing circle and diamond identity', async () => {
  const model = (await loadRmCurve(query))!;
  const boundary = model.observations[0].completedAt.getTime();
  const chart = (selectedId: string | null) => <RmCurveChart model={model} selectedId={selectedId} onPick={jest.fn()} boundary={boundary} />;
  const { rerender } = render(chart(null));
  expect(screen.queryAllByTestId(/^rm-halo-/)).toHaveLength(0);
  for (const point of [model.observations[0], model.observations.at(-1)!]) {
    rerender(chart(point.setId));
    expect(screen.getAllByTestId(/^rm-halo-/)).toHaveLength(1);
    const newer = point.completedAt.getTime() >= boundary;
    expect(screen.getByTestId(`rm-halo-${point.setId}`).props.fill.brushRef).toMatch(newer ? /-newer$/ : /-older$/);
    expect(screen.getByTestId(`rm-point-${point.setId}`).props[newer ? 'd' : 'cx']).toBeDefined();
  }
});

it('retains named gym labels on read failure and distinguishes an empty RIR filter from missing effort', async () => {
  mockFixture.database.update(exerciseSets).set({ setType: null }).where(eq(exerciseSets.id, 'week-24:1')).run();
  const model = (await loadRmCurve({ ...query, rir: 12 }))!;
  const component = render(<RmCurveContent {...props} scope={{ ...scope, gym: { gymId: 'synthetic-gym' }, rir: 12 }} read={read(model)} />);
  expect(screen.getByText('No sets match these filters')).toBeTruthy();
  component.rerender(<RmCurveContent {...props} scope={{ ...scope, gym: { gymId: 'synthetic-gym' }, rir: 12 }} read={{ status: 'error', data: model, retry: jest.fn() }} />);
  expect(screen.getByLabelText('gym: Synthetic gym')).toBeTruthy(); expect(screen.queryByLabelText('gym: No gym')).toBeNull();
});

it('preserves still-visible selection, clears removed IDs, and never resurrects them or stale details', async () => {
  const model = (await loadRmCurve(query))!;
  const component = render(<RmCurveContent {...props} read={read(model)} />);
  fireEvent(screen.getByTestId('rm-curve-plot'), 'accessibilityTap');
  fireEvent.press(screen.getByTestId('rm-order-date'));
  const subset = (await loadRmCurve({ ...query, rir: model.observations[0].rir }))!;
  component.rerender(<RmCurveContent {...props} read={read(subset)} />);
  expect(screen.getByTestId('rm-browse-position')).toHaveTextContent(`Set ${subset.observations.length} of ${subset.observations.length}`);
  expect(screen.getByTestId('rm-curve-details')).toBeTruthy();
  mockFixture.database.update(exerciseSets).set({ deletedAt: query.end }).where(eq(exerciseSets.id, model.observations[0].setId)).run();
  component.rerender(<RmCurveContent {...props} read={read(await loadRmCurve(query))} />);
  expect(screen.queryByTestId('rm-curve-details')).toBeNull();
  mockFixture.database.update(exerciseSets).set({ deletedAt: null }).where(eq(exerciseSets.id, model.observations[0].setId)).run();
  component.rerender(<RmCurveContent {...props} read={read(await loadRmCurve(query))} />);
  expect(screen.queryByTestId('rm-curve-details')).toBeNull();
  const retry = jest.fn();
  component.rerender(<RmCurveContent {...props} read={{ status: 'error', data: model, retry }} />);
  expect(screen.queryByTestId('rm-curve-plot')).toBeNull(); expect(screen.queryByTestId('rm-curve-details')).toBeNull();
  fireEvent.press(screen.getByLabelText('Retry')); expect(retry).toHaveBeenCalledTimes(1);
  component.rerender(<RmCurveContent {...props} read={{ status: 'loading', data: model, retry }} />);
  expect(screen.getByText('Loading sets')).toBeTruthy(); expect(screen.queryByTestId('rm-curve-plot')).toBeNull();
});

it('renders sparse, insufficient reference, missing/unknown effort, zero and high RIR from real SQLite', async () => {
  mockFixture.database.update(sessions).set({ deletedAt: query.end }).where(eq(sessions.id, 'week--1')).run();
  mockFixture.database.update(exerciseSets).set({ setType: null }).where(eq(exerciseSets.id, 'week-24:1')).run();
  mockFixture.database.update(exerciseSets).set({ setType: 'unexpected_effort' }).where(eq(exerciseSets.id, 'week-24:2')).run();
  mockFixture.database.update(exerciseSets).set({ setType: 'rir_12', weightValue: '0' }).where(eq(exerciseSets.id, 'week-24:3')).run();
  const model = (await loadRmCurve({ ...query, start: new Date(wave.scenarios.plateau.at(-1)!.startedAt) }))!;
  // Canonical high RIR has no qualifying prior reference.
  const sparse = (await loadRmCurve({ ...query, rir: 12 }))!;
  render(<RmCurveContent {...props} read={read(sparse)} />);
  await screen.findByText('Fit unavailable');
  expect(screen.getByText('1 fitting session')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Previous set'));
  expect(screen.getByText('Point 1 of 1')).toBeTruthy();
  expect(screen.queryByText(/Set 1 of 1/)).toBeNull();
  for (const id of ['rm-browse-next', 'rm-browse-prev']) {
    expect(screen.getByTestId(id)).toBeDisabled();
  }
  expect(screen.queryByText(/Reference/)).toBeNull();
  expect(screen.queryByTestId('rm-reference-line')).toBeNull(); expect(screen.getByTestId('rm-point-week-24:3').props.cy).toBe(PLOT_HEIGHT - 24);
  expect(screen.getByText(/1 missing effort; 1 unknown effort/)).toBeTruthy();
  expect(model.observations.length).toBe(1);
});

it('offers all available canonical efforts and bounded range choices and retains scope on retry', async () => {
  const model = (await loadRmCurve(query))!;
  function Harness() {
    const [current, setScope] = useState(scope);
    return <RmCurveContent {...props} historyWeeks={8} progressWeeks={4} read={read(model)} scope={current} onScope={setScope} />;
  }
  render(<Harness />);
  fireEvent.press(screen.getByLabelText('effort: All known RIR')); fireEvent.press(screen.getByRole('radio', { name: 'RIR 4' }));
  expect(screen.getByLabelText('effort: RIR 4')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('range: History look-back (8 weeks)'));
  fireEvent.press(screen.getByRole('radio', { name: 'Progress period (4 weeks)' }));
  expect(screen.getByLabelText('range: Progress period (4 weeks)')).toBeTruthy();
});

it('keeps single-load axes finite, accepts the edge of a hit target and breaks equal distances by recency', () => {
  const model = buildRmCurveModel(waveGraph(), query);
  const base = model.observations[0];
  const observations = [6, 7].map(n => ({ ...base, equivalentReps: n, loadKg: 80, setId: String(n) }));
  const plot = curveGeometry({ ...model, observations }, 182);
  const [a, b] = plot.points;
  expect(plot.minLoad).toBeLessThan(80);
  expect(plot.maxLoad).toBeGreaterThan(80);
  expect(pointsAt(plot, a.x - 22, a.y, 44)).toEqual(['6']);
  expect(pointsAt(plot, a.x - 23, a.y, 44)).toEqual([]);
  expect(pointsAt(plot, (a.x + b.x) / 2, a.y, 44)).toEqual(['6']);
  expect(pointsAt(plot, (a.x + b.x) / 2 + 1, a.y, 44)).toEqual(['7']);
});

it('keeps five-digit reps readable and collapses repeated scientific tick labels', () => {
  const model = buildRmCurveModel(waveGraph(), query);
  const labels = (equivalentReps: number) => curveGeometry({
    ...model, observations: [{ ...model.observations[0], equivalentReps }],
  }, 344).xTicks.map(axisLabel);
  expect(labels(10003)).toEqual(['10002', '10003', '10004']);
  expect(labels(9999999900)).toEqual(['1.0e+10']);
});

it('keeps every finite zero/extreme/dense observation on the plot without spread-argument overflow', () => {
  const model = buildRmCurveModel(waveGraph('plateau'), query);
  const base = model.observations[0];
  const dense = { ...model, observations: Array.from({ length: 100000 }, (_, i) => ({ ...base, setId: String(i), loadKg: i ? Number.MAX_VALUE : 0, equivalentReps: Number.MAX_SAFE_INTEGER })) };
  const plot = curveGeometry(dense, 300);
  expect(plot.points).toHaveLength(100000); expect(plot.points.every(p => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
  expect(plot.points.every(p => p.halo === null || Number.isFinite(p.halo.rx) && Number.isFinite(p.halo.ry))).toBe(true);
  expect(Math.min(...plot.points.slice(0, 2).map(p => p.y)) - 12).toBeGreaterThan(1);
  expect(pointsAt(plot, -100, -100, 44)).toEqual([]);
  expect(axisLabel(Number.MAX_VALUE)).toBe('1.8e+308'); expect(axisLabel(Number.MAX_SAFE_INTEGER)).toBe('9.0e+15');
});
