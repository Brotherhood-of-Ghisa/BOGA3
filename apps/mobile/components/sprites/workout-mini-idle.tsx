import { useMemo } from 'react';
import { View } from 'react-native';

import { BACK_SQUAT_ANIMATION, KETTLEBELL_SWING_ANIMATION, isBoGaAnimation, type SpriteAnimation } from '@/src/sprites/animations';
import type { SpriteCharacter } from '@/src/sprites/character';
import { idleLoop, IDLE_FRAMES } from '@/src/sprites/idle';
import { drawPose } from '@/src/sprites/raster';
import { REST_STAND } from '@/src/sprites/rig';

import { ExerciseRepSprite } from './exercise-rep-sprite';
import { KettlebellSwingSprite } from './kettlebell-swing-sprite';
import { ReactionSprite, type SquatBar } from './reaction-sprite';
import { SpriteArtwork, SpriteView, useSpriteFrame } from './sprite-view';
import { useSpriteSettings } from './use-sprite-settings';

const waiting = idleLoop({ pose: REST_STAND, fx: { tick: 0 } }, 'usual');

type IdleProps = { character: SpriteCharacter; size: number };

export function WorkoutMiniIdle({ animation, bar, character, paused, size }: IdleProps & { animation: SpriteAnimation; bar?: SquatBar; paused?: boolean }) {
  const { reactions } = useSpriteSettings();
  if (!isBoGaAnimation(animation)) {
    const idle = reactions.exerciseIdle;
    if (idle) return <ReactionSprite afterSquat={animation === BACK_SQUAT_ANIMATION} bar={bar} character={character} clip={idle} paused={paused} size={size} testID={`workout-mini-idle-${idle}`} />;
    return animation === KETTLEBELL_SWING_ANIMATION
      ? <KettlebellSwingSprite character={character} size={size} standing testID="workout-mini-idle" />
      : <ExerciseRepSprite animation={animation} character={character} size={size} still testID="workout-mini-idle" />;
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
