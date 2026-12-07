import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';

import { useExerciseCatalog } from '@/src/exercise-catalog/cache';
import type { SessionViewExerciseCard } from '@/src/session-recorder/session-view-model';
import { BACK_SQUAT_ANIMATION, isSpriteAnimation, type SpriteAnimation } from '@/src/sprites/animations';
import type { SpriteCharacter } from '@/src/sprites/character';
import { cardClipId } from '@/src/sprites/clips';
import { cardMood } from '@/src/sprites/mood';
import { loadRecentBestE1rms } from '@/src/sprites/recent-form';

import { BackSquatSprite } from './back-squat-sprite';
import { SpriteView } from './sprite-view';
import { useSpriteSettings } from './use-sprite-settings';

export const CARD_SPRITE_SIZE = 32;

/** Each definition's lift, for exercises given an animation this app lists ([[sprites.settings]]). */
function useDefinitionLifts(): ReadonlyMap<string, SpriteAnimation> {
  const { exercises } = useExerciseCatalog();
  return useMemo(() => {
    const lifts = new Map<string, SpriteAnimation>();
    for (const exercise of exercises) {
      if (isSpriteAnimation(exercise.spriteAnimation)) lifts.set(exercise.id, exercise.spriteAnimation);
    }
    return lifts;
  }, [exercises]);
}

/**
 * Which cards play an animation and the recent form of each, or null while it
 * loads. Reads no form when sprites are off in the session.
 */
export function useCardSpriteForm(cards: readonly SessionViewExerciseCard[]) {
  const settings = useSpriteSettings();
  const lifts = useDefinitionLifts();
  const ids = useMemo(() => (settings.inSession
    ? [...new Set(cards.map((card) => card.exerciseDefinitionId).filter((id) => lifts.has(id)))].sort()
    : []), [cards, settings.inSession, lifts]);
  const key = ids.join('|');
  const [form, setForm] = useState<{ key: string; bests: Map<string, number[]> } | null>(null);
  useEffect(() => {
    if (ids.length === 0) return undefined;
    let live = true;
    loadRecentBestE1rms(ids)
      .then((bests) => { if (live) setForm({ key, bests }); })
      .catch(() => { if (live) setForm({ key, bests: new Map() }); });
    return () => { live = false; };
    // `key` names the ids.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return {
    settings,
    // The card's lift, or null when it plays none.
    liftOf: (card: SessionViewExerciseCard): SpriteAnimation | null =>
      (settings.inSession ? lifts.get(card.exerciseDefinitionId) ?? null : null),
    form: form?.key === key ? form.bests : null,
  };
}

/** A card's sprite: its lift's take on `cardMood`; each change plays once and freezes; a tap replays. */
export function CardSprite({ card, lift, character, recentBestsKg }: {
  card: SessionViewExerciseCard;
  lift: SpriteAnimation;
  character: SpriteCharacter;
  recentBestsKg: readonly number[] | null;
}) {
  const [replays, setReplays] = useState(0);
  const mood = cardMood({
    doneCount: card.doneCount,
    totalCount: card.totalCount,
    oneRepMaxRecord: card.oneRepMaxRecord,
    sessionBestE1rmKg: card.sessionBestE1rmKg,
    recentBestsKg,
  });
  const playKey = `${mood === 'rep' ? card.doneCount : ''}:${replays}`;
  const spriteId = `session-view-exercise-${card.id}-sprite`;
  return (
    <Pressable
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onPress={() => setReplays((count) => count + 1)}
      style={styles.slot}
      testID={`session-view-exercise-${card.id}-sprite-replay`}>
      {lift === BACK_SQUAT_ANIMATION && mood === 'rep'
        ? <BackSquatSprite character={character} key={playKey} size={CARD_SPRITE_SIZE} testID={spriteId} />
        : <SpriteView character={character} clip={cardClipId(lift, mood)} playKey={playKey} size={CARD_SPRITE_SIZE} testID={spriteId} />}
    </Pressable>
  );
}

// The sprite overhangs the title's line rather than growing the header.
const styles = StyleSheet.create({
  slot: { marginVertical: -CARD_SPRITE_SIZE / 4 },
});
