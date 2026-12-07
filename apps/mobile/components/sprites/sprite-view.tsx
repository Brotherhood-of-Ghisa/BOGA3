import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import Svg, { Rect } from 'react-native-svg';

import type { SpriteCharacter } from '@/src/sprites/character';
import { clipById, clipFrames, SPRITE_FPS, type ClipId } from '@/src/sprites/clips';
import { buildRamps } from '@/src/sprites/palette';
import { SPRITE_GRID, type SpriteFrame } from '@/src/sprites/raster';

type SpriteViewProps = {
  clip: ClipId;
  character: SpriteCharacter;
  // On-screen size in points; a multiple of 32 keeps every pixel square.
  size: number;
  // A change restarts the clip, so a card's rep replays on every logged set.
  playKey?: string | number;
  floor?: boolean;
  // Loops a one-shot clip (a picker's preview).
  loop?: boolean;
  testID?: string;
};

/**
 * The step through a clip's frames at 12 fps: a loop wraps, a one-shot stops
 * on its last frame, and reduced motion shows the clip's still frame only.
 */
export function useSpriteFrame(frameCount: number, loop: boolean, still: number, restartKey: string): number {
  const reduced = useReducedMotion();
  const [step, setStep] = useState({ key: restartKey, index: 0 });
  useEffect(() => {
    if (reduced) return undefined;
    let index = 0;
    // A one-shot stops its clock on the last frame, so a frozen sprite never re-renders.
    const timer = setInterval(() => {
      if (index + 1 < frameCount) index += 1;
      else if (loop) index = 0;
      else {
        clearInterval(timer);
        return;
      }
      setStep({ key: restartKey, index });
    }, 1000 / SPRITE_FPS);
    return () => clearInterval(timer);
  }, [frameCount, loop, reduced, restartKey]);
  if (reduced) return Math.min(still, frameCount - 1);
  return Math.min(step.key === restartKey ? step.index : 0, frameCount - 1);
}

function FramePixels({ frame, ramps }: { frame: SpriteFrame; ramps: ReturnType<typeof buildRamps> }) {
  return (
    <>
      {frame.pixels.map((run) => (
        <Rect fill={ramps[run.m][run.l]} height={1} key={`p${run.x}-${run.y}`} width={run.w} x={run.x} y={run.y} />
      ))}
      {frame.overlay.map((pixel, index) => (
        <Rect fill={pixel.colour} height={1} key={`o${index}`} opacity={pixel.alpha} width={1} x={pixel.x} y={pixel.y} />
      ))}
    </>
  );
}

export function SpriteArtwork({ frame, character, size, testID }: {
  frame: SpriteFrame; character: SpriteCharacter; size: number; testID?: string;
}) {
  const ramps = useMemo(() => buildRamps(character), [character]);
  return (
    <Svg height={size} testID={testID} viewBox={`0 0 ${SPRITE_GRID} ${SPRITE_GRID}`} width={size}>
      <FramePixels frame={frame} ramps={ramps} />
    </Svg>
  );
}

/**
 * One sprite: the character playing a clip as square pixels. Decorative —
 * hidden from assistive technology; the screen's words carry the meaning.
 */
export function SpriteView({ clip, character, size, playKey = '', floor = false, loop, testID }: SpriteViewProps) {
  const definition = clipById(clip);
  const frames = useMemo(
    () => clipFrames(clip, { hairStyle: character.hairStyle, accessory: character.accessory, floor }),
    [clip, character.hairStyle, character.accessory, floor],
  );
  const index = useSpriteFrame(frames.length, loop ?? definition.loop, definition.still, `${clip}:${playKey}`);
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none">
      <SpriteArtwork character={character} frame={frames[index]} size={size} testID={testID} />
    </View>
  );
}
