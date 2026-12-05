import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';

import type { SessionViewExerciseCard } from '@/src/session-recorder/session-view-model';
import type { SpriteAnimation } from '@/src/sprites/assignments';
import type { SpriteCharacter } from '@/src/sprites/character';
import { cardClipId } from '@/src/sprites/clips';
import { cardMood } from '@/src/sprites/mood';
import { loadRecentBestE1rms } from '@/src/sprites/recent-form';

import { SpriteView } from './sprite-view';
import { useSpriteSettings } from './use-sprite-settings';

export const CARD_SPRITE_SIZE = 32;

/**
 * The recent form of every card that plays an animation, or null while it
 * loads. Reads nothing when sprites are off in the session.
 */
export function useCardSpriteForm(cards: readonly SessionViewExerciseCard[]) {
  const settings = useSpriteSettings();
  const ids = useMemo(() => (settings.inSession
    ? [...new Set(cards.map((card) => card.exerciseDefinitionId).filter((id) => settings.assignments[id] !== undefined))].sort()
    : []), [cards, settings.inSession, settings.assignments]);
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
  return { settings, form: form?.key === key ? form.bests : null };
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
  const clip = cardClipId(lift, mood);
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
        playKey={`${mood === 'rep' ? card.doneCount : ''}:${replays}`}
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
