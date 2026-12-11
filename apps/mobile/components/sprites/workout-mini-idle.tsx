import { useMemo } from 'react';
import { View } from 'react-native';

import { KETTLEBELL_SWING_ANIMATION, isBoGaAnimation, type SpriteAnimation } from '@/src/sprites/animations';
import type { SpriteCharacter } from '@/src/sprites/character';
import { idleLoop, IDLE_FRAMES } from '@/src/sprites/idle';
import { drawPose } from '@/src/sprites/raster';
import { REST_STAND } from '@/src/sprites/rig';
import type { ReactionClip } from '@/src/sprites/reactions';

import { ExerciseRepSprite } from './exercise-rep-sprite';
import { KettlebellSwingSprite } from './kettlebell-swing-sprite';
import { PickUpBarSprite, WorkoutReactionSprite, type SquatBar } from './reaction-sprite';
import { SpriteArtwork, useSpriteFrame } from './sprite-view';

const waiting = idleLoop({ pose: REST_STAND, fx: { tick: 0 } }, 'usual');

type IdleProps = { character: SpriteCharacter; size: number };

export function WorkoutMiniIdle({ animation, bar, character, clip, paused, size }: IdleProps & {
  animation: SpriteAnimation; bar?: SquatBar; clip: ReactionClip | null; paused?: boolean;
}) {
  if (clip) {
    const name = clip === 'resting' ? 'phone' : clip;
    return <WorkoutReactionSprite animation={animation} bar={bar} character={character} clip={clip} paused={paused} size={size} testID={`workout-mini-idle-${name}`} />;
  }
  if (bar && bar.position > 0) {
    return <PickUpBarSprite bar={bar} character={character} paused={paused} size={size} />;
  }
  if (isBoGaAnimation(animation)) return <StandingIdle character={character} size={size} />;
  return animation === KETTLEBELL_SWING_ANIMATION
    ? <KettlebellSwingSprite character={character} size={size} standing testID="workout-mini-idle" />
    : <ExerciseRepSprite animation={animation} character={character} size={size} still testID="workout-mini-idle" />;
}

/** BoGa standing and breathing, with no lift in hand. */
export function StandingIdle({ character, size, testID = 'workout-mini-idle' }: IdleProps & { testID?: string }) {
  const { hairStyle, accessory } = character;
  const frames = useMemo(
    () => waiting.map(({ pose, fx }) => drawPose(pose, fx, { hairStyle, accessory, floor: false })),
    [hairStyle, accessory],
  );
  const index = useSpriteFrame(IDLE_FRAMES, 0, 0, 'waiting');
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none">
      <SpriteArtwork frame={frames[index]} character={character} size={size} testID={testID} />
    </View>
  );
}
