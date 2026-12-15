/* eslint-disable import/first */
jest.mock('@/src/data/bootstrap', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- native database boundary.
  require('./helpers/local-data').localDataBootstrapModule());
let mockUserId = 'A';
jest.mock('@/src/auth', () => ({ useAuth: () => ({ user: { id: mockUserId } }) }));
const mockRefreshNetwork = jest.fn();
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: {
    addEventListener: (report: (state: { isConnected: boolean }) => void) => {
      report({ isConnected: true });
      return () => undefined;
    },
    refresh: () => mockRefreshNetwork(),
  },
}));
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }), useLocalSearchParams: () => ({}),
  useIsFocused: () => true,
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- native navigation boundary.
  useFocusEffect: (callback: () => void | (() => void)) => require('react').useEffect(callback, [callback]),
}));

import { act, fireEvent, renderHook, screen, waitFor, within } from '@testing-library/react-native';
import { Storage } from 'expo-sqlite/kv-store';
import { ConnectionStatus } from '@/components/connectivity/connection-status';
import {
  DataSyncSettingsScreen,
  EffortSettingsScreen,
  ProgressSettingsScreen,
  RecoverySettingsScreen,
  RestTimerSettingsScreen,
} from '@/components/settings/sub-pages';
import { EverythingElseSettingsScreen } from '@/components/settings/everything-else';
import ProgressRoute from '../app/(tabs)/progress';
import { EffortSheet } from '@/components/exercise-page/exercise-sheets';
import { useUiText } from '@/components/ui/text-roles';
import { AppThemeProvider } from '@/components/ui/theme-context';
import { renderWithTheme } from './helpers/theme';
import { uiFonts, uiTypography } from '@/components/ui/tokens';
import { createConnectionDiagnostics } from '@/src/connectivity/diagnostics';
import { __resetAccountLocalPreferencesForTests, ensureAccountLocalPreferencesLoaded, getAccountLocalPreferenceState, setAccountLocalPreferenceAccount } from '@/src/preferences/account-local';
import { updatePreferences } from '@/src/preferences/hooks';
import { closeLocalData, loadMaestroFixture, resetLocalData } from './helpers/local-data';

// The live text roles. Read before the render under test: `renderHook` would
// otherwise take over `screen`.
const liveText = () => renderHook(() => useUiText(), { wrapper: AppThemeProvider }).result.current;

const values = () => getAccountLocalPreferenceState().values;
// Settings' sub pages that edit preferences, beside Data & sync, which reports
// every preference error and retries it with Refresh.
const SettingsPages = () => (
  <>
    <ProgressSettingsScreen />
    <RecoverySettingsScreen />
    <EffortSettingsScreen />
    <RestTimerSettingsScreen />
    <DataSyncSettingsScreen />
  </>
);
const ProgressSettingsAndPage = () => (
  <>
    <ProgressSettingsScreen />
    <DataSyncSettingsScreen />
    <ProgressRoute />
  </>
);
const openSettings = async () => {
  setAccountLocalPreferenceAccount('A', true);
  await ensureAccountLocalPreferencesLoaded();
  renderWithTheme(<SettingsPages />);
  await waitFor(() => expect(screen.getByTestId('settings-target-window')).toHaveProp('value', '4'));
};
const editNumber = (id: string, value: string) => {
  fireEvent.changeText(screen.getByTestId(id), value);
  fireEvent(screen.getByTestId(id), 'endEditing');
};
beforeEach(() => { mockUserId = 'A'; resetLocalData(); });
afterEach(() => { jest.restoreAllMocks(); closeLocalData(); });

const LABEL = { fontFamily: uiFonts.display.family, fontWeight: '700', fontSize: uiTypography.size.xxs, textTransform: 'uppercase' } as const;

it('shows connection diagnostics inline and opens the shared sync event log from Data & sync', async () => {
  setAccountLocalPreferenceAccount('A', true);
  await ensureAccountLocalPreferencesLoaded();
  mockRefreshNetwork.mockClear().mockResolvedValueOnce({ isConnected: true });
  const diagnostics = createConnectionDiagnostics('A');
  diagnostics.startRead('Group data')('NETWORK');
  diagnostics.reportSync({ outcome: 'internal', errorCode: 'INTERNAL', pushed: 25, pulled: 9, durationMs: 1750 }, Date.now(), 1);
  renderWithTheme(<ConnectionStatus diagnostics={diagnostics}>
    <DataSyncSettingsScreen />
  </ConnectionStatus>);

  expect(screen.queryByTestId('connection-status-card')).toBeNull();
  expect(screen.getByTestId('settings-sync-status-network')).toHaveTextContent(/Online · since/);
  expect(screen.getByTestId('settings-sync-status-error')).toHaveTextContent(/Sync · INTERNAL\s*\d+ seconds? ago/);
  expect(screen.getByTestId('settings-sync-status-refresh-button')).toBeEnabled();
  fireEvent.press(screen.getByTestId('settings-sync-status-refresh-button'));
  await waitFor(() => expect(mockRefreshNetwork).toHaveBeenCalledTimes(1));

  fireEvent.press(screen.getByRole('button', { name: 'Event log' }));
  const sheet = within(screen.getByTestId('connection-status-sheet'));
  expect(sheet.queryByText('Device network')).toBeNull();
  expect(sheet.getByText('Connected')).toBeTruthy();
  expect(sheet.getByText('Sync failed')).toBeTruthy();
  expect(sheet.queryByText('Rows sent')).toBeNull();
  fireEvent.press(sheet.getByTestId('connection-sync-event-2'));
  expect(sheet.getByTestId('connection-sync-event-2-sent')).toHaveTextContent(/Rows sent.*25/);
  expect(sheet.getByText('Rows received')).toBeTruthy();
  expect(sheet.getByText('1750 ms')).toBeTruthy();
  expect(sheet.getByText('INTERNAL')).toBeTruthy();
  expect(sheet.queryByText('Sync details')).toBeNull();
  fireEvent.press(sheet.getByTestId('connection-sync-event-2'));
  expect(sheet.queryByText('Rows sent')).toBeNull();
});

it('offers Recovery Days above the two segments and keeps a failed choice on the saved value until Refresh', async () => {
  await openSettings();
  const recovery = within(screen.getByTestId('settings-recovery-screen'));
  expect(recovery.getByText('Recovery Days')).toBeTruthy();
  expect(recovery.getAllByRole('tab').map(tab => tab.props.accessibilityLabel)).toEqual(['4 days', '7 days']);
  expect(recovery.getByTestId('settings-recovery-days-4')).toHaveProp('accessibilityState', { selected: true });
  const write = jest.spyOn(Storage, 'setItemSync').mockImplementationOnce(() => { throw Error('disk full'); });
  fireEvent.press(recovery.getByTestId('settings-recovery-days-7'));
  expect(recovery.getByTestId('settings-recovery-days-4')).toHaveProp('accessibilityState', { selected: true });
  expect(screen.getByTestId('settings-sync-status-error')).toHaveTextContent(/could not be saved/);
  expect(values().recoveryDays).toBe(4);
  write.mockRestore();
  fireEvent.press(screen.getByTestId('settings-sync-status-refresh-button'));
  await waitFor(() => expect(recovery.getByTestId('settings-recovery-days-7')).toHaveProp('accessibilityState', { selected: true }));
  fireEvent.press(recovery.getByTestId('settings-recovery-days-4'));
  expect(values().recoveryDays).toBe(4);
});

it('keeps adjacent Primary only settings independent and persists their choices', async () => {
  await openSettings();
  const sets = () => screen.getByRole('switch', { name: 'Sets: Primary only' });
  const volume = () => screen.getByRole('switch', { name: 'Volume: Primary only' });
  expect(sets()).toHaveProp('accessibilityState', { checked: true });
  expect(volume()).toHaveProp('accessibilityState', { checked: false });
  fireEvent.press(volume());
  expect(values()).toMatchObject({ progressCountSecondary: false, muscleVolumePrimaryOnly: true });
  expect(sets()).toHaveProp('accessibilityState', { checked: true });
  fireEvent.press(sets());
  expect(values()).toMatchObject({ progressCountSecondary: true, muscleVolumePrimaryOnly: true });
  expect(volume()).toHaveProp('accessibilityState', { checked: true });
  __resetAccountLocalPreferencesForTests();
  setAccountLocalPreferenceAccount('A', true);
  await ensureAccountLocalPreferencesLoaded();
  expect(values()).toMatchObject({ progressCountSecondary: true, muscleVolumePrimaryOnly: true });
});

it.each([[false, false], [false, true], [true, false], [true, true]])(
  'explains Counting on demand without changing secondary Sets=%s or primary-only Volume=%s',
  async (progressCountSecondary, muscleVolumePrimaryOnly) => {
    await openSettings();
    act(() => updatePreferences({ progressCountSecondary, muscleVolumePrimaryOnly }));
    const saved = { ...values() };
    const write = jest.spyOn(Storage, 'setItemSync');
    const trigger = screen.getByRole('button', { name: 'About counting' });
    expect(trigger).toHaveStyle({ width: 44, height: 44 });
    expect(screen.getByRole('header', { name: 'Counting' })).toHaveStyle(LABEL);
    expect(screen.queryByTestId('settings-counting-help')).toBeNull();

    fireEvent.press(trigger);
    const help = within(screen.getByTestId('settings-counting-help'));
    expect(help.getAllByRole('header').map(heading => heading.props.children)).toEqual(['About counting', 'Sets', 'Volume']);
    expect(help.getByText('Each primary muscle gets 1 working set. With “Sets: Primary only” off, each secondary muscle also gets ½ set.')).toBeTruthy();
    expect(help.getByText('Muscle Volume is load per side × reps. Primary muscles split this equally. With “Volume: Primary only” off, secondary muscles share an additional half of that amount.')).toBeTruthy();
    expect(help.queryAllByRole('button')).toHaveLength(0);
    fireEvent.press(screen.getByTestId('settings-counting-help-backdrop', { includeHiddenElements: true }));
    expect(screen.queryByTestId('settings-counting-help')).toBeNull();
    expect(screen.getByRole('switch', { name: 'Sets: Primary only' })).toHaveProp('accessibilityState', { checked: !progressCountSecondary });
    expect(screen.getByRole('switch', { name: 'Volume: Primary only' })).toHaveProp('accessibilityState', { checked: muscleVolumePrimaryOnly });
    fireEvent.press(screen.getByTestId('settings-counting-info'));
    expect(screen.getByTestId('settings-counting-help')).toBeTruthy();
    expect(values()).toEqual(saved);
    expect(write).not.toHaveBeenCalled();
  },
);

it('draws Progress and Effort as sections of rows: micro-label headings, option-role row names', async () => {
  const uiText = liveText();
  await openSettings();
  const progress = within(screen.getByTestId('settings-section-progress'));
  for (const heading of ['Opens on', 'Display', 'Periods', 'Counting']) {
    expect(progress.getByRole('header', { name: heading })).toHaveStyle(LABEL);
  }
  for (const label of ['Muscle view', 'Default view', 'Default period', 'Default muscle metric', 'Default exercise metric',
    'Progress period (weeks)', 'History look-back (weeks)', 'Group by muscle family', 'Sets: Primary only', 'Volume: Primary only']) {
    expect(progress.getByText(label)).toHaveStyle(uiText.option);
  }
  // Auto-start is a form card's switch row under the `Rest timer` section heading.
  expect(screen.getByRole('switch', { name: 'Auto-start rest timer' })).toBeOnTheScreen();
  expect(screen.getByRole('header', { name: 'Rest timer' })).toHaveStyle(LABEL);
  const effort = within(screen.getByTestId('settings-effort-selections'));
  expect(effort.getAllByRole('header').map(heading => heading.props.children)).toEqual(['Display', 'Working set', 'Volume']);
  effort.getAllByRole('header').forEach(heading => expect(heading).toHaveStyle(LABEL));
  expect(effort.getAllByText('Warm-up')[0]).toHaveStyle(uiText.option);
});

const openSettingsAndProgress = async () => {
  await loadMaestroFixture('exercise-block-history');
  setAccountLocalPreferenceAccount('A', true);
  await ensureAccountLocalPreferencesLoaded();
  const page = renderWithTheme(<ProgressSettingsAndPage />);
  await screen.findByTestId('stats-muscle-table');
  return page;
};

it('saves List or 3D for Muscle while Exercise always lists full figures and opens on Sets', async () => {
  const page = await openSettingsAndProgress();
  const selector = within(screen.getByTestId('settings-muscle-view-row'));
  expect(selector.getAllByRole('tab').map(tab => tab.props.accessibilityLabel)).toEqual(['List', '3D']);
  expect(screen.queryByTestId('settings-muscle-view-heatmap')).toBeNull();
  fireEvent.press(screen.getByTestId('settings-muscle-view-3d'));
  await screen.findByTestId('stats-muscle-body-card');
  fireEvent.press(screen.getByTestId('stats-view-mode-chip'));
  await screen.findByTestId('stats-exercise-list');
  expect(screen.queryByTestId('stats-muscle-body-card')).toBeNull();
  expect(screen.getByTestId('stats-metric-chip')).toHaveTextContent('Sets');
  fireEvent.press(screen.getByTestId('stats-metric-chip'));
  fireEvent.press(screen.getByTestId('stats-metric-chip'));
  expect(screen.getByTestId('stats-metric-chip')).toHaveTextContent('1RM');
  expect(screen.queryByTestId('stats-muscle-body-card')).toBeNull();
  expect(screen.getByTestId('stats-exercise-list')).toBeTruthy();
  expect(values().progressMuscleLayout).toBe('3d');
  fireEvent.press(screen.getByTestId('stats-metric-chip'));
  expect(screen.getByTestId('stats-metric-chip')).toHaveTextContent('Sets');
  expect(screen.queryByTestId('stats-muscle-body-card')).toBeNull();
  fireEvent.press(screen.getByTestId('stats-view-mode-chip'));
  await screen.findByTestId('stats-muscle-body-card');
  page.unmount();
  __resetAccountLocalPreferencesForTests();
  setAccountLocalPreferenceAccount('A', true);
  await ensureAccountLocalPreferencesLoaded();
  renderWithTheme(<ProgressSettingsAndPage />);
  await screen.findByTestId('stats-muscle-body-card');
  expect(screen.getByTestId('settings-muscle-view-3d')).toHaveProp('accessibilityState', { selected: true });
  fireEvent.press(screen.getByTestId('settings-muscle-view-list'));
  // The breakdown chosen on the page was for that visit: this one opens on Muscle.
  await screen.findByTestId('stats-muscle-table');
  expect(screen.queryByTestId('stats-muscle-body-card')).toBeNull();
});

it('sets what Progress opens on: view, period, each metric, grouping and secondary sets', async () => {
  const page = await openSettingsAndProgress();
  const defaults = within(screen.getByTestId('settings-progress-defaults'));
  expect(defaults.getAllByRole('tab').map(tab => tab.props.accessibilityLabel)).toEqual(
    ['Muscle', 'Exercise', '4 weeks', 'This week', 'Sets', 'Volume', 'Sets', 'Volume', '1RM']);
  fireEvent.press(screen.getByTestId('settings-progress-breakdown-exercise'));
  fireEvent.press(screen.getByTestId('settings-progress-period-this-week'));
  fireEvent.press(screen.getByTestId('settings-progress-metric-totalVolume'));
  fireEvent.press(screen.getByTestId('settings-progress-exercise-metric-estimatedOneRepMax'));
  fireEvent.press(screen.getByTestId('settings-progress-grouped'));
  fireEvent.press(screen.getByTestId('settings-progress-count-secondary'));
  expect(values()).toMatchObject({ progressBreakdown: 'exercise', progressPeriod: 'this-week', progressMetric: 'totalVolume',
    progressExerciseMetric: 'estimatedOneRepMax', progressGrouped: false, progressCountSecondary: true });
  expect(screen.getByTestId('settings-progress-grouped')).toHaveProp('accessibilityState', { checked: false });

  // The mounted page follows each default as it changes.
  await screen.findByTestId('stats-exercise-list');
  expect(screen.getByTestId('stats-period-chip')).toHaveTextContent('This week');
  expect(screen.getByTestId('stats-metric-chip')).toHaveTextContent('1RM');
  fireEvent.press(screen.getByTestId('stats-view-mode-chip'));
  await screen.findByTestId('stats-muscle-table');
  expect(screen.getByTestId('stats-metric-chip')).toHaveTextContent('Volume');
  // Off is the default now, so the Filters button reads unchanged.
  expect(screen.getByTestId('stats-filters')).toHaveProp('accessibilityLabel', 'Filters');
  expect(screen.queryAllByTestId(/^stats-family-header-/)).toHaveLength(0);
  fireEvent.press(screen.getByTestId('stats-filters'));
  expect(screen.getByTestId('stats-group-toggle')).toHaveProp('accessibilityState', { checked: false });
  expect(screen.getByTestId('stats-secondary-toggle')).toHaveProp('accessibilityState', { checked: false });
  fireEvent.press(screen.getByTestId('stats-group-toggle'));
  expect(screen.getByTestId('stats-filters')).toHaveProp('accessibilityLabel', 'Filters: grouped');
  // A choice on Progress lasts for the visit and leaves Settings alone.
  expect(values().progressGrouped).toBe(false);
  page.unmount();
});

it('offers no period default when the Progress period is one week', async () => {
  await openSettings();
  expect(screen.getByTestId('settings-progress-period-window')).toBeTruthy();
  editNumber('settings-target-window', '1');
  expect(screen.queryByTestId('settings-progress-period-window')).toBeNull();
});

it('keeps an unsaved 3D choice as a Settings draft and applies it only to Muscle after Refresh', async () => {
  await openSettingsAndProgress();
  fireEvent.press(screen.getByTestId('stats-view-mode-chip'));
  await screen.findByTestId('stats-exercise-list');
  const write = jest.spyOn(Storage, 'setItemSync').mockImplementationOnce(() => { throw Error('disk full'); });
  fireEvent.press(screen.getByTestId('settings-muscle-view-3d'));
  expect(values().progressMuscleLayout).toBe('list');
  expect(screen.getByTestId('settings-muscle-view-3d')).toHaveProp('accessibilityState', { selected: true });
  expect(screen.getByTestId('stats-exercise-list')).toBeTruthy();
  expect(screen.queryByTestId('stats-muscle-body-card')).toBeNull();
  expect(screen.getByTestId('settings-sync-status-error')).toHaveTextContent(/could not be saved/);
  write.mockRestore();
  fireEvent.press(screen.getByTestId('settings-sync-status-refresh-button'));
  expect(screen.getByTestId('stats-exercise-list')).toBeTruthy();
  expect(screen.queryByTestId('stats-muscle-body-card')).toBeNull();
  fireEvent.press(screen.getByTestId('stats-view-mode-chip'));
  expect(await screen.findByTestId('stats-muscle-body-card')).toBeTruthy();
  expect(values().progressMuscleLayout).toBe('3d');
  expect(screen.getByTestId('settings-sync-status-error')).toHaveTextContent('None');
});

it('restores the Muscle layout per account without carrying another account’s 3D choice', async () => {
  const page = await openSettingsAndProgress();
  fireEvent.press(screen.getByTestId('settings-muscle-view-3d'));
  await screen.findByTestId('stats-muscle-body-card');

  await act(async () => {
    mockUserId = 'B';
    setAccountLocalPreferenceAccount('B', true);
    await ensureAccountLocalPreferencesLoaded();
  });
  page.rerender(<ProgressSettingsAndPage />);
  await screen.findByTestId('stats-muscle-table');
  fireEvent.press(screen.getByTestId('stats-view-mode-chip'));
  await screen.findByTestId('stats-exercise-list');
  expect(screen.queryByTestId('stats-muscle-body-card')).toBeNull();
  expect(screen.getByTestId('settings-muscle-view-list')).toHaveProp('accessibilityState', { selected: true });

  await act(async () => {
    mockUserId = 'A';
    setAccountLocalPreferenceAccount('A', true);
    await ensureAccountLocalPreferencesLoaded();
  });
  page.rerender(<ProgressSettingsAndPage />);
  await screen.findByTestId('stats-muscle-body-card');
  expect(screen.getByTestId('settings-muscle-view-3d')).toHaveProp('accessibilityState', { selected: true });
});

it('saves both window settings, and retains invalid numeric drafts in the centralized error flow', async () => {
  await openSettings();
  // The heatmap view is chosen on the history page itself, not here.
  expect(screen.queryByTestId('settings-heatmap-view-daily')).toBeNull();
  expect(screen.queryByText('Heatmap view')).toBeNull();
  editNumber('settings-target-window', '1');
  editNumber('settings-history-lookback', '104');
  expect(values()).toMatchObject({ targetWindowWeeks: 1, historyLookbackWeeks: 104 });
  editNumber('settings-target-window', '1.5');
  expect(screen.getByTestId('settings-target-window')).toHaveProp('value', '1.5');
  expect(values().targetWindowWeeks).toBe(1);
  expect(within(screen.getByTestId('settings-data-sync-screen')).getByTestId('settings-sync-status-error')).toHaveTextContent(/from 1 to 52/);
  expect(within(screen.getByTestId('settings-progress-screen')).queryByText(/from 1 to 52/)).toBeNull();
  editNumber('settings-target-window', '4');
  expect(screen.getByTestId('settings-sync-status-error')).toHaveTextContent('None');
});

it.each([
  ['settings-target-window', 'targetWindowWeeks', 4, 'Progress period', 8],
  ['settings-history-lookback', 'historyLookbackWeeks', 52, 'History look-back', 104],
  ['settings-rest-timer-duration', 'restTimerDurationSec', 90, 'Rest timer', 120],
  ['settings-repeating-timer-interval', 'repeatingTimerIntervalSec', 60, 'Repeating interval', 30],
] as const)('clearing %s commits its default, which the blank field shows', async (id, field, standard, _name, custom) => {
  await openSettings();
  expect(screen.getByTestId(id)).toHaveProp('placeholder', String(standard));
  editNumber(id, String(custom));
  expect(values()[field]).toBe(custom);
  editNumber(id, '');
  expect(values()[field]).toBe(standard);
  expect(screen.getByTestId(id)).toHaveProp('value', String(standard));
  expect(screen.getByTestId('settings-sync-status-error')).toHaveTextContent('None');
});

it.each([
  ['settings-history-lookback', 'historyLookbackWeeks', 52, 104],
] as const)('keeps a failed %s save as a draft and retries it with Refresh', async (id, field, previous, next) => {
  await openSettings();
  const write = jest.spyOn(Storage, 'setItemSync').mockImplementationOnce(() => { throw Error('disk full'); });
  editNumber(id, String(next));
  expect(values()[field]).toBe(previous);
  expect(screen.getByTestId(id)).toHaveProp('value', String(next));
  expect(screen.getByTestId('settings-sync-status-error')).toHaveTextContent(/could not be saved/);
  expect(screen.queryByText('Retry')).toBeNull();
  write.mockRestore();
  fireEvent.press(screen.getByTestId('settings-sync-status-refresh-button'));
  await waitFor(() => expect(values()[field]).toBe(next));
  expect(screen.getByTestId('settings-sync-status-error')).toHaveTextContent('None');
});

it('keeps muscle targets and muscle setup off the Progress sub-page', async () => {
  await openSettings();
  expect(screen.queryByTestId('settings-weekly-working-set-target')).toBeNull();
  expect(screen.queryByTestId('settings-muscles-row')).toBeNull();
});

it('keeps the effort choices on their own page, not under Progress', async () => {
  setAccountLocalPreferenceAccount('A', true);
  await ensureAccountLocalPreferencesLoaded();
  renderWithTheme(<ProgressSettingsScreen />);
  await waitFor(() => expect(screen.getByTestId('settings-target-window')).toHaveProp('value', '4'));
  expect(screen.queryByTestId('settings-effort-selections')).toBeNull();
  screen.unmount();
  renderWithTheme(<EffortSettingsScreen />);
  expect(screen.getByTestId('settings-effort-selections')).toBeTruthy();
});

it('offers ten fixed labels and independent Display, Working set and Volume controls with no Add', async () => {
  await openSettings();
  expect(screen.queryByTestId('settings-add-rir-input')).toBeNull();
  expect(screen.queryByText('Add')).toBeNull();
  expect(screen.getAllByRole('checkbox')).toHaveLength(30);
  // The section headings name each use; no sentence explains them (copy.no-inline-explanation).
  expect(within(screen.getByTestId('settings-effort-selections')).queryByText(/Display chooses|Groups keep/)).toBeNull();
  const checkboxLabels = screen.getAllByRole('checkbox').map(checkbox => checkbox.props.accessibilityLabel);
  expect(checkboxLabels.slice(0, 10).every(label => label.endsWith(', Display'))).toBe(true);
  expect(checkboxLabels.slice(10, 20).every(label => label.endsWith(', Working set'))).toBe(true);
  expect(checkboxLabels.slice(20).every(label => label.endsWith(', Volume'))).toBe(true);
  expect(checkboxLabels).toEqual(expect.arrayContaining(['Technique, Display', 'Technique, Working set', 'Technique, Volume',
    'Cooldown, Display', 'Cooldown, Working set', 'Cooldown, Volume',
    'Rehab, Display', 'Rehab, Working set', 'Rehab, Volume']));
  expect(screen.getByLabelText('Technique, Display')).toHaveProp('accessibilityState', { checked: true });
  expect(screen.getByLabelText('Technique, Working set')).toHaveProp('accessibilityState', { checked: false });
  expect(screen.getByLabelText('Rehab, Display')).toHaveProp('accessibilityState', { checked: true });
  expect(screen.getByLabelText('Rehab, Working set')).toHaveProp('accessibilityState', { checked: false });
  expect(screen.getByLabelText('Rehab, Volume')).toHaveProp('accessibilityState', { checked: false });
  fireEvent.press(screen.getByLabelText('RIR-2, Display'));
  expect(values().displayEfforts).not.toContain('rir_2');
  expect(values().workingSetEfforts).toContain('rir_2');
  expect(values().volumeEfforts).toContain('rir_2');
  fireEvent.press(screen.getByLabelText('Technique, Volume'));
  expect(values().volumeEfforts).toContain('technique');
  expect(values().workingSetEfforts).not.toContain('technique');
  for (const id of [...values().displayEfforts]) fireEvent.press(screen.getByTestId(`settings-effort-${id}-displayEfforts`));
  expect(values().displayEfforts).toHaveLength(1);
  expect(screen.getByTestId('settings-sync-status-error')).toHaveTextContent(/at least one/);
});

it('retains a failed calculation checkbox edit and retries through the centralized Refresh', async () => {
  await openSettings();
  const write = jest.spyOn(Storage, 'setItemSync').mockImplementationOnce(() => { throw Error('disk full'); });
  fireEvent.press(screen.getByLabelText('Technique, Working set'));
  expect(values().workingSetEfforts).not.toContain('technique');
  expect(screen.getByLabelText('Technique, Working set')).toHaveProp('accessibilityState', { checked: true });
  expect(screen.getByTestId('settings-sync-status-error')).toHaveTextContent(/could not be saved/);
  write.mockRestore();
  fireEvent.press(screen.getByTestId('settings-sync-status-refresh-button'));
  await waitFor(() => expect(values().workingSetEfforts).toContain('technique'));
  expect(screen.getByTestId('settings-sync-status-error')).toHaveTextContent('None');
});

it('edits rest timer auto-start and duration on its page and surfaces invalid durations in the centralized error flow', async () => {
  await openSettings();
  expect(screen.getByTestId('settings-rest-timer-duration')).toHaveProp('value', '90');
  // On/off is a switch row, not a two-choice control (`ux-rules.md` "Forms").
  expect(screen.getByTestId('settings-rest-timer-auto-start')).toHaveProp('accessibilityRole', 'switch');
  expect(screen.getByTestId('settings-rest-timer-auto-start')).toHaveProp('accessibilityState', { checked: true });

  fireEvent.press(screen.getByTestId('settings-rest-timer-auto-start'));
  expect(values().restTimerAutoStart).toBe(false);
  expect(screen.getByTestId('settings-rest-timer-auto-start')).toHaveProp('accessibilityState', { checked: false });

  editNumber('settings-rest-timer-duration', '150');
  expect(values().restTimerDurationSec).toBe(150);

  editNumber('settings-rest-timer-duration', '10');
  expect(values().restTimerDurationSec).toBe(150);
  expect(screen.getByTestId('settings-rest-timer-duration')).toHaveProp('value', '10');
  expect(within(screen.getByTestId('settings-data-sync-screen')).getByTestId('settings-sync-status-error'))
    .toHaveTextContent(/from 15 to 600/);

  editNumber('settings-rest-timer-duration', '90');
  expect(values().restTimerDurationSec).toBe(90);
  expect(screen.getByTestId('settings-sync-status-error')).toHaveTextContent('None');

  editNumber('settings-repeating-timer-interval', '45');
  expect(values().repeatingTimerIntervalSec).toBe(45);

  editNumber('settings-repeating-timer-interval', '5');
  expect(values().repeatingTimerIntervalSec).toBe(45);
  expect(screen.getByTestId('settings-repeating-timer-interval')).toHaveProp('value', '5');
  expect(within(screen.getByTestId('settings-data-sync-screen')).getByTestId('settings-sync-status-error'))
    .toHaveTextContent(/from 15 to 600/);

  editNumber('settings-repeating-timer-interval', '60');
  expect(values().repeatingTimerIntervalSec).toBe(60);
  expect(screen.getByTestId('settings-sync-status-error')).toHaveTextContent('None');
});

it('updates a mounted picker while keeping its hidden selected effort intact', async () => {
  setAccountLocalPreferenceAccount('A', true);
  await ensureAccountLocalPreferencesLoaded();
  const select = jest.fn();
  renderWithTheme(<EffortSheet visible selected="rir_2" onSelect={select} onDismiss={jest.fn()} />);
  expect(screen.getByTestId('exercise-effort-option-rir_2')).toHaveProp('accessibilityState', { selected: true, disabled: false });
  act(() => updatePreferences({ displayEfforts: ['rir_0', 'technique'] }));
  expect(screen.queryByTestId('exercise-effort-option-rir_2')).toBeNull();
  expect(screen.getByTestId('exercise-effort-option-technique')).toBeTruthy();
  expect(screen.queryByTestId('exercise-effort-option-none')).toBeNull();
  expect(screen.queryByTestId('exercise-effort-option-warm_up')).toBeNull();
  expect(select).not.toHaveBeenCalled();
  await act(async () => { await ensureAccountLocalPreferencesLoaded(); });
});

it('keeps experimental shortcuts off by default and saves each choice per account', async () => {
  setAccountLocalPreferenceAccount('A', true);
  await ensureAccountLocalPreferencesLoaded();
  renderWithTheme(<EverythingElseSettingsScreen />);
  const shortcut = screen.getByTestId('settings-incognito-exercises');
  expect(shortcut).toHaveProp('accessibilityState', { checked: false });
  expect(shortcut.props.accessibilityLabel).toContain('For new exercises, groups see the name and a blurred block');
  fireEvent.press(shortcut);
  expect(Storage.getItemSync('boga3.accountPreferences.v1.account%3AA.incognitoExercises')).toBe('true');
  fireEvent.press(shortcut);
  expect(values().incognitoExercises).toBe(false);
  const toggle = screen.getByTestId('settings-timer-in-title-bar');
  expect(toggle).toHaveProp('accessibilityState', { checked: false });
  fireEvent.press(toggle);
  expect(values().timerInTitleBar).toBe(true);
  expect(Storage.getItemSync('boga3.accountPreferences.v1.account%3AA.timerInTitleBar')).toBe('true');
  expect(screen.getByTestId('settings-timer-in-title-bar')).toHaveProp('accessibilityState', { checked: true });
  fireEvent.press(screen.getByTestId('settings-timer-in-title-bar'));
  expect(values().timerInTitleBar).toBe(false);
});

// Today is always cards, so Everything else offers no Today layout.
it('offers no Today layout on Everything else', async () => {
  setAccountLocalPreferenceAccount('A', true);
  await ensureAccountLocalPreferencesLoaded();
  renderWithTheme(<EverythingElseSettingsScreen />);
  expect(screen.getByTestId('settings-timer-in-title-bar')).toBeTruthy();
  expect(screen.getByTestId('settings-date-format-row')).toBeTruthy();
  expect(screen.queryByText('Today layout')).toBeNull();
});
