import type { Effects, Keyframe } from './rig';

/**
 * The mood artwork each BoGa lift draws (the showcase plays it); every lift tells each one
 * its own way, so a lift is a full set of these timelines.
 */

export const CARD_MOODS = ['waiting', 'first', 'rep', 'pr', 'above', 'usual', 'below', 'way-below'] as const;
export type CardMood = (typeof CARD_MOODS)[number];

export type LiftClips = Readonly<Record<CardMood, () => Keyframe[]>>;

export const shake = (index: number) => (index % 2 ? 1 : -1);

/** Straining under the bar: red face, gritted teeth, a shake and sweat. */
export const grinding = (index: number): Effects => ({ red: true, mouth: 'grit', shake: shake(index), sweat: true });

/** Flattened: x eyes, then the ghost leaves from `at` and a fly circles. */
export const flattenedFx = (at: { x: number; y: number }) => (index: number): Effects => ({
  eyes: 'x',
  ...(index > 4 ? { ghost: { ...at, dy: -Math.min(16, (index - 4) * 0.6), alpha: Math.max(0.2, 0.75 - (index - 4) * 0.015) } } : {}),
  ...(index > 10 ? { fly: index } : {}),
});
