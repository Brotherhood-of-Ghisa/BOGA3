import { useEffect, useMemo, useState } from 'react';
import { Pressable, type StyleProp, type ViewStyle } from 'react-native';

import { useExerciseCatalog } from '@/src/exercise-catalog/cache';
import type { SessionViewExerciseCard } from '@/src/session-recorder/session-view-model';
import { BACK_SQUAT_ANIMATION, isSeatedAnimation, isSpriteAnimation, type SpriteAnimation } from '@/src/sprites/animations';
import type { SpriteCharacter } from '@/src/sprites/character';
import { cardClipId } from '@/src/sprites/clips';
import { completionReaction } from '@/src/sprites/completion-reactions';
import type { CardMood } from '@/src/sprites/lift-clips';
import { isImportedReaction } from '@/src/sprites/reaction-artwork';
import { cardMood, type CardSpriteInput } from '@/src/sprites/mood';
import { loadRecentBestE1rms } from '@/src/sprites/recent-form';
import { seatedCardClip } from '@/src/sprites/seated-artwork';

import { BackSquatSetReaction, BackSquatSprite } from './back-squat-sprite';
import { ReactionSprite } from './reaction-sprite';
import { SeatedSprite } from './seated-sprite';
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
  const [replays, setReplays] = useState(0);
  const mood = cardMood({ ...facts, recentBestsKg });
  const playKey = `${mood === 'rep' ? facts.doneCount : ''}:${replays}`;
  const artwork = { character, size, testID };
  return (
    <Pressable
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onPress={() => setReplays((count) => count + 1)}
      style={style}
      testID={`${testID}-replay`}>
      {lift === BACK_SQUAT_ANIMATION
        ? <ImportedSquatCardSprite {...artwork} complete={facts.totalCount > 0 && facts.doneCount >= facts.totalCount} key={`${mood}:${playKey}`} mood={mood} />
        : isSeatedAnimation(lift)
          ? <SeatedSprite {...artwork} animation={lift} clip={seatedCardClip(mood)} idleAfterRep={mood === 'rep'} key={`${mood}:${playKey}`} />
          : <SpriteView {...artwork} clip={cardClipId(lift, mood)} floor={floor} playKey={playKey} />}
    </Pressable>
  );
}

/** The imported rep holds its final loaded stance. A card reaction starts with racking. */
function ImportedSquatCardSprite({ complete, mood, ...artwork }: {
  complete: boolean; mood: CardMood; character: SpriteCharacter; size: number; testID: string;
}) {
  const { reactions } = useSpriteSettings();
  const outcome = mood === 'above' || mood === 'pr' ? 'celebration'
    : mood === 'below' || mood === 'way-below' ? 'toughDay' : null;
  if (outcome && !complete) return <BackSquatSetReaction {...artwork} tone={outcome === 'celebration' ? 'up' : 'down'} />;
  const clip = outcome && completionReaction(outcome, reactions, BACK_SQUAT_ANIMATION);
  return isImportedReaction(clip)
    ? <ReactionSprite {...artwork} clip={clip} afterSquat />
    : <BackSquatSprite {...artwork} standing={mood !== 'rep'} />;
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
