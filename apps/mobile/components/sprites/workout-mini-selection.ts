import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useSyncExternalStore } from 'react';

import { getAccountLocalPreferenceAccountRevision } from '@/src/preferences/account-local';
import type { SessionExerciseDraftState } from '@/src/session-recorder/use-session-exercise-draft';

type MiniExercise = {
  id: string;
  definitionId: string;
  name: string;
};

export type WorkoutMiniSelection = {
  accountRevision: number;
  sessionId: string;
  exercise: MiniExercise | null;
};

let selection: WorkoutMiniSelection | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const read = () => selection;

function publish(next: WorkoutMiniSelection | null) {
  selection = next;
  listeners.forEach(listener => listener());
}

export const useWorkoutMiniSelection = () => useSyncExternalStore(subscribe, read, read);

export function discardWorkoutMiniSelection(expected: WorkoutMiniSelection, workoutEnded: boolean) {
  if (selection === expected) publish(workoutEnded ? null : { ...expected, exercise: null });
}

/** The focused logger selects an exercise. Back leaves it selected for the rest of the app. */
export function useWorkoutMiniExercise(
  sessionId: string,
  exerciseId: string,
  draft: SessionExerciseDraftState,
  accountRevision: number,
) {
  // A mounted logger can still hold the previous account's draft during sign-out.
  const ownerRevision = useRef(accountRevision);
  const active = draft.status === 'ready' && draft.sessionStatus === 'active';
  const definitionId = active ? draft.exercise.exerciseDefinitionId : null;
  const name = active ? draft.exercise.name : null;

  const clear = useCallback(() => {
    const current = selection;
    if (current?.accountRevision === ownerRevision.current && current.sessionId === sessionId && current.exercise?.id === exerciseId) {
      discardWorkoutMiniSelection(current, false);
    }
  }, [exerciseId, sessionId]);

  useFocusEffect(useCallback(() => {
    const owner = ownerRevision.current;
    if (owner !== getAccountLocalPreferenceAccountRevision()) return;
    if (definitionId === null || name === null) {
      if (draft.status !== 'loading') clear();
      return;
    }
    publish({ accountRevision: owner, sessionId, exercise: { id: exerciseId, definitionId, name } });
  }, [clear, definitionId, draft.status, exerciseId, name, sessionId]));

  return clear;
}
