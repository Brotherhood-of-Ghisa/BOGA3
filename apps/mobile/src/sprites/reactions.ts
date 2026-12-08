export const SPRITE_REACTION_PICKERS = [
  {
    key: 'celebration',
    label: 'Celebration',
    options: [
      { value: 'squat/pr', label: 'Sunglasses' },
      { value: 'bench/above', label: 'Victory selfie' },
      { value: 'medal', label: 'Medal' },
    ],
  },
  {
    key: 'toughDay',
    label: 'Tough Day',
    options: [
      { value: 'squat/below', label: 'Seeing ghosts' },
      { value: 'deadlift/way-below', label: 'Wipeout' },
      { value: 'defeat', label: 'Defeat' },
    ],
  },
  {
    key: 'idle',
    label: 'Idle',
    options: [{ value: 'phone-scroll', label: 'Phone scroll' }],
  },
] as const;

export type SpriteReactions = {
  [Picker in (typeof SPRITE_REACTION_PICKERS)[number] as Picker['key']]: Picker['options'][number]['value'] | null;
};

export const DEFAULT_SPRITE_REACTIONS: SpriteReactions = { celebration: null, toughDay: null, idle: null };

export function isSpriteReactions(value: unknown): value is SpriteReactions {
  if (typeof value !== 'object' || value === null) return false;
  const choices = value as Record<string, unknown>;
  return SPRITE_REACTION_PICKERS.every(({ key, options }) =>
    choices[key] === null || options.some((option) => option.value === choices[key]));
}
