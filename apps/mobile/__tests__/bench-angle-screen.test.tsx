import { act, fireEvent, screen } from '@testing-library/react-native';
import { type DeviceMotionMeasurement, DeviceMotion } from 'expo-sensors';
import { impactAsync } from 'expo-haptics';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { AccessibilityInfo, AppState, type AppStateStatus } from 'react-native';

import BenchAngleRoute from '@/app/bench-angle';
import ToolsRoute from '@/app/tools';

import { renderWithTheme } from './helpers/theme';

const mockPush = jest.fn();
let mockFocused = true;

jest.mock('expo-router', () => ({
  useIsFocused: () => mockFocused,
  useRouter: () => ({ push: mockPush }),
}));

jest.mock('@/components/navigation/tab-owned-page', () => ({
  TabOwnedPage: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('expo-sensors', () => ({
  DeviceMotion: { isAvailableAsync: jest.fn(), setUpdateInterval: jest.fn(), addListener: jest.fn() },
}));
jest.mock('expo-haptics', () => ({ ImpactFeedbackStyle: { Light: 'light' }, impactAsync: jest.fn() }));
jest.mock('expo-keep-awake', () => ({ activateKeepAwakeAsync: jest.fn(), deactivateKeepAwake: jest.fn() }));

let onMotion: (event: DeviceMotionMeasurement) => void;
let onAppState: (status: AppStateStatus) => void;
const removeMotion = jest.fn();

function motion(tilt: number, seconds: number, moving: boolean): DeviceMotionMeasurement {
  const angle = tilt * Math.PI / 180;
  return {
    acceleration: { x: 0, y: 0, z: 0, timestamp: seconds },
    accelerationIncludingGravity: { x: 0, y: -9.8 * Math.sin(angle), z: -9.8 * Math.cos(angle), timestamp: seconds },
    rotationRate: { alpha: moving ? 10 : 0, beta: 0, gamma: 0, timestamp: seconds },
    rotation: { alpha: 0, beta: 0, gamma: 0, timestamp: seconds },
    orientation: 0,
    interval: 50,
  };
}

async function progress(tilt: number, from: number, count: number, moving = false) {
  await act(async () => {
    for (let step = 0; step < count; step += 1) {
      jest.advanceTimersByTime(50);
      onMotion(motion(tilt, (from + step * 50) / 1000, moving));
    }
  });
}

async function waitMs(ms: number) {
  await act(async () => jest.advanceTimersByTime(ms));
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  mockFocused = true;
  AppState.currentState = 'active';
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    onAppState = listener;
    return { remove: jest.fn() };
  });
  jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
  jest.mocked(DeviceMotion.isAvailableAsync).mockReset().mockResolvedValue(true);
  jest.mocked(DeviceMotion.addListener).mockImplementation((listener) => {
    onMotion = listener;
    return { remove: removeMotion };
  });
  jest.mocked(activateKeepAwakeAsync).mockResolvedValue(undefined);
  jest.mocked(deactivateKeepAwake).mockResolvedValue(undefined);
  jest.mocked(impactAsync).mockResolvedValue(undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it('opens the standalone Bench angle route from Tools', async () => {
  await renderWithTheme(<ToolsRoute />);
  await fireEvent.press(screen.getByRole('button', { name: 'Bench angle' }));
  expect(mockPush).toHaveBeenCalledWith('/bench-angle');
});

it('calibrates on the seat pad and holds the first corrected angle while it is picked up', async () => {
  await renderWithTheme(<BenchAngleRoute />);
  await progress(18, 0, 1);
  expect(screen.getByLabelText('18 degrees')).toBeOnTheScreen();
  expect(screen.getByText('On the back pad')).toBeOnTheScreen();

  await fireEvent.press(screen.getByRole('button', { name: 'Calibrate' }));
  expect(screen.getByText('On the seat pad')).toBeOnTheScreen();
  await progress(5.4, 50, 1);
  expect(screen.queryByTestId('bench-angle-reading')).toBeNull();
  await progress(5.4, 100, 30);
  expect(screen.getByText('Seat pad calibrated')).toBeOnTheScreen();
  expect(screen.queryByTestId('bench-angle-reading')).toBeNull();

  await progress(30.6, 1600, 5, true);
  expect(screen.queryByTestId('bench-angle-reading')).toBeNull();
  await progress(30.6, 1850, 31);
  expect(screen.getByLabelText('25 degrees')).toBeOnTheScreen();
  expect(screen.getByText('Reading held')).toBeOnTheScreen();
  expect(screen.getByText('Seat pad reference')).toBeOnTheScreen();
  expect(impactAsync).toHaveBeenCalledTimes(2);
  expect(AccessibilityInfo.announceForAccessibility).toHaveBeenLastCalledWith('25 degrees, reading held');

  await progress(65, 3400, 5, true);
  await waitMs(4700);
  expect(screen.getByLabelText('25 degrees')).toBeOnTheScreen();
  await waitMs(50);
  expect(screen.queryByText('Reading held')).toBeNull();
  expect(screen.getByText('Motion readings stopped')).toBeOnTheScreen();
});

it('handles an unavailable sensor and retries an interrupted stream on the same screen', async () => {
  jest.mocked(DeviceMotion.isAvailableAsync).mockResolvedValueOnce(false);
  const first = await renderWithTheme(<BenchAngleRoute />);
  expect(await screen.findByText('Motion sensor unavailable')).toBeOnTheScreen();
  expect(DeviceMotion.addListener).not.toHaveBeenCalled();
  first.unmount();

  await renderWithTheme(<BenchAngleRoute />);
  await waitMs(2000);
  expect(screen.getByText('Motion readings stopped')).toBeOnTheScreen();
  expect(removeMotion).toHaveBeenCalledTimes(1);

  await fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
  await progress(15, 0, 1);
  expect(screen.getByLabelText('15 degrees')).toBeOnTheScreen();
});

it('releases sensors and screen wake in the background or on blur', async () => {
  const route = await renderWithTheme(<BenchAngleRoute />);
  await progress(15, 100, 16);
  const awakeTag = jest.mocked(activateKeepAwakeAsync).mock.calls[0][0];
  await act(async () => onAppState('background'));
  expect(removeMotion).toHaveBeenCalledTimes(1);
  expect(deactivateKeepAwake).toHaveBeenCalledWith(awakeTag);
  await progress(15, 900, 31);
  expect(impactAsync).not.toHaveBeenCalled();

  await act(async () => onAppState('active'));
  expect(DeviceMotion.addListener).toHaveBeenCalledTimes(2);
  await progress(15, 2500, 16);
  expect(screen.queryByText('Reading held')).toBeNull();

  mockFocused = false;
  await route.rerender(<BenchAngleRoute />);
  expect(removeMotion).toHaveBeenCalledTimes(2);
  expect(deactivateKeepAwake).toHaveBeenCalledTimes(2);
});
