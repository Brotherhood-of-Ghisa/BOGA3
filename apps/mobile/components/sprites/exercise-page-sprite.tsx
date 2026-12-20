import { useRef, useState } from 'react';
import { useReducedMotion } from 'react-native-reanimated';

import { KETTLEBELL_SWING_ANIMATION, type SpriteAnimation, type SpriteAssignment } from '@/src/sprites/animations';
import type { CompletionOutcome } from '@/src/sprites/reactions';
import { playedReps } from '@/src/sprites/routine-settings';

import { useDefinitionLifts } from './card-sprite';
import { BoGaStage, STANDING_SPRITE_SIZE, useLongIdle, type SpriteCue } from './sprite-set-playback';
import { useSpriteSettings } from './use-sprite-settings';
import { pressableSprite, WalkLane } from './walk-lane';

export const PAGE_SPRITE_SIZE = STANDING_SPRITE_SIZE;
const SPRITE_ID = 'exercise-page-sprite';

/**
 * The exercise page's lift, or null when the page draws no sprite: sprites
 * set to Off or Mini for the logger, a finished session, or no assigned animation
 * ([[sprites.settings]], [[sprites.placement]]).
 */
export function usePageSpriteAssignment(exerciseDefinitionId: string | null, activeSession: boolean): SpriteAssignment | null {
  const settings = useSpriteSettings();
  const lifts = useDefinitionLifts();
  if (settings.exerciseMode !== 'default' || !activeSession || exerciseDefinitionId === null) return null;
  return lifts.get(exerciseDefinitionId) ?? null;
}

/**
 * The character waits through the session's long idle ([[sprites.sleep]]);
 * confirmed sets play in order, each with the
 * Reps setting's count, then the reaction the page earned it; a demo plays
 * one rep.
 */
export function useExercisePageSpritePlayback(
  lift: SpriteAnimation | null,
  exerciseDefinitionId: string | null,
  sessionId: string | null,
) {
  const reduced = useReducedMotion();
  const { routine } = useSpriteSettings();
  const nextId = useRef(0);
  const scope = lift ? `${exerciseDefinitionId}:${lift}` : null;
  const [queue, setQueue] = useState<{ scope: string | null; cues: SpriteCue[] }>({ scope, cues: [] });
  if (queue.scope !== scope) setQueue({ scope, cues: [] });
  // Every touch on the page wakes the sprite.
  const { stage, wake, cueEnded } = useLongIdle(sessionId, lift !== null);

  const enqueue = (reps: number, outcome: CompletionOutcome | null, demo?: true) => {
    wake();
    if (!scope || reduced) return;
    const cue: SpriteCue = { id: ++nextId.current, reps, outcome, ...(demo ? { demo } : {}) };
    setQueue(current => ({ scope, cues: [...current.cues, cue] }));
  };
  const confirm = ({ reps, outcome }: { reps: number | null; outcome: CompletionOutcome | null }) => {
    if (!reps) {
      wake();
      return;
    }
    enqueue(playedReps(reps, routine.reps), outcome);
  };
  const end = (id: number, onEquipment = false) => {
    if (queue.cues[0]?.id === id) cueEnded(onEquipment);
    setQueue(current => current.cues[0]?.id === id ? { ...current, cues: current.cues.slice(1) } : current);
  };

  return {
    confirm,
    wake,
    demo: () => enqueue(lift === KETTLEBELL_SWING_ANIMATION ? 5 : 1, null, true),
    end,
    cue: queue.scope === scope ? queue.cues[0] : undefined,
    rest: stage,
    seed: exerciseDefinitionId ?? '',
  };
}

/**
 * The exercise-page sprite idles, sleeps or performs a set above Complete
 * exercise; it walks along it between idles.
 */
export function ExercisePageSprite({ lift, playback, angle }: {
  angle?: number;
  lift: SpriteAnimation | null;
  playback: ReturnType<typeof useExercisePageSpritePlayback>;
}) {
  if (lift === null) return null;
  const { cue, demo, end, rest, seed } = playback;
  const label = lift === KETTLEBELL_SWING_ANIMATION ? 'Play five demo swings' : 'Play a demo rep';
  const stage = { cue, end, rest, angle, seed, testID: SPRITE_ID };
  const press = { onPress: demo, label, testID: `${SPRITE_ID}-replay` };
  return <WalkLane rest="right">{(walk) => <BoGaStage {...stage} key={lift} lift={lift} walk={walk} wrap={pressableSprite(press)} />}</WalkLane>;
}
