import { useEffect, useState, useSyncExternalStore } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';

import { getRestTimerEntry, subscribeRestTimer, type RestTimerView } from '@/src/session-recorder/rest-timer';
import { timerClip, type TimerSpriteInput } from '@/src/sprites/mood';

import { SpriteView } from './sprite-view';
import { useSpriteSettings } from './use-sprite-settings';

type ActiveTimerView = Exclude<RestTimerView, { status: 'idle' }>;

/**
 * Seconds since the rest timer ran out, ticking each second while it stays
 * complete: the store stops its own tick at completion.
 */
export function useRestOverSec(view: ActiveTimerView): number {
  const entry = useSyncExternalStore(subscribeRestTimer, getRestTimerEntry, getRestTimerEntry);
  const completed = view.mode === 'rest' && view.status === 'completed';
  const endsAtMs = entry?.mode === 'rest' ? entry.endsAtMs : null;
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!completed) return undefined;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [completed]);
  if (!completed || endsAtMs === null) return 0;
  return Math.max(0, Math.floor((nowMs - endsAtMs) / 1000));
}

export const timerSpriteInput = (view: ActiveTimerView, overSec: number): TimerSpriteInput =>
  view.mode === 'rest'
    ? { mode: 'rest', status: view.status, remainingSec: view.remainingSec, overSec, durationSec: view.durationSec }
    : { mode: 'repeating', status: view.status, round: view.round };

/** The workout timer's sprite (`timerClip`); nothing while sprites are off in the timer. */
export function TimerSprite({ view, size, testID, style }: {
  view: RestTimerView; size: number; testID: string;
  // On the sprite's own wrapper, so a hidden sprite leaves no gap in its row.
  style?: StyleProp<ViewStyle>;
}) {
  const settings = useSpriteSettings();
  if (!settings.inTimer || view.status === 'idle') return null;
  return (
    <View style={style}>
      <ActiveTimerSprite character={settings.character} size={size} testID={testID} view={view} />
    </View>
  );
}

/** The timer's clip for a running timer; a 64 pt sprite or larger stands on a floor unless told not to. */
export function ActiveTimerSprite({ view, size, testID, character, floor = size >= 64 }: {
  view: ActiveTimerView; size: number; testID: string; character: ReturnType<typeof useSpriteSettings>['character'];
  floor?: boolean;
}) {
  const overSec = useRestOverSec(view);
  const choice = timerClip(timerSpriteInput(view, overSec));
  return <SpriteView character={character} clip={choice.clip} floor={floor} playKey={choice.key} size={size} testID={testID} />;
}
