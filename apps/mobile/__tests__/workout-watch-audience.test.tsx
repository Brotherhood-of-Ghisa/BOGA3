import * as mockReact from 'react';
import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react-native';

import { WorkoutWatchAudience } from '@/components/groups/workout-watch-audience';
import { getWorkoutAudience, updateWorkoutWatch } from '@/src/groups/api';
import type { GroupListMineResult } from '@/src/groups/types';
import { useWorkoutWatch } from '@/src/groups/use-workout-watch';
import { isWorkoutAudience, type WorkoutWatch } from '@/src/groups/workout-watch-wire';
import { competitionSession } from './helpers/competition-fixtures';

let mockUser: string | null;
let mockGroups: GroupListMineResult;
const STARTED_AT = 10_000;
const group = { group_id: 'g', name: 'Group', description: null, member_count: 2,
  my_role: 'member' as const, bodyweight_calculations_enabled: false };
beforeEach(() => {
  mockUser = 'lifter';
  mockGroups = { groups: [group], workout_memberships: [{ group_id: 'g', joined_at_ms: 1, ended_at_ms: null }] };
  jest.clearAllMocks();
});
jest.mock('expo-router', () => ({
  useFocusEffect: (run: () => void | (() => void)) => mockReact.useEffect(run, [run]),
}));
jest.mock('@/src/groups/use-group-exercise-linking', () => ({ useGroupLinkingUserId: () => mockUser }));
jest.mock('@/src/groups/use-network-online', () => ({ useNetworkOnline: () => true }));
jest.mock('@/src/groups/api', () => ({
  getWorkoutAudience: jest.fn(), updateWorkoutWatch: jest.fn(), toGroupApiError: () => ({ code: 'NETWORK' }),
}));
jest.mock('@/src/groups/use-group-resource', () => ({ useGroupResource: () => ({ data: mockGroups }) }));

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
  render(<WorkoutWatchAudience sessionId="shared-session" startedAtMs={STARTED_AT} />);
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
  render(<WorkoutWatchAudience sessionId="shared-session" startedAtMs={STARTED_AT} />);
  expect(await screen.findByText('Alex sent 💪')).toBeVisible();
});


it.each([
  { groups: [], workout_memberships: [] },
  { groups: [group], workout_memberships: [{ group_id: 'g', joined_at_ms: STARTED_AT + 1, ended_at_ms: null }] },
  { groups: [group], workout_memberships: [{ group_id: 'g', joined_at_ms: 1, ended_at_ms: STARTED_AT }] },
])('skips audience polls when no group shares the workout (%j)', async groups => {
  jest.useFakeTimers();
  try {
    mockGroups = groups;
    render(<WorkoutWatchAudience sessionId="session" startedAtMs={STARTED_AT} />);
    await act(async () => jest.advanceTimersByTimeAsync(60_000));
    expect(readAudience).not.toHaveBeenCalled();
  } finally { jest.useRealTimers(); }
});

it('still polls a workout started during an ended membership period because its share persists', async () => {
  mockGroups = { groups: [], workout_memberships: [{ group_id: 'g', joined_at_ms: 1, ended_at_ms: STARTED_AT + 1 }] };
  readAudience.mockResolvedValueOnce({ viewers: [{ id: 'watcher', name: 'Alex' }], cheers: [] });
  render(<WorkoutWatchAudience sessionId="session" startedAtMs={STARTED_AT} />);
  expect(await screen.findByText('👀 1 watching')).toBeVisible();
});

it('polls the audience at 15 seconds, backs off to 60 seconds, and resets on success', async () => {
  jest.useFakeTimers();
  try {
    readAudience.mockResolvedValue({ viewers: [], cheers: [] })
      .mockResolvedValueOnce({ viewers: [], cheers: [] })
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new Error('offline'));
    const advance = (ms: number) => act(async () => jest.advanceTimersByTimeAsync(ms));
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

it('backs off the opted-in viewer and rejoins after the server lease expires', async () => {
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
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...watch, watch_id: 'renewed' });
    watchCall.mockResolvedValue({ ...watch, watch_id: 'renewed' });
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
    expect(result.current.watch?.watch_id).toBe('renewed');
    await advance(15_000);
    expect(watchCall).toHaveBeenLastCalledWith(scope, 'refresh', 'renewed');
    unmount();
    expect(watchCall).toHaveBeenLastCalledWith(scope, 'leave', 'renewed');
  } finally { jest.useRealTimers(); }
});
