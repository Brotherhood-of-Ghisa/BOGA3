import { useLocalSearchParams } from 'expo-router';

import { SpriteReactionSettingsScreen, SpritesSettingsScreen } from '@/components/sprites/sprites-settings';
import { SPRITE_REACTION_PICKERS } from '@/src/sprites/reactions';

// A Settings sub page: Sprites ([[sprites.settings]]).
export default function SettingsSubPageRoute() {
  const { reaction } = useLocalSearchParams<{ reaction?: string }>();
  const picker = SPRITE_REACTION_PICKERS.find(({ key }) => key === reaction);
  return picker ? <SpriteReactionSettingsScreen picker={picker} /> : <SpritesSettingsScreen />;
}
