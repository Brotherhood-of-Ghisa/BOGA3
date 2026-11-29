import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import {
  DEFAULT_REPEATING_TIMER_INTERVAL_SECONDS,
  DEFAULT_REST_TIMER_SECONDS,
  MAX_REPEATING_TIMER_INTERVAL_SECONDS,
  MAX_REST_TIMER_SECONDS,
  MIN_REPEATING_TIMER_INTERVAL_SECONDS,
  MIN_REST_TIMER_SECONDS,
} from '../preferences/model';
import { playRepeatingTimerCue, prepareRepeatingTimerAudio, stopRepeatingTimerAudio } from './repeating-timer-native';
import {
  getNextRepeatingTimerCue, getRepeatingTimerProgress, REPEATING_TIMER_PREPARATION_SEC,
  triggerRestCompletionCue, triggerRoundBoundaryCue,
} from './rest-timer';

export type ToolTimerMode = 'repeat' | 'countdown';

const durations = {
  repeat: {
    initial: DEFAULT_REPEATING_TIMER_INTERVAL_SECONDS,
    min: MIN_REPEATING_TIMER_INTERVAL_SECONDS,
    max: MAX_REPEATING_TIMER_INTERVAL_SECONDS,
  },
  countdown: {
    initial: DEFAULT_REST_TIMER_SECONDS,
    min: MIN_REST_TIMER_SECONDS,
    max: MAX_REST_TIMER_SECONDS,
  },
};

type TimerClock = { accumulatedMs: number; startedAtMs: number | null };

function getElapsedMs(clock: TimerClock, nowMs: number) {
  return clock.accumulatedMs + (clock.startedAtMs === null ? 0 : Math.max(0, nowMs - clock.startedAtMs));
}

type TimerSettings = { mode: ToolTimerMode; durationSec: number };

/** A timer owned by one open Tools modal. Its clock and cues never use the workout store. */
export function useToolTimer(mode: ToolTimerMode, open: boolean) {
  const { initial, min, max } = durations[mode];
  const [durationSec, setDurationSec] = useState(initial);
  const [clock, setClock] = useState<TimerClock | null>(null);
  const [nowMs, setNowMs] = useState(Date.now);
  const [cueOwner] = useState(() => Symbol('Tools timer'));
  const elapsedMs = clock ? getElapsedMs(clock, nowMs) : 0;
  const progress = getToolProgress({ mode, durationSec }, elapsedMs);
  const status = getStatus(clock, progress.remainingMs);

  useEffect(() => {
    if (!open || !clock || clock.startedAtMs === null) return;
    prepareRepeatingTimerAudio();
    return runClock(clock, { mode, durationSec }, cueOwner, setNowMs);
  }, [clock, cueOwner, durationSec, mode, open]);

  function primary() {
    const now = Date.now();
    setNowMs(now);
    if (!clock || status === 'completed') {
      setClock({ accumulatedMs: 0, startedAtMs: now });
    } else if (clock.startedAtMs === null) {
      setClock({ ...clock, startedAtMs: now });
    } else {
      setClock({ accumulatedMs: getElapsedMs(clock, now), startedAtMs: null });
    }
  }

  function adjust(deltaSec: number) {
    if (status === 'running' || status === 'paused') return;
    setClock(null);
    setDurationSec(current => Math.max(min, Math.min(max, current + deltaSec)));
  }

  return {
    status, durationSec, min, max, adjust, primary,
    reset: () => setClock(null),
    discard: () => {
      setClock(null);
      setDurationSec(initial);
    },
    round: status === 'ready' ? null : progress.round,
    remainingSec: status === 'ready' ? durationSec : Math.ceil(progress.remainingMs / 1000),
    ringDurationSec: status !== 'ready' && progress.round === 0 ? REPEATING_TIMER_PREPARATION_SEC : durationSec,
  };
}

function getStatus(clock: TimerClock | null, remainingMs: number): 'ready' | 'running' | 'paused' | 'completed' {
  if (!clock) return 'ready';
  if (remainingMs === 0) return 'completed';
  return clock.startedAtMs === null ? 'paused' : 'running';
}

function getToolProgress({ mode, durationSec }: TimerSettings, elapsedMs: number) {
  if (mode === 'repeat') return getRepeatingTimerProgress(elapsedMs, durationSec);
  return { round: null, remainingMs: Math.max(0, durationSec * 1000 - elapsedMs) };
}

function runClock(clock: TimerClock, timer: TimerSettings, owner: symbol, update: (nowMs: number) => void) {
  let timeout: ReturnType<typeof setTimeout> | undefined;

  function schedule(now: number) {
    const elapsedMs = getElapsedMs(clock, now);
    if (getToolProgress(timer, elapsedMs).remainingMs === 0) return;
    const nextTickMs = (Math.floor(elapsedMs / 1000) + 1) * 1000;
    const targetMs = now + nextTickMs - elapsedMs;
    timeout = setTimeout(() => {
      const actualMs = Date.now();
      playTickCue({ timer, elapsedMs, nextTickMs, targetMs, actualMs, owner });
      update(actualMs);
      schedule(actualMs);
    }, targetMs - now);
  }

  function stop() {
    clearTimeout(timeout);
    stopRepeatingTimerAudio(owner);
  }

  const subscription = AppState.addEventListener('change', state => {
    stop();
    if (state === 'active') {
      const now = Date.now();
      update(now);
      schedule(now);
    }
  });
  if (AppState.currentState === 'active') schedule(Date.now());
  return () => {
    subscription.remove();
    stop();
  };
}

function playTickCue({ timer, elapsedMs, nextTickMs, targetMs, actualMs, owner }: {
  timer: TimerSettings; elapsedMs: number; nextTickMs: number; targetMs: number; actualMs: number; owner: symbol;
}) {
  const delayMs = actualMs - targetMs;
  if (timer.mode === 'countdown') {
    if (nextTickMs + delayMs >= timer.durationSec * 1000) {
      triggerRestCompletionCue();
      playRepeatingTimerCue('long', actualMs, owner);
    }
    return;
  }
  if (delayMs > 250) return;
  const cue = getNextRepeatingTimerCue(elapsedMs, timer.durationSec);
  if (cue.elapsedMs === nextTickMs) {
    playRepeatingTimerCue(cue.kind, targetMs, owner);
    if (cue.kind === 'long') triggerRoundBoundaryCue();
  }
}
