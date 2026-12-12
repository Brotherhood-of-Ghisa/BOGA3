import { useAccountLocalPreferenceState } from '@/src/preferences/hooks';
import type { ExerciseSpriteMode, SessionSpriteMode, SpriteSessionSize, WorkoutMiniSize } from '@/src/preferences/model';
import type { SpriteCharacter } from '@/src/sprites/character';
import type { SpriteReactions } from '@/src/sprites/reactions';
import { sleepMinutes } from '@/src/sprites/routine-settings';
import type { UmarellStyle } from '@/src/sprites/umarell';

export type SpriteSettings = {
  sessionMode: SessionSpriteMode;
  exerciseMode: ExerciseSpriteMode;
  inTimer: boolean;
  // The session cards' sprite, in points.
  sessionSize: SpriteSessionSize;
  miniSize: WorkoutMiniSize;
  inUmarell: boolean;
  umarellSize: WorkoutMiniSize;
  umarellStyle: UmarellStyle;
  accountRevision: number;
  character: SpriteCharacter;
  reactions: SpriteReactions;
  // The BoGa routine's sliders: Reps (0: as logged), On equipment in seconds,
  // Idle in minutes and Sleep in minutes, null for Until woken.
  routine: { reps: number; onEquipmentSec: number; idleMin: number; sleepMin: number | null };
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
    inUmarell: current.spritesEnabled && current.spritesInUmarell,
    umarellSize: current.umarellSize,
    umarellStyle: current.umarellStyle,
    accountRevision,
    character: current.spriteCharacter,
    reactions: current.spriteReactions,
    routine: {
      reps: current.spriteReps,
      onEquipmentSec: current.spriteOnEquipmentSec,
      idleMin: current.spriteIdleMin,
      sleepMin: sleepMinutes(current.spriteSleepMin),
    },
  };
}
