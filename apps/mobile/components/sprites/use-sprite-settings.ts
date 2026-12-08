import { useAccountLocalPreferenceState } from '@/src/preferences/hooks';
import type { ExerciseSpriteMode, SessionSpriteMode, SpriteSessionSize, WorkoutMiniSize } from '@/src/preferences/model';
import type { SpriteCharacter } from '@/src/sprites/character';
import type { SpriteReactions } from '@/src/sprites/reactions';

export type SpriteSettings = {
  sessionMode: SessionSpriteMode;
  exerciseMode: ExerciseSpriteMode;
  inTimer: boolean;
  // The session cards' sprite, in points.
  sessionSize: SpriteSessionSize;
  miniSize: WorkoutMiniSize;
  accountRevision: number;
  character: SpriteCharacter;
  reactions: SpriteReactions;
};

/** Effective workout placements ([[sprites.settings]]). */
export function useSpriteSettings(): SpriteSettings {
  const { values, pending, accountRevision } = useAccountLocalPreferenceState();
  const current = { ...values, ...pending };
  return {
    sessionMode: current.spritesEnabled ? current.sessionSpriteMode : 'off',
    exerciseMode: current.spritesEnabled ? current.exerciseSpriteMode : 'off',
    inTimer: current.spritesEnabled && current.spritesInTimer,
    sessionSize: current.spriteSessionSize,
    miniSize: current.workoutMiniSize,
    accountRevision,
    character: current.spriteCharacter,
    reactions: current.spriteReactions,
  };
}
