import { useAccountLocalPreferenceState } from '@/src/preferences/hooks';
import type { SpriteAssignments } from '@/src/sprites/assignments';
import type { SpriteCharacter } from '@/src/sprites/character';

export type SpriteSettings = {
  inSession: boolean;
  inTimer: boolean;
  character: SpriteCharacter;
  assignments: SpriteAssignments;
};

/** Where sprites show now: each place needs the master switch and its own ([[sprites.settings]]). */
export function useSpriteSettings(): SpriteSettings {
  const { values, pending } = useAccountLocalPreferenceState();
  const current = { ...values, ...pending };
  return {
    inSession: current.spritesEnabled && current.spritesInSession,
    inTimer: current.spritesEnabled && current.spritesInTimer,
    character: current.spriteCharacter,
    assignments: current.spriteAssignments,
  };
}
