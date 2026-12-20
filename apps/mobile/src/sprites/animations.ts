/** One entry per movement. Only the picker writes IDs. Older saves resolve on read. */
export const KETTLEBELL_SWING_ANIMATION = 'kettlebell-swing';
export const SPRITE_ANIMATION_LABELS = {
  squat: 'Barbell Back Squat', deadlift: 'Barbell Deadlift', bench: 'Bench press',
  pullup: 'Pull-up', 'weighted-pullup': 'Weighted Pull-up', 'parallel-dips': 'Parallel Dips',
  curl: 'Barbell Biceps Curl', pushdown: 'Tricep pushdown', 'preacher-curl': 'Preacher Curl',
  'dumbbell-bench-press': 'Dumbbell Bench Press',
  'dumbbell-preacher-curl': 'Dumbbell Preacher Curl',
  'smith-incline-bench-press-60': 'Smith Machine Incline Bench Press (60°)',
  'triceps-pushdown-v-bar': 'Triceps Pushdown (V-Bar)',
  'seated-leg-curl-machine': 'Seated Leg Curl Machine',
  'seated-leg-extension-machine': 'Seated Leg Extension Machine',
  'dumbbell-arnold-press': 'Dumbbell Arnold Press',
  'kettlebell-swing': 'Kettlebell Swing',
  'lying-face-pull': 'Lying Face Pull',
  'dumbbell-biceps-curl': 'Dumbbell Biceps Curl',
  'incline-dumbbell-bench-press': 'Incline Dumbbell Bench Press',
  'lu-raise': 'Lu Raise', plank: 'Plank', 'side-plank': 'Side Plank', 'landmine-press': 'Landmine Press',
} as const;
export type SpriteAnimation = keyof typeof SPRITE_ANIMATION_LABELS;
export const SPRITE_ANIMATIONS = Object.keys(SPRITE_ANIMATION_LABELS) as SpriteAnimation[];

const previousIds: Readonly<Record<string, SpriteAnimation>> = {
  'barbell-back-squat': 'squat',
  'barbell-deadlift': 'deadlift',
  'pull-up': 'pullup',
  'dumbbell-bench-press-exercise-sprites': 'dumbbell-bench-press',
  'dumbbell-preacher-curl-exercise-sprites': 'dumbbell-preacher-curl',
  'smith-incline-bench-press-60-exercise-sprites': 'smith-incline-bench-press-60',
  'triceps-pushdown-v-bar-exercise-sprites': 'triceps-pushdown-v-bar',
  'preacher-curl-exercise-sprites': 'preacher-curl',
  'seated-leg-curl-machine-exercise-sprites': 'seated-leg-curl-machine',
  'seated-leg-extension-machine-exercise-sprites': 'seated-leg-extension-machine',
  'dumbbell-arnold-press-exercise-sprites': 'dumbbell-arnold-press',
};

export const isSpriteAnimation = (value: unknown): value is SpriteAnimation =>
  typeof value === 'string' && Object.hasOwn(SPRITE_ANIMATION_LABELS, value);

export function resolveAnimation(value: unknown): SpriteAnimation | null {
  if (isSpriteAnimation(value)) return value;
  return typeof value === 'string' && Object.hasOwn(previousIds, value) ? previousIds[value] : null;
}
