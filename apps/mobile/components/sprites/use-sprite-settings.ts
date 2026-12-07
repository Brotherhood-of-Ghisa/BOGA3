import { useAccountLocalPreferenceState } from '@/src/preferences/hooks';
import type { WorkoutMiniSize } from '@/src/preferences/model';
import type { SpriteCharacter } from '@/src/sprites/character';

export type SpriteSettings = {
  inSession: boolean;
  inTimer: boolean;
  inMini: boolean;
  miniSize: WorkoutMiniSize;
  accountRevision: number;
  character: SpriteCharacter;
};

/** Effective workout placements ([[sprites.settings]]). */
export function useSpriteSettings(): SpriteSettings {
  const { values, pending, accountRevision } = useAccountLocalPreferenceState();
  const current = { ...values, ...pending };
  const inMini = current.spritesEnabled && current.spritesInMini;
  return {
    inSession: current.spritesEnabled && !inMini && current.spritesInSession,
    inTimer: current.spritesEnabled && !inMini && current.spritesInTimer,
    inMini,
    miniSize: current.workoutMiniSize,
    accountRevision,
    character: current.spriteCharacter,
  };
}
