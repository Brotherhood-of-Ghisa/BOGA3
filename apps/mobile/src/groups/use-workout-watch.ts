import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { getWorkoutAudience, getWorkoutShareState, toGroupApiError, updateWorkoutWatch } from './api';
import { groupCacheKeys } from './cache';
import { useGroupResource } from './use-group-resource';
import { forgetWorkoutWatch, rememberWorkoutWatch, wantsWorkoutWatch, workoutWatchKey } from './workout-watch-intent';
import { createWorkoutWatchPoll, WORKOUT_AUDIENCE_IDLE_POLL_MS, WORKOUT_WATCH_POLL_MS } from './workout-watch-poll';
import type { WorkoutAudience, WorkoutCheer, WorkoutShareState, WorkoutWatch, WorkoutWatchScope } from './workout-watch-wire';

const SHARE_READ_RETRY_MS = 60_000;
const SHARE_REVALIDATE_MS = 5 * 60_000;

const releaseWatch = (scope: WorkoutWatchScope, watchId: string) =>
  void updateWorkoutWatch(scope, 'leave', watchId).catch(() => {
    // A disconnected viewer's lease expires without this request.
  });

const pendingJoins = new Map<string, Promise<WorkoutWatch | null | undefined>>();

// A late join replaces the earlier server lease. Keep joins ordered even across route remounts.
async function joinWorkoutWatch(scope: WorkoutWatchScope, isCurrent: () => boolean) {
  const key = workoutWatchKey(scope);
  const previous = pendingJoins.get(key);
  const pending = (async () => {
    await previous?.catch(() => undefined);
    if (isCurrent()) return updateWorkoutWatch(scope, 'join');
  })();
  pendingJoins.set(key, pending);
  try {
    return await pending;
  } finally {
    if (pendingJoins.get(key) === pending) pendingJoins.delete(key);
  }
}

function canNoLongerWatch(cause: unknown): boolean {
  const { code, invalidPayload } = toGroupApiError(cause);
  return invalidPayload || code === 'UPDATE_REQUIRED' || code === 'NOT_FOUND' || code === 'FORBIDDEN' || code === 'AUTH_REQUIRED';
}

const foreground = () => AppState.currentState !== 'background' && AppState.currentState !== 'inactive';

/** Keep only the opt-in between visits. The live snapshot and presence belong to the focused view. */
export function useWorkoutWatch(scope: WorkoutWatchScope, online: boolean, reloadSummary: () => Promise<void>) {
  const [watch, setWatch] = useState<WorkoutWatch | null>(null);
  const [joining, setJoining] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attempt = useRef(0);
  const active = useRef<string | null>(null);
  const joinInFlight = useRef(false);
  const cheerInFlight = useRef(false);
  const cheerRevision = useRef(0);

  const pause = useCallback(() => {
    attempt.current++;
    joinInFlight.current = false;
    cheerInFlight.current = false;
    if (active.current) releaseWatch(scope, active.current);
    active.current = null;
    setWatch(null);
    setJoining(false);
    setSending(false);
    setError(null);
  }, [scope]);

  const leave = useCallback(() => {
    forgetWorkoutWatch(scope);
    pause();
  }, [scope, pause]);

  const join = useCallback(async (resume = false) => {
    if (!online || !foreground() || active.current || joinInFlight.current) return;
    const current = ++attempt.current;
    joinInFlight.current = true;
    rememberWorkoutWatch(scope);
    setJoining(true);
    setError(null);
    try {
      const result = await joinWorkoutWatch(scope, () => attempt.current === current);
      if (attempt.current !== current) {
        if (result) releaseWatch(scope, result.watch_id);
        return;
      }
      if (result) {
        active.current = result.watch_id;
        setWatch(result);
      } else {
        forgetWorkoutWatch(scope);
        void reloadSummary();
      }
    } catch (cause) {
      if (attempt.current !== current) return;
      if (canNoLongerWatch(cause)) {
        forgetWorkoutWatch(scope);
        void reloadSummary();
      }
      setError(resume ? 'Couldn’t resume watching. Try again.' : 'Couldn’t start watching. Try again.');
    } finally {
      if (attempt.current === current) {
        joinInFlight.current = false;
        setJoining(false);
      }
    }
  }, [online, scope, reloadSummary]);

  useFocusEffect(useCallback(() => {
    if (!online) return;
    const resume = () => { if (wantsWorkoutWatch(scope)) void join(true); };
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') resume();
      else pause();
    });
    resume();
    return () => { subscription.remove(); pause(); };
  }, [join, pause, scope, online]));

  const watchId = watch?.watch_id;
  useEffect(() => {
    if (!watchId || !online) return;
    const poll = createWorkoutWatchPoll(async () => {
      if (active.current !== watchId) return 'stop';
      if (cheerInFlight.current) return 'success';
      const revision = cheerRevision.current;
      const isCurrent = () => active.current === watchId && cheerRevision.current === revision;
      try {
        const result = await updateWorkoutWatch(scope, 'refresh', watchId);
        if (!isCurrent()) return 'success';
        // Refresh can renew a recently expired lease, so null means this
        // watch has ended. A reopened workout requires a fresh opt-in.
        if (!result) {
          forgetWorkoutWatch(scope);
          active.current = null;
          pause();
          void reloadSummary();
          return 'stop';
        }
        setWatch(result);
        return 'success';
      } catch (cause) {
        if (!isCurrent()) return 'success';
        if (!canNoLongerWatch(cause)) return 'retry';
        forgetWorkoutWatch(scope);
        pause();
        setError('Live updates stopped. Try again.');
        void reloadSummary();
        return 'stop';
      }
    });
    poll.resume();
    return poll.stop;
  }, [watchId, online, scope, pause, reloadSummary]);

  const cheer = async (emoji: WorkoutCheer) => {
    if (!watchId || !online || cheerInFlight.current) return;
    cheerInFlight.current = true;
    cheerRevision.current++;
    setSending(true);
    setError(null);
    try {
      const result = await updateWorkoutWatch(scope, 'cheer', watchId, emoji);
      if (active.current !== watchId) return;
      if (result) {
        setWatch(result);
      } else {
        leave();
        void reloadSummary();
      }
    } catch (cause) {
      if (active.current !== watchId) return;
      if (canNoLongerWatch(cause)) {
        leave();
        void reloadSummary();
      } else {
        setError('Couldn’t send the cheer. Try again.');
      }
    } finally {
      if (active.current === watchId) {
        cheerInFlight.current = false;
        setSending(false);
      }
    }
  };

  return { watch: online ? watch : null, joining, sending, error, join, leave, cheer };
}

function isWorkoutShared(state: WorkoutShareState | null, sessionId: string, startedAtMs: number): boolean {
  if (!state || state.session_id !== sessionId) return false;
  return state.shared || state.membership_periods.some(period =>
    period.joined_at_ms <= startedAtMs && (period.ended_at_ms === null || startedAtMs < period.ended_at_ms));
}

export function useWorkoutShareEligibility(userId: string, sessionId: string, startedAtMs: number): boolean {
  const fetcher = useCallback(() => getWorkoutShareState(sessionId), [sessionId]);
  const { data, error, refresh } = useGroupResource({
    userId, cacheKey: groupCacheKeys.workoutShare, fetcher, pollIntervalMs: null, diagnosticsActive: false,
  });
  const shared = isWorkoutShared(data, sessionId, startedAtMs);
  const shouldRetry = error?.code === 'NETWORK' || (error?.code === 'INTERNAL' && !error.invalidPayload);
  const interval = shouldRetry ? SHARE_READ_RETRY_MS : shared ? SHARE_REVALIDATE_MS : null;
  useFocusEffect(useCallback(() => {
    if (interval === null) return;
    const timer = setInterval(() => { if (foreground()) void refresh(); }, interval);
    return () => clearInterval(timer);
  }, [interval, refresh]));
  return shared;
}

export function useWorkoutAudience(sessionId: string, shared: boolean) {
  const [audience, setAudience] = useState<WorkoutAudience | null>(null);
  useFocusEffect(useCallback(() => {
    if (!shared) return;
    let generation = 0;
    // Nothing is known before the first response, so the first wait is the idle one.
    let watched = false;
    const poll = createWorkoutWatchPoll(async () => {
      const current = generation;
      try {
        const data = await getWorkoutAudience(sessionId);
        if (current === generation) {
          watched = data.viewers.length > 0 || data.cheers.length > 0;
          setAudience(data);
        }
        return 'success';
      } catch (cause) {
        if (current === generation) setAudience(null);
        return canNoLongerWatch(cause) ? 'stop' : 'retry';
      }
    }, true, () => watched ? WORKOUT_WATCH_POLL_MS : WORKOUT_AUDIENCE_IDLE_POLL_MS);
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') poll.resume(true);
      else {
        generation++;
        poll.pause();
        setAudience(null);
      }
    });
    if (foreground()) poll.resume();
    return () => {
      generation++;
      poll.stop();
      subscription.remove();
      setAudience(null);
    };
  }, [sessionId, shared]));
  return shared ? audience : null;
}
