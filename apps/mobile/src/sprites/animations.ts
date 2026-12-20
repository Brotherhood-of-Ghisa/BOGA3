/** The animations an exercise can play ([[sprites.settings]]), stored on its definition. */

export const BACK_SQUAT_ANIMATION = 'barbell-back-squat';
export const KETTLEBELL_SWING_ANIMATION = 'kettlebell-swing';
export const LYING_FACE_PULL_ANIMATION = 'lying-face-pull';
export const SPRITE_LIBRARIES = [
  {
    id: 'boga', label: 'BoGa Sprites', animations: [
      'squat', 'deadlift', 'bench', 'pullup', 'weighted-pullup', 'parallel-dips', 'curl', 'pushdown', 'preacher-curl',
      'dumbbell-bench-press', 'dumbbell-preacher-curl', 'smith-incline-bench-press-60', 'triceps-pushdown-v-bar',
      'seated-leg-curl-machine', 'seated-leg-extension-machine', 'dumbbell-arnold-press',
    ],
  },
  {
    id: 'exercise-sprites', label: 'Exercise Sprites', animations: [
      BACK_SQUAT_ANIMATION, KETTLEBELL_SWING_ANIMATION, LYING_FACE_PULL_ANIMATION,
      'barbell-deadlift', 'dumbbell-bench-press-exercise-sprites', 'dumbbell-preacher-curl-exercise-sprites',
      'smith-incline-bench-press-60-exercise-sprites', 'pull-up', 'triceps-pushdown-v-bar-exercise-sprites',
      'dumbbell-biceps-curl', 'incline-dumbbell-bench-press',
      'preacher-curl-exercise-sprites', 'seated-leg-curl-machine-exercise-sprites',
      'seated-leg-extension-machine-exercise-sprites', 'dumbbell-arnold-press-exercise-sprites',
      'lu-raise', 'plank', 'side-plank', 'landmine-press',
    ],
  },
] as const;
export const SPRITE_ANIMATIONS = SPRITE_LIBRARIES.flatMap(({ animations }) => [...animations]);
export type BoGaAnimation = (typeof SPRITE_LIBRARIES)[0]['animations'][number];
export const UNIFIED_LIFTS = ['deadlift', 'pullup', 'seated-leg-extension-machine'] as const satisfies readonly BoGaAnimation[];
export type UnifiedLift = typeof UNIFIED_LIFTS[number];
export type ExerciseSpriteAnimation = (typeof SPRITE_LIBRARIES)[1]['animations'][number];
export type SpriteLibrary = (typeof SPRITE_LIBRARIES)[number]['id'];
export type SpriteAnimation = (typeof SPRITE_ANIMATIONS)[number];

export const isBoGaAnimation = (animation: SpriteAnimation): animation is BoGaAnimation =>
  (SPRITE_LIBRARIES[0].animations as readonly SpriteAnimation[]).includes(animation);

export const isExerciseSpriteAnimation = (value: unknown): value is ExerciseSpriteAnimation =>
  (SPRITE_LIBRARIES[1].animations as readonly unknown[]).includes(value);

export const SPRITE_ANIMATION_LABELS: Readonly<Record<SpriteAnimation, string>> = {
  squat: 'Squat', deadlift: 'Barbell Deadlift', bench: 'Bench press',
  [KETTLEBELL_SWING_ANIMATION]: 'Kettlebell Swing',
  [BACK_SQUAT_ANIMATION]: 'Barbell Back Squat',
  [LYING_FACE_PULL_ANIMATION]: 'Lying Face Pull',
  'barbell-deadlift': 'Barbell Deadlift',
  'dumbbell-bench-press': 'Dumbbell Bench Press',
  'dumbbell-bench-press-exercise-sprites': 'Dumbbell Bench Press',
  'dumbbell-preacher-curl': 'Dumbbell Preacher Curl',
  'dumbbell-preacher-curl-exercise-sprites': 'Dumbbell Preacher Curl',
  'smith-incline-bench-press-60': 'Smith Machine Incline Bench Press (60°)',
  'smith-incline-bench-press-60-exercise-sprites': 'Smith Machine Incline Bench Press (60°)',
  'pull-up': 'Pull-up',
  'triceps-pushdown-v-bar': 'Triceps Pushdown (V-Bar)',
  'triceps-pushdown-v-bar-exercise-sprites': 'Triceps Pushdown (V-Bar)',
  'preacher-curl': 'Preacher Curl',
  'seated-leg-curl-machine': 'Seated Leg Curl Machine',
  'seated-leg-extension-machine': 'Seated Leg Extension Machine',
  'dumbbell-arnold-press': 'Dumbbell Arnold Press',
  'dumbbell-biceps-curl': 'Dumbbell Biceps Curl',
  'incline-dumbbell-bench-press': 'Incline Dumbbell Bench Press',
  'preacher-curl-exercise-sprites': 'Preacher Curl',
  'seated-leg-curl-machine-exercise-sprites': 'Seated Leg Curl Machine',
  'seated-leg-extension-machine-exercise-sprites': 'Seated Leg Extension Machine',
  'dumbbell-arnold-press-exercise-sprites': 'Dumbbell Arnold Press',
  'lu-raise': 'Lu Raise',
  plank: 'Plank',
  'side-plank': 'Side Plank',
  'landmine-press': 'Landmine Press',
  pullup: 'Pull-up', 'weighted-pullup': 'Weighted Pull-up', 'parallel-dips': 'Parallel Dips', curl: 'Bicep curl', pushdown: 'Tricep pushdown',
};

/** True for an animation this app lists; a stored value it does not know (a newer app's) plays nothing. */
export const isSpriteAnimation = (value: unknown): value is SpriteAnimation =>
  typeof value === 'string' && (SPRITE_ANIMATIONS as readonly string[]).includes(value);
