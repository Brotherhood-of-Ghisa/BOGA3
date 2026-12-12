import { KETTLEBELL_SWING_ANIMATION, type ExerciseSpriteAnimation } from '@/src/sprites/animations';
import type { SpriteCharacter } from '@/src/sprites/character';
import type { ReactionClip } from '@/src/sprites/reactions';

import { ExerciseRepSprite } from './exercise-rep-sprite';
import { KettlebellSwingSprite } from './kettlebell-swing-sprite';
import { PickUpBarSprite, WorkoutReactionSprite, type SquatBar } from './reaction-sprite';

/**
 * An Exercise Sprites Geezer between sets: its idle clip, the squat bar going
 * back up, or the lift's still. A BoGa Geezer waits through the routine
 * player instead (`workout-mini-overlay.tsx`).
 */
export function WorkoutMiniIdle({ animation, bar, character, clip, paused, size }: {
  animation: ExerciseSpriteAnimation; bar?: SquatBar; character: SpriteCharacter; clip: ReactionClip | null; paused?: boolean; size: number;
}) {
  if (clip) {
    return <WorkoutReactionSprite animation={animation} bar={bar} character={character} clip={clip} paused={paused} size={size} testID={`workout-mini-idle-${clip}`} />;
  }
  if (bar && bar.position > 0) {
    return <PickUpBarSprite bar={bar} character={character} paused={paused} size={size} />;
  }
  return animation === KETTLEBELL_SWING_ANIMATION
    ? <KettlebellSwingSprite character={character} size={size} standing testID="workout-mini-idle" />
    : <ExerciseRepSprite animation={animation} character={character} size={size} still testID="workout-mini-idle" />;
}
