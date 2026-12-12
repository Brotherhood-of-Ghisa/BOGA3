import { SPRITE_FPS, type TimerClipId } from './clips';
import type { CardMood } from './lift-clips';
import { GETTING_UP_FRAMES } from './long-idle';
import type { CompletionOutcome } from './reactions';

/**
 * Which clip a sprite plays: a card's mood is [[mood.card-mood]], pinned by
 * `sprites-mood.test.ts`. Pure: the card and timer components pass in what
 * they already know.
 */

/** How many of an exercise's latest completed sessions form its recent form. */
export const RECENT_FORM_SESSIONS = 6;
export const ABOVE_RATIO = 1.025;
export const USUAL_RATIO = 0.975;
export const BELOW_RATIO = 0.9;
export const READY_SEC = 10;
/** `sleepAtMs`'s idle time. No sprite reads `sleepAtMs` now: BoGa follows `longIdleAt`, the timer's sprite `timerClip`. */
export const IDLE_SLEEP_SEC = 300;

export type OneRmMood = Extract<CardMood, 'first' | 'above' | 'usual' | 'below' | 'way-below'>;

export const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/**
 * This session's best estimated 1RM against the median of the exercise's
 * recent sessions' bests (newest first, at most `RECENT_FORM_SESSIONS` used).
 * No earlier session is a first time; a session without a 1RM is the usual.
 */
export const oneRmMood = (sessionBestKg: number | null, recentBestsKg: readonly number[]): OneRmMood => {
  const recent = recentBestsKg.slice(0, RECENT_FORM_SESSIONS).filter((value) => Number.isFinite(value) && value > 0);
  if (recent.length === 0) return 'first';
  if (sessionBestKg === null || !Number.isFinite(sessionBestKg)) return 'usual';
  const ratio = sessionBestKg / median(recent);
  if (ratio >= ABOVE_RATIO) return 'above';
  if (ratio >= USUAL_RATIO) return 'usual';
  if (ratio >= BELOW_RATIO) return 'below';
  return 'way-below';
};

export type CardSpriteInput = {
  doneCount: number;
  totalCount: number;
  // The session took a 1RM record on this exercise.
  oneRepMaxRecord: boolean;
  sessionBestE1rmKg: number | null;
  // Recent sessions' best 1RMs, newest first; null while they load.
  recentBestsKg: readonly number[] | null;
};

/**
 * A 1RM record requests a celebration; every set done settles on the recent-form mood;
 * a set done plays a rep; before any set, a first time or waiting.
 */
export const cardMood = (input: CardSpriteInput): CardMood => {
  if (input.oneRepMaxRecord) return 'pr';
  const allDone = input.totalCount > 0 && input.doneCount >= input.totalCount;
  if (allDone) return input.recentBestsKg === null ? 'waiting' : oneRmMood(input.sessionBestE1rmKg, input.recentBestsKg);
  if (input.doneCount > 0) return 'rep';
  return input.recentBestsKg?.length === 0 ? 'first' : 'waiting';
};

export function reactionOutcome(mood: CardMood): CompletionOutcome | null {
  if (mood === 'pr' || mood === 'above') return 'celebration';
  if (mood === 'below' || mood === 'way-below') return 'toughDay';
  return null;
}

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
