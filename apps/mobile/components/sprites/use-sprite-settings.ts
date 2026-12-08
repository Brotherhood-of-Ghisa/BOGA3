import { useAccountLocalPreferenceState } from '@/src/preferences/hooks';
import type { SpriteSessionSize, WorkoutMiniSize } from '@/src/preferences/model';
import type { SpriteCharacter } from '@/src/sprites/character';
import type { SpriteReactions } from '@/src/sprites/reactions';
import type { UmarellStyle } from '@/src/sprites/umarell';

export type SpriteSettings = {
  inSession: boolean;
  inTimer: boolean;
  // The session cards' sprite, in points.
  sessionSize: SpriteSessionSize;
  inMini: boolean;
  miniSize: WorkoutMiniSize;
  inUmarell: boolean;
  umarellSize: WorkoutMiniSize;
  umarellStyle: UmarellStyle;
  accountRevision: number;
  character: SpriteCharacter;
  reactions: SpriteReactions;
};

/** Effective workout placements ([[sprites.settings]]). */
export function useSpriteSettings(): SpriteSettings {
  const { values, pending, accountRevision } = useAccountLocalPreferenceState();
  const current = { ...values, ...pending };
  const inMini = current.spritesEnabled && current.spritesInMini;
  return {
    inSession: current.spritesEnabled && !inMini && current.spritesInSession,
    inTimer: current.spritesEnabled && !inMini && current.spritesInTimer,
    sessionSize: current.spriteSessionSize,
    inMini,
    miniSize: current.workoutMiniSize,
    inUmarell: current.spritesEnabled && current.spritesInUmarell,
    umarellSize: current.umarellSize,
    umarellStyle: current.umarellStyle,
    accountRevision,
    character: current.spriteCharacter,
    reactions: current.spriteReactions,
  };
}
