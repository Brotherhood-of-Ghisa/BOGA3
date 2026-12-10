import { useEffect, useMemo, useState } from 'react';
import { Pressable, type StyleProp, type ViewStyle } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { useExerciseCatalog } from '@/src/exercise-catalog/cache';
import type { SessionViewExerciseCard } from '@/src/session-recorder/session-view-model';
import { KETTLEBELL_SWING_ANIMATION, isBoGaAnimation, isSpriteAnimation, type ExerciseSpriteAnimation, type SpriteAnimation } from '@/src/sprites/animations';
import type { SpriteCharacter } from '@/src/sprites/character';
import { cardClipId } from '@/src/sprites/clips';
import { cardMood, reactionOutcome, type CardSpriteInput } from '@/src/sprites/mood';
import { spriteReaction } from '@/src/sprites/reactions';
import { loadRecentBestE1rms } from '@/src/sprites/recent-form';

import { ExerciseRepSprite } from './exercise-rep-sprite';
import { KettlebellSwingSprite } from './kettlebell-swing-sprite';
import { WorkoutReactionSprite } from './reaction-sprite';
import { SpriteView } from './sprite-view';
import { useSpriteSettings } from './use-sprite-settings';

/** Each definition's lift, for exercises given an animation this app lists ([[sprites.settings]]). */
export function useDefinitionLifts(): ReadonlyMap<string, SpriteAnimation> {
  const { exercises } = useExerciseCatalog();
  return useMemo(() => {
    const lifts = new Map<string, SpriteAnimation>();
    for (const exercise of exercises) {
      if (isSpriteAnimation(exercise.spriteAnimation)) lifts.set(exercise.id, exercise.spriteAnimation);
    }
    return lifts;
  }, [exercises]);
}

/** The recent best 1RMs of each definition in `ids`, or null while they load; reads nothing for no ids. */
export function useRecentForm(ids: readonly string[]): Map<string, number[]> | null {
  const key = [...ids].sort().join('|');
  const [form, setForm] = useState<{ key: string; bests: Map<string, number[]> } | null>(null);
  useEffect(() => {
    if (key === '') return undefined;
    let live = true;
    loadRecentBestE1rms(key.split('|'))
      .then((bests) => { if (live) setForm({ key, bests }); })
      .catch(() => { if (live) setForm({ key, bests: new Map() }); });
    return () => { live = false; };
  }, [key]);
  return form?.key === key ? form.bests : null;
}

/**
 * Which cards play an animation and the recent form of each, or null while it
 * loads. Reads no form when sprites are off in the session.
 */
export function useCardSpriteForm(cards: readonly SessionViewExerciseCard[]) {
  const settings = useSpriteSettings();
  const lifts = useDefinitionLifts();
  const showCards = settings.sessionMode === 'cards';
  const ids = useMemo(() => (showCards
    ? [...new Set(cards.map((card) => card.exerciseDefinitionId).filter((id) => lifts.has(id)))]
    : []), [cards, showCards, lifts]);
  return {
    settings,
    // The card's lift, or null when it plays none.
    liftOf: (card: SessionViewExerciseCard): SpriteAnimation | null =>
      (showCards ? lifts.get(card.exerciseDefinitionId) ?? null : null),
    form: useRecentForm(ids),
  };
}

export type MoodSpriteFacts = Omit<CardSpriteInput, 'recentBestsKg'>;

/**
 * A lift demonstrates a rep or plays the named reaction for its mood.
 * A rep replays on each set done, and a tap replays the artwork.
 */
export function MoodSprite({ facts, lift, character, recentBestsKg, size, floor = false, testID, style }: {
  facts: MoodSpriteFacts;
  lift: SpriteAnimation;
  character: SpriteCharacter;
  recentBestsKg: readonly number[] | null;
  size: number;
  floor?: boolean;
  testID: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { reactions } = useSpriteSettings();
  const reduced = useReducedMotion();
  const mood = cardMood({ ...facts, recentBestsKg });
  const outcome = reactionOutcome(mood);
  const reaction = outcome ? spriteReaction(reactions, lift, outcome) : null;
  const idle = spriteReaction(reactions, lift, 'idle');
  const rep = mood === 'rep' || (mood === 'pr' && !reaction && facts.doneCount > 0 && facts.doneCount < facts.totalCount);
  const cue = `${facts.doneCount}:${mood}`;
  const [replay, setReplay] = useState<{ count: number; cue: string | null }>({ count: 0, cue: null });
  const [finishedRep, setFinishedRep] = useState<string | null>(null);
  if (replay.cue !== null && replay.cue !== cue) setReplay({ ...replay, cue: null });
  if (finishedRep !== null && !rep) setFinishedRep(null);
  const repKey = `${cue}:${replay.count}`;
  const playingRep = rep && finishedRep !== repKey;
  const clip = playingRep ? null : reaction ?? idle;
  const onRepEnd = playingRep && idle && !reduced ? () => setFinishedRep(repKey) : undefined;
  const artwork = { character, size, testID };
  return (
    <Pressable
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onPress={() => setReplay(({ count }) => ({ count: count + 1, cue }))}
      style={style}
      testID={`${testID}-replay`}>
      {clip
        ? <WorkoutReactionSprite {...artwork} animation={lift} clip={clip} floor={floor} key={`${repKey}:${clip}`} />
        : isBoGaAnimation(lift)
          ? <SpriteView {...artwork} clip={cardClipId(lift, playingRep ? 'rep' : 'waiting')} floor={floor} onEnd={onRepEnd} playKey={repKey} />
          : <ImportedCardSprite {...artwork} animation={lift} onEnd={onRepEnd} rep={playingRep} replayed={replay.cue === cue} key={repKey} />}
    </Pressable>
  );
}

function ImportedCardSprite({ animation, onEnd, rep, replayed, ...artwork }: {
  animation: ExerciseSpriteAnimation; onEnd?: () => void; rep: boolean; replayed: boolean; character: SpriteCharacter; size: number; testID: string;
}) {
  return animation === KETTLEBELL_SWING_ANIMATION
    ? <KettlebellSwingSprite {...artwork} onEnd={onEnd} repeat={replayed ? undefined : 1} standing={!rep && !replayed} />
    : <ExerciseRepSprite {...artwork} animation={animation} onEnd={onEnd} still={!rep} />;
}

/**
 * A session card's sprite ([[sprites.placement]]), at the session size: it
 * overhangs the header by an eighth of its size above and below, so a larger
 * sprite grows the header rather than covering the first set row.
 */
export function CardSprite({ card, lift, character, recentBestsKg, size }: {
  card: SessionViewExerciseCard;
  lift: SpriteAnimation;
  character: SpriteCharacter;
  recentBestsKg: readonly number[] | null;
  size: number;
}) {
  return (
    <MoodSprite
      character={character}
      facts={card}
      lift={lift}
      recentBestsKg={recentBestsKg}
      size={size}
      style={{ marginVertical: -size / 8 }}
      testID={`session-view-exercise-${card.id}-sprite`}
    />
  );
}
