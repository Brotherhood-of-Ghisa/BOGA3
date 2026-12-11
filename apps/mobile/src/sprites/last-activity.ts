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

export const __resetLastActivityForTests = (): void => lastActivityMsBySession.clear();
