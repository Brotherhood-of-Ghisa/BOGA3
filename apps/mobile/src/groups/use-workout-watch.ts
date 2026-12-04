import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { getWorkoutAudience, toGroupApiError, updateWorkoutWatch } from './api';
import { forgetWorkoutWatch, rememberWorkoutWatch, wantsWorkoutWatch, workoutWatchKey } from './workout-watch-intent';
import type { WorkoutAudience, WorkoutCheer, WorkoutWatch, WorkoutWatchScope } from './workout-watch-wire';

const WATCH_POLL_MS = 3000;
const WATCH_STALE_MS = 12_000;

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
  const { code } = toGroupApiError(cause);
  return code === 'NOT_FOUND' || code === 'FORBIDDEN' || code === 'AUTH_REQUIRED';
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
  const freshAt = useRef(0);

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
        freshAt.current = Date.now();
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
    let reading = false;
    const disconnected = (cause?: unknown) => {
      pause();
      if (cause && canNoLongerWatch(cause)) forgetWorkoutWatch(scope);
      setError('Live updates stopped. Try again.');
      void reloadSummary();
    };
    const refresh = async () => {
      if (active.current !== watchId) return;
      if (Date.now() - freshAt.current >= WATCH_STALE_MS) {
        disconnected();
        return;
      }
      if (reading || cheerInFlight.current) return;
      reading = true;
      const revision = cheerRevision.current;
      const isCurrent = () => active.current === watchId && cheerRevision.current === revision;
      try {
        const result = await updateWorkoutWatch(scope, 'refresh', watchId);
        if (!isCurrent()) return;
        if (!result) {
          pause();
          void join(true);
          return;
        }
        freshAt.current = Date.now();
        setWatch(result);
      } catch (cause) {
        if (isCurrent()) disconnected(cause);
      } finally {
        reading = false;
      }
    };
    const timer = setInterval(() => void refresh(), WATCH_POLL_MS);
    return () => clearInterval(timer);
  }, [watchId, online, scope, join, pause, reloadSummary]);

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
        freshAt.current = Date.now();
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

export function useWorkoutAudience(sessionId: string) {
  const [audience, setAudience] = useState<WorkoutAudience | null>(null);
  useFocusEffect(useCallback(() => {
    let generation = 0;
    let reading = false;
    const refresh = async () => {
      if (reading || AppState.currentState === 'background' || AppState.currentState === 'inactive') return;
      reading = true;
      const current = generation;
      try {
        const data = await getWorkoutAudience(sessionId);
        if (current === generation) setAudience(data);
      } catch {
        if (current === generation) setAudience(null);
      } finally {
        reading = false;
      }
    };
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') void refresh();
      else {
        generation++;
        setAudience(null);
      }
    });
    void refresh();
    const timer = setInterval(() => void refresh(), WATCH_POLL_MS);
    return () => {
      generation++;
      clearInterval(timer);
      subscription.remove();
      setAudience(null);
    };
  }, [sessionId]));
  return audience;
}
