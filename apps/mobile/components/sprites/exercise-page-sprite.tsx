import { useRef, useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { uiSpace } from '@/components/ui/tokens';
import { KETTLEBELL_SWING_ANIMATION, type SpriteAnimation } from '@/src/sprites/animations';

import { useDefinitionLifts, useRecentForm } from './card-sprite';
import { SpriteStage, STANDING_SPRITE_SIZE, useSpriteSleep, type SpriteCue, type SpriteSleepInput } from './sprite-set-playback';
import { useSpriteSettings } from './use-sprite-settings';

export type { SpriteSleepInput } from './sprite-set-playback';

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

/** The character sleeps by the rule in `sleepAtMs`; confirmed sets play in order. */
export function useExercisePageSpritePlayback(
  lift: SpriteAnimation | null,
  exerciseDefinitionId: string | null,
  sleep: SpriteSleepInput,
  geezer = false,
) {
  const reduced = useReducedMotion();
  const form = useRecentForm((lift || geezer) && exerciseDefinitionId ? [exerciseDefinitionId] : NO_IDS);
  const nextId = useRef(0);
  const scope = lift ? `${exerciseDefinitionId}:${lift}` : null;
  const [queue, setQueue] = useState<{ scope: string | null; cues: SpriteCue[] }>({ scope, cues: [] });
  if (queue.scope !== scope) setQueue({ scope, cues: [] });
  // Every touch on the page wakes the sprite.
  const { asleep, wake } = useSpriteSleep(sleep, lift !== null);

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
    enqueue(reps, oneRepMax);
  };
  const end = (id: number) => setQueue(current =>
    current.cues[0]?.id === id ? { ...current, cues: current.cues.slice(1) } : current
  );

  return {
    confirm,
    wake,
    demo: () => enqueue(1, 'demo'),
    end,
    cue: queue.scope === scope ? queue.cues[0] : undefined,
    asleep,
    seed: exerciseDefinitionId ?? '',
    recentBestsKg: form && exerciseDefinitionId ? form.get(exerciseDefinitionId) ?? [] : null,
  };
}

/** The exercise-page sprite idles, sleeps or performs a set above Complete exercise. */
export function ExercisePageSprite({ lift, playback }: {
  lift: SpriteAnimation | null;
  playback: ReturnType<typeof useExercisePageSpritePlayback>;
}) {
  if (lift === null) return null;
  const { asleep, cue, demo, end, recentBestsKg, seed } = playback;
  return (
    <Pressable
      accessibilityLabel={lift === KETTLEBELL_SWING_ANIMATION ? 'Play five demo swings' : 'Play a demo rep'}
      accessibilityRole="button"
      onPress={demo}
      style={styles.slot}
      testID={`${SPRITE_ID}-replay`}>
      <SpriteStage asleep={asleep} cue={cue} end={end} lift={lift} recentBestsKg={recentBestsKg} seed={seed} testID={SPRITE_ID} />
    </Pressable>
  );
}

// The feet meet the button's top: the page's scroll puts `uiSpace.md` between
// its children, and the rig's floor is two sprite pixels above the frame's foot.
const styles = StyleSheet.create({
  slot: { alignSelf: 'flex-end', marginRight: uiSpace.md, marginBottom: -uiSpace.md - (PAGE_SPRITE_SIZE * 2) / 32 },
});
