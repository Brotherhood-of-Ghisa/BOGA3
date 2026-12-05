/**
 * Which exercise plays which animation: chosen by hand in the exercise editor
 * and kept on this device only, keyed by exercise definition id.
 */

export const SPRITE_ANIMATIONS = ['squat'] as const;
export type SpriteAnimation = (typeof SPRITE_ANIMATIONS)[number];
export type SpriteAssignments = Readonly<Record<string, SpriteAnimation>>;

export const SPRITE_ANIMATION_LABELS: Readonly<Record<SpriteAnimation, string>> = { squat: 'Squat' };

export const isSpriteAnimation = (value: unknown): value is SpriteAnimation =>
  typeof value === 'string' && (SPRITE_ANIMATIONS as readonly string[]).includes(value);

export const isSpriteAssignments = (value: unknown): value is SpriteAssignments =>
  typeof value === 'object' && value !== null && !Array.isArray(value) &&
  Object.entries(value).every(([key, animation]) => key.length > 0 && isSpriteAnimation(animation));

/** A new map with the exercise's animation set, or removed for `null`. */
export const assignSpriteAnimation = (
  assignments: SpriteAssignments,
  exerciseDefinitionId: string,
  animation: SpriteAnimation | null,
): SpriteAssignments => {
  const next: Record<string, SpriteAnimation> = { ...assignments };
  if (animation === null) delete next[exerciseDefinitionId];
  else next[exerciseDefinitionId] = animation;
  return next;
};
