import { useLocalSearchParams } from 'expo-router';

import { AnimationShowcaseScreen, ShowcaseLiftPickerScreen } from '@/components/sprites/animation-showcase';

// Settings → Sprites → Animation showcase, and its lift picker ([[sprites.showcase]]).
export default function SettingsSubPageRoute() {
  const { pick } = useLocalSearchParams<{ pick?: string }>();
  return pick === 'lift' ? <ShowcaseLiftPickerScreen /> : <AnimationShowcaseScreen />;
}
