import { useEffect, useMemo, useState } from 'react';
import { PixelRatio, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import Svg, { Rect } from 'react-native-svg';

import type { SpriteCharacter } from '@/src/sprites/character';
import { clipById, clipFrames, SPRITE_FPS, type ClipId } from '@/src/sprites/clips';
import { buildRamps } from '@/src/sprites/palette';
import { SPRITE_GRID, type SpriteFrame } from '@/src/sprites/raster';

import { useSpriteActive } from './use-sprite-active';

type SpriteViewProps = {
  clip: ClipId;
  character: SpriteCharacter;
  // On-screen size in points. A multiple of 32 gives every sprite pixel the
  // same width; any other size (48) is snapped to device pixels, so widths
  // differ by one device pixel but no edge blurs.
  size: number;
  // A change restarts the clip, so a card's rep replays on every logged set.
  playKey?: string | number;
  floor?: boolean;
  // Loops the clip's own frames, without its tail (a picker's preview).
  loop?: boolean;
  // Play just the clip, then hand control to the caller.
  onEnd?: () => void;
  // One-shot playback may repeat the action or play just its ending reaction.
  repeat?: number;
  tailOnly?: boolean;
  paused?: boolean;
  testID?: string;
};

/**
 * The step through a clip's frames at 12 fps. After the last frame it goes
 * back to `loopFrom`, or with `null` stops there (a one-shot). Reduced motion
 * shows the clip's still frame only; while paused the frame holds.
 */
export function useSpriteFrame(
  frameCount: number, loopFrom: number | null, still: number, restartKey: string, paused = false,
): number {
  const reduced = useReducedMotion();
  const [step, setStep] = useState({ key: restartKey, index: 0 });
  const current = step.key === restartKey ? step.index : 0;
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
      setStep({ key: restartKey, index });
    }, 1000 / SPRITE_FPS);
    return () => clearInterval(timer);
    // `current` only seeds a resumed clock; a step must not restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frameCount, loopFrom, reduced, restartKey, paused]);
  if (reduced) return Math.min(still, frameCount - 1);
  return Math.min(current, frameCount - 1);
}

/** Where a sprite pixel's edge lands, in points on a device pixel. */
const snapper = (size: number) => {
  const ratio = PixelRatio.get();
  return (value: number) => Math.round((value * size * ratio) / SPRITE_GRID) / ratio;
};

function FramePixels({ frame, ramps, size }: { frame: SpriteFrame; ramps: ReturnType<typeof buildRamps>; size: number }) {
  const at = snapper(size);
  const box = (x: number, y: number, w: number) => ({ x: at(x), y: at(y), width: at(x + w) - at(x), height: at(y + 1) - at(y) });
  return (
    <>
      {frame.pixels.map((run) => (
        <Rect fill={ramps[run.m][run.l]} key={`p${run.x}-${run.y}`} {...box(run.x, run.y, run.w)} />
      ))}
      {frame.overlay.map((pixel, index) => (
        <Rect fill={pixel.colour} key={`o${index}`} opacity={pixel.alpha} {...box(pixel.x, pixel.y, 1)} />
      ))}
    </>
  );
}

/** Where a clip goes after its last frame: its start, its tail's start, or nowhere. */
const loopStart = (clip: ClipId, forceLoop: boolean | undefined): number | null => {
  const definition = clipById(clip);
  if (forceLoop || definition.loop) return 0;
  return definition.tail.length > 0 ? definition.keyframes.length : null;
};

/** One frame of the character as square pixels, edges snapped to device pixels. */
export function SpriteArtwork({ frame, character, size, testID }: {
  frame: SpriteFrame; character: SpriteCharacter; size: number; testID?: string;
}) {
  const ramps = useMemo(() => buildRamps(character), [character]);
  return (
    <Svg height={size} testID={testID} width={size}>
      <FramePixels frame={frame} ramps={ramps} size={size} />
    </Svg>
  );
}

/**
 * One sprite: the character playing a clip as square pixels, its tail looping
 * after it; the clock stops while its screen is away. Decorative — hidden from
 * assistive technology; the screen's words carry the meaning.
 */
export function SpriteView({
  clip, character, size, playKey = '', floor = false, loop, onEnd, repeat = 1, tailOnly = false, paused = false, testID,
}: SpriteViewProps) {
  const definition = clipById(clip);
  const all = useMemo(
    () => clipFrames(clip, { hairStyle: character.hairStyle, accessory: character.accessory, floor }),
    [clip, character.hairStyle, character.accessory, floor],
  );
  const start = tailOnly ? definition.keyframes.length : 0;
  const length = tailOnly ? definition.tail.length : all.length;
  const clipLength = !tailOnly && (loop || onEnd) ? definition.keyframes.length : length;
  const frameCount = clipLength * repeat;
  const active = useSpriteActive() && !paused;
  const last = frameCount - 1;
  const index = useSpriteFrame(frameCount, onEnd ? null : loopStart(clip, loop), onEnd ? last : definition.still, `${clip}:${playKey}`, !active);
  useEffect(() => {
    if (active && index === last) onEnd?.();
  }, [active, index, last, onEnd]);
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none">
      <SpriteArtwork character={character} frame={all[start + index % clipLength]} size={size} testID={testID} />
    </View>
  );
}
