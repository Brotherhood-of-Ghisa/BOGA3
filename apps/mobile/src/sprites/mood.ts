import { beatsRecord } from '@/src/exercise-calculations/records';

import { SPRITE_FPS, type TimerClipId } from './clips';
import { GETTING_UP_FRAMES } from './long-idle';
import type { CompletionOutcome } from './reactions';

/**
 * Which reaction a sprite plays: a working-set 1RM's tier against the
 * exercise's 1RM record ([[sprites.workout-reactions]]), pinned by `sprites-mood.test.ts`.
 * Pure: the card and logger components pass in what they already know.
 */

/** The lowest share of the 1RM record each tier below Great reaches; lower is Very rough. */
export const GOOD_FLOOR = 0.95;
export const OFF_FLOOR = 0.85;
export const ROUGH_FLOOR = 0.75;
export const READY_SEC = 10;
/** `sleepAtMs`'s idle time. No sprite reads `sleepAtMs` now: BoGa follows `longIdleAt`, the timer's sprite `timerClip`. */
export const IDLE_SLEEP_SEC = 300;

export type OneRmTier = 'great' | 'good' | 'off' | 'rough' | 'very-rough';

const positive = (value: number | null): value is number => value !== null && Number.isFinite(value) && value > 0;

/**
 * A working set's (or session's best working set's) estimated 1RM against
 * the 1RM record before this session: Great beats it, Good is within 5%,
 * Off within 15%, Rough within 25%, else Very rough. Null without either,
 * which is a first time or no working set.
 */
export const oneRmTier = (bestKg: number | null, recordKg: number | null): OneRmTier | null => {
  if (!positive(bestKg) || !positive(recordKg)) return null;
  if (beatsRecord(bestKg, recordKg)) return 'great';
  const ratio = bestKg / recordKg;
  if (ratio >= GOOD_FLOOR) return 'good';
  if (ratio >= OFF_FLOOR) return 'off';
  if (ratio >= ROUGH_FLOOR) return 'rough';
  return 'very-rough';
};

/** Great and Good request Celebration, Rough and Very rough Tough Day; Off and no tier none. */
export function tierOutcome(tier: OneRmTier | null): CompletionOutcome | null {
  if (tier === 'great' || tier === 'good') return 'celebration';
  if (tier === 'rough' || tier === 'very-rough') return 'toughDay';
  return null;
}

/** A single set reacts only when it took the 1RM record: Celebration, else none. */
export const setOutcome = (oneRepMaxRecord: boolean): CompletionOutcome | null => (oneRepMaxRecord ? 'celebration' : null);

export type CardSpriteInput = {
  doneCount: number;
  totalCount: number;
  // The session took a 1RM record on this exercise.
  oneRepMaxRecord: boolean;
  // The session's best working-set 1RM.
  sessionBestE1rmKg: number | null;
  // The 1RM record before this session; null without one or while it loads.
  recordOneRepMaxKg: number | null;
};

export const allSetsDone = ({ doneCount, totalCount }: Pick<CardSpriteInput, 'doneCount' | 'totalCount'>): boolean =>
  totalCount > 0 && doneCount >= totalCount;

/**
 * A card's reaction: once every set is done, the session's tier; before
 * that, Celebration while it holds a 1RM record, else none.
 */
export const cardOutcome = (input: CardSpriteInput): CompletionOutcome | null => {
  if (allSetsDone(input)) return tierOutcome(oneRmTier(input.sessionBestE1rmKg, input.recordOneRepMaxKg));
  return setOutcome(input.oneRepMaxRecord);
};

/** The rest countdown as the sleep rule sees it: none (idle, dismissed or repeating), running, or completed. */
export type RestSleepState =
  | { status: 'running' }
  | { status: 'completed'; completedAtMs: number; durationSec: number }
  | null;

/**
 * The rest rule's sleep time, or null while it never sleeps: a wake counts
 * only if it came after the rest ended. Kept with its tests; no sprite reads
 * it since the long idle.
 */
export const sleepAtMs = (rest: RestSleepState, lastActivityMs: number | null): number | null => {
  if (rest?.status === 'running') return null;
  const idleAt = lastActivityMs === null ? null : lastActivityMs + IDLE_SLEEP_SEC * 1000;
  if (rest === null) return idleAt;
  const wokenAfterRest = lastActivityMs !== null && lastActivityMs > rest.completedAtMs;
  return wokenAfterRest ? idleAt : rest.completedAtMs + rest.durationSec * 1000;
};

/**
 * BoGa's long idle on the exercise surfaces ([[sprites.sleep]]): the Idle
 * and Sleep settings in minutes, Sleep null for Until woken.
 */
export type LongIdleTiming = { idleMin: number; sleepMin: number | null };
export type LongIdleStage = 'waiting' | 'bored' | 'sitting' | 'asleep' | 'getting-up';

const MINUTE_MS = 60_000;
/** Getting up lasts as long as its clip, to the whole millisecond so the cycle's marks stay exact. */
export const GETTING_UP_MS = Math.ceil((GETTING_UP_FRAMES * 1000) / SPRITE_FPS);

/**
 * The long-idle stage a character that stepped off at `steppedOffAtMs` is in
 * at `nowMs`, and when the next one starts (null: never). The Idle setting's
 * time T runs from stepping off to asleep: waiting (the idle clips), bored
 * from T/3, sitting from 2T/3, asleep at T. After the Sleep setting's time it
 * gets up and the cycle starts again; Until woken, it stays asleep. Before
 * it steps off, and with no clock, it waits. This is the exercise surfaces'
 * one reading of their sleep time; the timer's sprite keeps `timerClip`.
 */
export const longIdleAt = (
  steppedOffAtMs: number | null, nowMs: number, { idleMin, sleepMin }: LongIdleTiming,
): { stage: LongIdleStage; nextAtMs: number | null } => {
  if (steppedOffAtMs === null) return { stage: 'waiting', nextAtMs: null };
  const idleMs = idleMin * MINUTE_MS;
  const marks: [LongIdleStage, number][] = [['waiting', 0], ['bored', idleMs / 3], ['sitting', (idleMs * 2) / 3], ['asleep', idleMs]];
  if (sleepMin !== null) marks.push(['getting-up', idleMs + sleepMin * MINUTE_MS]);
  const cycleMs = sleepMin === null ? null : idleMs + sleepMin * MINUTE_MS + GETTING_UP_MS;
  const elapsed = Math.max(0, nowMs - steppedOffAtMs);
  const start = steppedOffAtMs + (cycleMs === null ? 0 : Math.floor(elapsed / cycleMs) * cycleMs);
  const into = Math.max(0, nowMs - start);
  const index = marks.findLastIndex(([, atMs]) => atMs <= into);
  const next = marks[index + 1]?.[1] ?? cycleMs;
  return { stage: marks[index][0], nextAtMs: next === null ? null : start + next };
};

export type TimerSpriteInput =
  | { mode: 'rest'; status: 'running' | 'completed'; remainingSec: number; overSec: number; durationSec: number }
  | { mode: 'repeating'; status: 'preparing' | 'running' | 'paused'; round: number };

export type TimerSpriteChoice = { clip: TimerClipId; key: string };

const restChoice = (input: Extract<TimerSpriteInput, { mode: 'rest' }>): TimerClipId => {
  if (input.status === 'running') return input.remainingSec > READY_SEC ? 'resting' : 'ready';
  return input.overSec < input.durationSec ? 'over' : 'asleep';
};

const repeatingChoice = (status: Extract<TimerSpriteInput, { mode: 'repeating' }>['status']): TimerClipId => {
  if (status === 'running') return 'round';
  return status === 'preparing' ? 'ready' : 'resting';
};

/** The timer's clip and a key that changes whenever it should restart (each round). */
export const timerClip = (input: TimerSpriteInput): TimerSpriteChoice => {
  if (input.mode === 'rest') {
    const clip = restChoice(input);
    return { clip, key: clip };
  }
  const clip = repeatingChoice(input.status);
  return { clip, key: clip === 'round' ? `round-${input.round}` : clip };
};
