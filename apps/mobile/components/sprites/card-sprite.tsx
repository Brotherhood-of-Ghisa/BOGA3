import { useEffect, useMemo, useState } from 'react';
import { Pressable, type StyleProp, type ViewStyle } from 'react-native';

import { useExerciseCatalog } from '@/src/exercise-catalog/cache';
import type { SessionViewExerciseCard } from '@/src/session-recorder/session-view-model';
import { BACK_SQUAT_ANIMATION, KETTLEBELL_SWING_ANIMATION, isBoGaAnimation, isSpriteAnimation, type SpriteAnimation } from '@/src/sprites/animations';
import type { SpriteCharacter } from '@/src/sprites/character';
import { cardClipId } from '@/src/sprites/clips';
import { completionReaction } from '@/src/sprites/completion-reactions';
import type { CardMood } from '@/src/sprites/lift-clips';
import { isImportedReaction } from '@/src/sprites/reaction-artwork';
import { cardMood, type CardSpriteInput } from '@/src/sprites/mood';
import { loadRecentBestE1rms } from '@/src/sprites/recent-form';

import { BackSquatSetReaction, BackSquatSprite } from './back-squat-sprite';
import { KettlebellSwingSprite } from './kettlebell-swing-sprite';
import { ReactionSprite } from './reaction-sprite';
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
 * A lift's take on `cardMood`, looping once played; a rep replays on each set
 * done, and a tap replays.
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
  const mood = cardMood({ ...facts, recentBestsKg });
  const cue = `${facts.doneCount}:${mood}`;
  const [replay, setReplay] = useState<{ count: number; cue: string | null }>({ count: 0, cue: null });
  if (replay.cue !== null && replay.cue !== cue) setReplay({ ...replay, cue: null });
  const playKey = `${mood === 'rep' ? facts.doneCount : ''}:${replay.count}`;
  const artwork = { character, size, testID };
  return (
    <Pressable
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onPress={() => setReplay(({ count }) => ({ count: count + 1, cue }))}
      style={style}
      testID={`${testID}-replay`}>
      {isBoGaAnimation(lift)
        ? <SpriteView {...artwork} clip={cardClipId(lift, mood)} floor={floor} playKey={playKey} />
        : <ImportedLiftCardSprite {...artwork} complete={facts.totalCount > 0 && facts.doneCount >= facts.totalCount}
            key={`${mood}:${playKey}`} lift={lift} mood={mood} replayed={replay.cue === cue} />}
    </Pressable>
  );
}

function ImportedLiftCardSprite({ complete, mood, lift, replayed, ...artwork }: {
  complete: boolean; mood: CardMood; replayed: boolean; character: SpriteCharacter; size: number; testID: string;
  lift: typeof BACK_SQUAT_ANIMATION | typeof KETTLEBELL_SWING_ANIMATION;
}) {
  const { reactions } = useSpriteSettings();
  const outcome = mood === 'above' || mood === 'pr' ? 'celebration'
    : mood === 'below' || mood === 'way-below' ? 'toughDay' : null;
  const squat = lift === BACK_SQUAT_ANIMATION;
  if (squat && outcome && !complete) return <BackSquatSetReaction {...artwork} tone={outcome === 'celebration' ? 'up' : 'down'} />;
  const clip = outcome && completionReaction(outcome, reactions, lift);
  if (isImportedReaction(clip)) return <ReactionSprite {...artwork} clip={clip} afterSquat={squat} />;
  return squat
    ? <BackSquatSprite {...artwork} standing={mood !== 'rep'} />
    : <KettlebellSwingSprite {...artwork} repeat={replayed ? undefined : 1} standing={mood !== 'rep' && !replayed} />;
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
