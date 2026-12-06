import { useAccountLocalPreferenceState } from '@/src/preferences/hooks';
import type { SpriteSessionSize } from '@/src/preferences/model';
import type { SpriteCharacter } from '@/src/sprites/character';

export type SpriteSettings = {
  inSession: boolean;
  inTimer: boolean;
  // The session cards' sprite, in points.
  sessionSize: SpriteSessionSize;
  character: SpriteCharacter;
};

/** Where sprites show now: each place needs the master switch and its own ([[sprites.settings]]). */
export function useSpriteSettings(): SpriteSettings {
  const { values, pending } = useAccountLocalPreferenceState();
  const current = { ...values, ...pending };
  return {
    inSession: current.spritesEnabled && current.spritesInSession,
    inTimer: current.spritesEnabled && current.spritesInTimer,
    sessionSize: current.spriteSessionSize,
    character: current.spriteCharacter,
  };
}
