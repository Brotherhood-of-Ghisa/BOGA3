import * as mockReact from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';

import { WorkoutWatchAudience } from '@/components/groups/workout-watch-audience';
import { getWorkoutAudience, toGroupApiError, updateWorkoutWatch } from '@/src/groups/api';
import { useWorkoutShareEligibility, useWorkoutWatch } from '@/src/groups/use-workout-watch';
import { isWorkoutAudience, type WorkoutShareState, type WorkoutWatch } from '@/src/groups/workout-watch-wire';
import { competitionSession } from './helpers/competition-fixtures';

let mockUser: string | null;
let mockShareState: WorkoutShareState | null;
let mockShareError: {code: string} | null;
const mockRefreshShare = jest.fn(async () => undefined);
const STARTED_AT = 10_000;
const noShare = { session_id: 'session', shared: false, membership_periods: [] };
const appStateChanges: ((state: AppStateStatus) => void)[] = [];
afterEach(() => cleanup());
beforeEach(() => {
  appStateChanges.length = 0;
  jest.mocked(AppState.addEventListener).mockReset().mockImplementation(((event: string, handler: (state: AppStateStatus) => void) => {
    if (event === 'change') appStateChanges.push(handler);
    return { remove: jest.fn() };
  }) as typeof AppState.addEventListener);
  mockUser = 'lifter';
  mockShareState = { ...noShare, membership_periods: [{ joined_at_ms: 1, ended_at_ms: null }] };
  mockShareError = null;
  jest.mocked(getWorkoutAudience).mockReset();
  jest.mocked(updateWorkoutWatch).mockReset();
  mockRefreshShare.mockClear();
  jest.mocked(toGroupApiError).mockReturnValue({ code: 'NETWORK' } as ReturnType<typeof toGroupApiError>);
});
jest.mock('expo-router', () => ({
  useFocusEffect: (run: () => void | (() => void)) => mockReact.useEffect(run, [run]),
}));
jest.mock('@/src/groups/use-group-exercise-linking', () => ({ useGroupLinkingUserId: () => mockUser }));
jest.mock('@/src/groups/use-network-online', () => ({ useNetworkOnline: () => true }));
jest.mock('@/src/groups/api', () => ({
  getWorkoutAudience: jest.fn(), updateWorkoutWatch: jest.fn(), toGroupApiError: jest.fn(), getWorkoutShareState: jest.fn(),
}));
jest.mock('@/src/groups/use-group-resource', () => ({
  useGroupResource: () => ({ data: mockShareState, error: mockShareError, refresh: mockRefreshShare }),
}));

const readAudience = jest.mocked(getWorkoutAudience);

it('shows the watchers and their cheers on the lifter’s recorder and clears them on account change', async () => {
  mockUser = 'lifter';
  readAudience.mockResolvedValueOnce({
    viewers: [{ id: 'watcher', name: 'Nico' }],
    cheers: [{ id: 'cheer', name: 'Nico', emoji: '🤡', group_name: null }],
  });
  const view = render(<WorkoutWatchAudience sessionId="session" startedAtMs={STARTED_AT} />);
  const audience = await screen.findByTestId('workout-watch-audience');
  expect(audience).toHaveTextContent('👀 1 watching');
  expect(screen.getByTestId('workout-watch-received-cheer')).toHaveTextContent('Nico sent 🤡');
  fireEvent.press(audience);
  expect(within(screen.getByTestId('workout-watch-audience-sheet')).getByText('Nico')).toBeTruthy();

  mockUser = 'other-account';
  readAudience.mockResolvedValueOnce({ viewers: [], cheers: [] });
  await act(async () => view.rerender(<WorkoutWatchAudience sessionId="session" startedAtMs={STARTED_AT} />));
  expect(screen.queryByText(/Nico/)).toBeNull();
});

it('names the group for each cheer when the same watcher cheers through two shares', async () => {
  mockUser = 'lifter';
  readAudience.mockResolvedValueOnce({
    viewers: [{ id: 'watcher', name: 'Alex' }],
    cheers: [
      { id: 'newer', name: 'Alex', group_name: 'The Calisthenic Inquisition', emoji: '💪' },
      { id: 'older', name: 'Alex', group_name: 'Iron Crew', emoji: '🔥' },
    ],
  });
  render(<WorkoutWatchAudience sessionId="session" startedAtMs={STARTED_AT} />);
  expect(await screen.findByText('Alex (The Calisthenic Inquisition) sent 💪 · Alex (Iron Crew) sent 🔥')).toBeVisible();
  expect(screen.getByText('👀 1 watching')).toBeVisible();
});

it('keeps a cheer visible when its stored group name contains only whitespace', async () => {
  mockUser = 'lifter';
  const audience = {
    viewers: [],
    cheers: [{ id: 'cheer', name: 'Alex', group_name: '\t', emoji: '💪' as const }],
  };
  expect(isWorkoutAudience(audience)).toBe(true);
  readAudience.mockResolvedValueOnce(audience);
  render(<WorkoutWatchAudience sessionId="session" startedAtMs={STARTED_AT} />);
  expect(await screen.findByText('Alex sent 💪')).toBeVisible();
});


it.each([
  noShare,
  { ...noShare, membership_periods: [{ joined_at_ms: STARTED_AT + 1, ended_at_ms: null }] },
  { ...noShare, membership_periods: [{ joined_at_ms: 1, ended_at_ms: STARTED_AT }] },
  { session_id: 'another-workout', shared: true, membership_periods: [{ joined_at_ms: 1, ended_at_ms: null }] },
])('skips audience polls when no group shares the workout (%j)', async state => {
  jest.useFakeTimers();
  try {
    mockShareState = state;
    render(<WorkoutWatchAudience sessionId="session" startedAtMs={STARTED_AT} />);
    await act(async () => jest.advanceTimersByTimeAsync(60_000));
    expect(readAudience).not.toHaveBeenCalled();
  } finally { jest.useRealTimers(); }
});

it('keeps watching a reopened workout with a permanent share after its start time moves before joining', async () => {
  mockShareState = { ...noShare, shared: true, membership_periods: [{ joined_at_ms: STARTED_AT + 1, ended_at_ms: null }] };
  readAudience.mockResolvedValueOnce({ viewers: [{ id: 'watcher', name: 'Alex' }], cheers: [] });
  render(<WorkoutWatchAudience sessionId="session" startedAtMs={STARTED_AT} />);
  expect(await screen.findByText('👀 1 watching')).toBeVisible();
});

it('rechecks a failed share lookup while focused and stops retrying once it learns there is no share', async () => {
  jest.useFakeTimers();
  try {
    mockShareState = null;
    mockShareError = { code: 'NETWORK' };
    const view = renderHook(() => useWorkoutShareEligibility('lifter', 'session', STARTED_AT));
    const advance = (ms: number) => act(async () => jest.advanceTimersByTimeAsync(ms));
    await advance(59_999);
    expect(mockRefreshShare).not.toHaveBeenCalled();
    await advance(1);
    expect(mockRefreshShare).toHaveBeenCalledTimes(1);

    mockShareError = null;
    mockShareState = noShare;
    view.rerender(undefined);
    await advance(5 * 60_000);
    expect(mockRefreshShare).toHaveBeenCalledTimes(1);
    expect(view.result.current).toBe(false);
  } finally { jest.useRealTimers(); }
});

const watcherNow = { viewers: [{ id: 'watcher', name: 'Nico' }], cheers: [] };
const cheerNow = { viewers: [], cheers: [{ id: 'cheer', name: 'Nico', emoji: '🤡' as const, group_name: null }] };
const nobody = { viewers: [], cheers: [] };
const advance = (ms: number) => act(async () => jest.advanceTimersByTimeAsync(ms));

it.each([['a watcher', watcherNow], ['a cheer', cheerNow]])('polls a shared session every 15 seconds while the last response showed %s', async (_label, response) => {
  jest.useFakeTimers();
  try {
    readAudience.mockResolvedValue(response);
    render(<WorkoutWatchAudience sessionId="session" startedAtMs={STARTED_AT} />);
    await advance(0);
    expect(readAudience).toHaveBeenCalledTimes(1);
    await advance(14_999);
    expect(readAudience).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(readAudience).toHaveBeenCalledTimes(2);
    await advance(15_000);
    expect(readAudience).toHaveBeenCalledTimes(3);
  } finally { jest.useRealTimers(); }
});

it('polls a shared session every 30 seconds while nobody watches', async () => {
  jest.useFakeTimers();
  try {
    readAudience.mockResolvedValue(nobody);
    render(<WorkoutWatchAudience sessionId="session" startedAtMs={STARTED_AT} />);
    await advance(0);
    expect(readAudience).toHaveBeenCalledTimes(1);
    await advance(29_999);
    expect(readAudience).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(readAudience).toHaveBeenCalledTimes(2);
    await advance(30_000);
    expect(readAudience).toHaveBeenCalledTimes(3);
  } finally { jest.useRealTimers(); }
});

it('changes cadence at the next poll when a watcher arrives or leaves', async () => {
  jest.useFakeTimers();
  try {
    readAudience.mockResolvedValueOnce(nobody).mockResolvedValueOnce(watcherNow).mockResolvedValueOnce(watcherNow).mockResolvedValue(nobody);
    render(<WorkoutWatchAudience sessionId="session" startedAtMs={STARTED_AT} />);
    await advance(0);
    await advance(30_000);
    expect(readAudience).toHaveBeenCalledTimes(2);
    await advance(15_000);
    expect(readAudience).toHaveBeenCalledTimes(3);
    await advance(15_000);
    expect(readAudience).toHaveBeenCalledTimes(4);
    await advance(29_999);
    expect(readAudience).toHaveBeenCalledTimes(4);
    await advance(1);
    expect(readAudience).toHaveBeenCalledTimes(5);
  } finally { jest.useRealTimers(); }
});

it('polls at once on focus and when the app returns to the foreground', async () => {
  jest.useFakeTimers();
  try {
    readAudience.mockResolvedValue(nobody);
    const view = render(<WorkoutWatchAudience sessionId="session" startedAtMs={STARTED_AT} />);
    await advance(0);
    expect(readAudience).toHaveBeenCalledTimes(1);
    const onChange = appStateChanges[0];
    await advance(10_000);
    act(() => onChange('background'));
    await advance(2_000);
    expect(readAudience).toHaveBeenCalledTimes(1);
    act(() => onChange('active'));
    await advance(0);
    expect(readAudience).toHaveBeenCalledTimes(2);
    // A second `active` with a poll timer pending still polls at once.
    await advance(5_000);
    act(() => onChange('active'));
    await advance(0);
    expect(readAudience).toHaveBeenCalledTimes(3);
    await advance(29_999);
    expect(readAudience).toHaveBeenCalledTimes(3);
    await advance(1);
    expect(readAudience).toHaveBeenCalledTimes(4);

    view.unmount();
    render(<WorkoutWatchAudience sessionId="session" startedAtMs={STARTED_AT} />);
    await advance(0);
    expect(readAudience).toHaveBeenCalledTimes(5);
  } finally { jest.useRealTimers(); }
});

it('polls once at foreground when the app was backgrounded during a read', async () => {
  jest.useFakeTimers();
  try {
    let finish!: (value: typeof nobody) => void;
    readAudience.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValue(nobody);
    render(<WorkoutWatchAudience sessionId="session" startedAtMs={STARTED_AT} />);
    await advance(0);
    const onChange = appStateChanges[0];
    act(() => onChange('background'));
    act(() => onChange('active'));
    await act(async () => finish(nobody));
    await advance(0);
    expect(readAudience).toHaveBeenCalledTimes(2);
  } finally { jest.useRealTimers(); }
});

it('backs off a failing audience poll to 60 seconds and resets on success', async () => {
  jest.useFakeTimers();
  try {
    readAudience.mockResolvedValue(watcherNow)
      .mockResolvedValueOnce(watcherNow)
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new Error('offline'));
    const view = render(<WorkoutWatchAudience sessionId="session" startedAtMs={STARTED_AT} />);
    await advance(14_999);
    expect(readAudience).toHaveBeenCalledTimes(1);
    for (const [delay, before] of [[15_000, 1], [30_000, 2], [60_000, 3], [60_000, 4], [15_000, 5]]) {
      if (before !== 1) await advance(delay - 1);
      expect(readAudience).toHaveBeenCalledTimes(before);
      await advance(1);
      expect(readAudience).toHaveBeenCalledTimes(before + 1);
    }
    view.unmount();
    await advance(60_000);
    expect(readAudience).toHaveBeenCalledTimes(6);
  } finally { jest.useRealTimers(); }
});

it('keeps the last known watcher state through a failed poll', async () => {
  jest.useFakeTimers();
  try {
    readAudience.mockResolvedValueOnce(watcherNow).mockRejectedValueOnce(new Error('offline')).mockResolvedValue(watcherNow);
    render(<WorkoutWatchAudience sessionId="session" startedAtMs={STARTED_AT} />);
    await advance(15_000);
    expect(readAudience).toHaveBeenCalledTimes(2);
    await advance(29_999);
    expect(readAudience).toHaveBeenCalledTimes(2);
    await advance(1);
    await advance(15_000);
    expect(readAudience).toHaveBeenCalledTimes(4);
  } finally { jest.useRealTimers(); }
});

it('backs off the opted-in viewer and resets after the server renews the same lease', async () => {
  jest.useFakeTimers();
  try {
    const scope = { groupId: 'g', memberId: 'other', sessionId: 'watched' };
    const reload = jest.fn(async () => undefined);
    const watchCall = jest.mocked(updateWorkoutWatch);
    const watch: WorkoutWatch = {
      watch_id: 'first', records: [], cheers: [],
      session: { ...competitionSession.session, status: 'active', completed_at_ms: null, duration_sec: null },
    };
    watchCall.mockResolvedValue(watch)
      .mockResolvedValueOnce(watch)
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new Error('offline'));
    const advance = (ms: number) => act(async () => jest.advanceTimersByTimeAsync(ms));
    const { result, unmount } = renderHook(() => useWorkoutWatch(scope, true, reload));
    await act(async () => result.current.join());
    expect(watchCall).toHaveBeenLastCalledWith(scope, 'join');
    await advance(14_999);
    expect(watchCall).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(watchCall).toHaveBeenLastCalledWith(scope, 'refresh', 'first');
    await advance(29_999);
    expect(watchCall).toHaveBeenCalledTimes(2);
    await advance(1);
    expect(watchCall).toHaveBeenCalledTimes(3);
    await advance(60_000);
    expect(result.current.watch?.watch_id).toBe('first');
    await advance(15_000);
    expect(watchCall).toHaveBeenLastCalledWith(scope, 'refresh', 'first');
    expect(watchCall.mock.calls.filter(([, action]) => action === 'join')).toHaveLength(1);
    unmount();
    expect(watchCall).toHaveBeenLastCalledWith(scope, 'leave', 'first');
  } finally { jest.useRealTimers(); }
});

it('ends the watch when a finish and reopen invalidate the lease during a retry', async () => {
  jest.useFakeTimers();
  try {
    const scope = { groupId: 'g', memberId: 'other', sessionId: 'reopened' };
    const reload = jest.fn(async () => undefined);
    const watchCall = jest.mocked(updateWorkoutWatch);
    watchCall.mockResolvedValueOnce({
      watch_id: 'before-finish', records: [], cheers: [],
      session: { ...competitionSession.session, status: 'active', completed_at_ms: null, duration_sec: null },
    }).mockRejectedValueOnce(new Error('offline')).mockResolvedValue(null);
    const { result, unmount } = renderHook(() => useWorkoutWatch(scope, true, reload));
    await act(async () => result.current.join());
    await act(async () => jest.advanceTimersByTimeAsync(45_000));
    expect(result.current.watch).toBeNull();
    expect(reload).toHaveBeenCalledTimes(1);
    unmount();

    renderHook(() => useWorkoutWatch(scope, true, reload));
    await act(async () => jest.advanceTimersByTimeAsync(60_000));
    expect(watchCall.mock.calls.map(([, action]) => action)).toEqual(['join', 'refresh', 'refresh']);
  } finally { jest.useRealTimers(); }
});

it('stops audience requests when the server response is incompatible', async () => {
  jest.useFakeTimers();
  try {
    readAudience.mockRejectedValue(new Error('incompatible'));
    jest.mocked(toGroupApiError).mockReturnValue({ code: 'UPDATE_REQUIRED' } as ReturnType<typeof toGroupApiError>);
    render(<WorkoutWatchAudience sessionId="session" startedAtMs={STARTED_AT} />);
    await act(async () => jest.advanceTimersByTimeAsync(60_000));
    expect(readAudience).toHaveBeenCalledTimes(1);
  } finally { jest.useRealTimers(); }
});


it.each([
  { code: 'UPDATE_REQUIRED', invalidPayload: false },
  { code: 'INTERNAL', invalidPayload: true },
] as const)('stops Watch when the server response is incompatible (%j)', async problem => {
  jest.useFakeTimers();
  try {
    jest.mocked(toGroupApiError).mockReturnValue(problem as ReturnType<typeof toGroupApiError>);
    const scope = { groupId: 'g', memberId: 'other', sessionId: `incompatible-${problem.code}` };
    const reload = jest.fn(async () => undefined);
    const watchCall = jest.mocked(updateWorkoutWatch);
    watchCall.mockResolvedValueOnce({
      watch_id: 'first', records: [], cheers: [],
      session: { ...competitionSession.session, status: 'active', completed_at_ms: null, duration_sec: null },
    }).mockRejectedValueOnce(new Error('incompatible')).mockResolvedValue(null);

    const { result } = renderHook(() => useWorkoutWatch(scope, true, reload));
    await act(async () => result.current.join());
    expect(result.current.watch).not.toBeNull();
    await act(async () => jest.advanceTimersByTimeAsync(15_000));
    expect(result.current.watch).toBeNull();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(watchCall).toHaveBeenLastCalledWith(scope, 'leave', 'first');
    await act(async () => jest.advanceTimersByTimeAsync(60_000));
    expect(watchCall).toHaveBeenCalledTimes(3);
  } finally { jest.useRealTimers(); }
});
