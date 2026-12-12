import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useSyncExternalStore } from 'react';

import { getAccountLocalPreferenceAccountRevision, getAccountLocalPreferenceState } from '@/src/preferences/account-local';
import type { SessionExerciseDraftState } from '@/src/session-recorder/use-session-exercise-draft';
import { isBoGaAnimation, isSpriteAnimation, type SpriteAnimation } from '@/src/sprites/animations';
import { spriteReaction, type CompletionOutcome, type ReactionClip } from '@/src/sprites/reactions';
import { oneRmMood, reactionOutcome } from '@/src/sprites/mood';
import { playedReps } from '@/src/sprites/routine-settings';

import { useSpriteSettings } from './use-sprite-settings';

type MiniExercise = {
  id: string;
  definitionId: string;
  name: string;
};
type RepCue = { kind: 'rep'; animation: SpriteAnimation; id: number; reps: number; clip: ReactionClip | null };
type CompletionCue = {
  kind: 'complete';
  animation: SpriteAnimation;
  id: number;
  clip: ReactionClip;
  outcome: CompletionOutcome;
  previousRep: RepCue | null;
  onEnd: () => void;
};
export type WorkoutMiniCue = RepCue | CompletionCue;
type SetPlayback = Pick<RepCue, 'kind' | 'reps'> & { outcome: CompletionOutcome | null };
type CompletionPlayback = Pick<CompletionCue, 'outcome' | 'onEnd'>;
type PlaybackRequest = SetPlayback | (CompletionPlayback & { kind: 'complete' }) | { kind: 'idle' };

export type WorkoutMiniSelection = {
  accountRevision: number;
  sessionId: string;
  exercise: MiniExercise | null;
  cue: WorkoutMiniCue | null;
};

let selection: WorkoutMiniSelection | null = null;
let cueId = 0;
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

export function discardWorkoutMiniSelection(owner: Omit<WorkoutMiniSelection, 'cue'>, workoutEnded: boolean) {
  if (selection?.sessionId === owner.sessionId && selection?.accountRevision === owner.accountRevision
    && selection?.exercise === owner.exercise) {
    publish(workoutEnded ? null : { ...owner, exercise: null, cue: null });
  }
}

export function stopWorkoutMiniCue(cue: WorkoutMiniCue) {
  if (selection?.cue === cue) publish({ ...selection, cue: null });
}

function selectExercise(workout: WorkoutMiniSelection, exercise: MiniExercise) {
  const previous = workout.exercise;
  if (previous?.id === exercise.id && previous.definitionId === exercise.definitionId && previous.name === exercise.name) {
    return;
  }
  publish({ ...workout, exercise, cue: null });
}

/** Each focused logger reports its exercise and starts Geezer cues for its own actions. */
export function useWorkoutMiniExercise(
  sessionId: string,
  exerciseId: string,
  draft: SessionExerciseDraftState,
  accountRevision: number,
  animation: unknown,
) {
  // A mounted logger can still hold the previous account's draft during sign-out.
  const ownerRevision = useRef(accountRevision);
  const active = draft.status === 'ready' && draft.sessionStatus === 'active';
  const definitionId = active ? draft.exercise.exerciseDefinitionId : null;
  const name = active ? draft.exercise.name : null;
  const { exerciseMode } = useSpriteSettings();
  const trackRecentForm = active && exerciseMode === 'mini' && isSpriteAnimation(animation);

  const clear = useCallback(() => {
    const current = selection;
    if (current?.accountRevision === ownerRevision.current && current.sessionId === sessionId && current.exercise?.id === exerciseId) {
      discardWorkoutMiniSelection(current, false);
    }
  }, [exerciseId, sessionId]);

  const play = (request: PlaybackRequest) => {
    const current = selection;
    const owner = ownerRevision.current;
    const { values, pending } = getAccountLocalPreferenceState();
    if (owner !== getAccountLocalPreferenceAccountRevision() ||
        current?.accountRevision !== owner || current.sessionId !== sessionId ||
        current.exercise?.id !== exerciseId || current.exercise.definitionId !== definitionId ||
        !isSpriteAnimation(animation) || !(pending.spritesEnabled ?? values.spritesEnabled) ||
        (pending.exerciseSpriteMode ?? values.exerciseSpriteMode) !== 'mini') {
      return null;
    }
    if (request.kind === 'idle') {
      if (current.cue?.kind === 'rep') stopWorkoutMiniCue(current.cue);
      return null;
    }
    const { outcome } = request;
    const clip = outcome ? spriteReaction(pending.spriteReactions ?? values.spriteReactions, animation, outcome) : null;
    let cue: WorkoutMiniCue;
    if (request.kind === 'complete') {
      if (!clip) return null;
      cue = { ...request, animation, id: ++cueId, clip, previousRep: current.cue?.kind === 'rep' ? current.cue : null };
    } else {
      // The Reps setting is BoGa's; Exercise Sprites play the logged reps.
      const reps = isBoGaAnimation(animation) ? playedReps(request.reps, pending.spriteReps ?? values.spriteReps) : request.reps;
      cue = { kind: 'rep', animation, id: ++cueId, reps, clip };
    }
    publish({ ...current, cue });
    return cue;
  };

  const playSet = ({ reps, oneRepMax }: { reps: number | null; oneRepMax: number | null }, recentBestsKg: readonly number[] | null) => {
    if (reps === null) {
      play({ kind: 'idle' });
      return;
    }
    const mood = oneRmMood(oneRepMax, recentBestsKg ?? []);
    play({ kind: 'rep', reps, outcome: reactionOutcome(mood) });
  };

  useFocusEffect(useCallback(() => {
    const owner = ownerRevision.current;
    if (owner !== getAccountLocalPreferenceAccountRevision()) return;
    if (definitionId === null || name === null) {
      if (draft.status !== 'loading') clear();
      return;
    }
    const workout = selection?.accountRevision === owner && selection.sessionId === sessionId
      ? selection : { accountRevision: owner, sessionId, exercise: null, cue: null };
    selectExercise(workout, { id: exerciseId, definitionId, name });
  }, [clear, definitionId, draft.status, exerciseId, name, sessionId]));

  return { clear, playSet, playCompletion: (request: CompletionPlayback) => play({ kind: 'complete', ...request }), trackRecentForm };
}
