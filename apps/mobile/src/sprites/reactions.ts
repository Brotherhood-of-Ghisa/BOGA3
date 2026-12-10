import type { SpriteLibrary } from './animations.ts';

export const BOGA_SPRITE_IDLES = [{ value: 'phone-scroll', library: 'boga', label: 'Phone scroll' }] as const;

export const EXERCISE_SPRITE_IDLES = [
  { value: 'scrolling-phone', library: 'exercise-sprites', label: 'Phone scroll' },
  { value: 'mirror-check', library: 'exercise-sprites', label: 'Mirror check' },
] as const;

export type ExerciseSpriteIdle = (typeof EXERCISE_SPRITE_IDLES)[number]['value'];

export const SPRITE_REACTION_PICKERS = [
  {
    key: 'celebration',
    label: 'Celebration',
    options: [
      { value: 'squat/pr', library: 'boga', label: 'Sunglasses' },
      { value: 'bench/above', library: 'boga', label: 'Victory selfie' },
      { value: 'medal', library: 'exercise-sprites', label: 'Medal' },
    ],
  },
  {
    key: 'toughDay',
    label: 'Tough Day',
    options: [
      { value: 'squat/below', library: 'boga', label: 'Seeing ghosts' },
      { value: 'deadlift/way-below', library: 'boga', label: 'Wipeout' },
    ],
  },
  {
    key: 'idle',
    label: 'Idle',
    options: BOGA_SPRITE_IDLES,
  },
] as const satisfies readonly {
  key: string; label: string; options: readonly { value: string; label: string; library: SpriteLibrary }[];
}[];

type ReactionPicker = (typeof SPRITE_REACTION_PICKERS)[number];

export type SpriteReactions = {
  [Picker in ReactionPicker as Picker['key']]: Picker['options'][number]['value']
    | (Picker['key'] extends 'toughDay' ? 'defeat' : never)
    | null;
} & { exerciseIdle?: ExerciseSpriteIdle | null };

export const DEFAULT_SPRITE_REACTIONS: SpriteReactions = { celebration: null, toughDay: null, idle: null };

export function isSpriteReactions(value: unknown): value is SpriteReactions {
  if (typeof value !== 'object' || value === null) return false;
  const choices = value as Record<string, unknown>;
  const { exerciseIdle } = choices;
  const validExerciseIdle = exerciseIdle == null || EXERCISE_SPRITE_IDLES.some(({ value }) => value === exerciseIdle);
  return validExerciseIdle && SPRITE_REACTION_PICKERS.every(({ key, options }) =>
    choices[key] === null || (key === 'toughDay' && choices[key] === 'defeat') ||
    options.some((option) => option.value === choices[key]));
}
