import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useSyncExternalStore } from 'react';

import { getAccountLocalPreferenceAccountRevision, getAccountLocalPreferenceState } from '@/src/preferences/account-local';
import type { SessionExerciseDraftState } from '@/src/session-recorder/use-session-exercise-draft';
import { isSpriteAnimation } from '@/src/sprites/animations';

type MiniExercise = {
  id: string;
  definitionId: string;
  name: string;
};
type Completion = { definitionId: string; setIds: ReadonlySet<string> };

export type WorkoutMiniSelection = {
  accountRevision: number;
  sessionId: string;
  exercise: MiniExercise | null;
  completed: ReadonlyMap<string, Completion>;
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

function selectExercise(workout: WorkoutMiniSelection, exercise: MiniExercise, sets: readonly { id: string }[]) {
  const previous = workout.exercise;
  const completion = workout.completed.get(exercise.id);
  const restarted = completion && (completion.definitionId !== exercise.definitionId ||
    sets.some(set => !completion.setIds.has(set.id)));
  if (!restarted && previous?.id === exercise.id && previous.definitionId === exercise.definitionId && previous.name === exercise.name) {
    return;
  }
  const completed = new Map(workout.completed);
  if (restarted) completed.delete(exercise.id);
  publish({ ...workout, exercise, completed });
}

/** Each focused logger reports its exercise and saves Mini completion for reopening it. */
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
  const sets = active ? draft.exercise.sets : null;

  const clear = useCallback(() => {
    const current = selection;
    if (current?.accountRevision === ownerRevision.current && current.sessionId === sessionId && current.exercise?.id === exerciseId) {
      discardWorkoutMiniSelection(current, false);
    }
  }, [exerciseId, sessionId]);

  const complete = (savedSets: readonly { id: string }[], animation: unknown) => {
    const current = selection;
    const owner = ownerRevision.current;
    const { values, pending } = getAccountLocalPreferenceState();
    if (owner !== getAccountLocalPreferenceAccountRevision() ||
        current?.accountRevision !== owner || current.sessionId !== sessionId ||
        current.exercise?.id !== exerciseId || current.exercise.definitionId !== definitionId ||
        !isSpriteAnimation(animation) || !(pending.spritesEnabled ?? values.spritesEnabled) ||
        !(pending.spritesInMini ?? values.spritesInMini)) {
      return false;
    }
    const completed = new Map(current.completed);
    completed.set(exerciseId, { definitionId, setIds: new Set(savedSets.map(set => set.id)) });
    publish({ ...current, completed });
    return true;
  };

  useFocusEffect(useCallback(() => {
    const owner = ownerRevision.current;
    if (owner !== getAccountLocalPreferenceAccountRevision()) return;
    if (definitionId === null || name === null || sets === null) {
      if (draft.status !== 'loading') clear();
      return;
    }
    const workout = selection?.accountRevision === owner && selection.sessionId === sessionId
      ? selection : { accountRevision: owner, sessionId, exercise: null, completed: new Map() };
    selectExercise(workout, { id: exerciseId, definitionId, name }, sets);
  }, [clear, definitionId, draft.status, exerciseId, name, sessionId, sets]));

  return { clear, complete };
}
