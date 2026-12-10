/** The animations an exercise can play ([[sprites.settings]]), stored on its definition. */

export const BACK_SQUAT_ANIMATION = 'barbell-back-squat';
export const KETTLEBELL_SWING_ANIMATION = 'kettlebell-swing';
export const LYING_FACE_PULL_ANIMATION = 'lying-face-pull';
export const SPRITE_LIBRARIES = [
  {
    id: 'boga', label: 'BoGa', animations: [
      'squat', 'deadlift', 'bench', 'pullup', 'curl', 'pushdown', 'preacher-curl',
      'seated-leg-curl-machine', 'seated-leg-extension-machine', 'dumbbell-arnold-press',
    ],
  },
  { id: 'exercise-sprites', label: 'Exercise Sprites', animations: [BACK_SQUAT_ANIMATION, KETTLEBELL_SWING_ANIMATION, LYING_FACE_PULL_ANIMATION] },
] as const;
export const SPRITE_ANIMATIONS = SPRITE_LIBRARIES.flatMap(({ animations }) => [...animations]);
export type BoGaAnimation = (typeof SPRITE_LIBRARIES)[0]['animations'][number];
export type ExerciseSpriteAnimation = (typeof SPRITE_LIBRARIES)[1]['animations'][number];
export type SpriteLibrary = (typeof SPRITE_LIBRARIES)[number]['id'];
export type SpriteAnimation = (typeof SPRITE_ANIMATIONS)[number];

export const isBoGaAnimation = (animation: SpriteAnimation): animation is BoGaAnimation =>
  (SPRITE_LIBRARIES[0].animations as readonly SpriteAnimation[]).includes(animation);

export const isExerciseSpriteAnimation = (value: unknown): value is ExerciseSpriteAnimation =>
  (SPRITE_LIBRARIES[1].animations as readonly unknown[]).includes(value);

export const SPRITE_ANIMATION_LABELS: Readonly<Record<SpriteAnimation, string>> = {
  squat: 'Squat', deadlift: 'Deadlift', bench: 'Bench press',
  [KETTLEBELL_SWING_ANIMATION]: 'Kettlebell Swing',
  [BACK_SQUAT_ANIMATION]: 'Barbell Back Squat',
  [LYING_FACE_PULL_ANIMATION]: 'Lying Face Pull',
  'preacher-curl': 'Preacher Curl',
  'seated-leg-curl-machine': 'Seated Leg Curl Machine',
  'seated-leg-extension-machine': 'Seated Leg Extension Machine',
  'dumbbell-arnold-press': 'Dumbbell Arnold Press',
  pullup: 'Pull-up', curl: 'Bicep curl', pushdown: 'Tricep pushdown',
};

/** True for an animation this app lists; a stored value it does not know (a newer app's) plays nothing. */
export const isSpriteAnimation = (value: unknown): value is SpriteAnimation =>
  typeof value === 'string' && (SPRITE_ANIMATIONS as readonly string[]).includes(value);
