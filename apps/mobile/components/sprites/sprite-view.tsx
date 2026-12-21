import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { activeRig, type SpriteCharacter } from '@/src/sprites/character';
import { clipById, SPRITE_FPS, type ClipId } from '@/src/sprites/clips';
import { unifiedFrame } from '@/src/sprites/unified-art';
import { clipLift, UNIFIED_FPS, unifiedRep } from '@/src/sprites/unified-motion';

import { UnifiedArtwork } from './unified-artwork';
import { useSpriteActive } from './use-sprite-active';

type SpriteViewProps = {
  clip: ClipId;
  character: SpriteCharacter;
  // On-screen size in points. A multiple of 32, the grid of a scale 1 frame,
  // gives every sprite pixel the same width; any other size (48) is snapped to
  // device pixels, so widths differ by one device pixel but no edge blurs.
  size: number;
  // A change restarts the clip, so a card's rep replays on every logged set.
  playKey?: string | number;
  floor?: boolean;
  // Loops the clip's own frames, without its tail (a picker's preview).
  loop?: boolean;
  // Play just the clip, then hand control to the caller.
  onEnd?: () => void;
  // One-shot playback may repeat the action.
  repeat?: number;
  paused?: boolean;
  testID?: string;
};

/**
 * A clock a caller drives (the animation showcase): `paused` holds the frame,
 * each new `step` moves one frame on while paused, and `speed` scales the
 * 12 fps (0.5: half speed).
 */
export type SpriteClock = { paused: boolean; step: number; speed: number };

const RUNNING: SpriteClock = { paused: false, step: 0, speed: 1 };

/**
 * The step through a clip's frames at 12 fps. After the last frame it goes
 * back to `loopFrom`, or with `null` stops there (a one-shot). Reduced motion
 * shows the clip's still frame only; while paused the frame holds. `clock` is
 * `true` for paused, or a `SpriteClock`.
 */
export function useSpriteFrame(
  frameCount: number, loopFrom: number | null, still: number, restartKey: string, clock: boolean | SpriteClock = false,
): number {
  const reduced = useReducedMotion();
  const { paused, step: steps, speed } = typeof clock === 'boolean' ? { ...RUNNING, paused: clock } : clock;
  const [step, setStep] = useState({ key: restartKey, index: 0, taken: steps });
  const current = step.key === restartKey ? step.index : 0;
  // One frame on (or round to `loopFrom`) for each step taken while paused.
  if (step.taken !== steps) {
    const next = current + 1 < frameCount ? current + 1 : loopFrom ?? current;
    setStep({ key: restartKey, index: paused && !reduced ? next : current, taken: steps });
  }
  useEffect(() => {
    if (reduced || paused) return undefined;
    let index = current;
    // A one-shot stops its clock on the last frame, so a frozen sprite never re-renders.
    const timer = setInterval(() => {
      if (index + 1 < frameCount) index += 1;
      else if (loopFrom !== null) index = loopFrom;
      else {
        clearInterval(timer);
        return;
      }
      setStep(({ taken }) => ({ key: restartKey, index, taken }));
    }, 1000 / (SPRITE_FPS * speed));
    return () => clearInterval(timer);
    // `current` only seeds a resumed clock; a step must not restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frameCount, loopFrom, reduced, restartKey, paused, speed]);
  if (reduced) return Math.min(still, frameCount - 1);
  return Math.min(current, frameCount - 1);
}

/** All clips share the same painter, including timer stills and the picker. */
export function SpriteView({
  clip, character, size, playKey = '', floor = false, loop, onEnd, repeat = 1, paused = false, testID,
}: SpriteViewProps) {
  const lift = clipLift(clip);
  const definition = clipById(clip);
  const rep = lift && clip.endsWith('/rep') ? unifiedRep(lift) : null;
  const action = rep ?? definition.keyframes;
  const tail = loop || onEnd ? [] : definition.tail;
  const length = action.length * Math.max(1, repeat);
  const count = length + tail.length;
  const loopFrom = loop || definition.loop ? 0 : tail.length ? length : null;
  const active = useSpriteActive() && !paused;
  const still = onEnd ? count - 1 : rep ? rep.length - 1 : definition.still;
  const index = useSpriteFrame(count, onEnd ? null : loopFrom, still, `${clip}:${playKey}`, {
    paused: !active, speed: rep ? UNIFIED_FPS / SPRITE_FPS : 1, step: 0,
  });
  useEffect(() => {
    if (active && index === count - 1) onEnd?.();
  }, [active, index, count, onEnd]);
  const key = index < length ? action[index % action.length] : tail[index - length];
  const frame = unifiedFrame(lift, key, character, activeRig(character), floor);
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none">
      <UnifiedArtwork character={character} frame={frame} size={size} testID={testID} />
    </View>
  );
}
