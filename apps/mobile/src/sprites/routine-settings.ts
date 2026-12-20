/**
 * The BoGa routine's four sliders in Settings → Sprites ([[sprites.settings]]):
 * their ranges, defaults and what each value means. Each is stored as the
 * slider's position, a whole number, per account on this device. Import-free,
 * so the preferences model can validate them.
 *
 * - Reps: `SPRITE_REPS_AS_LOGGED` (0) plays a set's logged reps; 1 to 10
 *   plays that many. The Default logger and Floating only.
 * - On equipment: 0 to 60 s in 5 s steps: how long the character waits on its
 *   equipment after a set before it steps off.
 * - Idle: 1 to 15 min: from stepping off to asleep ([[sprites.sleep]]).
 * - Sleep: 1 to 30 min asleep before it gets up, or `SLEEP_UNTIL_WOKEN` (31),
 *   the slider's last position.
 */

export const SPRITE_REPS_AS_LOGGED = 0;
export const MAX_SPRITE_REPS = 10;
export const DEFAULT_SPRITE_REPS = SPRITE_REPS_AS_LOGGED;

export const MAX_ON_EQUIPMENT_SEC = 60;
export const ON_EQUIPMENT_STEP_SEC = 5;
export const DEFAULT_ON_EQUIPMENT_SEC = 10;

export const MIN_IDLE_MIN = 1;
export const MAX_IDLE_MIN = 15;
export const DEFAULT_IDLE_MIN = 5;

export const MIN_SLEEP_MIN = 1;
export const MAX_SLEEP_MIN = 30;
export const SLEEP_UNTIL_WOKEN = MAX_SLEEP_MIN + 1;
export const DEFAULT_SLEEP_MIN = SLEEP_UNTIL_WOKEN;

const wholeIn = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;

export const isSpriteReps = (value: unknown): value is number => wholeIn(value, SPRITE_REPS_AS_LOGGED, MAX_SPRITE_REPS);
export const isOnEquipmentSec = (value: unknown): value is number =>
  wholeIn(value, 0, MAX_ON_EQUIPMENT_SEC) && value % ON_EQUIPMENT_STEP_SEC === 0;
export const isIdleMin = (value: unknown): value is number => wholeIn(value, MIN_IDLE_MIN, MAX_IDLE_MIN);
export const isSleepMin = (value: unknown): value is number => wholeIn(value, MIN_SLEEP_MIN, SLEEP_UNTIL_WOKEN);

/** The reps a confirmed set plays on the Default logger and Floating: as logged, or the Reps setting's count. */
export const playedReps = (loggedReps: number, setting: number): number =>
  (setting === SPRITE_REPS_AS_LOGGED ? loggedReps : setting);

/** The Sleep setting as minutes asleep, or null for Until woken. */
export const sleepMinutes = (setting: number): number | null => (setting === SLEEP_UNTIL_WOKEN ? null : setting);
