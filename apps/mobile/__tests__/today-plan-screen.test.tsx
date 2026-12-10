/* eslint-disable import/first */

/**
 * Today's Plan page over real data: sessions written through the app's draft →
 * complete path and plans through the planner repository, on the migrated
 * in-memory SQLite database (helpers/local-data.ts), with a fixed clock. Only
 * the native database open and the router are replaced. Named states real
 * data cannot produce: a pending read and a failed one. Europe/London
 * (jest.config.js).
 */

import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { AppState, StyleSheet, type AppStateStatus } from 'react-native';

jest.mock('@/src/data/bootstrap', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- hoisted mock factory.
  require('./helpers/local-data').localDataBootstrapModule()
);

const mockPush = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
}));

import { uiGeometry, uiSpace } from '@/components/ui/tokens';
import { DEFAULT_APPEARANCE } from '@/components/ui/theme-presets';
import { renderWithTheme, rolesFor, switchTheme } from './helpers/theme';

const roles = rolesFor(DEFAULT_APPEARANCE);
import * as exerciseCatalogData from '@/src/data/exercise-catalog';
import { applyBroadTemplate, clearCombinedMuscles, setMuscleTracked } from '@/src/data/muscle-report-settings';
import type { Transaction } from '@/src/data/clock';
import { completeSessionDraft, persistSessionDraftSnapshot } from '@/src/data/session-drafts';
import { getAccountLocalPreferenceState, refreshAccountLocalSyncedPreferences, setAccountLocalPreferenceAccount } from '@/src/preferences/account-local';
import { syncedTargetsAdoptedKey } from '@/src/preferences/synced';
import { preferenceKey } from '@/src/preferences/storage';
import { Storage } from 'expo-sqlite/kv-store';
import { updatePreferences } from '@/src/preferences/hooks';
import { applyPullPage } from '@/src/sync/cycle';
import '@/src/sync/synced-preferences-store';
import { planRepository, type PlanDraft } from '@/src/session-planner';
import { loadTodayPlan, type TodayPlan, type TodayPlanOptions } from '@/src/today-plan';

import { bootLocalApp, closeLocalData, localDatabase, resetLocalData } from './helpers/local-data';
import { waitForGone } from './helpers/wait-for-gone';

import { TodayScreen, type TodayScreenProps } from '../app/(tabs)/today';

const local = (year: number, month: number, day: number, hour = 0, minute = 0) => new Date(year, month - 1, day, hour, minute);

// Saturday 31 Oct 2026, 15:00: this week is Mon 26 Oct – Sun 1 Nov; the recovery days Wed 28 – Fri 30.
const NOW = local(2026, 10, 31, 15);
const clock = () => NOW;
const signedOut = { status: 'signed-out' } as const;

const BENCH = { id: 'seed_barbell_bench_press', name: 'Barbell Bench Press' };
const SQUAT = { id: 'seed_barbell_back_squat', name: 'Barbell Back Squat' };

// A completed session from `startedAt`, `count` working sets of each exercise.
const logSession = async (id: string, startedAt: Date, exercises: { id: string; name: string; count: number }[]) => {
  const completedAt = new Date(startedAt.getTime() + 60 * 60 * 1000);
  await persistSessionDraftSnapshot(
    {
      sessionId: id,
      gymId: null,
      startedAt,
      exercises: exercises.map((exercise) => ({
        id: `${id}_${exercise.id}`,
        exerciseDefinitionId: exercise.id,
        name: exercise.name,
        sets: Array.from({ length: exercise.count }, (_, index) => ({
          id: `${id}_${exercise.id}_${index}`, weightValue: '100', repsValue: '5', setType: 'rir_2' as const, performanceStatus: null,
        })),
      })),
    },
    { now: completedAt },
  );
  await completeSessionDraft(id, { completedAt, now: completedAt });
};

const planDraft = (title: string, scheduledFor: Date | null, exercises = [BENCH]): PlanDraft => ({
  title,
  gymId: null,
  scheduledFor,
  exercises: exercises.map((exercise) => ({
    exerciseDefinitionId: exercise.id,
    name: exercise.name,
    sets: Array.from({ length: 3 }, () => ({ targetWeightText: '80', targetRepsText: '8', targetSetType: null })),
  })),
});

const createPlan = async (title: string, scheduledFor: Date | null, exercises = [BENCH]): Promise<string> => {
  const result = await planRepository.createPlan(planDraft(title, scheduledFor, exercises), local(2026, 10, 20));
  if (result.status !== 'saved') throw new Error(`plan not created: ${result.status}`);
  return result.id;
};

const renderToday = async (props: Partial<TodayScreenProps> = {}) => {
  await bootLocalApp();
  const view = renderWithTheme(<TodayScreen groupState={signedOut} now={clock} {...props} />);
  await waitForGone(() => screen.queryByTestId('today-plan-loading'));
  await waitForGone(() => screen.queryByTestId('today-progress-loading'));
  return view;
};

const text = (testID: string) => screen.getByTestId(testID);
const columnView = (node: ReturnType<typeof text>) => {
  let column = node.parent;
  while (column && typeof column.type !== 'string') column = column.parent;
  return column;
};
const columnWidth = (node: ReturnType<typeof text>) => StyleSheet.flatten(columnView(node)?.props.style).width as number;
// The planned rows, not their parts or the empty line.
const plannedRows = () =>
  screen.getAllByTestId(/^today-plan-next-/).map((row) => row.props.testID as string)
    .filter((id) => !/-(day|figures|muscles)$/.test(id) && id !== 'today-plan-next-empty');
const muscleRows = () => screen.getAllByTestId(/^today-plan-muscle-[a-z_]+$/).map((row) => row.props.testID.replace('today-plan-muscle-', ''));

beforeEach(() => {
  resetLocalData();
  mockPush.mockReset();
  updatePreferences({ progressGrouped: false });
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  closeLocalData();
});

// Holding a row down shows no pressed fill: it keeps its resting background until the tap lands.
const expectNoPressedFill = (testID: string, resting: object) => {
  const touch = { timestamp: 0, touches: [], changedTouches: [], pageX: 0, pageY: 0, locationX: 0, locationY: 0 };
  const event = { nativeEvent: touch, persist: () => undefined, currentTarget: { measure: () => undefined } };
  act(() => fireEvent(text(testID), 'responderGrant', event));
  expect(text(testID)).toHaveStyle(resting);
  expect(text(testID)).not.toHaveStyle({ backgroundColor: rolesFor(DEFAULT_APPEARANCE).paper });
  act(() => fireEvent(text(testID), 'responderTerminate', event));
};

describe('Today: the Plan page over real data', () => {
  it('allows Muscle to wrap on a narrow seven-day table with five three-digit days', async () => {
    await bootLocalApp();
    act(() => updatePreferences({ progressGrouped: true, recoveryDays: 7, weeklyWorkingSetTarget: 1024 }));
    for (const day of [25, 27, 28, 29, 30]) {
      await logSession(`large-${day}`, local(2026, 10, day, 9), [{ ...BENCH, count: 128 }]);
    }
    await renderToday();
    fireEvent(text('today-screen'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 375, height: 667 } } });
    const muscle = within(text('today-plan-recovery-card')).getByText('Muscle');
    expect(muscle.props.numberOfLines).toBeUndefined();
    expect(text('today-plan-group-Chest-day-0')).toHaveTextContent('128');
    expect(text('today-plan-group-Chest-day-5')).toHaveTextContent('128');
    fireEvent.press(text('today-plan-group-Chest'));
    expect(text('today-plan-muscle-chest-day-5')).toHaveTextContent('128');
    const width = columnWidth(text('today-plan-muscle-chest-day-5'));
    expect(width).toBeGreaterThan(columnWidth(text('today-plan-muscle-chest-day-1')));
    expect(columnWidth(text('today-plan-muscle-chest-day-0'))).toBe(width);
    expect(columnWidth(text('today-plan-group-Chest-day-5'))).toBe(width);
    const friday = within(text('today-plan-recovery-card')).getByText('F');
    expect(columnWidth(friday)).toBe(width);
    expect(columnView(friday)).toHaveProp('pointerEvents', 'none');
    const week = text('today-plan-muscle-chest-week');
    expect(week).toHaveTextContent('512/1024');
    expect(week).toHaveStyle({ flexWrap: 'wrap' });
    expect(within(week).getByText('/1024')).toBeTruthy();
    const familyWeek = text('today-plan-group-Chest-week');
    expect(familyWeek).toHaveTextContent('512/2048');
    expect(familyWeek).toHaveProp('numberOfLines', 1);
    const familyWidth = StyleSheet.flatten(familyWeek.props.style).width;
    expect(familyWidth).toBeGreaterThan(64);
    expect(week).toHaveStyle({ width: familyWidth });
    expect(text('today-plan-recovery-sort-target')).toHaveStyle({ width: familyWidth });
    expect(text('today-plan-muscle-chest').props.accessibilityLabel).toContain('Friday 30-10-2026: 128 sets');
    expect(text('today-plan-muscle-chest').props.accessibilityLabel).toContain('this week 512 of 1024 sets');

    act(() => updatePreferences({ progressGrouped: false }));
    const nameHeader = text('today-plan-recovery-sort-name');
    fireEvent.press(nameHeader);
    expect(nameHeader).toHaveStyle({ flexDirection: 'column', minHeight: uiGeometry.tapTarget });
    expect(nameHeader).toHaveProp('hitSlop', { right: uiGeometry.tapTarget });
    expect(within(nameHeader).getByText('Muscle').props.numberOfLines).toBeUndefined();
    expect(screen.getByTestId('today-plan-recovery-sort-name-indicator-up', { includeHiddenElements: true })).toBeTruthy();
  });

  it('switches both ways over real older work, keeping weekly figures, full names and expanded families', async () => {
    await bootLocalApp();
    act(() => updatePreferences({ progressGrouped: true, progressCountSecondary: true }));
    await exerciseCatalogData.saveExerciseCatalogExercise({ id: BENCH.id, name: BENCH.name,
      mappings: ['biceps', 'triceps'].map(muscleGroupId => ({ muscleGroupId, role: 'secondary', weight: 1 })),
    });
    await logSession('sun', local(2026, 10, 25, 9), [{ ...BENCH, count: 3 }]);
    await logSession('fri', local(2026, 10, 30, 9), [{ ...BENCH, count: 1 }]);
    await renderToday();
    fireEvent.press(text('today-plan-group-Arms'));
    expect(text('today-plan-muscle-triceps-week')).toHaveTextContent('½/8');

    act(() => updatePreferences({ recoveryDays: 7 }));
    await waitFor(() => expect(text('today-plan-muscle-triceps-day-5')).toHaveTextContent('½'));
    expect(text('today-plan-muscle-triceps-day-0')).toHaveTextContent('1');
    expect(text('today-plan-muscle-triceps-day-1')).toHaveTextContent('');
    expect(text('today-plan-group-Arms-day-0')).toHaveTextContent('3');
    expect(text('today-plan-group-Arms-day-1')).toHaveTextContent('0');
    expect(text('today-plan-group-Arms-week')).toHaveTextContent('1/32');
    expect(text('today-plan-group-Arms-week')).toHaveProp('numberOfLines', 1);
    expect(text('today-plan-muscle-triceps-week')).toHaveTextContent('½/8');
    expect(text('today-plan-muscle-triceps').props.accessibilityLabel).toContain('Sunday 25-10-2026: 1.5 sets');
    for (const header of screen.getAllByRole('button').filter(button => button.props.testID?.startsWith('today-plan-group-'))) {
      if (!header.props.accessibilityState.expanded) fireEvent.press(header);
    }
    const longName = within(text('today-plan-muscle-serratus_anterior')).getByText('Serratus Anterior');
    expect(longName.props.numberOfLines).toBeUndefined();
    expect(text('today-plan-muscle-serratus_anterior').props.accessibilityLabel).toContain('Serratus Anterior');
    fireEvent.press(text('today-plan-muscle-triceps'));
    expect(mockPush).toHaveBeenCalledWith('/progress-history?muscleGroupId=triceps&metric=sets&secondary=shown');
    expect(text('today-plan-week-card')).toBeTruthy();

    act(() => updatePreferences({ recoveryDays: 4 }));
    await waitForGone(() => screen.queryByTestId('today-plan-muscle-triceps-day-5'));
    expect(text('today-plan-muscle-triceps-day-2')).toHaveTextContent('½');
    expect(text('today-plan-group-Arms')).toHaveProp('accessibilityState', { expanded: true });
  });

  it('uses seven days ungrouped and restores each account’s saved period while mounted', async () => {
    await renderToday();
    Storage.setItemSync(preferenceKey('account:B', 'recoveryDays'), '7');
    Storage.setItemSync(preferenceKey('account:B', 'progressGrouped'), 'false');
    await act(async () => setAccountLocalPreferenceAccount('B', true));
    await waitFor(() => expect(text('today-plan-muscle-quads-day-5')).toBeTruthy());
    expect(screen.queryByTestId('today-plan-group-Arms')).toBeNull();
    await act(async () => setAccountLocalPreferenceAccount(null, false));
    await waitForGone(() => screen.queryByTestId('today-plan-muscle-quads-day-5'));
  });

  it.each(['resolve', 'reject'] as const)('keeps a coherent previous model and ignores a stale seven-day %s after rapid changes', async outcome => {
    await bootLocalApp();
    const short = await loadTodayPlan(NOW, { weeklyTarget: 8, overrides: {}, countSecondary: false });
    const long = await loadTodayPlan(NOW, { weeklyTarget: 8, overrides: {}, countSecondary: false, recoveryDays: 7 });
    let resolveOld!: (plan: TodayPlan) => void;
    let rejectOld!: (error: Error) => void;
    const loadPlan = jest.fn((_now: Date, options: TodayPlanOptions) => options.recoveryDays === 7
      ? new Promise<TodayPlan>((resolve, reject) => { resolveOld = resolve; rejectOld = reject; })
      : Promise.resolve(short));
    await renderToday({ loadPlan });
    const row = text('today-plan-muscle-quads');
    act(() => updatePreferences({ recoveryDays: 7 }));
    expect(text('today-plan-muscle-quads')).toBe(row);
    expect(row.props.accessibilityLabel).toContain('Wednesday 28-10-2026:');
    expect(screen.queryByTestId('today-plan-muscle-quads-day-5')).toBeNull();
    act(() => updatePreferences({ recoveryDays: 4 }));
    await act(async () => {
      if (outcome === 'resolve') resolveOld(long);
      else rejectOld(new Error('old read failed'));
    });
    expect(screen.queryByTestId('today-plan-error')).toBeNull();
    expect(screen.queryByTestId('today-plan-muscle-quads-day-5')).toBeNull();
    expect(text('today-plan-muscle-quads').props.accessibilityLabel).toContain('Wednesday 28-10-2026:');
    expect(loadPlan.mock.calls.map(([, options]) => options.recoveryDays)).toEqual([4, 7, 4]);
  });

  it('re-reads the selected seven days on focus, foreground and local midnight into Monday', async () => {
    const listeners: ((state: AppStateStatus) => void)[] = [];
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
      listeners.push(listener);
      return { remove: jest.fn() };
    });
    await bootLocalApp();
    await logSession('sun', local(2026, 11, 1, 9), [{ ...BENCH, count: 3 }]);
    act(() => updatePreferences({ recoveryDays: 7 }));
    jest.useFakeTimers({ now: local(2026, 11, 1, 23, 59) });
    const loadPlan = jest.fn(loadTodayPlan);
    const now = () => new Date();
    const view = renderWithTheme(<TodayScreen groupState={signedOut} loadPlan={loadPlan} now={now} />);
    await waitFor(() => expect(text('today-plan-muscle-chest-week')).toHaveTextContent('3/8'));
    expect(text('today-plan-muscle-chest-week')).toHaveTextContent('3/8');
    await act(async () => { jest.advanceTimersByTime(60_000); });
    await waitFor(() => expect(text('today-plan-muscle-chest-week')).toHaveTextContent('0/8'));
    expect(text('today-plan-muscle-chest-day-5')).toHaveTextContent('3');
    expect(text('today-plan-muscle-chest').props.accessibilityLabel).toContain('Sunday 01-11-2026: 3 sets');
    expect(text('today-plan-recovery-today')).toHaveTextContent('M');
    act(() => listeners.forEach(listener => listener('active')));
    view.rerender(<TodayScreen groupState={signedOut} isFocused={false} loadPlan={loadPlan} now={now} />);
    view.rerender(<TodayScreen groupState={signedOut} isFocused loadPlan={loadPlan} now={now} />);
    expect(loadPlan).toHaveBeenCalledTimes(4);
    expect(loadPlan.mock.calls.every(([, options]) => options.recoveryDays === 7)).toBe(true);
  });
  it('shows the full weekly total on collapsed families and toggles only the pressed header', async () => {
    await bootLocalApp();
    act(() => updatePreferences({ progressGrouped: true, progressCountSecondary: true,
      muscleTargetMode: 'per-muscle', muscleTargetOverrides: { biceps: 1, triceps: 2 },
    }));
    await exerciseCatalogData.saveExerciseCatalogExercise({ id: BENCH.id, name: BENCH.name,
      mappings: ['biceps', 'triceps'].map(muscleGroupId => ({ muscleGroupId, role: 'secondary', weight: 1 })),
    });
    await logSession('fri', local(2026, 10, 30, 9), [{ ...BENCH, count: 3 }]);
    await renderToday();

    for (const header of screen.getAllByRole('button').filter(button => button.props.testID?.startsWith('today-plan-group-'))) {
      expect(header).toHaveProp('accessibilityState', { expanded: false });
    }
    expect(screen.queryAllByTestId(/^today-plan-muscle-/)).toHaveLength(0);
    expect(screen.queryByRole('button', { name: /^Biceps,/ })).toBeNull();
    const arms = text('today-plan-group-Arms');
    expect(arms).toHaveProp('accessibilityRole', 'button');
    expect(arms).toHaveProp('accessibilityLabel',
      'Arms, this week 3 of 19 sets, 1 of 4 muscle targets met, Wednesday 28-10-2026: 0 sets, Thursday 29-10-2026: 0 sets, Friday 30-10-2026: 3 sets, today: 0 sets');
    const armsWeek = text('today-plan-group-Arms-week');
    expect(armsWeek).toHaveTextContent('3/19');
    expect(within(armsWeek).getByText('3')).toHaveStyle({ color: roles.ink });
    expect(text('today-plan-group-Arms-day-0')).toHaveTextContent('0');
    expect(text('today-plan-group-Arms-day-1')).toHaveTextContent('0');
    expect(text('today-plan-group-Arms-day-2')).toHaveTextContent('3');
    expect(text('today-plan-group-Arms-today')).toHaveTextContent('0');
    expect(arms).toHaveStyle({ backgroundColor: roles.accentWash });
    // The wash reaches into the card padding, insetting its text without moving a column.
    expect(arms).toHaveStyle({ marginHorizontal: -uiSpace.sm, paddingHorizontal: uiSpace.sm });
    expect(arms).not.toHaveStyle({ borderTopWidth: 1 });
    expectNoPressedFill('today-plan-group-Arms', { backgroundColor: roles.accentWash });
    fireEvent.press(arms);
    expect(arms).toHaveProp('accessibilityState', { expanded: true });
    expect(text('today-plan-group-Legs')).toHaveProp('accessibilityState', { expanded: false });
    expect(screen.queryByTestId('today-plan-muscle-quads')).toBeNull();
    expectNoPressedFill('today-plan-muscle-biceps', { borderTopColor: roles.ruleSoft });
    expect(text('today-plan-group-Arms-day-2')).toHaveStyle({ backgroundColor: roles.accent });
    expect(within(text('today-plan-group-Arms-day-2')).getByText('3')).toHaveStyle({ color: roles.onAccent });
    expect(text('today-plan-group-Arms-day-0')).toHaveStyle({ backgroundColor: roles.surface, borderColor: roles.accent, borderWidth: 1 });
    expect(screen.queryByText('Group tiles = daily set totals')).toBeNull();
    expect(screen.queryByText('Daily total')).toBeNull();
    expect(muscleRows()).toEqual(['brachialis', 'forearms_grip', 'triceps', 'biceps']);
    const bicepsWeek = text('today-plan-muscle-biceps-week');
    expect(bicepsWeek).toHaveTextContent('1/1');
    expect(within(bicepsWeek).getByText('1')).toHaveStyle({ color: roles.gain });
    expect(text('today-plan-muscle-triceps-week')).toHaveTextContent('1/2');
    expect(text('today-plan-muscle-biceps').props.accessibilityLabel).toContain('this week 1.5 of 1 sets');
    fireEvent.press(text('today-plan-group-Legs'));
    fireEvent.press(arms);
    expect(text('today-plan-group-Arms')).toHaveProp('accessibilityState', { expanded: false });
    expect(screen.getByTestId('today-plan-group-Arms-collapsed', { includeHiddenElements: true })).toBeTruthy();
    expect(armsWeek).toHaveTextContent('3/19');
    expect(text('today-plan-group-Arms-day-2')).toHaveTextContent('3');
    expect(text('today-plan-group-Arms-today')).toHaveTextContent('0');
    expect(screen.queryByTestId('today-plan-muscle-biceps')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Biceps,/ })).toBeNull();
    expect(text('today-plan-muscle-quads')).toBeTruthy();
    expect(mockPush).not.toHaveBeenCalled();

    fireEvent.press(text('today-plan-group-Arms'));
    fireEvent.press(text('today-plan-muscle-biceps'));
    expect(mockPush).toHaveBeenCalledWith('/progress-history?muscleGroupId=biceps&metric=sets&secondary=shown');

    act(() => updatePreferences({ progressCountSecondary: false }));
    await waitFor(() => expect(text('today-plan-group-Arms-week')).toHaveTextContent('0/19'));
    expect(arms.props.accessibilityLabel).toContain('0 of 4 muscle targets met');
    expect(text('today-plan-group-Arms')).toHaveProp('accessibilityState', { expanded: true });
    expect(text('today-plan-group-Arms-day-2')).toHaveTextContent('0');
    expect(text('today-plan-muscle-biceps-day-2')).toHaveTextContent('');
    act(() => updatePreferences({ progressGrouped: false }));
    expect(screen.queryByTestId('today-plan-group-Arms')).toBeNull();
    expect(text('today-plan-muscle-biceps-week')).toHaveTextContent('0/1');
    act(() => updatePreferences({ progressGrouped: true }));
    expect(text('today-plan-group-Arms')).toHaveProp('accessibilityState', { expanded: false });
    expect(screen.queryByTestId('today-plan-muscle-biceps')).toBeNull();
  });

  it('uses this week only and highlights a family when every muscle meets its target, across themes', async () => {
    await bootLocalApp();
    await setMuscleTracked(['brachialis', 'forearms_grip'], false);
    act(() => updatePreferences({ progressGrouped: true, progressCountSecondary: true,
      muscleTargetMode: 'per-muscle', muscleTargetOverrides: { biceps: 1, triceps: 6 },
    }));
    await exerciseCatalogData.saveExerciseCatalogExercise({ id: BENCH.id, name: BENCH.name,
      mappings: [
        { muscleGroupId: 'biceps', role: 'primary', weight: 1 },
        { muscleGroupId: 'triceps', role: 'secondary', weight: 1 },
      ],
    });
    await logSession('sat', local(2026, 11, 7, 9), [{ ...BENCH, count: 3 }]);
    await logSession('tue', local(2026, 11, 10, 9), [{ ...BENCH, count: 4 }]);
    await renderToday({ now: () => local(2026, 11, 10, 15) });
    fireEvent.press(text('today-plan-group-Arms'));
    expect(text('today-plan-group-Arms-day-0')).toHaveTextContent('4');
    expect(text('today-plan-group-Arms-day-1')).toHaveTextContent('0');
    expect(text('today-plan-group-Arms-day-2')).toHaveTextContent('0');
    expect(text('today-plan-group-Arms-today')).toHaveTextContent('6');
    expect(text('today-plan-muscle-biceps-today')).toHaveTextContent('4');
    expect(text('today-plan-group-Arms-week')).toHaveTextContent('6/7');
    expect(within(text('today-plan-group-Arms-week')).getByText('6')).toHaveStyle({ color: roles.ink });

    act(() => updatePreferences({ muscleTargetOverrides: { biceps: 1, triceps: 3 } }));
    await waitFor(() => expect(text('today-plan-group-Arms-week')).toHaveTextContent('6/4'));
    expect(within(text('today-plan-group-Arms-week')).getByText('6')).toHaveStyle({ color: roles.ink });
    expect(text('today-plan-group-Arms').props.accessibilityLabel).toContain('1 of 2 muscle targets met');
    expect(text('today-plan-muscle-triceps-week')).toHaveTextContent('2/3');
    expect(within(text('today-plan-muscle-triceps-week')).getByText('2')).toHaveStyle({ color: roles.ink });

    act(() => updatePreferences({ muscleTargetOverrides: { biceps: 1, triceps: 2 } }));
    await waitFor(() => expect(text('today-plan-group-Arms-week')).toHaveTextContent('6/3'));
    expect(within(text('today-plan-group-Arms-week')).getByText('6')).toHaveStyle({ color: roles.gain });
    expect(text('today-plan-group-Arms').props.accessibilityLabel).toContain('2 of 2 muscle targets met');
    const dark = { theme: 'sage', mode: 'dark', custom: null } as const;
    try {
      await switchTheme(dark);
      const darkRoles = rolesFor(dark);
      expect(text('today-plan-group-Arms')).toHaveStyle({ backgroundColor: darkRoles.accentWash });
      expect(text('today-plan-group-Arms-today')).toHaveStyle({ backgroundColor: darkRoles.accent });
      expect(within(text('today-plan-group-Arms-today')).getByText('6')).toHaveStyle({ color: darkRoles.onAccent });
      expect(text('today-plan-group-Arms-day-1')).toHaveStyle({ backgroundColor: darkRoles.surface, borderColor: darkRoles.accent });
      expect(text('today-plan-muscle-biceps-today')).toHaveStyle({ backgroundColor: darkRoles.viz2 });
      expect(within(text('today-plan-group-Arms-week')).getByText('6')).toHaveStyle({ color: darkRoles.gain });
      expect(within(text('today-plan-group-Arms-week')).getByText('/3')).toHaveStyle({ color: darkRoles.inkMuted });
      expect(within(text('today-plan-muscle-biceps-week')).getByText('4')).toHaveStyle({ color: darkRoles.gain });
    } finally {
      await switchTheme(DEFAULT_APPEARANCE);
    }
  });

  it('sums eligible reported children, respecting Broad merging, tracking, and the calendar week', async () => {
    await bootLocalApp();
    act(() => updatePreferences({ progressGrouped: true, progressCountSecondary: true }));
    await exerciseCatalogData.saveExerciseCatalogExercise({ id: BENCH.id, name: BENCH.name, mappings: [
      { muscleGroupId: 'biceps', role: 'primary', weight: 1 },
      { muscleGroupId: 'brachialis', role: 'secondary', weight: 1 },
      { muscleGroupId: 'triceps', role: 'secondary', weight: 1 },
    ] });
    await logSession('sun', local(2026, 10, 25, 9), [{ ...BENCH, count: 10 }]);
    await logSession('fri', local(2026, 10, 30, 9), [{ ...BENCH, count: 1 }]);
    await renderToday();
    fireEvent.press(text('today-plan-group-Arms'));
    expect(text('today-plan-group-Arms-week')).toHaveTextContent('2/32');
    await act(() => applyBroadTemplate());
    await waitForGone(() => screen.queryByTestId('today-plan-muscle-brachialis'));
    expect(text('today-plan-group-Arms-week')).toHaveTextContent('1/24');
    expect(text('today-plan-group-Arms').props.accessibilityLabel).toContain('Arms, this week 1.5 of 24 sets');
    expect(text('today-plan-group-Arms-day-2')).toHaveTextContent('1');
    expect(text('today-plan-muscle-cm_biceps-week')).toHaveTextContent('1/8');

    await act(() => setMuscleTracked(['triceps'], false));
    await waitForGone(() => screen.queryByTestId('today-plan-muscle-cm_triceps'));
    expect(text('today-plan-group-Arms-week')).toHaveTextContent('1/16');
    expect(text('today-plan-group-Arms-day-2')).toHaveTextContent('1');
    await act(() => clearCombinedMuscles());
    await waitFor(() => expect(text('today-plan-muscle-brachialis-week')).toHaveTextContent('½/8'));
    expect(text('today-plan-group-Arms-week')).toHaveTextContent('1/24');
    expect(text('today-plan-group-Arms-day-2')).toHaveTextContent('1');
  });

  it('takes grouping from the active account and starts collapsed after account switches and remounts', async () => {
    const view = await renderToday();
    act(() => updatePreferences({ progressGrouped: true }));
    fireEvent.press(text('today-plan-group-Arms'));
    expect(text('today-plan-muscle-biceps')).toBeTruthy();
    Storage.setItemSync(preferenceKey('account:B', 'progressGrouped'), 'true');
    await act(async () => setAccountLocalPreferenceAccount('B', true));
    await waitFor(() => expect(text('today-plan-group-Arms')).toHaveProp('accessibilityState', { expanded: false }));
    expect(screen.queryByTestId('today-plan-muscle-biceps')).toBeNull();
    fireEvent.press(text('today-plan-group-Arms'));
    expect(text('today-plan-muscle-biceps')).toBeTruthy();
    view.unmount();
    await renderToday();
    expect(text('today-plan-group-Arms')).toHaveProp('accessibilityState', { expanded: false });
    expect(screen.queryByTestId('today-plan-muscle-biceps')).toBeNull();
    Storage.setItemSync(preferenceKey('account:C', 'progressGrouped'), 'false');
    await act(async () => setAccountLocalPreferenceAccount('C', true));
    await waitForGone(() => screen.queryByTestId('today-plan-group-Arms'));
    await waitFor(() => expect(text('today-plan-muscle-biceps')).toBeTruthy());
  });

  it('is a recovery card and a plan card', async () => {
    await renderToday();

    expect(within(text('today-plan-recovery-card')).getByText('Recovery')).toBeTruthy();
    expect(within(text('today-plan-week-card')).getByText('Plan')).toBeTruthy();
  });

  it("shows each muscle's sets on the last three days, today and this week against the target, under target first", async () => {
    await bootLocalApp();
    // Monday is this week but no recovery day; Thursday and Friday are; Saturday is today.
    await logSession('mon', local(2026, 10, 26, 9), [{ ...BENCH, count: 4 }]);
    await logSession('thu', local(2026, 10, 29, 9), [{ ...SQUAT, count: 3 }]);
    await logSession('fri', local(2026, 10, 30, 9), [{ ...BENCH, count: 2 }]);
    await logSession('sat', local(2026, 10, 31, 9), [{ ...SQUAT, count: 5 }]);
    await renderToday();

    // The columns: the three recovery days, then today, by their initials.
    expect(within(text('today-plan-recovery-card')).getByText('W')).toBeTruthy();
    expect(text('today-plan-recovery-today')).toHaveTextContent('S');
    expect(text('today-plan-muscle-quads-today')).toHaveTextContent('5');
    expect(text('today-plan-muscle-chest-today')).toHaveTextContent('');
    expect(text('today-plan-muscle-quads-week')).toHaveTextContent('8/8');

    const chest = within(text('today-plan-muscle-chest'));
    expect(chest.getByTestId('today-plan-muscle-chest-day-0')).toHaveTextContent('');
    expect(chest.getByTestId('today-plan-muscle-chest-day-1')).toHaveTextContent('');
    expect(chest.getByTestId('today-plan-muscle-chest-day-2')).toHaveTextContent('2');
    expect(text('today-plan-muscle-chest-week')).toHaveTextContent('6/8');
    // Direct Sets exclude Bench's secondaries and count every squat primary in full.
    expect(text('today-plan-muscle-triceps-day-2')).toHaveTextContent('');
    expect(text('today-plan-muscle-quads-day-1')).toHaveTextContent('3');

    const order = muscleRows();
    // Under 8: the untrained first, then chest's 6; squat's two primaries reach 8 and come last.
    expect(order.slice(-2).sort()).toEqual(['glutes_max', 'quads']);
    expect(order.indexOf('chest')).toBeLessThan(order.indexOf('quads'));
    expect(order.indexOf('triceps')).toBeLessThan(order.indexOf('chest'));
    expect(order.indexOf('biceps')).toBeLessThan(order.indexOf('triceps'));
    expect(text('today-plan-muscle-chest').props.accessibilityLabel).toBe(
      'Pectoralis, Wednesday 28-10-2026: rest, Thursday 29-10-2026: rest, Friday 30-10-2026: 2 sets, today: none yet, this week 6 of 8 sets',
    );
    expect(text('today-plan-muscle-quads').props.accessibilityLabel).toContain('Friday 30-10-2026: rest, today: 5 sets, this week 8 of 8 sets');
  });

  it.each([
    ['Monday', local(2026, 10, 26), true],
    ['Tuesday', local(2026, 10, 27), true],
    ['Wednesday', local(2026, 10, 28), true],
    ['Thursday', local(2026, 10, 29), false],
    ['Friday', local(2026, 10, 30), false],
    ['Saturday', local(2026, 10, 31), false],
    ['Sunday', local(2026, 11, 1), false],
  ] as const)('separates previous-week days from Monday only when needed on %s', async (_day, now, hasBoundary) => {
    await renderToday({ now: () => now });

    const card = within(text('today-plan-recovery-card'));
    expect(card.getByText('Target')).toBeTruthy();
    expect(card.queryByText('Week')).toBeNull();
    const boundary = screen.queryByTestId('today-plan-recovery-week-boundary');
    if (hasBoundary) {
      expect(boundary).toBeTruthy();
      // The first current-week column is Monday, even when it is today.
      expect(boundary!.parent!.parent).toHaveTextContent('M');
      expect(boundary!.parent!.parent).toHaveStyle({ marginLeft: uiSpace.sm });
    } else {
      expect(boundary).toBeNull();
    }
    expect(text('today-plan-muscle-quads-today')).not.toHaveStyle({ borderColor: roles.accent });
  });

  it.each([
    ['below', 15, roles.ink],
    ['at', 16, roles.gain],
    ['above', 17, roles.gain],
  ])('colours the weekly total %s target, flooring optional secondary half-credit for display', async (_state, count, color) => {
    await bootLocalApp();
    act(() => updatePreferences({ progressCountSecondary: true }));
    await logSession('fri', local(2026, 10, 30, 9), [{ ...BENCH, count }]);
    await renderToday();

    // Triceps gets 7.5, 8 and 8.5 allocated sets; colour uses the unrounded target comparison.
    const week = within(text('today-plan-muscle-triceps-week'));
    expect(week.getByText(String(Math.floor(count / 2)))).toHaveStyle({ color });
    expect(week.getByText('/8')).toHaveStyle({ color: roles.inkMuted });
    expect(text('today-plan-muscle-triceps-day-2')).toHaveTextContent(String(Math.floor(count / 2)));
    // The spoken label keeps one decimal.
    expect(text('today-plan-muscle-triceps').props.accessibilityLabel).toContain(`this week ${count / 2} of 8 sets`);
  });

  it('shows a lone secondary half set as ½ when secondary Sets are included', async () => {
    await bootLocalApp();
    act(() => updatePreferences({ progressCountSecondary: true }));
    await logSession('fri', local(2026, 10, 30, 9), [{ ...BENCH, count: 1 }]);
    await renderToday();

    expect(text('today-plan-muscle-triceps-day-2')).toHaveTextContent('½');
    expect(within(text('today-plan-muscle-triceps-week')).getByText('½')).toBeTruthy();
  });

  it('counts a whole set for each of three primaries in Recovery', async () => {
    await bootLocalApp();
    await exerciseCatalogData.saveExerciseCatalogExercise({
      id: BENCH.id, name: BENCH.name,
      mappings: ['chest', 'triceps', 'biceps'].map(muscleGroupId => ({ muscleGroupId, role: 'primary', weight: 1 })),
    });
    await logSession('fri', local(2026, 10, 30, 9), [{ ...BENCH, count: 1 }]);
    await renderToday();

    expect(text('today-plan-muscle-chest-day-2')).toHaveTextContent('1');
    expect(within(text('today-plan-muscle-chest-week')).getByText('1')).toHaveStyle({ color: roles.ink });
    expect(text('today-plan-muscle-chest').props.accessibilityLabel).toContain('today: none yet, this week 1 of 8 sets');
  });

  it("takes the target from Settings and counts secondary sets as Settings' Progress default says", async () => {
    await bootLocalApp();
    await logSession('fri', local(2026, 10, 30, 9), [{ ...BENCH, count: 2 }]);
    act(() => updatePreferences({ weeklyWorkingSetTarget: 12, progressCountSecondary: false }));
    await renderToday();

    expect(text('today-plan-muscle-chest-week')).toHaveTextContent('2/12');
    expect(text('today-plan-muscle-triceps-day-2')).toHaveTextContent('');

    fireEvent.press(text('today-plan-muscle-chest'));
    expect(mockPush).toHaveBeenCalledWith('/progress-history?muscleGroupId=chest&metric=sets&secondary=hidden');
  });

  it('switches Recovery counting in place and opens History using the mode that produced the visible counts', async () => {
    await bootLocalApp();
    await logSession('fri', local(2026, 10, 30, 9), [{ ...BENCH, count: 1 }]);
    const loadPlan = jest.fn(loadTodayPlan);
    let finishRead!: () => void;
    const view = await renderToday({ loadPlan });
    const chip = () => within(text('today-plan-recovery-card')).getByRole('switch', { name: 'Sets: Primary only' });
    const triceps = () => text('today-plan-muscle-triceps');
    const primary = '/progress-history?muscleGroupId=triceps&metric=sets&secondary=hidden';
    const secondary = '/progress-history?muscleGroupId=triceps&metric=sets&secondary=shown';
    expect(chip()).toHaveTextContent('Pri');
    expect(chip()).toHaveProp('accessibilityState', { checked: true });
    expect(muscleRows().indexOf('triceps')).toBeLessThan(muscleRows().indexOf('quads'));

    loadPlan.mockImplementationOnce((now, options) => new Promise(resolve => {
      finishRead = () => resolve(loadTodayPlan(now, options));
    }));
    fireEvent.press(chip());
    expect(loadPlan).toHaveBeenLastCalledWith(NOW, expect.objectContaining({ countSecondary: true }));
    expect(chip()).toHaveTextContent('Pri');
    expect(text('today-plan-muscle-triceps-week')).toHaveTextContent('0/8');
    fireEvent.press(triceps());
    expect(mockPush).toHaveBeenLastCalledWith(primary);

    await act(async () => finishRead());
    await waitFor(() => expect(chip()).toHaveTextContent('Sec'));
    expect(chip()).toHaveProp('accessibilityState', { checked: false });
    expect(text('today-plan-muscle-triceps-day-2')).toHaveTextContent('½');
    expect(text('today-plan-muscle-triceps-week')).toHaveTextContent('½/8');
    expect(muscleRows().indexOf('triceps')).toBeGreaterThan(muscleRows().indexOf('quads'));
    fireEvent.press(triceps());
    expect(mockPush).toHaveBeenLastCalledWith(secondary);
    expect(getAccountLocalPreferenceState().values.progressCountSecondary).toBe(false);

    view.rerender(<TodayScreen groupState={signedOut} isFocused={false} loadPlan={loadPlan} now={clock} />);
    view.rerender(<TodayScreen groupState={signedOut} loadPlan={loadPlan} now={clock} />);
    expect(loadPlan).toHaveBeenLastCalledWith(NOW, expect.objectContaining({ countSecondary: true }));

    fireEvent.press(chip());
    await waitFor(() => expect(chip()).toHaveTextContent('Pri'));
    expect(text('today-plan-muscle-triceps-day-2')).toHaveTextContent('');
    expect(text('today-plan-muscle-triceps-week')).toHaveTextContent('0/8');
    fireEvent.press(triceps());
    expect(mockPush).toHaveBeenLastCalledWith(primary);
  });

  it('clears the Recovery override when the saved choice changes or another account opens Today', async () => {
    await renderToday();
    const chip = () => text('today-plan-recovery-secondary');
    expect(chip()).toHaveTextContent('Pri');
    fireEvent.press(chip());
    await waitFor(() => expect(chip()).toHaveTextContent('Sec'));

    await act(async () => updatePreferences({ progressCountSecondary: true }));
    await act(async () => updatePreferences({ progressCountSecondary: false }));
    await waitFor(() => expect(chip()).toHaveTextContent('Pri'));

    fireEvent.press(chip());
    await waitFor(() => expect(chip()).toHaveTextContent('Sec'));
    Storage.setItemSync(preferenceKey('account:B', 'progressCountSecondary'), 'false');
    await act(async () => setAccountLocalPreferenceAccount('B', true));
    await waitFor(() => expect(chip()).toHaveTextContent('Pri'));
  });

  it('shows targets a sync pull changes while the page is open ([[muscle.weekly-targets]])', async () => {
    // A signed-in account whose targets sync has already adopted.
    Storage.setItemSync(syncedTargetsAdoptedKey('account:A'), 'true');
    Storage.setItemSync(preferenceKey('account:A', 'progressCountSecondary'), 'true');
    setAccountLocalPreferenceAccount('A', true);
    await bootLocalApp();
    await logSession('fri', local(2026, 10, 30, 9), [{ ...BENCH, count: 2 }]);
    await renderToday();
    fireEvent.press(text('today-plan-group-Chest'));
    fireEvent.press(text('today-plan-group-Arms'));
    fireEvent.press(text('today-plan-group-Legs'));
    expect(text('today-plan-muscle-chest-week')).toHaveTextContent('2/8');
    expect(text('today-plan-muscle-triceps-day-2')).toHaveTextContent('1');

    // The settings row another device or the coach changed, as the pull applies it.
    localDatabase().transaction(tx => applyPullPage(tx as Transaction, [{
      type: 'user_settings', id: 'settings', client_updated_at_ms: Date.now(),
      fields: { bodyweight_calculations_enabled: false, weekly_working_set_target: 10, muscle_target_mode: 'per_muscle',
        muscle_targets: '{"chest":12}', count_secondary_muscles: false,
        created_at: 1, updated_at: 1, deleted_at: null },
    }], 'user_settings'));
    await act(() => refreshAccountLocalSyncedPreferences());

    expect(text('today-plan-muscle-chest-week')).toHaveTextContent('2/12');
    expect(text('today-plan-muscle-quads-week')).toHaveTextContent('0/10');
    expect(text('today-plan-muscle-triceps-day-2')).toHaveTextContent('');
  });

  it("lists only the muscles the user tracks ([[muscle.untracked]])", async () => {
    await bootLocalApp();
    await setMuscleTracked(['calves'], false);
    await renderToday();

    const rows = muscleRows();
    expect(rows).toContain('quads');
    expect(rows).not.toContain('calves');
  });

  it('refreshes working-set eligibility while mounted, independently of Volume eligibility', async () => {
    await bootLocalApp();
    await persistSessionDraftSnapshot({
      sessionId: 'efforts', gymId: null, startedAt: local(2026, 10, 30, 9),
      exercises: [{ id: 'bench', exerciseDefinitionId: BENCH.id, name: BENCH.name,
        sets: [
          { id: 'working', weightValue: '100', repsValue: '5', setType: 'rir_2', performanceStatus: null },
          { id: 'warm', weightValue: '50', repsValue: '5', setType: 'warm_up', performanceStatus: null },
          { id: 'draft', weightValue: '100', repsValue: '5', setType: 'rir_2', performanceStatus: 'planned' },
          { id: 'skipped', weightValue: '100', repsValue: '5', setType: 'rir_2', performanceStatus: 'skipped' },
        ] }],
    }, { now: NOW });
    await completeSessionDraft('efforts', { completedAt: local(2026, 10, 30, 10), now: NOW });
    await renderToday();
    expect(text('today-plan-muscle-chest-week')).toHaveTextContent('1/8');

    act(() => updatePreferences({ workingSetEfforts: ['rir_2', 'warm_up'], volumeEfforts: [] }));
    await waitFor(() => expect(text('today-plan-muscle-chest-week')).toHaveTextContent('2/8'));
    act(() => updatePreferences({ workingSetEfforts: [] }));
    await waitFor(() => expect(text('today-plan-muscle-chest-week')).toHaveTextContent('0/8'));
  });

  it('refreshes merging and tracking while mounted even with one shared target', async () => {
    await bootLocalApp();
    await logSession('fri', local(2026, 10, 30, 9), [{ ...BENCH, count: 2 }]);
    await renderToday();
    expect(within(text('today-plan-muscle-chest')).getByText('Pectoralis')).toBeTruthy();

    await act(() => applyBroadTemplate());
    await waitFor(() => expect(within(text('today-plan-muscle-cm_chest')).getByText('Chest')).toBeTruthy());
    expect(screen.queryByTestId('today-plan-muscle-chest')).toBeNull();
    expect(screen.queryByTestId('today-plan-muscle-serratus_anterior')).toBeNull();
    expect(text('today-plan-muscle-cm_chest-week')).toHaveTextContent('2/8');

    await act(() => setMuscleTracked(['chest', 'serratus_anterior'], false));
    await waitForGone(() => screen.queryByTestId('today-plan-muscle-cm_chest'));
  });

  it("measures each muscle against its own target in Per muscle mode ([[muscle.weekly-targets]])", async () => {
    await bootLocalApp();
    await logSession('fri', local(2026, 10, 30, 9), [{ ...BENCH, count: 2 }]);
    act(() => updatePreferences({ weeklyWorkingSetTarget: 10, muscleTargetMode: 'per-muscle', muscleTargetOverrides: { chest: 2 } }));
    await renderToday();

    expect(text('today-plan-muscle-chest-week')).toHaveTextContent('2/2');
    // Other muscles inherit the default.
    expect(text('today-plan-muscle-triceps-week')).toHaveTextContent('0/10');

    // A target changed while Today shows reads again.
    act(() => updatePreferences({ muscleTargetOverrides: { chest: 4, triceps: 3 } }));
    await waitFor(() => expect(text('today-plan-muscle-chest-week')).toHaveTextContent('2/4'));
    expect(text('today-plan-muscle-triceps-week')).toHaveTextContent('0/3');
  });

  it('reports a failed catalogue in Per muscle mode, and Retry loads it again (a failed catalogue read)', async () => {
    act(() => updatePreferences({ muscleTargetMode: 'per-muscle', muscleTargetOverrides: { chest: 2 } }));
    const groups = jest.spyOn(exerciseCatalogData, 'listExerciseCatalogMuscleGroups').mockRejectedValueOnce(new Error('database is locked'));
    renderWithTheme(<TodayScreen groupState={signedOut} now={clock} />);

    await waitFor(() => expect(text('today-plan-error')).toBeTruthy());
    fireEvent.press(text('today-plan-error-retry'));
    await waitFor(() => expect(text('today-plan-muscle-chest-week')).toHaveTextContent('0/2'));
    expect(groups.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it("opens a muscle's progress history from its row and leaves general Progress to the tab bar", async () => {
    await renderToday();

    const card = within(text('today-plan-recovery-card'));
    expect(card.getByRole('switch', { name: 'Sets: Primary only' })).toBeTruthy();
    expect(card.queryByText('Progress')).toBeNull();
    fireEvent.press(text('today-plan-muscle-quads'));
    expect(mockPush.mock.calls).toEqual([['/progress-history?muscleGroupId=quads&metric=sets&secondary=hidden']]);
  });

  it('sorts muscles alphabetically and by their numeric weekly target in both directions', async () => {
    await bootLocalApp();
    act(() => updatePreferences({ muscleTargetMode: 'per-muscle', muscleTargetOverrides: { chest: 12, quads: 2 } }));
    await renderToday();

    const name = text('today-plan-recovery-sort-name');
    const target = text('today-plan-recovery-sort-target');
    const names = () => muscleRows().map(id => (text(`today-plan-muscle-${id}`).props.accessibilityLabel as string).split(',')[0]);
    const alphabetical = names().sort((left, right) => left.localeCompare(right));

    fireEvent.press(name);
    expect(names()).toEqual(alphabetical);
    expect(name).toHaveProp('accessibilityState', { selected: true });
    expect(name.props.accessibilityLabel).toContain('Current sort: A to Z.');
    fireEvent.press(name);
    expect(names()).toEqual([...alphabetical].reverse());

    fireEvent.press(target);
    expect(muscleRows().at(0)).toBe('chest');
    expect(muscleRows().at(-1)).toBe('quads');
    expect(target.props.accessibilityLabel).toContain('Current sort: high to low.');
    expect(name).toHaveProp('accessibilityState', { selected: false });
    fireEvent.press(target);
    expect(muscleRows().at(0)).toBe('quads');
    expect(muscleRows().at(-1)).toBe('chest');
    expect(target.props.accessibilityLabel).toContain('Current sort: low to high.');
  });

  it('sorts families by the sum of muscle shortfalls and expanded muscles by their own shortfalls', async () => {
    await bootLocalApp();
    act(() => updatePreferences({
      progressGrouped: true, progressCountSecondary: true, weeklyWorkingSetTarget: 3, muscleTargetMode: 'per-muscle',
      muscleTargetOverrides: { biceps: 4, brachialis: 4, triceps: 4 },
    }));
    await exerciseCatalogData.saveExerciseCatalogExercise({
      id: BENCH.id, name: BENCH.name, mappings: [{ muscleGroupId: 'biceps', role: 'primary', weight: 1 }],
    });
    await exerciseCatalogData.saveExerciseCatalogExercise({
      id: SQUAT.id, name: SQUAT.name, mappings: [
        { muscleGroupId: 'triceps', role: 'primary', weight: 1 },
        { muscleGroupId: 'forearms_grip', role: 'secondary', weight: 1 },
      ],
    });
    await logSession('mon', local(2026, 10, 26, 9), [{ ...BENCH, count: 1 }]);
    await logSession('fri', local(2026, 10, 30, 9), [{ ...SQUAT, count: 6 }]);
    await renderToday();

    const families = () => screen.getAllByTestId(/^today-plan-group-(Arms|Core|Lower Legs)$/)
      .map(row => row.props.testID.replace('today-plan-group-', ''));
    const target = text('today-plan-recovery-sort-target');
    const card = within(text('today-plan-recovery-card'));
    const arms = text('today-plan-group-Arms');
    fireEvent.press(arms);

    expect(card.queryByRole('button', { name: /^Muscle\./ })).toBeNull();
    expect(card.queryByText('Sets remaining')).toBeNull();
    expect(target).toHaveTextContent('Target');
    // Arms has a 7-set shortfall despite 10/15 overall. Core and Lower Legs each need 6.
    expect(text('today-plan-group-Arms-week')).toHaveTextContent('10/15');
    expect(families()).toEqual(['Arms', 'Core', 'Lower Legs']);
    expect(muscleRows()).toEqual(['brachialis', 'biceps', 'forearms_grip', 'triceps']);
    expect(arms).toHaveProp('accessibilityState', { expanded: true });
    expect(target).toHaveProp('accessibilityState', { selected: true });
    expect(target.props.accessibilityLabel).toContain('Target, sets remaining. Current sort: high to low.');

    fireEvent.press(target);
    expect(families()).toEqual(['Core', 'Lower Legs', 'Arms']);
    expect(muscleRows()).toEqual(['forearms_grip', 'triceps', 'biceps', 'brachialis']);
    expect(target.props.accessibilityLabel).toContain('Target, sets remaining. Current sort: low to high.');
    expect(arms).toHaveProp('accessibilityState', { expanded: true });
  });

  it('opens Planner from the plan card', async () => {
    await renderToday();

    fireEvent.press(within(text('today-plan-week-card')).getByText('Planner'));
    expect(mockPush).toHaveBeenCalledWith('/planner');
  });

  it('marks the trained and planned days and lists the next planned sessions, each opening its plan', async () => {
    await bootLocalApp();
    await logSession('thu', local(2026, 10, 29, 9), [{ ...SQUAT, count: 3 }]);
    const today = await createPlan('Push A', local(2026, 10, 31, 18));
    const sunday = await createPlan('Legs B', local(2026, 11, 1, 10), [SQUAT, BENCH]);
    await createPlan('Missed', local(2026, 10, 28, 18));
    await createPlan('Next week', local(2026, 11, 2, 10));
    await createPlan('Someday', null);
    await renderToday();

    // getDay: Thursday 4, Saturday 6, Sunday 0, Wednesday 3.
    expect(text('today-plan-week-day-4-trained')).toBeTruthy();
    expect(text('today-plan-week-day-6-planned')).toBeTruthy();
    expect(text('today-plan-week-day-0-planned')).toBeTruthy();
    expect(text('today-plan-week-day-3-nothing')).toBeTruthy();
    expect(text('today-plan-week-day-6').props.accessibilityLabel).toBe('Saturday 31-10-2026, today: planned');

    expect(plannedRows()).toEqual([`today-plan-next-${today}`, `today-plan-next-${sunday}`]);
    expect(text(`today-plan-next-${today}-day`)).toHaveTextContent('Today');
    expect(text(`today-plan-next-${today}-figures`)).toHaveTextContent('1 ex · 3 target sets');
    expect(text(`today-plan-next-${today}-muscles`)).toHaveTextContent('Pectoralis');
    expect(text(`today-plan-next-${sunday}-day`)).toHaveTextContent('Sun');
    expect(text(`today-plan-next-${sunday}-figures`)).toHaveTextContent('2 ex · 6 target sets');
    expect(text(`today-plan-next-${sunday}-muscles`)).toHaveTextContent('Glute Max · Quads · Pectoralis');

    expectNoPressedFill(`today-plan-next-${sunday}`, { borderTopColor: rolesFor(DEFAULT_APPEARANCE).ruleSoft });
    fireEvent.press(text(`today-plan-next-${sunday}`));
    expect(mockPush).toHaveBeenCalledWith(`/session-plan/${sunday}`);
  });

  it('updates complete Plan spoken dates live while weekday and relative labels retain their roles', async () => {
    await bootLocalApp();
    const next = await createPlan('Sunday plan', local(2026, 11, 1, 10));
    await renderToday();
    const dayCell = text('today-plan-week-day-6');
    for (const [dateFormat, today, recoveryDay, scheduled] of [
      ['MM-DD-YYYY', '10-31-2026', '10-28-2026', '11-01-2026'],
      ['YYYY-MM-DD', '2026-10-31', '2026-10-28', '2026-11-01'],
      ['DD-MM-YYYY', '31-10-2026', '28-10-2026', '01-11-2026'],
    ] as const) {
      act(() => updatePreferences({ dateFormat }));
      await waitFor(() => expect(text('today-plan-week-day-6')).toHaveProp('accessibilityLabel', `Saturday ${today}, today: nothing`));
      expect(text('today-plan-muscle-chest').props.accessibilityLabel).toContain(`Wednesday ${recoveryDay}:`);
      expect(text(`today-plan-next-${next}`).props.accessibilityLabel).toContain(`Sunday ${scheduled} 10:00`);
      expect(text(`today-plan-next-${next}-day`)).toHaveTextContent('Sun');
      expect(text('today-plan-week-day-6')).toBe(dayCell);
    }
  });

  it('lists at most three planned sessions', async () => {
    await bootLocalApp();
    for (const hour of [16, 17, 18, 19]) await createPlan(`At ${hour}`, local(2026, 10, 31, hour));
    await renderToday();

    expect(plannedRows()).toHaveLength(3);
  });

  it('says when nothing is planned this week', async () => {
    await renderToday();
    expect(text('today-plan-next-empty')).toHaveTextContent('Nothing planned this week.');
  });

  it('shows loading while the first read is pending (a pending read)', async () => {
    await bootLocalApp();
    renderWithTheme(<TodayScreen groupState={signedOut} loadPlan={() => new Promise<TodayPlan>(() => {})} now={clock} />);
    expect(text('today-plan-loading')).toBeTruthy();
  });

  it('reports a failed read inline and retries it (a failed read)', async () => {
    await bootLocalApp();
    const loadPlan = jest.fn().mockRejectedValueOnce(new Error('database is locked'));
    loadPlan.mockResolvedValue({ recoveryDays: [], today: NOW, muscles: [], week: [], next: [] } satisfies TodayPlan);
    renderWithTheme(<TodayScreen groupState={signedOut} loadPlan={loadPlan} now={clock} />);

    await waitFor(() => expect(text('today-plan-error')).toBeTruthy());
    expect(screen.getByText("Couldn't load your plan")).toBeTruthy();
    fireEvent.press(text('today-plan-error-retry'));
    await waitFor(() => expect(text('today-plan-recovery-card')).toBeTruthy());
    expect(loadPlan).toHaveBeenCalledTimes(2);
  });
});

describe('Today: the Plan page among the cards', () => {
  const selected = (testID: string) => text(testID).props.accessibilityState?.selected;

  it('puts Plan first among the tabs and opens on You', async () => {
    await renderToday();

    expect(screen.getAllByRole('tab').map((tab) => tab.props.testID)).toEqual([
      'today-plan-section-tab',
      'today-progress-section-tab',
      'today-group-section-tab',
    ]);
    expect(selected('today-progress-section-tab')).toBe(true);
    // The pager starts one card's step on: 361 + the 32pt gap on a 393pt phone.
    fireEvent(text('today-screen'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 393, height: 760 } } });
    expect(text('today-screen-pager').props.contentOffset).toEqual({ x: 393, y: 0 });

    fireEvent.press(text('today-plan-section-tab'));
    expect(selected('today-plan-section-tab')).toBe(true);
    const page = within(text('today-plan-section-scroll'));
    const rows = page.getByTestId('today-plan-recovery-rows');
    expect(rows.type).toBe('View');
    expect(StyleSheet.flatten(rows.props.style)?.maxHeight).toBeUndefined();
    expect(muscleRows().length).toBeGreaterThan(10);
    expect(page.getByTestId('today-plan-week-card')).toBeTruthy();
  });

  it("fills the Plan page's card with its panel for a failed read", async () => {
    await bootLocalApp();
    renderWithTheme(<TodayScreen groupState={signedOut} loadPlan={() => Promise.reject(new Error('locked'))} now={clock} />);

    await waitFor(() => expect(within(text('today-plan-section')).getByTestId('today-plan-error')).toBeTruthy());
    expect(text('today-plan-error')).toHaveStyle({ flex: 1, justifyContent: 'center' });
  });
});
