import { getAuthSnapshot, subscribeToAuthState } from '@/src/auth/service';

import type { WorkoutWatchScope } from './workout-watch-wire';

const intended = new Set<string>();
let account = getAuthSnapshot().user?.id;
subscribeToAuthState(() => {
  const nextAccount = getAuthSnapshot().user?.id;
  if (account !== nextAccount) intended.clear();
  account = nextAccount;
});

export const workoutWatchKey = ({ groupId, memberId, sessionId }: WorkoutWatchScope): string =>
  JSON.stringify([groupId, memberId, sessionId]);

export const wantsWorkoutWatch = (scope: WorkoutWatchScope): boolean => intended.has(workoutWatchKey(scope));
export const rememberWorkoutWatch = (scope: WorkoutWatchScope): void => { intended.add(workoutWatchKey(scope)); };
export const forgetWorkoutWatch = (scope: WorkoutWatchScope): void => { intended.delete(workoutWatchKey(scope)); };
