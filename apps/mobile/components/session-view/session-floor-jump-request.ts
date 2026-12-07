import { getAccountLocalPreferenceAccountRevision } from '@/src/preferences/account-local';

type Request = { sessionId: string; accountRevision: number; cardId: string; expires: number };

let pending: Request | null = null;

/** Hand off one committed picker add to the returning workout, even if the page remounts. */
export function requestSessionFloorJump(sessionId: string, accountRevision: number, cardId: string) {
  if (accountRevision !== getAccountLocalPreferenceAccountRevision()) return;
  pending = { sessionId, accountRevision, cardId, expires: Date.now() + 3000 };
}

export function takeSessionFloorJump(sessionId: string, accountRevision: number, cardIds: readonly string[]): string | null {
  if (pending && (pending.expires < Date.now() || pending.accountRevision !== accountRevision)) pending = null;
  if (pending?.sessionId !== sessionId || !cardIds.includes(pending.cardId)) return null;
  const { cardId } = pending;
  pending = null;
  return cardId;
}
