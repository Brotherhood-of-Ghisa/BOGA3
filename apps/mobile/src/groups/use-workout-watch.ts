import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { getWorkoutAudience, updateWorkoutWatch } from './api';
import type { WorkoutAudience, WorkoutCheer, WorkoutWatch, WorkoutWatchScope } from './workout-watch-wire';

const WATCH_POLL_MS = 3000;
const WATCH_STALE_MS = 12_000;

const releaseWatch = (scope: WorkoutWatchScope, watchId: string) =>
  void updateWorkoutWatch(scope, 'leave', watchId).catch(() => {
    // A disconnected viewer's lease expires without this request.
  });

/** One live, foreground view. Watch detail never enters the group cache. */
export function useWorkoutWatch(scope: WorkoutWatchScope, online: boolean, reloadSummary: () => Promise<void>) {
  const [watch, setWatch] = useState<WorkoutWatch | null>(null);
  const [joining, setJoining] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attempt = useRef(0);
  const active = useRef<string | null>(null);
  const joinInFlight = useRef(false);
  const cheerInFlight = useRef(false);

  const leave = useCallback(() => {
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

  useFocusEffect(useCallback(() => {
    if (!online) return;
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') leave();
    });
    return () => { subscription.remove(); leave(); };
  }, [leave, online]));

  const join = async () => {
    if (!online || active.current || joinInFlight.current) return;
    const current = ++attempt.current;
    joinInFlight.current = true;
    setJoining(true);
    setError(null);
    try {
      const result = await updateWorkoutWatch(scope, 'join');
      if (attempt.current !== current) {
        if (result) releaseWatch(scope, result.watch_id);
        return;
      }
      if (result) {
        active.current = result.watch_id;
        setWatch(result);
      } else {
        await reloadSummary();
      }
    } catch {
      if (attempt.current === current) setError('Couldn’t start watching. Try again.');
    } finally {
      if (attempt.current === current) {
        joinInFlight.current = false;
        setJoining(false);
      }
    }
  };

  const watchId = watch?.watch_id;
  useEffect(() => {
    if (!watchId || !online) return;
    let reading = false;
    let freshAt = Date.now();
    const disconnected = (message?: string) => {
      leave();
      if (message) setError(message);
      void reloadSummary();
    };
    const refresh = async () => {
      if (active.current !== watchId) return;
      if (Date.now() - freshAt >= WATCH_STALE_MS) {
        disconnected('Live updates stopped. Join again to keep watching.');
        return;
      }
      if (reading) return;
      reading = true;
      try {
        const result = await updateWorkoutWatch(scope, 'refresh', watchId);
        if (active.current !== watchId) return;
        if (!result) {
          disconnected();
          return;
        }
        freshAt = Date.now();
        setWatch(result);
      } catch {
        if (active.current === watchId) disconnected('Live updates stopped. Join again to keep watching.');
      } finally {
        reading = false;
      }
    };
    const timer = setInterval(() => void refresh(), WATCH_POLL_MS);
    return () => clearInterval(timer);
  }, [watchId, online, scope, leave, reloadSummary]);

  const cheer = async (emoji: WorkoutCheer) => {
    if (!watchId || !online || cheerInFlight.current) return;
    cheerInFlight.current = true;
    setSending(true);
    setError(null);
    try {
      await updateWorkoutWatch(scope, 'cheer', watchId, emoji);
    } catch {
      if (active.current === watchId) setError('Couldn’t send the cheer. Try again.');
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
