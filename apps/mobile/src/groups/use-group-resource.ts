// Cache-first group read hook (`docs/specs/tech/groups-contract.md`).
//
//   - renders the cached payload for (user, cacheKey) first: on the first
//     render when this app run already read or wrote it, else once SQLite is
//     read; a refresh never hides it behind a loading state;
//   - refreshes on focus, every 30 s while focused, on `refresh()`, and once,
//     after a push for resources that opt in, coalesced per resource
//     (`after-push-refresh.ts`), including a push just before focus;
//   - a resource that is not `active` (a pager page out of view) neither polls
//     nor refreshes on a push; it refreshes when it becomes active;
//   - `offline` is true when the device is offline or the last refresh failed
//     with `NETWORK`; cached data and `lastUpdatedAtMs` stay;
//   - `NOT_FOUND` evicts the entry (plus the group's entries when
//     `evictGroupIdOnNotFound` is set) and surfaces `lostAccess`;
//   - it never throws into render: every failure is a typed `error` state.
//
// Group code never runs inside the sync cycle: this hook only reads
// NetInfo and the local cache and calls the group RPC it is given.

import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect,useRef, useState, useSyncExternalStore } from 'react';

import { bootstrapLocalDataLayer } from '@/src/data/bootstrap';

import { subscribeToAfterPushRefresh } from './after-push-refresh';
import { GroupApiError, isGroupExerciseNotFound, isMeetNotFound, isPredictionMarketNotFound, toGroupApiError } from './api';
import { deleteGroupCacheEntry, deleteRetiredGroupResource, getGroupResourceGeneration, peekGroupCache,
  readGroupCache, retireForbiddenGroupResource, subscribeCompetitionCache, writeGroupCache } from './cache';
import { retireCompetitionAccount } from './competition-cache-retirement';
import { useNetworkOnline } from './use-network-online';
import { trackGroupRead, useGroupReadDiagnostics, useGroupReadRetry } from './use-read-diagnostics';

export const GROUP_RESOURCE_POLL_INTERVAL_MS = 30_000;
export { GROUP_RESOURCE_AFTER_PUSH_REFRESH_MS } from './after-push-refresh';

export type GroupResourceOptions<T> = {
  /** Signed-in user id (`useAuth().user?.id`). Null disables reads and fetches. */
  userId: string | null;
  /** `groupCacheKeys.*`. Null disables reads and fetches. */
  cacheKey: string | null;
  /** The group RPC to run on refresh (an `api.ts` read). */
  fetcher: () => Promise<T>;
  /** On `NOT_FOUND`, also evict this group's entries (`evictGroup`). */
  evictGroupIdOnNotFound?: string | null;
  /** A resource whose server explicitly revokes its payload with FORBIDDEN. */
  evictOnForbidden?: boolean;
  /** Null makes this a focus-only read. */
  pollIntervalMs?: number | null;
  refreshAfterPush?: boolean;
  /**
   * False while the resource is not on screen (a pager page out of view):
   * no poll and no after-push refresh. Becoming true refreshes it, as focus does.
   * Defaults to true.
   */
  active?: boolean;
  /** A preloaded read can opt out of status and retry until its data is in view. */
  diagnosticsActive?: boolean;
};

export type GroupResourceState<T> = {
  data: T | null;
  /** Epoch-ms of the payload in `data` (cache or last successful refresh). */
  lastUpdatedAtMs: number | null;
  /** True once the cache read for the current (user, key) has settled. */
  hydrated: boolean;
  refreshing: boolean;
  offline: boolean;
  /** The latest failure, cleared by the next successful refresh. */
  error: GroupApiError | null;
  /** The last refresh returned `NOT_FOUND`: the caller is no longer a member (or it never existed). */
  lostAccess: boolean;
  /** Pull-to-refresh. Never rejects. */
  refresh: () => Promise<void>;
};

type PostWriteRead = { epoch: number; completed: Promise<void> };

type InternalState<T> = {
  identity: string | null;
  generation: number;
  dataReadEpoch: number;
  data: T | null;
  lastUpdatedAtMs: number | null;
  hydrated: boolean;
  refreshing: boolean;
  networkFailed: boolean;
  error: GroupApiError | null;
  lostAccess: boolean;
  /** `data` is the in-memory mirror's, not yet confirmed by SQLite or a refresh. */
  fromMemory: boolean;
};

const initialState = <T>(identity: string | null, generation: number): InternalState<T> => ({
  identity,
  generation,
  dataReadEpoch: -1,
  data: null,
  lastUpdatedAtMs: null,
  hydrated: false,
  refreshing: false,
  networkFailed: false,
  error: null,
  lostAccess: false,
  fromMemory: false,
});

/** The state a (user, key) starts in: its payload from this app run's cache memory, if any. */
const cachedInitialState = <T>(identity: string | null, generation: number,
  userId: string | null, cacheKey: string | null): InternalState<T> => {
  const entry = identity && userId && cacheKey ? peekGroupCache<T>(cacheKey, userId) : null;
  return entry
    ? { ...initialState<T>(identity, generation), data: entry.payload, lastUpdatedAtMs: entry.fetchedAtMs, hydrated: true, fromMemory: true }
    : initialState<T>(identity, generation);
};

function retireMissingGroupResource({ userId, cacheKey, groupId, error, revokeEntry }: {
  userId: string;
  cacheKey: string;
  groupId: string | null;
  error: GroupApiError;
  revokeEntry: boolean;
}): Promise<void> {
  if (groupId && error.code === 'NOT_FOUND' && !isMeetNotFound(error) &&
      !isPredictionMarketNotFound(error) && !isGroupExerciseNotFound(error)) {
    return retireCompetitionAccount(userId, groupId);
  }
  if (revokeEntry) retireForbiddenGroupResource(userId, cacheKey);
  return bootstrapLocalDataLayer().then(database => {
    if (revokeEntry) deleteRetiredGroupResource(database, userId, cacheKey);
    else deleteGroupCacheEntry(database, cacheKey);
  }).catch(() => undefined);
}

export function useGroupResource<T>({
  userId,
  cacheKey,
  fetcher,
  evictGroupIdOnNotFound = null,
  evictOnForbidden = false,
  pollIntervalMs = GROUP_RESOURCE_POLL_INTERVAL_MS,
  active = true,
  refreshAfterPush = false,
  diagnosticsActive = true,
}: GroupResourceOptions<T>): GroupResourceState<T> & { dataReadEpoch: number; refreshAfterWrite: () => PostWriteRead } {
  const diagnostics = useGroupReadDiagnostics(userId);
  const online = useNetworkOnline();
  const identity = userId && cacheKey ? `${userId}\u0000${cacheKey}` : null;
  const generation = useSyncExternalStore(subscribeCompetitionCache,
    () => getGroupResourceGeneration(userId, cacheKey), () => getGroupResourceGeneration(userId, cacheKey));
  const [state, setState] = useState<InternalState<T>>(() => cachedInitialState(identity,generation,userId,cacheKey));
  // Account, group and disclosure changes hide prior data in this render.
  const visible = state.identity === identity && state.generation === generation
    ? state : cachedInitialState<T>(identity,generation,userId,cacheKey);
  const visibleRef=useRef(visible);
  useLayoutEffect(() => { visibleRef.current=visible; });
  const focusedEpoch=useRef(generation);
  const identityRef = useRef<string | null>(identity);
  const fetcherRef = useRef(fetcher);
  const onlineRef = useRef(online);
  const inFlightRef = useRef<Promise<void> | null>(null);
  const readEpoch = useRef(0);

  useEffect(() => {
    fetcherRef.current = fetcher;
  }, [fetcher]);

  useEffect(() => {
    onlineRef.current = online;
  }, [online]);

  // Hydrate from the cache whenever the (user, key) identity changes.
  useEffect(() => {
    identityRef.current = identity;
    inFlightRef.current = null;
    setState(previous => previous.identity === identity && previous.generation === generation
      ? previous : cachedInitialState<T>(identity,generation,userId,cacheKey));

    if (!userId || !cacheKey || identity === null) {
      setState({ ...initialState<T>(identity,generation), hydrated: true });
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const database = await bootstrapLocalDataLayer();
        const entry = readGroupCache<T>(database, cacheKey, userId);
        if (cancelled) return;
        setState((previous) => {
          if (cancelled || identityRef.current !== identity || getGroupResourceGeneration(userId, cacheKey) !== generation ||
            previous.identity !== identity || previous.generation !== generation) return previous;
          // SQLite wins over the mirror: a store wiped under it has no row.
          if (entry === null && previous.fromMemory) {
            return { ...previous, hydrated: true, data: null, lastUpdatedAtMs: null, fromMemory: false };
          }
          // A refresh that already landed is fresher than the cache: keep it.
          const keepFresher =
            entry === null ||
            (previous.lastUpdatedAtMs !== null && previous.lastUpdatedAtMs >= entry.fetchedAtMs);
          return keepFresher
            ? { ...previous, hydrated: true, fromMemory: false }
            : { ...previous, hydrated: true, data: entry.payload, lastUpdatedAtMs: entry.fetchedAtMs, fromMemory: false };
        });
      } catch (error) {
        if (cancelled) return;
        setState(previous=>{
          if(cancelled || identityRef.current!==identity || getGroupResourceGeneration(userId, cacheKey)!==generation ||
            previous.identity!==identity || previous.generation!==generation) return previous;
          const protocolFailure=previous.lostAccess || previous.error?.invalidPayload || previous.error?.code==='UPDATE_REQUIRED';
          return { ...previous,hydrated: true,error: protocolFailure?previous.error:toGroupApiError(error) };
        });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [identity, userId, cacheKey, generation]);

  const refresh = useCallback((connectionChecked?: true): Promise<void> => {
    if (!userId || !cacheKey || identity === null) {
      return Promise.resolve();
    }
    if (inFlightRef.current) {
      return inFlightRef.current;
    }
    // Known offline: no request; `offline` is already derived from NetInfo.
    if (onlineRef.current === false && connectionChecked !== true) {
      return Promise.resolve();
    }

    const requestGeneration = getGroupResourceGeneration(userId, cacheKey);
    const epoch = readEpoch.current;
    const isCurrent = () => identityRef.current === identity && readEpoch.current === epoch &&
      getGroupResourceGeneration(userId, cacheKey) === requestGeneration;

    const run = (async () => {
      setState((previous) => ({ ...previous, refreshing: true }));

      let payload: T;
      try {
        payload = await trackGroupRead(diagnostics, 'Group data', () => fetcherRef.current());
      } catch (caught) {
        const error = toGroupApiError(caught);
        if (!isCurrent()) return;

        if (error.code === 'UPDATE_REQUIRED' || error.invalidPayload) {
          const cleanup=retireCompetitionAccount(userId);
          if (identityRef.current !== identity) return;
          setState({ ...initialState<T>(identity,getGroupResourceGeneration(userId, cacheKey)),
            hydrated: true, error });
          await cleanup;
          return;
        }

        if (error.code === 'NOT_FOUND' || (evictOnForbidden && error.code === 'FORBIDDEN')) {
          const cleanup = retireMissingGroupResource({ userId, cacheKey, groupId: evictGroupIdOnNotFound, error,
            revokeEntry: evictOnForbidden });
          if (identityRef.current !== identity || readEpoch.current !== epoch) return;
          const publishedGeneration=getGroupResourceGeneration(userId, cacheKey);
          setState(previous=>identityRef.current===identity && getGroupResourceGeneration(userId, cacheKey)===publishedGeneration
            ?{ ...initialState<T>(identity,publishedGeneration),hydrated: true,lostAccess: true,error }:previous);
          await cleanup;
          return;
        }

        setState((previous) => ({
          ...previous,
          refreshing: false,
          networkFailed: error.code === 'NETWORK',
          error,
        }));
        return;
      }

      if (!isCurrent()) return;
      const fetchedAtMs = Date.now();
      try {
        const database = await bootstrapLocalDataLayer();
        if (!isCurrent()) return;
        writeGroupCache(database,{ cacheKey,userId,payload,fetchedAtMs });
        const publishedGeneration=getGroupResourceGeneration(userId, cacheKey);
        setState(previous => {
          if (identityRef.current !== identity || readEpoch.current !== epoch || getGroupResourceGeneration(userId, cacheKey) !== publishedGeneration) return previous;
          return { ...initialState<T>(identity,publishedGeneration),data: payload,dataReadEpoch: epoch,lastUpdatedAtMs: fetchedAtMs,hydrated: true };
        });
      } catch (writeCaught) {
        if (!isCurrent()) return;
        setState(previous => ({ ...previous,refreshing: false,error: toGroupApiError(writeCaught) }));
      }
    })().finally(() => {
      if (inFlightRef.current === run) {
        inFlightRef.current = null;
      }
    });

    inFlightRef.current = run;
    return run;
  }, [diagnostics, identity, userId, cacheKey, evictGroupIdOnNotFound, evictOnForbidden]);

  useGroupReadRetry(diagnostics, refresh, visible.networkFailed,
    active && diagnosticsActive && identity !== null && !visible.error?.invalidPayload && visible.error?.code !== 'UPDATE_REQUIRED');

  // A read started before the write may finish with stale data.
  const refreshAfterWrite = useCallback(() => {
    const epoch = ++readEpoch.current;
    if (inFlightRef.current) {
      inFlightRef.current = null;
      setState(previous => ({ ...previous, refreshing: false }));
    }
    return { epoch, completed: refresh() };
  }, [refresh]);

  useFocusEffect(
    useCallback(() => {
      const changed=focusedEpoch.current !== generation;
      focusedEpoch.current=generation;
      const current=visibleRef.current;
      if (!active || current.error?.invalidPayload || current.error?.code === 'UPDATE_REQUIRED') return;
      if (!changed || current.data === null) void refresh();
      const handle = pollIntervalMs === null ? null : setInterval(() => void refresh(), pollIntervalMs);
      const unsubscribe = refreshAfterPush && identity
        ? subscribeToAfterPushRefresh(identity, () => void refresh()) : undefined;
      return () => {
        if (handle !== null) clearInterval(handle);
        unsubscribe?.();
      };
    }, [refresh, pollIntervalMs, generation, active, refreshAfterPush, identity]),
  );

  return {
    data: visible.data,
    lastUpdatedAtMs: visible.lastUpdatedAtMs,
    hydrated: visible.hydrated,
    refreshing: visible.refreshing,
    offline: online === false || visible.networkFailed,
    error: visible.error,
    lostAccess: visible.lostAccess,
    refresh,
    dataReadEpoch: visible.dataReadEpoch,
    refreshAfterWrite,
  };
}
