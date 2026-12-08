import { useMemo } from 'react';
import { View } from 'react-native';

import type { SpriteCharacter } from '@/src/sprites/character';
import { idleLoop, IDLE_FRAMES } from '@/src/sprites/idle';
import { drawPose } from '@/src/sprites/raster';
import { REST_STAND } from '@/src/sprites/rig';

import { ReactionSprite } from './reaction-sprite';
import { SpriteArtwork, useSpriteFrame } from './sprite-view';
import { useSpriteSettings } from './use-sprite-settings';

const waiting = idleLoop({ pose: REST_STAND, fx: { tick: 0 } }, 'usual');

type IdleProps = { character: SpriteCharacter; size: number };

export function WorkoutMiniIdle({ character, paused, size }: IdleProps & { paused?: boolean }) {
  const { reactions } = useSpriteSettings();
  return reactions.idle
    ? <ReactionSprite character={character} clip={reactions.idle} paused={paused} size={size} testID="workout-mini-idle-phone" />
    : <StandingIdle character={character} size={size} />;
}

function StandingIdle({ character, size }: IdleProps) {
  const { hairStyle, accessory } = character;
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
