import { useRef, useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { uiSpace } from '@/components/ui/tokens';
import { KETTLEBELL_SWING_ANIMATION, isBoGaAnimation, type SpriteAnimation } from '@/src/sprites/animations';
import type { SpriteCharacter } from '@/src/sprites/character';
import { cardClipId } from '@/src/sprites/clips';
import { oneRmMood, type OneRmMood } from '@/src/sprites/mood';

import { ExerciseRepReaction, ExerciseRepSprite } from './exercise-rep-sprite';
import { useDefinitionLifts, useRecentForm } from './card-sprite';
import { KettlebellSwingSprite } from './kettlebell-swing-sprite';
import { ReactionSprite } from './reaction-sprite';
import { SpriteView } from './sprite-view';
import { useSpriteSettings } from './use-sprite-settings';

export const PAGE_SPRITE_SIZE = 64;
const NO_IDS: readonly string[] = [];
const SPRITE_ID = 'exercise-page-sprite';

type Cue = { id: number; reps: number; result: number | null | 'demo' };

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

/** A completed countdown can put the character to sleep once. Confirmed sets play in order. */
export function useExercisePageSpritePlayback(
  lift: SpriteAnimation | null,
  exerciseDefinitionId: string | null,
  completedRestKey: string | null,
  geezer = false,
) {
  const reduced = useReducedMotion();
  const form = useRecentForm((lift || geezer) && exerciseDefinitionId ? [exerciseDefinitionId] : NO_IDS);
  const nextId = useRef(0);
  const [wokenFrom, setWokenFrom] = useState<string | null>(null);
  const scope = lift ? `${exerciseDefinitionId}:${lift}` : null;
  const [queue, setQueue] = useState<{ scope: string | null; cues: Cue[] }>({ scope, cues: [] });
  if (queue.scope !== scope) setQueue({ scope, cues: [] });

  const wake = () => {
    if (lift && completedRestKey !== null) setWokenFrom(completedRestKey);
  };
  const enqueue = (reps: number, result: Cue['result']) => {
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
    asleep: completedRestKey !== null && completedRestKey !== wokenFrom,
    recentBestsKg: form && exerciseDefinitionId ? form.get(exerciseDefinitionId) ?? [] : null,
  };
}

function ExerciseSetAnimation({ lift, character, cue, end, recentBestsKg }: {
  lift: SpriteAnimation;
  character: SpriteCharacter;
  cue: Cue;
  end: (id: number) => void;
  recentBestsKg: readonly number[] | null;
}) {
  const [reaction, setReaction] = useState<OneRmMood | null>(null);
  const finishRepSequence = () => {
    if (cue.result === 'demo') {
      end(cue.id);
      return;
    }
    const mood = cue.result === null || recentBestsKg === null ? 'usual' : oneRmMood(cue.result, recentBestsKg);
    if (!isBoGaAnimation(lift) && (mood === 'first' || mood === 'usual')) end(cue.id);
    else setReaction(mood);
  };
  const artwork = { character, size: PAGE_SPRITE_SIZE, testID: SPRITE_ID };
  if (lift === KETTLEBELL_SWING_ANIMATION) {
    return reaction
      ? <ReactionSprite {...artwork} clip={reaction === 'above' ? 'celebration' : 'defeat'} onEnd={() => end(cue.id)} />
      : <KettlebellSwingSprite {...artwork} onEnd={finishRepSequence} repeat={cue.result === 'demo' ? undefined : cue.reps} />;
  }
  if (!isBoGaAnimation(lift)) {
    return reaction
      ? <ExerciseRepReaction {...artwork} animation={lift} onEnd={() => end(cue.id)} tone={reaction === 'above' ? 'up' : 'down'} />
      : <ExerciseRepSprite {...artwork} animation={lift} onEnd={finishRepSequence} repeat={cue.reps} />;
  }
  if (reaction) {
    // Play the mood's aftermath only, so its lift never adds reps to the set.
    return <SpriteView {...artwork} clip={cardClipId(lift, reaction)} onEnd={() => end(cue.id)} tailOnly />;
  }
  return <SpriteView {...artwork} clip={cardClipId(lift, 'rep')} onEnd={finishRepSequence} repeat={cue.reps} />;
}

/** The exercise-page sprite idles, sleeps or performs a set above Complete exercise. */
export function ExercisePageSprite({ lift, playback }: {
  lift: SpriteAnimation | null;
  playback: ReturnType<typeof useExercisePageSpritePlayback>;
}) {
  const settings = useSpriteSettings();
  if (lift === null) return null;
  const { asleep, cue, demo, end, recentBestsKg } = playback;
  return (
    <Pressable
      accessibilityLabel={lift === KETTLEBELL_SWING_ANIMATION ? 'Play five demo swings' : 'Play a demo rep'}
      accessibilityRole="button"
      onPress={demo}
      style={styles.slot}
      testID={`${SPRITE_ID}-replay`}>
      {cue ? (
        <ExerciseSetAnimation character={settings.character} cue={cue} end={end} key={cue.id} lift={lift} recentBestsKg={recentBestsKg} />
      ) : lift === KETTLEBELL_SWING_ANIMATION ? (
        <KettlebellSwingSprite character={settings.character} size={PAGE_SPRITE_SIZE} standing testID={SPRITE_ID} />
      ) : !isBoGaAnimation(lift) ? (
        <ExerciseRepSprite animation={lift} character={settings.character} size={PAGE_SPRITE_SIZE} still testID={SPRITE_ID} />
      ) : (
        <SpriteView
          character={settings.character}
          clip={asleep ? 'asleep' : cardClipId(lift, 'waiting')}
          size={PAGE_SPRITE_SIZE}
          testID={SPRITE_ID}
        />
      )}
    </Pressable>
  );
}

// The feet meet the button's top: the page's scroll puts `uiSpace.md` between
// its children, and the rig's floor is two sprite pixels above the frame's foot.
const styles = StyleSheet.create({
  slot: { alignSelf: 'flex-end', marginRight: uiSpace.md, marginBottom: -uiSpace.md - (PAGE_SPRITE_SIZE * 2) / 32 },
});
