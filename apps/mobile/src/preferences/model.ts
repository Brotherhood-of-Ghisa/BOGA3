// Account choices: device-local in the kv store, except those `synced.ts`
// keeps on the synced settings row. Keep this module free of data, auth and UI imports.
import { DEFAULT_DISPLAY_EFFORTS, DEFAULT_PERSONAL_EFFORT_POLICY, isEffortSelection, type EffortChoice } from '../exercise-calculations/effort-policy.ts';
import { isRestTimerSec, MAX_REST_TIMER_SECONDS, MIN_REST_TIMER_SECONDS, REST_TIMER_RANGE_MESSAGE } from '../exercise-core/rest-timer.ts';
import { isMuscleTargetOverrides, type MuscleTargetMode, type MuscleTargetOverrides } from './muscle-targets.ts';
import { DEFAULT_SPRITE_CHARACTER, isSpriteCharacter, type SpriteCharacter } from '../sprites/character.ts';
import { DEFAULT_SPRITE_REACTIONS, isSpriteReactions, type SpriteReactions } from '../sprites/reactions.ts';
import {
  DEFAULT_IDLE_MIN, DEFAULT_ON_EQUIPMENT_SEC, DEFAULT_SLEEP_MIN, DEFAULT_SPRITE_REPS, isIdleMin, isOnEquipmentSec, isSleepMin, isSpriteReps,
} from '../sprites/routine-settings.ts';
import { UMARELL_OPTIONS, type UmarellStyle } from '../sprites/umarell.ts';

export { MAX_REST_TIMER_SECONDS, MIN_REST_TIMER_SECONDS };
export type ExerciseDateFormat = 'DD-MM-YYYY' | 'MM-DD-YYYY' | 'YYYY-MM-DD';
export type ExerciseListSort = 'favourite' | 'name';
export type PastRecordsGymScope = 'all' | 'current-gym';
export type HeatmapView = 'daily' | 'weekly' | 'timeline';
// What Progress opens on, set in Settings: the breakdown, the period, each
// breakdown's metric, family grouping and secondary sets. A choice on Progress
// lasts only for the visit; it never changes these defaults.
export type ProgressBreakdown = 'exercise' | 'muscle';
// Settings' Progress period ([[comparison.window]]), or its one-week alternative.
export type ProgressPeriod = 'window' | 'this-week';
export type ProgressMuscleLayout = 'list' | '3d';
export type ProgressMetric = 'workingSetCount' | 'totalVolume';
// The Exercise breakdown offers one more: a 1RM estimate is a figure only an
// exercise has, so the Muscle table never shows it. Each breakdown has its own
// metric, so switching back finds the figure you left on.
export type ProgressExerciseMetric = ProgressMetric | 'estimatedOneRepMax';
export const WORKOUT_MINI_SIZES = [64, 96, 128] as const;
export type WorkoutMiniSize = (typeof WORKOUT_MINI_SIZES)[number];
// Settings › Experiments. `timerInTitleBar`: the session and exercise title
// bars show the running timer as a countdown pill; tap starts or stops it,
// long press opens the timer card (`components/session-recorder/title-bar-timer.tsx`).
// Settings › Sprites ([[sprites.settings]]): the master switch, where sprites
// show, the session cards' sprite size in points, the character's look,
// which exercises play which animation and the BoGa routine's four sliders
// (`src/sprites/routine-settings.ts`).
export const SPRITE_SESSION_SIZES = [32, 48, 64] as const;
export type SpriteSessionSize = (typeof SPRITE_SESSION_SIZES)[number];
export type SessionSpriteMode = 'off' | 'cards' | 'platform' | 'bottom';
export type ExerciseSpriteMode = 'off' | 'default' | 'mini';
export const MAX_HISTORY_LOOKBACK_WEEKS = 520;
export const DEFAULT_REST_TIMER_SECONDS = 90;
export const MIN_REPEATING_TIMER_INTERVAL_SECONDS = 15;
export const MAX_REPEATING_TIMER_INTERVAL_SECONDS = 600;
export const DEFAULT_REPEATING_TIMER_INTERVAL_SECONDS = 60;
export type AccountLocalPreferences = {
  sort: ExerciseListSort;
  showNeverDone: boolean;
  dateFormat: ExerciseDateFormat;
  pastRecordsGymScope: PastRecordsGymScope;
  weeklyWorkingSetTarget: number;
  muscleTargetMode: MuscleTargetMode;
  muscleTargetOverrides: MuscleTargetOverrides;
  displayEfforts: EffortChoice[];
  workingSetEfforts: EffortChoice[];
  volumeEfforts: EffortChoice[];
  targetWindowWeeks: number;
  historyLookbackWeeks: number;
  heatmapView: HeatmapView;
  progressBreakdown: ProgressBreakdown;
  progressPeriod: ProgressPeriod;
  progressGrouped: boolean;
  progressCountSecondary: boolean;
  muscleVolumePrimaryOnly: boolean;
  progressMuscleLayout: ProgressMuscleLayout;
  progressMetric: ProgressMetric;
  todayProgressMetric: ProgressMetric;
  recoveryDays: 4 | 7;
  progressExerciseMetric: ProgressExerciseMetric;
  restTimerAutoStart: boolean;
  restTimerDurationSec: number;
  repeatingTimerIntervalSec: number;
  incognitoExercises: boolean;
  timerInTitleBar: boolean;
  developerMode: boolean;
  spritesEnabled: boolean;
  sessionSpriteMode: SessionSpriteMode;
  exerciseSpriteMode: ExerciseSpriteMode;
  spritesInTimer: boolean;
  spriteSessionSize: SpriteSessionSize;
  workoutMiniSize: WorkoutMiniSize;
  spritesInUmarell: boolean;
  umarellSize: WorkoutMiniSize;
  umarellStyle: UmarellStyle;
  spriteCharacter: SpriteCharacter;
  spriteReactions: SpriteReactions;
  spriteReps: number;
  spriteOnEquipmentSec: number;
  spriteIdleMin: number;
  spriteSleepMin: number;
  yearInReviewDismissedYear: number | null;
};
export type ExerciseListPreferences = Pick<AccountLocalPreferences, 'sort' | 'showNeverDone' | 'dateFormat' | 'pastRecordsGymScope'>;

export const DEFAULT_EXERCISE_LIST_PREFERENCES: ExerciseListPreferences = {
  sort: 'favourite',
  showNeverDone: true,
  dateFormat: 'DD-MM-YYYY',
  pastRecordsGymScope: 'all',
};

export const DEFAULT_ACCOUNT_LOCAL_PREFERENCES: AccountLocalPreferences = {
  ...DEFAULT_EXERCISE_LIST_PREFERENCES,
  weeklyWorkingSetTarget: 8,
  muscleTargetMode: 'single',
  muscleTargetOverrides: {},
  displayEfforts: [...DEFAULT_DISPLAY_EFFORTS],
  workingSetEfforts: [...DEFAULT_PERSONAL_EFFORT_POLICY.workingSetEfforts],
  volumeEfforts: [...DEFAULT_PERSONAL_EFFORT_POLICY.volumeEfforts],
  targetWindowWeeks: 4,
  historyLookbackWeeks: 52,
  heatmapView: 'daily',
  progressBreakdown: 'muscle',
  progressPeriod: 'window',
  progressGrouped: true,
  progressCountSecondary: false,
  muscleVolumePrimaryOnly: false,
  progressMuscleLayout: 'list',
  progressMetric: 'workingSetCount',
  todayProgressMetric: 'workingSetCount',
  recoveryDays: 4,
  progressExerciseMetric: 'workingSetCount',
  restTimerAutoStart: true,
  restTimerDurationSec: DEFAULT_REST_TIMER_SECONDS,
  repeatingTimerIntervalSec: DEFAULT_REPEATING_TIMER_INTERVAL_SECONDS,
  incognitoExercises: false,
  timerInTitleBar: false,
  developerMode: false,
  spritesEnabled: false,
  sessionSpriteMode: 'cards',
  exerciseSpriteMode: 'default',
  spritesInTimer: true,
  spriteSessionSize: 48,
  workoutMiniSize: WORKOUT_MINI_SIZES[0],
  spritesInUmarell: false,
  umarellSize: WORKOUT_MINI_SIZES[0],
  umarellStyle: UMARELL_OPTIONS[0].value,
  spriteCharacter: DEFAULT_SPRITE_CHARACTER,
  spriteReactions: DEFAULT_SPRITE_REACTIONS,
  spriteReps: DEFAULT_SPRITE_REPS,
  spriteOnEquipmentSec: DEFAULT_ON_EQUIPMENT_SEC,
  spriteIdleMin: DEFAULT_IDLE_MIN,
  spriteSleepMin: DEFAULT_SLEEP_MIN,
  yearInReviewDismissedYear: null,
};

export const browsingPreferenceFields = Object.keys(DEFAULT_EXERCISE_LIST_PREFERENCES) as (keyof ExerciseListPreferences)[];
// Stored as their own text, not JSON: every other non-boolean field is written
// as JSON and must be parsed back (`storage.ts`).
export const textPreferenceFields: (keyof AccountLocalPreferences)[] = [
  ...browsingPreferenceFields, 'heatmapView', 'progressBreakdown', 'progressPeriod', 'progressMuscleLayout', 'progressMetric', 'progressExerciseMetric',
  'muscleTargetMode', 'todayProgressMetric', 'sessionSpriteMode', 'exerciseSpriteMode', 'umarellStyle',
];
// Stored as `true` / `false`.
export const booleanPreferenceFields: (keyof AccountLocalPreferences)[] = [
  'showNeverDone', 'restTimerAutoStart', 'developerMode', 'progressGrouped', 'progressCountSecondary', 'muscleVolumePrimaryOnly',
  'incognitoExercises', 'timerInTitleBar', 'spritesEnabled', 'spritesInTimer', 'spritesInUmarell',
];
export const preferenceFields = Object.keys(DEFAULT_ACCOUNT_LOCAL_PREFERENCES) as (keyof AccountLocalPreferences)[];
export const isNonNegativeSafeInteger = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
export const isPositiveSafeInteger = (value: unknown): value is number => isNonNegativeSafeInteger(value) && value > 0;

export const preferenceValidationMessages: Record<keyof AccountLocalPreferences, string> = {
  sort: 'Choose a valid exercise sort.',
  showNeverDone: 'Choose whether to show never-done exercises.',
  dateFormat: 'Choose a valid date format.',
  pastRecordsGymScope: 'Choose a valid gym filter.',
  weeklyWorkingSetTarget: 'Weekly working-set target must be a positive whole number.',
  muscleTargetMode: 'Choose Single or Per muscle targets.',
  muscleTargetOverrides: 'Muscle targets must be positive whole numbers.',
  displayEfforts: 'Choose at least one effort label to display.',
  workingSetEfforts: 'Choose valid working-set effort labels.',
  volumeEfforts: 'Choose valid volume effort labels.',
  targetWindowWeeks: 'Progress period must be a whole number of weeks from 1 to 52.',
  historyLookbackWeeks: `History look-back must be a positive whole number of weeks up to ${MAX_HISTORY_LOOKBACK_WEEKS}.`,
  heatmapView: 'Choose Grid, Weekly or Timeline for history.',
  progressBreakdown: 'Choose Exercise or Muscle for Progress.',
  progressPeriod: 'Choose the Progress period or This week for Progress.',
  progressGrouped: 'Choose whether Progress groups by muscle family.',
  progressCountSecondary: 'Choose whether Progress counts secondary sets.',
  muscleVolumePrimaryOnly: 'Choose whether muscle Volume counts primary work only.',
  progressMuscleLayout: 'Choose List or 3D for Progress muscles.',
  progressMetric: 'Choose Sets or Volume for Progress.',
  todayProgressMetric: 'Choose Sets or Tons for Today.',
  recoveryDays: 'Choose 4 or 7 Recovery days.',
  progressExerciseMetric: 'Choose Sets, Volume or 1RM for Progress.',
  restTimerAutoStart: 'Choose whether to start the rest timer automatically.',
  restTimerDurationSec: REST_TIMER_RANGE_MESSAGE,
  incognitoExercises: 'Show the shortcut for adding Incognito exercises.',
  timerInTitleBar: 'Choose whether the timer runs in the title bar.',
  developerMode: 'Choose whether to show developer tools.',
  spritesEnabled: 'Choose whether to show sprites.',
  sessionSpriteMode: 'Choose Off, Cards, Platform or Bottom for the session overview.',
  exerciseSpriteMode: 'Choose Off, Default or Floating for the exercise logger.',
  spritesInTimer: 'Choose whether sprites show in the timer.',
  spriteSessionSize: 'Choose Small, Medium or Large sprites in the session.',
  workoutMiniSize: 'Choose a valid Floating size.',
  spritesInUmarell: 'Choose whether to show Umarell.',
  umarellSize: 'Choose a valid Umarell size.',
  umarellStyle: 'Choose a listed Umarell.',
  spriteCharacter: 'Choose a colour for each part and a listed hair style and accessory.',
  spriteReactions: 'Choose a listed sprite for each reaction.',
  spriteReps: 'Choose As logged or 1 to 10 reps.',
  spriteOnEquipmentSec: 'Choose 0 to 60 seconds on equipment, in steps of 5.',
  spriteIdleMin: 'Choose 1 to 15 minutes idle.',
  spriteSleepMin: 'Choose 1 to 30 minutes asleep, or Until woken.',
  repeatingTimerIntervalSec: `Repeating interval must be a whole number of seconds from ${MIN_REPEATING_TIMER_INTERVAL_SECONDS} to ${MAX_REPEATING_TIMER_INTERVAL_SECONDS}.`,
  yearInReviewDismissedYear: 'Choose a valid dismissed Year in Review year.',
};

export function isPreferenceValue<K extends keyof AccountLocalPreferences>(
  field: K, value: unknown,
): value is AccountLocalPreferences[K] {
  switch (field) {
    case 'sort': return value === 'name' || value === 'favourite';
    case 'showNeverDone':
    case 'restTimerAutoStart':
    case 'progressGrouped':
    case 'progressCountSecondary':
    case 'muscleVolumePrimaryOnly':
    case 'incognitoExercises':
    case 'timerInTitleBar':
    case 'spritesEnabled':
    case 'spritesInTimer':
    case 'spritesInUmarell':
    case 'developerMode': return typeof value === 'boolean';
    case 'sessionSpriteMode': return value === 'off' || value === 'cards' || value === 'platform' || value === 'bottom';
    case 'exerciseSpriteMode': return value === 'off' || value === 'default' || value === 'mini';
    case 'workoutMiniSize':
    case 'umarellSize': return (WORKOUT_MINI_SIZES as readonly unknown[]).includes(value);
    case 'umarellStyle': return UMARELL_OPTIONS.some(option => option.value === value);
    case 'spriteCharacter': return isSpriteCharacter(value);
    case 'spriteReactions': return isSpriteReactions(value);
    case 'spriteSessionSize': return (SPRITE_SESSION_SIZES as readonly unknown[]).includes(value);
    case 'spriteReps': return isSpriteReps(value);
    case 'spriteOnEquipmentSec': return isOnEquipmentSec(value);
    case 'spriteIdleMin': return isIdleMin(value);
    case 'spriteSleepMin': return isSleepMin(value);
    case 'dateFormat': return value === 'DD-MM-YYYY' || value === 'MM-DD-YYYY' || value === 'YYYY-MM-DD';
    case 'pastRecordsGymScope': return value === 'all' || value === 'current-gym';
    case 'weeklyWorkingSetTarget': return isPositiveSafeInteger(value);
    case 'muscleTargetMode': return value === 'single' || value === 'per-muscle';
    case 'muscleTargetOverrides': return isMuscleTargetOverrides(value);
    case 'displayEfforts': return isEffortSelection(value) && value.length > 0;
    case 'workingSetEfforts':
    case 'volumeEfforts': return isEffortSelection(value);
    case 'targetWindowWeeks': return isPositiveSafeInteger(value) && value <= 52;
    case 'historyLookbackWeeks': return isPositiveSafeInteger(value) && value <= MAX_HISTORY_LOOKBACK_WEEKS;
    case 'heatmapView': return value === 'daily' || value === 'weekly' || value === 'timeline';
    case 'progressBreakdown': return value === 'exercise' || value === 'muscle';
    case 'progressPeriod': return value === 'window' || value === 'this-week';
    case 'recoveryDays': return value === 4 || value === 7;
    case 'progressMuscleLayout': return value === 'list' || value === '3d';
    case 'todayProgressMetric':
    case 'progressMetric': return value === 'workingSetCount' || value === 'totalVolume';
    case 'progressExerciseMetric':
      return value === 'workingSetCount' || value === 'totalVolume' || value === 'estimatedOneRepMax';
    case 'restTimerDurationSec': return isRestTimerSec(value);
    case 'repeatingTimerIntervalSec':
      return isPositiveSafeInteger(value) && value >= MIN_REPEATING_TIMER_INTERVAL_SECONDS && value <= MAX_REPEATING_TIMER_INTERVAL_SECONDS;
    case 'yearInReviewDismissedYear':
      return value === null || (isPositiveSafeInteger(value) && value >= 2000 && value <= 2100);
  }
  return false;
}

export function normalizeLegacyPreferences(stored: string | null): ExerciseListPreferences {
  let parsed: unknown;
  try { parsed = stored === null ? null : JSON.parse(stored); }
  catch { parsed = null; }
  const values = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? parsed as Record<string, unknown> : {};
  const preferences = { ...DEFAULT_EXERCISE_LIST_PREFERENCES };
  for (const field of browsingPreferenceFields) {
    if (isPreferenceValue(field, values[field])) Object.assign(preferences, { [field]: values[field] });
  }
  if (values.sort === undefined && values.recentsOnTop === false) preferences.sort = 'name';
  return preferences;
}
