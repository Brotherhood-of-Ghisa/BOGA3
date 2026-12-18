import { act, fireEvent, screen } from '@testing-library/react-native';
import { curveGeometry, pointsAt } from '@/components/rm-curve/geometry';
import { assessSingleCurve } from '@/src/strength-regimes/assessment';
import { periodColour } from '@/components/rm-curve/chart';
import { RmCurveScreen } from '@/components/rm-curve/screen';
import { loadRmCurve } from '@/src/rm-curve/repository';
import { rmCurveWindow } from '@/src/rm-curve/model';
import { EXERCISE_PAGE_FIXTURE } from '@/src/maestro/exercise-page-fixture';
import { seedStrengthRegimesFixture } from '@/src/maestro/strength-regimes-fixture';
import { resetLocalData, closeLocalData, localDataClient } from './helpers/local-data';
import { DEFAULT_APPEARANCE } from '@/components/ui/theme-presets';
import { renderWithTheme, rolesFor } from './helpers/theme';

jest.mock('@/src/data/bootstrap', () => require('./helpers/local-data').localDataBootstrapModule());
beforeEach(async () => { await resetLocalData(); });
afterEach(() => { closeLocalData(); jest.useRealTimers(); });

it('fits both temporal regimes over migrated SQLite, pools gyms, preserves selected logged metrics and leaves the active workout intact', async () => {
  const now = new Date(2026, 9, 15, 12);
  await seedStrengthRegimesFixture(now);
  const before = localDataClient().prepare('SELECT * FROM exercise_sets ORDER BY id').all();
  jest.useFakeTimers();
  renderWithTheme(<RmCurveScreen exerciseDefinitionId={EXERCISE_PAGE_FIXTURE.benchExerciseId} now={now} />);
  await screen.findByTestId('rm-curve-plot');
  await screen.findByText('103 sets · 34 sessions');
  expect(screen.getByLabelText('gym: All gyms')).toBeTruthy();
  expect(screen.getByLabelText('range: History look-back (52 weeks)')).toBeTruthy();
  fireEvent.press(screen.getByTestId('rm-mode-two'));
  act(() => { jest.runAllTimers(); });
  expect(screen.getByTestId('rm-fit-newer')).toBeTruthy();
  expect(screen.getByTestId('rm-fit-older').props.stroke).not.toBe(screen.getByTestId('rm-fit-newer').props.stroke);
  expect(screen.getByTestId('rm-fit-newer').props.strokeDasharray).toBeTruthy();
  expect(screen.getByText('Exploratory fit')).toBeTruthy();
  const model = (await loadRmCurve({ ...rmCurveWindow(52, now), exerciseDefinitionId: EXERCISE_PAGE_FIXTURE.benchExerciseId, gym: {} }))!;
  const newer = model.observations.find(p => p.setId === 'maestro_regime_31_set_0')!;
  const first = screen.getByTestId('rm-point-maestro_regime_31_set_0').props;
  const second = screen.getByTestId('rm-point-maestro_regime_31_set_1').props;
  expect(first.fill).toEqual(first.stroke);
  expect(second.fill).not.toEqual(second.stroke);
  expect(screen.getByText('In fit')).toBeTruthy();
  fireEvent(screen.getByTestId('rm-curve-plot'), 'accessibilityTap');
  expect(screen.getByText('Set 1 of 3 here · In fit')).toBeTruthy();
  fireEvent(screen.getByTestId('rm-curve-plot'), 'accessibilityTap');
  expect(screen.getByText('Set 2 of 3 here · Other')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Previous set at this point'));
  expect(screen.getByTestId(`rm-halo-${newer.setId}`)).toBeTruthy();
  expect(screen.getByTestId('rm-selected-period')).toHaveTextContent(/^From /);
  expect(screen.getByTestId('rm-selected-period').props.style).toContainEqual({ color: periodColour(rolesFor(DEFAULT_APPEARANCE), 'newer') });
  fireEvent.press(screen.getByTestId('rm-method-joint'));
  // Identity is cleared immediately while the other method is fitting.
  expect(screen.queryByTestId('rm-selected-period')).toBeNull();
  act(() => { jest.runAllTimers(); });
  expect(screen.getByTestId('rm-fit-newer')).toBeTruthy();
  expect(screen.getByTestId('rm-selected-period')).toHaveTextContent(/^From /);
  expect(localDataClient().prepare('SELECT * FROM exercise_sets ORDER BY id').all()).toEqual(before);
});

it('selects every distinct coordinate in the dense history, grouping only exact overlaps on both widths', async () => {
  const now = new Date(2026, 9, 15, 12);
  await seedStrengthRegimesFixture(now);
  const model = (await loadRmCurve({ ...rmCurveWindow(52, now), exerciseDefinitionId: EXERCISE_PAGE_FIXTURE.benchExerciseId, gym: {} }))!;
  const fit = assessSingleCurve(model, 'fixed');
  for (const width of [260, 344]) {
    const plot = curveGeometry(model, width, fit.curves);
    const pending = curveGeometry(model, width, [], null);
    expect(plot.yTicks).toEqual([70, 80, 90, 100, 110]);
    expect(plot.xTicks.every(Number.isInteger)).toBe(true);
    expect([plot.minReps, plot.maxReps]).toEqual([1, 11]);
    expect(new Set(plot.points.map(p => p.ids)).size).toBe(24);
    expect(plot.points.filter(p => p.fitted)).toHaveLength(34);
    for (const [i, mark] of plot.points.entries()) {
      const row = model.observations[i];
      const same = model.observations.filter(p => p.equivalentReps === row.equivalentReps && p.loadKg === row.loadKg);
      expect(pointsAt(plot, mark.x, mark.y, 44)).toEqual(same.map(p => p.setId));
      expect(pending.points[i]).toMatchObject({ x: mark.x, y: mark.y, fitted: false });
    }
  }
});

it('browses coordinates, local overlaps and dates from the same selection with arrows or horizontal swipes', async () => {
  const now = new Date(2026, 9, 15, 12);
  await seedStrengthRegimesFixture(now);
  jest.useFakeTimers();
  renderWithTheme(<RmCurveScreen exerciseDefinitionId={EXERCISE_PAGE_FIXTURE.benchExerciseId} now={now} />);
  await screen.findByText('24 points');
  act(() => { jest.runAllTimers(); });
  const swipe = (target: string, x: number, y = 0, success = true) => act(() => {
    screen.getByTestId(target).props.gesture.handlers.onEnd({ translationX: x, translationY: y }, success);
  });
  const press = (id: string) => fireEvent.press(screen.getByTestId(id));
  const plot = 'rm-curve-plot';
  const readout = 'rm-browse-readout';
  const position = () => screen.getByTestId('rm-browse-position');
  expect(screen.getByTestId('rm-order-point')).toBeSelected();
  swipe(plot, -80, 0, false);
  swipe(plot, -80, 62);
  swipe(readout, 14);
  expect(screen.queryByTestId('rm-curve-details')).toBeNull();
  swipe(plot, -60);
  expect(position()).toHaveTextContent('Point 1 of 24');
  expect(screen.getByText('Equivalent reps 2 · Load 105.0')).toBeTruthy();
  expect(screen.getByLabelText('Previous point')).toBeDisabled();
  swipe(plot, 80);
  expect(position()).toHaveTextContent('Point 1 of 24');
  swipe(readout, -76);
  expect(position()).toHaveTextContent('Point 2 of 24');
  expect(screen.getByText('Equivalent reps 2 · Load 97.5')).toBeTruthy();
  press('rm-browse-next');
  press('rm-browse-next');
  expect(screen.getByText('Equivalent reps 3 · Load 105.0')).toBeTruthy();
  press('rm-browse-prev');
  expect(position()).toHaveTextContent('Point 3 of 24');

  // At the newest coordinate all three sets coincide. Only the first contributed to the fit.
  const model = (await loadRmCurve({ ...rmCurveWindow(52, now), exerciseDefinitionId: EXERCISE_PAGE_FIXTURE.benchExerciseId, gym: {} }))!;
  const mark = curveGeometry(model, 300).points[0];
  const target = { nativeEvent: { pageX: mark.x, pageY: mark.y, locationX: mark.x, locationY: mark.y } };
  fireEvent(screen.getByTestId(plot), 'pressIn', { nativeEvent: { pageX: mark.x + 75, pageY: mark.y } });
  fireEvent.press(screen.getByTestId(plot), target);
  expect(position()).toHaveTextContent('Point 3 of 24');
  fireEvent(screen.getByTestId(plot), 'pressIn', target);
  fireEvent.press(screen.getByTestId(plot), target);
  expect(position()).toHaveTextContent('Point 8 of 24');
  expect(screen.getByTestId('rm-here-prev')).toBeDisabled();
  press('rm-here-next');
  expect(screen.getByText('Set 2 of 3 here · Other')).toBeTruthy();
  press('rm-order-date');
  expect(position()).toHaveTextContent('Set 102 of 103');
  expect(screen.getByTestId('rm-halo-maestro_regime_31_set_1')).toBeTruthy();
  swipe(plot, -80);
  expect(position()).toHaveTextContent('Set 103 of 103');
  expect(screen.getByLabelText('Newer set')).toBeDisabled();
  swipe(readout, 60);
  expect(position()).toHaveTextContent('Set 102 of 103');
  press('rm-here-next');
  expect(screen.getByTestId('rm-here-next')).toBeDisabled();
  expect(position()).toHaveTextContent('Set 101 of 103');
  press('rm-order-point');
  expect(position()).toHaveTextContent('Point 8 of 24');
  expect(screen.getByText('Set 3 of 3 here · Other')).toBeTruthy();
  swipe(plot, -60, 4);
  expect(position()).toHaveTextContent('Point 9 of 24');
  expect(screen.getByText('Set 1 of 6 here · In fit')).toBeTruthy();
  expect(screen.getByText('Equivalent reps 5 · Load 95.0')).toBeTruthy();
});
