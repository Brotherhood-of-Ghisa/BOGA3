import { useContext, useMemo, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { NavigationContext } from 'expo-router/react-navigation';

const readForeground = () => AppState.currentState !== 'background';
const subscribeForeground = (listener: () => void) => {
  const subscription = AppState.addEventListener('change', listener);
  return () => subscription.remove();
};

/**
 * Whether a sprite's clock should run: its screen is focused and the app is
 * not in the background. A looping sprite never stops on its own, so a screen
 * under another one, or an app put away, stops it here. Outside a navigator
 * (a preview, a test, or the floating sprite, which sits above every screen from
 * the root layout) only the app state counts.
 */
export function useSpriteActive(): boolean {
  const navigation = useContext(NavigationContext);
  const focusStore = useMemo(() => {
    let focused = !navigation;
    return {
      read: () => focused,
      subscribe: (listener: () => void) => {
        const update = (next: boolean) => {
          focused = next;
          listener();
        };
        const offFocus = navigation?.addListener('focus', () => update(true));
        const offBlur = navigation?.addListener('blur', () => update(false));
        // Expo Router's focus read can be stale during render.
        update(navigation?.isFocused() ?? true);
        return () => {
          offFocus?.();
          offBlur?.();
        };
      },
    };
  }, [navigation]);
  const focused = useSyncExternalStore(focusStore.subscribe, focusStore.read, focusStore.read);
  const foreground = useSyncExternalStore(subscribeForeground, readForeground, readForeground);
  return focused && foreground;
}
