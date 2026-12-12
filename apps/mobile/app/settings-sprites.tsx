import { useLocalSearchParams } from 'expo-router';

import { useSpriteLibrary } from '@/components/sprites/sprite-preview';
import { SpriteReactionSettingsScreen, SpritesSettingsScreen } from '@/components/sprites/sprites-settings';
import { reactionPickers } from '@/src/sprites/reactions';

// A Settings sub page: Sprites ([[sprites.settings]]).
export default function SettingsSubPageRoute() {
  const { reaction } = useLocalSearchParams<{ reaction?: string }>();
  const picker = reactionPickers(useSpriteLibrary()).find(({ key }) => key === reaction);
  return picker ? <SpriteReactionSettingsScreen picker={picker} /> : <SpritesSettingsScreen />;
}
