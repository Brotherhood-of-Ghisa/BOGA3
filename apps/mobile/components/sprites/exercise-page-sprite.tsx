import { useRef, useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { uiSpace } from '@/components/ui/tokens';
import { isBoGaAnimation, KETTLEBELL_SWING_ANIMATION, type SpriteAnimation } from '@/src/sprites/animations';
import { playedReps } from '@/src/sprites/routine-settings';

import { useDefinitionLifts, useRecentForm } from './card-sprite';
import { BoGaStage, SpriteStage, STANDING_SPRITE_SIZE, useLongIdle, type SpriteCue } from './sprite-set-playback';
import { useSpriteSettings } from './use-sprite-settings';
import { pressableSprite, WalkLane } from './walk-lane';

export const PAGE_SPRITE_SIZE = STANDING_SPRITE_SIZE;
const NO_IDS: readonly string[] = [];
const SPRITE_ID = 'exercise-page-sprite';

/**
 * The exercise page's lift, or null when the page draws no sprite: sprites
 * set to Off or Mini for the logger, a finished session, or no assigned animation
 * ([[sprites.settings]], [[sprites.placement]]).
 */
export function usePageSpriteLift(exerciseDefinitionId: string | null, activeSession: boolean): SpriteAnimation | null {
  const settings = useSpriteSettings();
  const lifts = useDefinitionLifts();
  if (settings.exerciseMode !== 'default' || !activeSession || exerciseDefinitionId === null) return null;
  return lifts.get(exerciseDefinitionId) ?? null;
}

/**
 * The character waits through the session's long idle ([[sprites.sleep]]);
 * confirmed sets play in order, each with its logged reps or, for BoGa, the
 * Reps setting's count; a demo plays one rep.
 */
export function useExercisePageSpritePlayback(
  lift: SpriteAnimation | null,
  exerciseDefinitionId: string | null,
  sessionId: string | null,
  geezer = false,
) {
  const reduced = useReducedMotion();
  const { routine } = useSpriteSettings();
  const form = useRecentForm((lift || geezer) && exerciseDefinitionId ? [exerciseDefinitionId] : NO_IDS);
  const nextId = useRef(0);
  const scope = lift ? `${exerciseDefinitionId}:${lift}` : null;
  const [queue, setQueue] = useState<{ scope: string | null; cues: SpriteCue[] }>({ scope, cues: [] });
  if (queue.scope !== scope) setQueue({ scope, cues: [] });
  // Every touch on the page wakes the sprite.
  const { stage, wake, cueEnded } = useLongIdle(sessionId, lift !== null);

  const enqueue = (reps: number, result: SpriteCue['result']) => {
    wake();
    if (!scope || reduced) return;
    const cue = { id: ++nextId.current, reps, result };
    setQueue(current => ({ scope, cues: [...current.cues, cue] }));
  };
  const confirm = ({ reps, oneRepMax }: { reps: number | null; oneRepMax: number | null }) => {
    if (!reps) {
      wake();
      return;
    }
    // The Reps setting is BoGa's; Exercise Sprites play the logged reps.
    enqueue(lift !== null && isBoGaAnimation(lift) ? playedReps(reps, routine.reps) : reps, oneRepMax);
  };
  const end = (id: number, onEquipment = false) => {
    if (queue.cues[0]?.id === id) cueEnded(onEquipment);
    setQueue(current => current.cues[0]?.id === id ? { ...current, cues: current.cues.slice(1) } : current);
  };

  return {
    confirm,
    wake,
    demo: () => enqueue(1, 'demo'),
    end,
    cue: queue.scope === scope ? queue.cues[0] : undefined,
    rest: stage,
    seed: exerciseDefinitionId ?? '',
    recentBestsKg: form && exerciseDefinitionId ? form.get(exerciseDefinitionId) ?? [] : null,
  };
}

/**
 * The exercise-page sprite idles, sleeps or performs a set above Complete
 * exercise; a BoGa one walks along it between idles.
 */
export function ExercisePageSprite({ lift, playback }: {
  lift: SpriteAnimation | null;
  playback: ReturnType<typeof useExercisePageSpritePlayback>;
}) {
  if (lift === null) return null;
  const { cue, demo, end, recentBestsKg, rest, seed } = playback;
  const label = lift === KETTLEBELL_SWING_ANIMATION ? 'Play five demo swings' : 'Play a demo rep';
  const stage = { cue, end, recentBestsKg, rest, seed, testID: SPRITE_ID };
  if (isBoGaAnimation(lift)) {
    const press = { onPress: demo, label, testID: `${SPRITE_ID}-replay` };
    return <WalkLane rest="right">{(walk) => <BoGaStage {...stage} key={lift} lift={lift} walk={walk} wrap={pressableSprite(press)} />}</WalkLane>;
  }
  return (
    <Pressable accessibilityLabel={label} accessibilityRole="button" onPress={demo} style={styles.slot} testID={`${SPRITE_ID}-replay`}>
      <SpriteStage {...stage} lift={lift} />
    </Pressable>
  );
}

// The feet meet the button's top: the page's scroll puts `uiSpace.md` between
// its children, and the rig's floor is two sprite pixels above the frame's foot.
const styles = StyleSheet.create({
  slot: { alignSelf: 'flex-end', marginRight: uiSpace.md, marginBottom: -uiSpace.md - (PAGE_SPRITE_SIZE * 2) / 32 },
});
