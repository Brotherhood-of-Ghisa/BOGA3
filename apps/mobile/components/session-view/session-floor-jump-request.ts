import { useSyncExternalStore } from 'react';

import { getAccountLocalPreferenceAccountRevision } from '@/src/preferences/account-local';

type Request = { sessionId: string; accountRevision: number; cardId: string };
type FloorMini = Request & { variant: number; visible: boolean };
type FloorMiniState = { pending: Request | null; parked: FloorMini | null };

let state: FloorMiniState = { pending: null, parked: null };
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const read = () => state;

function publish(next: FloorMiniState) {
  state = next;
  listeners.forEach(listener => listener());
}

export const useSessionFloorMini = () => useSyncExternalStore(subscribe, read, read);

/** Hand off one committed picker add to the returning workout, even if the page remounts. */
export function requestSessionFloorJump(sessionId: string, accountRevision: number, cardId: string) {
  if (accountRevision !== getAccountLocalPreferenceAccountRevision()) return;
  const request = { sessionId, accountRevision, cardId };
  publish({ ...state, pending: request });
  return request;
}

export function landSessionFloorMini(request: Request, variant: number): boolean {
  if (state.pending !== request || request.accountRevision !== getAccountLocalPreferenceAccountRevision()) return false;
  publish({ pending: null, parked: { ...request, variant, visible: true } });
  return true;
}

export function dismissSessionFloorMini(expected: FloorMini) {
  if (state.parked === expected) publish({ ...state, parked: { ...expected, visible: false } });
}

export function clearSessionFloorMini(sessionId: string | null, accountRevision: number) {
  const matches = (entry: Request | null) => entry?.sessionId === sessionId && entry.accountRevision === accountRevision;
  const { pending, parked } = state;
  if (matches(pending) || matches(parked)) {
    publish({ pending: matches(pending) ? null : pending, parked: matches(parked) ? null : parked });
  }
}
