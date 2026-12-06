import { StyleSheet, View } from 'react-native';

import { uiSpace } from '@/components/ui/tokens';
import type { RestTimerView } from '@/src/session-recorder/rest-timer';
import type { SpriteAnimation } from '@/src/sprites/animations';

import { MoodSprite, useDefinitionLifts, useRecentForm, type MoodSpriteFacts } from './card-sprite';
import { ActiveTimerSprite } from './timer-sprite';
import { useSpriteSettings } from './use-sprite-settings';

export const PAGE_SPRITE_SIZE = 64;
const NO_IDS: readonly string[] = [];

/**
 * The exercise page's lift, or null when the page draws no sprite: sprites
 * off in the session, a finished session, or an exercise given no animation
 * ([[sprites.settings]], [[sprites.placement]]).
 */
export function usePageSpriteLift(exerciseDefinitionId: string | null, activeSession: boolean): SpriteAnimation | null {
  const settings = useSpriteSettings();
  const lifts = useDefinitionLifts();
  if (!settings.inSession || !activeSession || exerciseDefinitionId === null) return null;
  return lifts.get(exerciseDefinitionId) ?? null;
}

/**
 * The exercise page's sprite, standing on Complete exercise: the session
 * card's mood for this exercise, or the timer's clip while the timer runs (the
 * timer bar then draws none, so the page shows one character). Nothing
 * without a lift (`usePageSpriteLift`); `facts` is read only when it draws.
 */
export function ExercisePageSprite({ lift, exerciseDefinitionId, facts, timer }: {
  lift: SpriteAnimation | null;
  exerciseDefinitionId: string;
  facts: () => MoodSpriteFacts;
  timer: RestTimerView;
}) {
  const settings = useSpriteSettings();
  const timerPlays = settings.inTimer && timer.status !== 'idle';
  const form = useRecentForm(lift === null || timerPlays ? NO_IDS : [exerciseDefinitionId]);
  if (lift === null) return null;
  return timer.status !== 'idle' && timerPlays ? (
    <View style={styles.slot}>
      <ActiveTimerSprite character={settings.character} floor={false} size={PAGE_SPRITE_SIZE} testID="exercise-page-sprite" view={timer} />
    </View>
  ) : (
    <MoodSprite
      character={settings.character}
      facts={facts()}
      lift={lift}
      recentBestsKg={form?.get(exerciseDefinitionId) ?? null}
      size={PAGE_SPRITE_SIZE}
      style={styles.slot}
      testID="exercise-page-sprite"
    />
  );
}

// The feet meet the button's top: the page's scroll puts `uiSpace.md` between
// its children, and the rig's floor is two sprite pixels above the frame's foot.
const styles = StyleSheet.create({
  slot: { alignSelf: 'flex-end', marginRight: uiSpace.md, marginBottom: -uiSpace.md - (PAGE_SPRITE_SIZE * 2) / 32 },
});
