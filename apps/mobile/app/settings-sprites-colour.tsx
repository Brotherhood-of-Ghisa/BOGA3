import { useLocalSearchParams } from 'expo-router';

import { CharacterColourScreen } from '@/components/sprites/character-settings';

// Settings → Sprites → Customise → a part's colours (`?part=hair`).
export default function SettingsSubPageRoute() {
  const { part } = useLocalSearchParams<{ part?: string }>();
  return <CharacterColourScreen part={part} />;
}
