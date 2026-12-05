import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';

import { useExerciseCatalog } from '@/src/exercise-catalog/cache';
import type { SessionViewExerciseCard } from '@/src/session-recorder/session-view-model';
import { isSpriteAnimation } from '@/src/sprites/animations';
import type { SpriteCharacter } from '@/src/sprites/character';
import { cardClip } from '@/src/sprites/mood';
import { loadRecentBestE1rms } from '@/src/sprites/recent-form';

import { SpriteView } from './sprite-view';
import { useSpriteSettings } from './use-sprite-settings';

export const CARD_SPRITE_SIZE = 32;

/** The definitions whose exercise plays an animation this app lists ([[sprites.settings]]). */
function useAnimatedDefinitionIds(): ReadonlySet<string> {
  const { exercises } = useExerciseCatalog();
  return useMemo(
    () => new Set(exercises.filter((exercise) => isSpriteAnimation(exercise.spriteAnimation)).map((exercise) => exercise.id)),
    [exercises],
  );
}

/**
 * Which cards play an animation and the recent form of each, or null while it
 * loads. Reads no form when sprites are off in the session.
 */
export function useCardSpriteForm(cards: readonly SessionViewExerciseCard[]) {
  const settings = useSpriteSettings();
  const animated = useAnimatedDefinitionIds();
  const ids = useMemo(() => (settings.inSession
    ? [...new Set(cards.map((card) => card.exerciseDefinitionId).filter((id) => animated.has(id)))].sort()
    : []), [cards, settings.inSession, animated]);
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
    animates: (card: SessionViewExerciseCard) => settings.inSession && animated.has(card.exerciseDefinitionId),
    form: form?.key === key ? form.bests : null,
  };
}

/** A card's sprite (`cardClip`): each change plays once and freezes; a tap replays. */
export function CardSprite({ card, character, recentBestsKg }: {
  card: SessionViewExerciseCard;
  character: SpriteCharacter;
  recentBestsKg: readonly number[] | null;
}) {
  const [replays, setReplays] = useState(0);
  const clip = cardClip({
    doneCount: card.doneCount,
    totalCount: card.totalCount,
    oneRepMaxRecord: card.oneRepMaxRecord,
    sessionBestE1rmKg: card.sessionBestE1rmKg,
    recentBestsKg,
  });
  return (
    <Pressable
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onPress={() => setReplays((count) => count + 1)}
      style={styles.slot}
      testID={`session-view-exercise-${card.id}-sprite-replay`}>
      <SpriteView
        character={character}
        clip={clip}
        playKey={`${clip === 'rep' ? card.doneCount : ''}:${replays}`}
        size={CARD_SPRITE_SIZE}
        testID={`session-view-exercise-${card.id}-sprite`}
      />
    </Pressable>
  );
}

// The sprite overhangs the title's line rather than growing the header.
const styles = StyleSheet.create({
  slot: { marginVertical: -CARD_SPRITE_SIZE / 4 },
});
