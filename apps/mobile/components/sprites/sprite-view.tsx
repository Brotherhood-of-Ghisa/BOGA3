import { useEffect, useMemo, useState } from 'react';
import { PixelRatio, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import Svg, { Rect } from 'react-native-svg';

import { activeRig, type SpriteCharacter } from '@/src/sprites/character';
import { clipById, clipFrames, SPRITE_FPS, type ClipId } from '@/src/sprites/clips';
import { buildRamps } from '@/src/sprites/palette';
import { SPRITE_GRID, type SpriteFrame } from '@/src/sprites/raster';
import { unifiedFrame } from '@/src/sprites/unified-art';
import { UNIFIED_FPS, UNIFIED_LIFTS, unifiedRep } from '@/src/sprites/unified-motion';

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

/** Where an edge of a pixel on a `grid`-wide frame lands, in points on a device pixel. */
const snapper = (size: number, grid: number) => {
  const ratio = PixelRatio.get();
  return (value: number) => Math.round((value * size * ratio) / grid) / ratio;
};

function FramePixels({ frame, ramps, size }: { frame: SpriteFrame; ramps: ReturnType<typeof buildRamps>; size: number }) {
  const at = snapper(size, frame.grid ?? SPRITE_GRID);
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
export function SpriteView(props: SpriteViewProps) {
  const rig = activeRig(props.character);
  const lift = rig && UNIFIED_LIFTS.find(value => props.clip === `${value}/rep`);
  if (!lift || !rig) return <OriginalSprite {...props} />;
  return <UnifiedRep {...props} lift={lift} rig={rig} />;
}

function UnifiedRep({ lift, rig, character, floor, size, testID, repeat = 1, playKey, paused, loop, onEnd }: SpriteViewProps & {
  lift: typeof UNIFIED_LIFTS[number]; rig: NonNullable<SpriteCharacter['unified']>;
}) {
  const frames = unifiedRep(lift);
  const length = frames.length * Math.max(1, repeat);
  const active = useSpriteActive() && !paused;
  const index = useSpriteFrame(length, loop ? 0 : null, length - 1, `${lift}:${playKey}`, {
    paused: !active, speed: UNIFIED_FPS / SPRITE_FPS, step: 0,
  });
  useEffect(() => {
    if (active && index === length - 1) onEnd?.();
  }, [active, index, length, onEnd]);
  const frame = unifiedFrame(lift, frames[index % frames.length], character, rig, floor);
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none">
      <UnifiedArtwork character={character} frame={frame} size={size} testID={testID} />
    </View>
  );
}

function OriginalSprite({
  clip, character, size, playKey = '', floor = false, loop, onEnd, repeat = 1, paused = false, testID,
}: SpriteViewProps) {
  const definition = clipById(clip);
  const all = useMemo(
    () => clipFrames(clip, { hairStyle: character.hairStyle, accessory: character.accessory, floor }),
    [clip, character.hairStyle, character.accessory, floor],
  );
  const clipLength = loop || onEnd ? definition.keyframes.length : all.length;
  const frameCount = clipLength * repeat;
  const active = useSpriteActive() && !paused;
  const last = frameCount - 1;
  const index = useSpriteFrame(frameCount, onEnd ? null : loopStart(clip, loop), onEnd ? last : definition.still, `${clip}:${playKey}`, !active);
  useEffect(() => {
    if (active && index === last) onEnd?.();
  }, [active, index, last, onEnd]);
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none">
      <SpriteArtwork character={character} frame={all[index % clipLength]} size={size} testID={testID} />
    </View>
  );
}
