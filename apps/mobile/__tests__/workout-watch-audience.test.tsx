import * as mockReact from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';

import { WorkoutWatchAudience } from '@/components/groups/workout-watch-audience';
import { getWorkoutAudience } from '@/src/groups/api';
import { isWorkoutAudience } from '@/src/groups/workout-watch-wire';

let mockUser: string | null;
jest.mock('expo-router', () => ({
  useFocusEffect: (run: () => void | (() => void)) => mockReact.useEffect(run, [run]),
}));
jest.mock('@/src/groups/use-group-exercise-linking', () => ({ useGroupLinkingUserId: () => mockUser }));
jest.mock('@/src/groups/use-network-online', () => ({ useNetworkOnline: () => true }));
jest.mock('@/src/groups/api', () => ({ getWorkoutAudience: jest.fn() }));

const readAudience = jest.mocked(getWorkoutAudience);

it('shows the watchers and their cheers on the lifter’s recorder and clears them on account change', async () => {
  mockUser = 'lifter';
  readAudience.mockResolvedValueOnce({
    viewers: [{ id: 'watcher', name: 'Nico' }],
    cheers: [{ id: 'cheer', name: 'Nico', emoji: '🤡', group_name: null }],
  });
  const view = render(<WorkoutWatchAudience sessionId="session" />);
  const audience = await screen.findByTestId('workout-watch-audience');
  expect(audience).toHaveTextContent('👀 1 watching');
  expect(screen.getByTestId('workout-watch-received-cheer')).toHaveTextContent('Nico sent 🤡');
  fireEvent.press(audience);
  expect(within(screen.getByTestId('workout-watch-audience-sheet')).getByText('Nico')).toBeTruthy();

  mockUser = 'other-account';
  readAudience.mockResolvedValueOnce({ viewers: [], cheers: [] });
  await act(async () => view.rerender(<WorkoutWatchAudience sessionId="session" />));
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
  render(<WorkoutWatchAudience sessionId="shared-session" />);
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
  render(<WorkoutWatchAudience sessionId="shared-session" />);
  expect(await screen.findByText('Alex sent 💪')).toBeVisible();
});
