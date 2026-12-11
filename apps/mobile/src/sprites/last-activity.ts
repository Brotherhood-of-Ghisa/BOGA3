/**
 * When each session last logged a set or woke its logger sprite, for the sleep
 * rule ([[sprites.sleep]]). The exercise page remounts per exercise, so the
 * time lives here for the app's run, not in a page's state.
 */
const lastActivityMsBySession = new Map<string, number>();

export const recordActivity = (sessionId: string | null, atMs: number = Date.now()): void => {
  if (sessionId !== null) lastActivityMsBySession.set(sessionId, atMs);
};

export const lastActivityLoggedMs = (sessionId: string | null): number | null =>
  sessionId === null ? null : lastActivityMsBySession.get(sessionId) ?? null;

/** The set an exercise page last confirmed, as the overview's Bottom sprite replays it ([[sprites.bottom-replay]]). */
export type LoggedSet = {
  setId: string;
  // The set's estimated 1RM, for the recent-form reaction; null without one.
  oneRepMaxKg: number | null;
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
  lastLoggedSetBySession.clear();
};
