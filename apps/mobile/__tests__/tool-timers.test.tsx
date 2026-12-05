import { act, fireEvent, screen } from '@testing-library/react-native';
import { AppState, Platform, Vibration, type AppStateStatus } from 'react-native';

import ToolsRoute from '@/app/tools';
import { playRepeatingTimerCue } from '@/src/session-recorder/repeating-timer-native';
import { __resetRestTimerForTests, getRestTimerEntry, startRestTimer } from '@/src/session-recorder/rest-timer';

import { renderWithTheme } from './helpers/theme';
import { updatePreferences } from '@/src/preferences/hooks';

jest.mock('expo-keep-awake', () => ({ useKeepAwake: jest.fn() }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('@/components/navigation/tab-owned-page', () => ({
  TabOwnedPage: ({ children }: { children: React.ReactNode }) => children,
}));

const originalPlatform = Platform.OS;
const advance = (ms: number) => act(() => jest.advanceTimersByTime(ms));
const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const count = (mode: 'repeat' | 'countdown') => screen.getByTestId(`tool-${mode}-timer-focus-countdown`);

beforeEach(() => {
  jest.useFakeTimers({ now: 0 });
  jest.clearAllMocks();
  __resetRestTimerForTests();
  jest.spyOn(Vibration, 'vibrate').mockImplementation(() => {});
});

afterEach(() => {
  Platform.OS = originalPlatform;
  __resetRestTimerForTests();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it.each(['ios', 'android'] as const)('offers both timers on %s with Bench angle on iOS only', (platform) => {
  Platform.OS = platform;
  renderWithTheme(<ToolsRoute />);
  expect(screen.getByTestId('tools-repeat-timer-row')).toBeVisible();
  expect(screen.getByTestId('tools-countdown-timer-row')).toBeVisible();
  expect(Boolean(screen.queryByTestId('tools-bench-angle-row'))).toBe(platform === 'ios');
  expect(screen.queryByTestId('tool-repeat-timer-focus')).toBeNull();
  expect(screen.queryByTestId('tool-countdown-timer-focus')).toBeNull();
});

// [[sprites.settings]]: Tools' timers never show a sprite, even with sprites on in the timer.
it('draws no sprite in the standalone timers', () => {
  updatePreferences({ spritesEnabled: true, spritesInTimer: true });
  try {
    renderWithTheme(<ToolsRoute />);
    press('tools-repeat-timer-row');
    press('tool-repeat-timer-focus-primary');
    expect(screen.queryByTestId(/sprite/, { includeHiddenElements: true })).toBeNull();
    press('tool-repeat-timer-focus-close');
    press('tools-countdown-timer-row');
    press('tool-countdown-timer-focus-primary');
    expect(screen.queryByTestId(/sprite/, { includeHiddenElements: true })).toBeNull();
  } finally {
    updatePreferences({ spritesEnabled: false });
  }
});

it('starts Repeat on demand, cues preparation and successive rounds, and resets to ready', () => {
  renderWithTheme(<ToolsRoute />);
  press('tools-repeat-timer-row');
  expect(count('repeat')).toHaveTextContent('1:00');
  expect(screen.queryByText('Get ready')).toBeNull();
  advance(2_000);
  expect(playRepeatingTimerCue).not.toHaveBeenCalled();
  press('tool-repeat-timer-focus-minus');
  expect(count('repeat')).toHaveTextContent('0:45');
  press('tool-repeat-timer-focus-primary');
  expect(screen.getByText('Get ready')).toBeVisible();
  expect(count('repeat')).toHaveTextContent('0:15');
  expect(screen.getByTestId('tool-repeat-timer-focus-minus')).toBeDisabled();
  advance(15_000);
  expect(screen.getByText('Round 1')).toBeVisible();
  expect(count('repeat')).toHaveTextContent('0:45');
  expect(playRepeatingTimerCue).toHaveBeenCalledTimes(6);
  expect(playRepeatingTimerCue).toHaveBeenLastCalledWith('long', 17_000, expect.any(Symbol));
  advance(45_000);
  expect(screen.getByText('Round 2')).toBeVisible();
  expect(Vibration.vibrate).toHaveBeenCalledTimes(2);
  press('tool-repeat-timer-focus-reset');
  expect(screen.getByLabelText('Start repeat timer')).toBeEnabled();
  expect(count('repeat')).toHaveTextContent('0:45');
});

it('bounds Countdown, preserves fractional time on pause and cues completion exactly once', () => {
  renderWithTheme(<ToolsRoute />);
  press('tools-countdown-timer-row');
  for (let step = 0; step < 5; step++) press('tool-countdown-timer-focus-minus');
  expect(screen.getByTestId('tool-countdown-timer-focus-minus')).toBeDisabled();
  expect(count('countdown')).toHaveTextContent('0:15');
  press('tool-countdown-timer-focus-primary');
  advance(5_500);
  press('tool-countdown-timer-focus-primary');
  expect(screen.getByLabelText('Resume countdown timer')).toBeEnabled();
  expect(count('countdown')).toHaveTextContent('0:10');
  advance(20_000);
  expect(count('countdown')).toHaveTextContent('0:10');
  expect(playRepeatingTimerCue).not.toHaveBeenCalled();
  press('tool-countdown-timer-focus-primary');
  advance(9_499);
  expect(count('countdown')).toHaveTextContent('0:01');
  advance(1);
  expect(count('countdown')).toHaveTextContent('0:00');
  expect(screen.getByText('Complete')).toBeVisible();
  expect(screen.getByLabelText('Start countdown timer')).toBeEnabled();
  advance(20_000);
  expect(playRepeatingTimerCue).toHaveBeenCalledTimes(1);
  expect(Vibration.vibrate).toHaveBeenCalledTimes(1);
  press('tool-countdown-timer-focus-primary');
  expect(count('countdown')).toHaveTextContent('0:15');
});

it.each(['requestClose', 'accessibilityEscape', 'press'] as const)('%s discards the Tools timer and leaves the workout clock alone', (event) => {
  startRestTimer('workout', 600);
  const workout = getRestTimerEntry();
  renderWithTheme(<ToolsRoute />);
  press('tools-repeat-timer-row');
  press('tool-repeat-timer-focus-minus');
  press('tool-repeat-timer-focus-primary');
  const target = {
    requestClose: 'tool-repeat-timer-focus-modal',
    accessibilityEscape: 'tool-repeat-timer-focus',
    press: 'tool-repeat-timer-focus-close',
  }[event];
  fireEvent(screen.getByTestId(target), event);
  expect(screen.queryByTestId('tool-repeat-timer-focus')).toBeNull();
  advance(20_000);
  expect(playRepeatingTimerCue).not.toHaveBeenCalled();
  expect(getRestTimerEntry()).toBe(workout);
  press('tools-repeat-timer-row');
  expect(screen.getByLabelText('Start repeat timer')).toBeEnabled();
  expect(count('repeat')).toHaveTextContent('1:00');
});

it('cues once when a delayed foreground tick crosses the countdown deadline', () => {
  const timeout = jest.spyOn(global, 'setTimeout');
  renderWithTheme(<ToolsRoute />);
  press('tools-countdown-timer-row');
  press('tool-countdown-timer-focus-primary');
  const firstTick = timeout.mock.calls.find(([, delay]) => delay === 1000)?.[0] as () => void;
  expect(firstTick).toBeDefined();
  jest.clearAllTimers();
  jest.setSystemTime(91_000);
  act(firstTick);
  expect(count('countdown')).toHaveTextContent('0:00');
  expect(playRepeatingTimerCue).toHaveBeenCalledTimes(1);
  expect(playRepeatingTimerCue).toHaveBeenLastCalledWith('long', 91_000, expect.any(Symbol));
  advance(10_000);
  expect(Vibration.vibrate).toHaveBeenCalledTimes(1);
});

it('updates the expired timer on foreground return without replaying a background cue', () => {
  let change!: (state: AppStateStatus) => void;
  const remove = jest.fn();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, callback) => {
    change = callback;
    return { remove };
  });
  renderWithTheme(<ToolsRoute />);
  press('tools-countdown-timer-row');
  press('tool-countdown-timer-focus-primary');
  advance(1_000);
  act(() => change('background'));
  advance(90_000);
  act(() => change('active'));
  expect(count('countdown')).toHaveTextContent('0:00');
  expect(playRepeatingTimerCue).not.toHaveBeenCalled();
  press('tool-countdown-timer-focus-close');
  expect(remove).toHaveBeenCalledTimes(1);
});
