import type { CompletionOutcome } from './reactions';

/**
 * Each session's sprite clock ([[sprites.sleep]]): when it last logged a set
 * or woke a sprite, when a sprite last finished playing a set, and when its
 * sprites first showed. The exercise page remounts per exercise and the
 * overview's cards remount with it, so the times live here for the app's run,
 * not in a screen's state; every surface of a session reads the same clock.
 */
const lastActivityMsBySession = new Map<string, number>();
// The latest end of a play left on its equipment, and of one already off it:
// a later reacted end never cuts short an earlier hold on the equipment.
const cueEndBySession = new Map<string, { onEquipmentMs?: number; offMs?: number }>();
const shownMsBySession = new Map<string, number>();
const listeners = new Set<() => void>();

const changed = () => listeners.forEach(listener => listener());

/** Called whenever a set, a wake or a cue's end moves a session's clock. */
export const subscribeToSpriteActivity = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export const recordActivity = (sessionId: string | null, atMs: number = Date.now()): void => {
  if (sessionId === null) return;
  lastActivityMsBySession.set(sessionId, atMs);
  changed();
};

export const lastActivityLoggedMs = (sessionId: string | null): number | null =>
  sessionId === null ? null : lastActivityMsBySession.get(sessionId) ?? null;

/**
 * A sprite finished playing a set (its reps, hold and any reaction);
 * `onEquipment` when it waits on its equipment from here (unreacted reps),
 * else it is already off.
 */
export const recordCueEnd = (sessionId: string | null, onEquipment: boolean, atMs: number = Date.now()): void => {
  if (sessionId === null) return;
  cueEndBySession.set(sessionId, { ...cueEndBySession.get(sessionId), [onEquipment ? 'onEquipmentMs' : 'offMs']: atMs });
  changed();
};

/**
 * A session's sprites showed: the clock starts here when nothing has moved it
 * yet on this run of the app. Read during a render, so it tells no listener.
 */
export const recordSpritesShown = (sessionId: string | null, atMs: number = Date.now()): void => {
  if (sessionId === null || steppedOffAtMs(sessionId, 0) !== null) return;
  shownMsBySession.set(sessionId, atMs);
};

/**
 * When a session's sprites stepped off their equipment, for the long idle:
 * the last set or wake, a set's end (plus `onEquipmentSec` if it waits on the
 * equipment), or when they first showed, whichever is latest. Null before any.
 */
export function steppedOffAtMs(sessionId: string | null, onEquipmentSec: number): number | null {
  if (sessionId === null) return null;
  const cueEnd = cueEndBySession.get(sessionId);
  const held = cueEnd?.onEquipmentMs === undefined ? undefined : cueEnd.onEquipmentMs + onEquipmentSec * 1000;
  const times = [lastActivityMsBySession.get(sessionId), shownMsBySession.get(sessionId), held, cueEnd?.offMs]
    .filter((time): time is number => time !== undefined);
  return times.length === 0 ? null : Math.max(...times);
}

/** The set an exercise page last confirmed, as the overview's Bottom sprite replays it ([[sprites.bottom-replay]]). */
export type LoggedSet = {
  setId: string;
  // The reaction the logger gave the set, which the Bottom sprite replays; null for none.
  outcome: CompletionOutcome | null;
  atMs: number;
};

const lastLoggedSetBySession = new Map<string, LoggedSet>();

/** A confirmed set: it is the session's newest logged set, and it wakes the sprites. */
export const recordLoggedSet = (sessionId: string | null, set: Omit<LoggedSet, 'atMs'>, atMs: number = Date.now()): void => {
  if (sessionId === null) return;
  lastLoggedSetBySession.set(sessionId, { ...set, atMs });
  recordActivity(sessionId, atMs);
};

export const lastLoggedSet = (sessionId: string | null): LoggedSet | null =>
  sessionId === null ? null : lastLoggedSetBySession.get(sessionId) ?? null;

export const __resetLastActivityForTests = (): void => {
  lastActivityMsBySession.clear();
  cueEndBySession.clear();
  shownMsBySession.clear();
  lastLoggedSetBySession.clear();
};
