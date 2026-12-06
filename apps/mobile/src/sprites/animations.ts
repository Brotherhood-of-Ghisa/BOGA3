/** The animations an exercise can play ([[sprites.settings]]), stored on its definition. */

export const SPRITE_ANIMATIONS = ['squat', 'deadlift', 'bench'] as const;
export type SpriteAnimation = (typeof SPRITE_ANIMATIONS)[number];

export const SPRITE_ANIMATION_LABELS: Readonly<Record<SpriteAnimation, string>> = {
  squat: 'Squat', deadlift: 'Deadlift', bench: 'Bench press',
};

/** True for an animation this app lists; a stored value it does not know (a newer app's) plays nothing. */
export const isSpriteAnimation = (value: unknown): value is SpriteAnimation =>
  typeof value === 'string' && (SPRITE_ANIMATIONS as readonly string[]).includes(value);
