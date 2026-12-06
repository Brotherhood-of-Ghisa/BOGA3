import { useAccountLocalPreferenceState } from '@/src/preferences/hooks';
import type { SpriteCharacter } from '@/src/sprites/character';

export type SpriteSettings = {
  inSession: boolean;
  inTimer: boolean;
  inMini: boolean;
  accountRevision: number;
  character: SpriteCharacter;
};

/** Where sprites show now: each place needs the master switch and its own ([[sprites.settings]]). */
export function useSpriteSettings(): SpriteSettings {
  const { values, pending, accountRevision } = useAccountLocalPreferenceState();
  const current = { ...values, ...pending };
  return {
    inSession: current.spritesEnabled && current.spritesInSession,
    inTimer: current.spritesEnabled && current.spritesInTimer,
    inMini: current.spritesEnabled && current.spritesInMini,
    accountRevision,
    character: current.spriteCharacter,
  };
}
