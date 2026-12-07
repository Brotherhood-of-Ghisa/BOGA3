import { useContext, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { NavigationContext } from 'expo-router/react-navigation';

/**
 * Whether a sprite's clock should run: its screen is focused and the app is
 * not in the background. A looping sprite never stops on its own, so a screen
 * under another one, or an app put away, stops it here. Outside a navigator
 * (a preview, a test, or Workout Mini, which floats over every screen from
 * the root layout) only the app state counts.
 */
export function useSpriteActive(): boolean {
  const navigation = useContext(NavigationContext);
  const [focused, setFocused] = useState(() => navigation?.isFocused() ?? true);
  useEffect(() => {
    if (!navigation) return undefined;
    const offFocus = navigation.addListener('focus', () => setFocused(true));
    const offBlur = navigation.addListener('blur', () => setFocused(false));
    return () => {
      offFocus();
      offBlur();
    };
  }, [navigation]);
  const [foreground, setForeground] = useState(() => AppState.currentState !== 'background');
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => setForeground(state !== 'background'));
    return () => subscription.remove();
  }, []);
  return focused && foreground;
}
