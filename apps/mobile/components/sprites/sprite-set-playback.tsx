import { useCallback, useState, useSyncExternalStore } from 'react';

import type { SpriteAnimation } from '@/src/sprites/animations';
import { atAngle } from '@/src/sprites/character';
import {
  lastActivityLoggedMs, recordActivity, recordCueEnd, recordSpritesShown, steppedOffAtMs, subscribeToSpriteActivity,
} from '@/src/sprites/last-activity';
import { longIdleAt } from '@/src/sprites/mood';
import type { CompletionOutcome } from '@/src/sprites/reactions';
import type { WalkRange } from '@/src/sprites/walk-plan';

import { BoGaRoutinePlayer, type BoGaRest, type SpriteWrap } from './boga-routine-player';
import { useSpriteActive } from './use-sprite-active';
import { useSpriteSettings } from './use-sprite-settings';

/**
 * The pieces a standing sprite shares: the exercise page's logger sprite and
 * the overview's Bottom sprite ([[sprites.placement]]) both perform a set's
 * reps then its reaction ([[sprites.workout-reactions]]), and wait between sets through the long
 * idle (`useLongIdle`, which the cards and floating logger share too).
 */

export const STANDING_SPRITE_SIZE = 64;
const WAKE_REFRESH_MS = 5000;

// One set to perform: `reps` reps, then the reaction it earns (`outcome`), or
// none; a demo plays one rep, or the kettlebell's swings, and no reaction.
export type SpriteCue = { id: number; reps: number; outcome: CompletionOutcome | null; demo?: true };

/**
 * A session's long-idle stage on an exercise surface ([[sprites.sleep]]), from
 * its clock (`src/sprites/last-activity.ts`) and the Idle and Sleep settings.
 * One timeout, re-armed whenever the clock moves, re-renders at the next
 * stage: no per-second tick, and nothing runs while the screen is away. The
 * stage comes from timestamps, so a return shows the right one at once.
 *
 * - `wake()`: a tap or touch, or a cue the surface starts. Touches within
 *   `WAKE_REFRESH_MS` of the last set or wake change nothing, so touching the
 *   page never re-renders it needlessly.
 * - `cueEnded(onEquipment)`: the surface's set finished playing; after
 *   unreacted reps it waits on its equipment for the On equipment setting,
 *   else it is off already.
 *
 * Every surface of a session shares the clock: a set, a wake or a cue's end on
 * one moves all of them. Before any, the clock starts when they first show.
 */
export function useLongIdle(sessionId: string | null, enabled: boolean) {
  const { routine } = useSpriteSettings();
  const { idleMin, sleepMin, onEquipmentSec } = routine;
  useState(() => recordSpritesShown(sessionId));
  const active = useSpriteActive();
  const at = useCallback(
    (nowMs: number) => longIdleAt(steppedOffAtMs(sessionId, onEquipmentSec), nowMs, { idleMin, sleepMin }),
    [idleMin, onEquipmentSec, sessionId, sleepMin],
  );
  const subscribe = useCallback((onChange: () => void) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      clearTimeout(timer);
      const next = active && enabled ? at(Date.now()).nextAtMs : null;
      if (next !== null) timer = setTimeout(() => { onChange(); arm(); }, Math.max(0, next - Date.now()));
    };
    const stop = subscribeToSpriteActivity(() => { onChange(); arm(); });
    arm();
    return () => { stop(); clearTimeout(timer); };
  }, [active, at, enabled]);
  const read = (): BoGaRest => (enabled ? at(Date.now()).stage : 'waiting');
  const stage = useSyncExternalStore(subscribe, read, read);
  // A wake moves the session's clock even where this surface shows no
  // sprite: the logger page's touches wake the floating character.
  const wake = () => {
    const now = Date.now();
    const last = lastActivityLoggedMs(sessionId);
    if (last !== null && now - last < WAKE_REFRESH_MS) return;
    recordActivity(sessionId, now);
  };
  const cueEnded = (onEquipment = false) => recordCueEnd(sessionId, onEquipment);
  return { stage, wake, cueEnded, onEquipmentSec };
}

/**
 * A BoGa lift's set, wait and sleep, bridged by the routine player; with no
 * lift (`null`) the character waits standing, or sleeps. Given `walk`, it
 * walks its button between idles; `wrap` holds it where it stands.
 */
export function BoGaStage({ cue, end, lift, rest, seed, testID, walk, wrap, angle }: {
  angle?: number;
  cue: SpriteCue | undefined; end: (id: number, onEquipment?: boolean) => void;
  lift: SpriteAnimation | null; rest: BoGaRest; seed: string; testID: string;
  walk?: WalkRange | null; wrap?: SpriteWrap;
}) {
  const { character, reactions, routine } = useSpriteSettings();
  const routineCue = cue && lift ? { id: cue.id, reps: cue.reps, reaction: cue.outcome && !cue.demo ? reactions[cue.outcome] : null } : undefined;
  return (
    <BoGaRoutinePlayer
      character={atAngle(character, angle)} idle={reactions.idle} cue={routineCue} lift={lift} onCueEnd={end} onEquipmentSec={routine.onEquipmentSec}
      rest={rest} seed={seed} size={STANDING_SPRITE_SIZE} testID={testID} walk={walk} wrap={wrap}
    />
  );
}
