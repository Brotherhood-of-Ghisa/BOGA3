import type { ReactNode } from 'react';

/** The parts of `react-native` the sprite components use, on the web. */
export const View = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
export const PixelRatio = { get: () => 1 };
// A browser slows a hidden tab's timers itself.
export const AppState = { currentState: 'active', addEventListener: () => ({ remove: () => {} }) };
