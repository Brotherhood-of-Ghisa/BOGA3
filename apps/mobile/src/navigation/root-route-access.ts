// Which root routes exist right now. The root stack
// (`components/navigation/root-stack.tsx`) lists every root route under one
// `Stack.Protected` group per access level and enables exactly one group, so the
// navigator itself decides where a user can be: when access changes, the routes of
// the old level leave the stack and the router lands on the first route still
// available. The navigator stays mounted throughout. (Unmounting it to show a
// block or a redirect, as the old guard and gate did, reverts the route on
// expo-router 57 and loops the redirect.)
//
// The levels, in priority order:
//
//   1. `sign-in` — auth is configured and the app must route the user to sign-in:
//      no session, or a sync cycle reported "no signed-in user"
//      (`selectShouldRouteToSignIn`).
//   2. `sync-setup` — a signed-in user whose first sync cycle has not drained:
//      only the first-sync block (`/sync-setup`) is reachable. Anything short of a
//      set bootstrap flag keeps the block, so an unexpected gate state fails
//      closed rather than opening data routes.
//   3. `app` — everything else, including an unconfigured local-only build, where
//      no session or first sync can ever exist.

import { useSyncExternalStore } from 'react';

import { AppState } from 'react-native';
import { previewBuild, previewDev } from '@/src/config/preview';
import { getAtlasRecovery } from '@/src/auth/supabase';
import { useAuth } from '@/src/auth';
import { getAuthRequiredSignal, subscribeToAuthRequiredSignal } from '@/src/sync/auth-required-signal';
import {
  getSyncGateStateSnapshot,
  subscribeToSyncGateState,
  type SyncGateStateSnapshot,
} from '@/src/sync/sync-gate-state';
import { isFirstSyncDrained, readSessionUserId } from '@/src/sync/sync-gate-decision';
import { selectShouldRouteToSignIn, type AuthGateSnapshot } from '@/src/sync/use-auth-required-redirect';

export type RootRouteAccess = 'sign-in' | 'sync-setup' | 'app';

/**
 * Whether the first sync has drained for the signed-in account, as the
 * first-sync block sees it: the harness's pinned in-progress state counts as not
 * drained, and so does a store that still holds another account's data.
 */
export const selectFirstSyncDrained = (
  gate: SyncGateStateSnapshot,
  sessionUserId: string | null = null,
): boolean => !gate.forcedProgress && isFirstSyncDrained(gate, sessionUserId);

export const selectRootRouteAccess = (
  auth: AuthGateSnapshot,
  authRequiredSignal: boolean,
  firstSyncDrained: boolean,
): RootRouteAccess => {
  if (selectShouldRouteToSignIn(auth, authRequiredSignal)) {
    return 'sign-in';
  }
  if (!auth.isConfigured || !auth.session || firstSyncDrained) {
    return 'app';
  }
  return 'sync-setup';
};

const noSubscription = () => () => undefined;

// A cached session can retry enrollment, but never opens Preview history.
// Recheck on foreground even if iOS suspended the permission expiry timer.
function usePreviewAccess(owner: string | null) {
  const preview = previewBuild() && !previewDev();
  const recovery = preview ? getAtlasRecovery() : null;
  const subscribe = (notify: () => void) => {
    if (!recovery) return noSubscription();
    const unwatch = recovery.status.subscribe(notify);
    const app = AppState.addEventListener('change', notify);
    return () => { app.remove(); unwatch(); };
  };
  const read = () => !preview || !!recovery?.previewAccess(owner);
  return useSyncExternalStore(preview ? subscribe : noSubscription, read, read);
}

export const useRootRouteAccess = (): RootRouteAccess => {
  const { isConfigured, session } = useAuth();
  const sessionUserId = readSessionUserId(session);
  const authRequiredSignal = useSyncExternalStore(
    subscribeToAuthRequiredSignal,
    getAuthRequiredSignal,
    getAuthRequiredSignal,
  );
  // A boolean, not the snapshot: the bridge republishes the snapshot every poll
  // tick while the flag is null, and the root stack should re-render only when
  // access changes.
  const getFirstSyncDrained = (): boolean =>
    selectFirstSyncDrained(getSyncGateStateSnapshot(), sessionUserId);
  const firstSyncDrained = useSyncExternalStore(subscribeToSyncGateState, getFirstSyncDrained, getFirstSyncDrained);
  const admitted = usePreviewAccess(sessionUserId);
  if (!admitted && !session) return 'sign-in';
  return selectRootRouteAccess({ isConfigured, session }, authRequiredSignal, firstSyncDrained && admitted);
};
