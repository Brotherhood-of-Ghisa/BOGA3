import { useMemo } from 'react';
import { View } from 'react-native';

import type { SpriteCharacter } from '@/src/sprites/character';
import { idleLoop, IDLE_FRAMES } from '@/src/sprites/idle';
import { drawPose } from '@/src/sprites/raster';
import { REST_STAND } from '@/src/sprites/rig';

import { SpriteArtwork, useSpriteFrame } from './sprite-view';

const waiting = idleLoop({ pose: REST_STAND, fx: { tick: 0 } }, 'usual');

export function WorkoutMiniIdle({ character, size }: { character: SpriteCharacter; size: number }) {
  const { hairStyle, accessory } = character;
  // shortcut: reuse the standing idle loop until Mini can play the selected Idle animation.
  const frames = useMemo(
    () => waiting.map(({ pose, fx }) => drawPose(pose, fx, { hairStyle, accessory, floor: false })),
    [hairStyle, accessory],
  );
  const index = useSpriteFrame(IDLE_FRAMES, 0, 0, 'waiting');
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none">
      <SpriteArtwork frame={frames[index]} character={character} size={size} testID="workout-mini-idle" />
    </View>
  );
}
