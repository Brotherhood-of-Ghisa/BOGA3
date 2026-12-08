import { useMemo } from 'react';
import { View } from 'react-native';

import { BACK_SQUAT_ANIMATION, isSeatedAnimation, type SpriteAnimation } from '@/src/sprites/animations';
import type { SpriteCharacter } from '@/src/sprites/character';
import { idleLoop, IDLE_FRAMES } from '@/src/sprites/idle';
import { drawPose } from '@/src/sprites/raster';
import { REST_STAND } from '@/src/sprites/rig';

import { BackSquatSprite } from './back-squat-sprite';
import { SeatedSprite } from './seated-sprite';
import { SpriteArtwork, SpriteView, useSpriteFrame } from './sprite-view';
import { useSpriteSettings } from './use-sprite-settings';

const waiting = idleLoop({ pose: REST_STAND, fx: { tick: 0 } }, 'usual');

type IdleProps = { character: SpriteCharacter; size: number };

export function WorkoutMiniIdle({ animation, character, paused, size }: IdleProps & { animation: SpriteAnimation; paused?: boolean }) {
  const { reactions } = useSpriteSettings();
  if (isSeatedAnimation(animation)) {
    return <SeatedSprite animation={animation} character={character} clip="idle" paused={paused} size={size} testID="workout-mini-idle" />;
  }
  if (animation === BACK_SQUAT_ANIMATION) {
    return <BackSquatSprite character={character} size={size} standing testID="workout-mini-idle" />;
  }
  return reactions.idle
    ? <SpriteView character={character} clip="resting" paused={paused} size={size} testID="workout-mini-idle-phone" />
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
