/**
 * When each session last logged a set, for the sprite sleep rule
 * ([[sprites.placement]]). The exercise page remounts per exercise, so the time
 * lives here for the app's run, not in a page's state.
 */
const lastSetMsBySession = new Map<string, number>();

export const recordSetLogged = (sessionId: string | null, atMs: number = Date.now()): void => {
  if (sessionId !== null) lastSetMsBySession.set(sessionId, atMs);
};

export const lastSetLoggedMs = (sessionId: string | null): number | null =>
  sessionId === null ? null : lastSetMsBySession.get(sessionId) ?? null;

export const __resetLastSetsForTests = (): void => lastSetMsBySession.clear();
