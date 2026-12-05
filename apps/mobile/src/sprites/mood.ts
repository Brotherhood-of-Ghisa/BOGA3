import type { CardClipId, TimerClipId } from './clips';

/**
 * Which clip a sprite plays, pinned by `sprites-mood.test.ts`. Pure: the card
 * and timer components pass in what they already know. A card's mood compares
 * with recent form, not the all-time best, so a layoff, a deload or a change
 * of technique does not read as failing for weeks.
 */

/** How many of an exercise's latest completed sessions form its recent form. */
export const RECENT_FORM_SESSIONS = 6;
export const ABOVE_RATIO = 1.025;
export const USUAL_RATIO = 0.975;
export const BELOW_RATIO = 0.9;
export const READY_SEC = 10;
export const ASLEEP_AFTER_SEC = 60;

export type OneRmMood = Extract<CardClipId, 'first' | 'above' | 'usual' | 'below' | 'way-below'>;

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
 * A 1RM record plays the PR; every set done settles on the recent-form mood;
 * a set done plays a rep; before any set, a first time or waiting.
 */
export const cardClip = (input: CardSpriteInput): CardClipId => {
  if (input.oneRepMaxRecord) return 'pr';
  const allDone = input.totalCount > 0 && input.doneCount >= input.totalCount;
  if (allDone && input.recentBestsKg !== null) return oneRmMood(input.sessionBestE1rmKg, input.recentBestsKg);
  if (input.doneCount > 0) return 'rep';
  return input.recentBestsKg?.length === 0 ? 'first' : 'waiting';
};

export type TimerSpriteInput =
  | { mode: 'rest'; status: 'running' | 'completed'; remainingSec: number; overSec: number }
  | { mode: 'repeating'; status: 'preparing' | 'running' | 'paused'; round: number };

export type TimerSpriteChoice = { clip: TimerClipId; key: string };

const restChoice = (input: Extract<TimerSpriteInput, { mode: 'rest' }>): TimerClipId => {
  if (input.status === 'running') return input.remainingSec > READY_SEC ? 'resting' : 'ready';
  return input.overSec < ASLEEP_AFTER_SEC ? 'over' : 'asleep';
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
