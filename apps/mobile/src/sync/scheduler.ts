// Foreground sync scheduler: a four-state machine that decides WHEN to run a
// sync cycle. It owns exactly one timer handle and exactly two external sources
// of truth — the network reachability projection and the app foreground edge.
//
// The four states are literal so every transition is a table lookup, not a
// chain of conditional branches over a nullable deadline:
//
//   OFFLINE       — no usable network; we never sync; no timer armed.
//   LONG_TIMEOUT  — online and idle; a long safety-backstop timer is ticking.
//   SHORT_TIMEOUT — online and nudged; a short debounce timer is ticking.
//   RUNNING       — a cycle is in flight; no timer armed.
//
// Three external inputs reach the machine (request sync, go online, go offline)
// and two internal events fire as a consequence of state (timer fires, cycle
// ends). The transition tables below are total: every (state, input) pair has
// an explicit outcome.
//
// The short timer is the heart of the design. A "request sync" never restarts
// an already-armed short timer — restarting would only delay the cycle. It only
// pulls a long-armed idle state forward into the short debounce window.

import { AppState, type AppStateStatus } from 'react-native';
import { recoveryEnabled } from '@/src/config/atlas';
import { getAtlasRecovery } from '@/src/auth/supabase';
import { setAtlasTransport } from '@/src/utils/atlas-timing';
import NetInfo, { type NetInfoState } from '@react-native-community/netinfo';

import { logEvent } from '@/src/logging/logEvent';
import { runSyncCycle, type SyncCycleOutcome } from '@/src/sync/cycle';
import { SYNC_VERSION_MISMATCH_MESSAGE } from '@/src/sync/cycle-error-signal';
import { getSyncProgress, type SyncProgress } from '@/src/sync/progress';
import { subscribeToLocalWrites } from '@/src/sync/write-nudge';

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/** The debounce window between a "request sync" arriving and the cycle starting. */
export const SHORT_INTERVAL = 1000;

/** The safety-backstop wait between a cycle ending and the next idle cycle. */
export const LONG_INTERVAL = 60_000;

// -----------------------------------------------------------------------------
// State
// -----------------------------------------------------------------------------

/** The four scheduler states, kept literal so transitions read off a table. */
export type SchedulerStateName = 'OFFLINE' | 'LONG_TIMEOUT' | 'SHORT_TIMEOUT' | 'RUNNING';

/**
 * The current scheduler state plus, when a timer is armed, the absolute epoch-ms
 * deadline that timer is due to fire at. OFFLINE and RUNNING never carry a
 * deadline; the two timeout states always do.
 */
export type SchedulerState =
  | { name: 'OFFLINE' }
  | { name: 'LONG_TIMEOUT'; deadlineMs: number }
  | { name: 'SHORT_TIMEOUT'; deadlineMs: number }
  | { name: 'RUNNING' };

/** The external inputs that drive the machine from outside. */
type ExternalInput = 'request sync' | 'go online' | 'go offline';

/** The internal events that fire as a consequence of the current state. */
type InternalEvent = 'timer fires' | 'cycle ends';

/**
 * Compile-time exhaustiveness guard. Calling this in a switch `default:` makes
 * the TypeScript compiler reject the code if any member of the discriminated
 * union is left unhandled — the unhandled case would not narrow to `never` and
 * the call would fail to type-check. At runtime it throws, so an impossible
 * state reached via untyped boundaries is loud rather than silently ignored.
 */
const assertNever = (value: never): never => {
  throw new Error(`Unhandled scheduler state: ${JSON.stringify(value)}`);
};

// -----------------------------------------------------------------------------
// Module-scoped machine state
//
// There is exactly one timer handle in the system at a time. The network
// projection is the latest NetInfo `isConnected` report, kept three-valued so
// "not reported yet" is never confused with "reported offline"; the machine
// only ever asks whether it is 'online' (consulted at cycle-end to decide
// whether to re-arm the backstop or fall back to OFFLINE).
// -----------------------------------------------------------------------------

/**
 * The latest NetInfo `isConnected` report: 'unknown' until NetInfo has reported
 * a determined value (the listener's first event lands asynchronously after
 * start, and `isConnected` itself is `null` while NetInfo is still
 * undetermined), then 'online' / 'offline'. The machine treats anything but
 * 'online' as not-online, so it still starts OFFLINE; the surfacing layer shows
 * the offline state only for a real 'offline' report.
 */
export type NetworkProjection = 'unknown' | 'online' | 'offline';

let state: SchedulerState = { name: 'OFFLINE' };
let timerHandle: ReturnType<typeof setTimeout> | null = null;

let networkProjection: NetworkProjection = 'unknown';

/** Whether the machine may consider itself online: only a real `isConnected === true`. */
const isOnline = (): boolean => networkProjection === 'online';

// The most recent cycle's failure, or null if the latest cycle succeeded. A
// thrown (structural) cycle records its message here; a returned retryable
// error records its code; an auth-required outcome leaves it untouched (it is
// surfaced through the dedicated auth-required signal, not as an error); and a
// converged cycle clears it. This is the read-only signal the status surface
// shows as the error state — it never changes the machine's behaviour.
let lastCycleError: string | null = null;

// The wall-clock time (epoch ms) at which the most recent cycle CONVERGED (real
// success/progress), or null if none has yet. A retryable error, an
// auth-required outcome, and a thrown structural error all leave this untouched
// so a non-converged cycle is never reported as a successful sync. This is the
// "last successful sync" the status surface displays.
let lastSuccessAtMs: number | null = null;

let netInfoUnsubscribe: (() => void) | null = null;
let appStateSubscription: { remove: () => void } | null = null;
let localWriteUnsubscribe: (() => void) | null = null;
let previousAppState: AppStateStatus | string | null | undefined = AppState.currentState;

// -----------------------------------------------------------------------------
// Logging
// -----------------------------------------------------------------------------

/**
 * Records one state transition with the triggering event, the from-state, the
 * to-state, the deadline of any newly armed timer, and a millisecond timestamp.
 * Logging is fire-and-forget — it never blocks or fails a transition.
 */
const logTransition = (
  event: ExternalInput | InternalEvent,
  fromState: SchedulerStateName,
  toState: SchedulerState,
): void => {
  void logEvent({
    level: 'debug',
    source: 'sync',
    event: 'sync_scheduler_transition',
    context: {
      trigger: event,
      from: fromState,
      to: toState.name,
      armedDeadlineMs:
        toState.name === 'LONG_TIMEOUT' || toState.name === 'SHORT_TIMEOUT'
          ? toState.deadlineMs
          : null,
      timestampMs: Date.now(),
    },
  });
};

/**
 * Records an event the machine deliberately ignored: a (state, trigger) pair
 * that the transition tables map to no-op. These are meaningful — for instance
 * the short-debounce-window "request sync" that intentionally does NOT restart
 * the timer is the heart of the design, and seeing it in the logs confirms the
 * coalescing is working rather than that an input was lost.
 */
const logIgnoredEvent = (
  trigger: ExternalInput | InternalEvent,
  fromState: SchedulerStateName,
): void => {
  void logEvent({
    level: 'debug',
    source: 'sync',
    event: 'sync_scheduler_ignored_event',
    context: {
      trigger,
      state: fromState,
      timestampMs: Date.now(),
    },
  });
};

/**
 * Records a cycle that ended in a non-converged outcome (or, defensively, by an
 * escaped throw). The settle logic treats a failed cycle identically to a clean
 * one (the long backstop is the only retry path), but the outcome itself — an
 * auth-required / internal / FK-violation classification or a transport failure
 * — is meaningful signal that was previously easy to lose.
 */
const logCycleError = (error: unknown): void => {
  void logEvent({
    level: 'warn',
    source: 'sync',
    event: 'sync_scheduler_cycle_error',
    message: 'Sync cycle ended with an error; the long backstop will retry.',
    context: {
      error: String(error),
      timestampMs: Date.now(),
    },
  });
};

// -----------------------------------------------------------------------------
// Timer plumbing
// -----------------------------------------------------------------------------

/** Cancels the single armed timer, if any. */
const cancelTimer = (): void => {
  if (timerHandle !== null) {
    clearTimeout(timerHandle);
    timerHandle = null;
  }
};

/**
 * Arms the single timer for the given interval and returns the absolute deadline
 * so the new state can record it. Any previously armed timer is cancelled first
 * so there is never more than one outstanding handle.
 */
const armTimer = (intervalMs: number): number => {
  cancelTimer();
  timerHandle = setTimeout(() => {
    timerHandle = null;
    handleInternal('timer fires');
  }, intervalMs);
  return Date.now() + intervalMs;
};

/** Moves the machine to a new state and logs the transition. */
const transitionTo = (
  event: ExternalInput | InternalEvent,
  next: SchedulerState,
): void => {
  const fromState = state.name;
  state = next;
  logTransition(event, fromState, next);
};

// -----------------------------------------------------------------------------
// The cycle leg
// -----------------------------------------------------------------------------

/**
 * Runs one cycle to completion, then settles the machine per the internal-event
 * table: a cycle that ends while online re-arms the long backstop; one that
 * ends while offline falls back to OFFLINE. The settle path does NOT distinguish
 * outcome — every cycle is just the cycle ending, and the long backstop is the
 * only retry path (no per-error backoff).
 *
 * What the outcome DOES drive is the observable health the status surface reads.
 * The cycle returns a single explicit {@link SyncCycleOutcome} for every path
 * (it never throws); only a genuinely converged cycle records the last-success
 * time and clears the error. A non-converged outcome — including a recoverable
 * INTERNAL failure or a structural FK violation — records the error and leaves
 * `lastSuccessAtMs` untouched, so a failed cycle can never read as a fresh
 * success while dirty rows pile up. (The `.catch` is a defensive backstop: the
 * cycle classifies its own throws, so this only fires if something escapes the
 * cycle body entirely, and it is treated as a non-success failure too.)
 */
const startCycle = (): void => {
  void runSyncCycle()
    .then((outcome) => {
      if (outcome === 'converged') {
        // Real convergence/progress with a valid session: record the success
        // time and clear any earlier failure so the status surface reflects a
        // healthy latest cycle.
        lastSuccessAtMs = Date.now();
        lastCycleError = null;
        return;
      }
      // A classified non-converged outcome: surface it as the latest error state
      // and DO NOT advance the last-success time. The failure stays visible in
      // the status surface until a later cycle actually converges.
      lastCycleError = describeOutcome(outcome);
      logCycleError(outcome);
    })
    .catch((error: unknown) => {
      // Defensive: the cycle classifies its own throws into an outcome, so this
      // path means something escaped the cycle body entirely. Treat it as a
      // non-success failure — record it for the status surface and leave the
      // last-success time untouched — rather than ever settling it as success.
      lastCycleError = error instanceof Error ? error.message : String(error);
      logCycleError(error);
    })
    .finally(() => {
      handleInternal('cycle ends');
    });
};

/**
 * A short, human-readable message for a non-converged outcome, retained as the
 * latest error state the status surface shows. Kept terse and free of internal
 * tokens; the gate renders its own user-facing copy from the error code signal.
 */
const describeOutcome = (outcome: Exclude<SyncCycleOutcome, 'converged'>): string => {
  switch (outcome) {
    case 'auth-required':
      return 'Sync needs you to sign in again.';
    case 'fk-violation':
      return 'Sync could not reconcile your data (structural conflict).';
    case 'update-required':
      return SYNC_VERSION_MISMATCH_MESSAGE;
    case 'internal':
      return 'Sync did not complete; it will retry automatically.';
    default:
      return 'Sync did not complete; it will retry automatically.';
  }
};

// -----------------------------------------------------------------------------
// Internal-event transition table (timer fires / cycle ends)
// -----------------------------------------------------------------------------

const handleInternal = (event: InternalEvent): void => {
  switch (state.name) {
    case 'OFFLINE':
      // No timer armed and no cycle running: neither internal event reaches here
      // in normal operation, and if it does there is nothing to do.
      logIgnoredEvent(event, state.name);
      return;

    case 'LONG_TIMEOUT':
    case 'SHORT_TIMEOUT':
      if (event === 'timer fires') {
        // The debounce / backstop window elapsed: start a cycle.
        transitionTo(event, { name: 'RUNNING' });
        startCycle();
        return;
      }
      // A cycle cannot end while we are in a timeout state.
      logIgnoredEvent(event, state.name);
      return;

    case 'RUNNING':
      if (event === 'cycle ends') {
        if (isOnline()) {
          const deadlineMs = armTimer(LONG_INTERVAL);
          transitionTo(event, { name: 'LONG_TIMEOUT', deadlineMs });
        } else {
          cancelTimer();
          transitionTo(event, { name: 'OFFLINE' });
        }
        return;
      }
      // The timer is never armed while RUNNING, so "timer fires" cannot reach here.
      logIgnoredEvent(event, state.name);
      return;

    default:
      // Exhaustiveness guard: if a state is added to the union without a case
      // above, this fails to type-check.
      return assertNever(state);
  }
};

// -----------------------------------------------------------------------------
// External-input transition table (request sync / go online / go offline)
// -----------------------------------------------------------------------------

const handleExternal = (input: ExternalInput): void => {
  switch (state.name) {
    case 'OFFLINE':
      if (input === 'go online') {
        const deadlineMs = armTimer(SHORT_INTERVAL);
        transitionTo(input, { name: 'SHORT_TIMEOUT', deadlineMs });
        return;
      }
      // request sync / go offline: no-op while offline.
      logIgnoredEvent(input, state.name);
      return;

    case 'LONG_TIMEOUT':
      if (input === 'request sync') {
        // Pull the idle backstop forward into the debounce window.
        const deadlineMs = armTimer(SHORT_INTERVAL);
        transitionTo(input, { name: 'SHORT_TIMEOUT', deadlineMs });
        return;
      }
      if (input === 'go offline') {
        cancelTimer();
        transitionTo(input, { name: 'OFFLINE' });
        return;
      }
      // go online: already online, no-op.
      logIgnoredEvent(input, state.name);
      return;

    case 'SHORT_TIMEOUT':
      if (input === 'go offline') {
        cancelTimer();
        transitionTo(input, { name: 'OFFLINE' });
        return;
      }
      // request sync: the short timer is already armed; restarting it would only
      // DELAY the cycle, so this is a deliberate no-op. go online: already
      // online, no-op.
      logIgnoredEvent(input, state.name);
      return;

    case 'RUNNING':
      // Every external input is a no-op while a cycle is in flight. The cycle
      // drains both ends, so an edit landing mid-cycle is picked up by the
      // cycle's own iteration; the cycle-ends transition re-arms afterwards.
      logIgnoredEvent(input, state.name);
      return;

    default:
      // Exhaustiveness guard: if a state is added to the union without a case
      // above, this fails to type-check.
      return assertNever(state);
  }
};

// -----------------------------------------------------------------------------
// NetInfo wiring
//
// A single listener projects NetInfo `isConnected` to the three-valued network
// projection and emits "go online" / "go offline" only when the machine's view
// of it — online iff `isConnected === true` — CHANGES. We key off
// `isConnected` (a usable link) rather than `isInternetReachable` (a probe to a
// connectivity-check host): the probe is `null` on the iOS simulator and `false`
// behind a captive portal or where the probe host is blocked, so keying off it
// would strand a connected user who can actually reach the backend on the
// offline branch forever. The sync cycle's own success/failure is the authority
// on whether the backend is reachable — a cycle that fails on a dead link is
// caught and retried on the long backstop, not treated as "online" forever. The
// initial projection is 'unknown', so the machine starts OFFLINE and waits for
// the first `isConnected === true` before considering itself online — but the
// surfacing layer does not claim "offline" until NetInfo actually reports
// `isConnected === false`.
// -----------------------------------------------------------------------------

const projectNetInfoState = (netState: NetInfoState): NetworkProjection => {
  if (netState.isConnected === true) {
    return 'online';
  }
  if (netState.isConnected === false) {
    return 'offline';
  }
  // `null`: NetInfo has not determined the link state yet.
  return 'unknown';
};

const handleNetInfoState = (netState: NetInfoState): void => {
  const wasOnline = isOnline();
  setAtlasTransport(netState.type);
  networkProjection = projectNetInfoState(netState);
  const nowOnline = isOnline();
  if (nowOnline === wasOnline) {
    // No change in the machine's online view: a reachability-probe flip, a VPN
    // handoff, a still-null/false reachability while the link stays up, or an
    // unknown -> offline report (already OFFLINE) all collapse to nothing here.
    // The projection itself is still recorded so the surfacing layer can tell
    // "not reported yet" from "reported offline".
    return;
  }

  handleExternal(nowOnline ? 'go online' : 'go offline');
};

// -----------------------------------------------------------------------------
// AppState wiring
//
// The foreground edge (background -> active) emits "request sync". An
// active -> background transition and every `inactive` transition are no-ops.
// -----------------------------------------------------------------------------

const handleAppStateChange = (nextAppState: AppStateStatus): void => {
  const wasBackground = previousAppState === 'background';
  previousAppState = nextAppState;

  if (wasBackground && nextAppState === 'active') {
    // The state machine has a single entry point with no per-source distinction
    // — a foreground edge feeds the same "request sync" as a repo write. We log
    // the source here so a foreground-triggered sync is distinguishable in the
    // logs from a write-triggered one without forking the machine input.
    void logEvent({
      level: 'debug',
      source: 'sync',
      event: 'sync_scheduler_foreground_sync_requested',
      context: { timestampMs: Date.now() },
    });
    handleExternal('request sync');
  }
};

// -----------------------------------------------------------------------------
// Local-write wiring
//
// A committed repo mutation feeds the same single "request sync" entry point as
// the foreground edge and the cold-launch nudge. The data layer fires the nudge
// through the `write-nudge` emitter rather than importing the scheduler, which
// would close an import cycle (scheduler -> cycle -> data -> scheduler). We log
// the source here so a write-triggered sync is distinguishable in the logs from
// a foreground-triggered one without forking the machine input.
// -----------------------------------------------------------------------------

const handleLocalWrite = (): void => {
  void logEvent({
    level: 'debug',
    source: 'sync',
    event: 'sync_scheduler_write_sync_requested',
    context: { timestampMs: Date.now() },
  });
  handleExternal('request sync');
};

// -----------------------------------------------------------------------------
// Public surface
// -----------------------------------------------------------------------------

/**
 * The single external entry point. An edit, the app foreground edge, or the
 * cold-launch trigger all call this. Whether it does anything depends on the
 * current state per the external-input table — in OFFLINE it is a no-op.
 */
export const requestSync = (): void => {
  handleExternal('request sync');
};

/**
 * Wires the NetInfo and AppState listeners and arms the initial state (OFFLINE).
 * Idempotent: a second call with the listeners already wired is a no-op so a
 * double-mount cannot stack subscriptions.
 */
export const startSyncScheduler = (): void => {
  if (netInfoUnsubscribe !== null) {
    return;
  }

  state = { name: 'OFFLINE' };
  networkProjection = 'unknown';
  lastCycleError = null;
  lastSuccessAtMs = null;
  previousAppState = AppState.currentState;

  // Wire the network and foreground listeners. In a healthy build these calls
  // do not throw. A throw means a genuinely broken build (e.g. a missing native
  // module), which would leave sync permanently dead. We log the failure as an
  // error for observability and then re-throw so the failure surfaces at boot
  // rather than silently disabling sync. The caller (the root layout's
  // bootstrap effect) propagates it.
  try {
    netInfoUnsubscribe = NetInfo.addEventListener(handleNetInfoState);
    appStateSubscription = AppState.addEventListener('change', handleAppStateChange);
    // Subscribe the same single entry point to post-commit repo-write nudges.
    // This is an in-process emitter (not a native listener), so it cannot throw
    // for a broken-native-module reason; it sits inside the same try only so a
    // partially-wired start still tears down cleanly.
    localWriteUnsubscribe = subscribeToLocalWrites(handleLocalWrite);
    if (recoveryEnabled()) getAtlasRecovery()?.watch(requestSync);
  } catch (error) {
    void logEvent({
      level: 'error',
      source: 'sync',
      event: 'sync_scheduler_start_failed',
      message: 'Sync scheduler listeners could not be wired.',
      context: { error: String(error) },
    });
    throw error;
  }
};

/**
 * Tears down both listeners and cancels any armed timer. Leaves the machine in
 * OFFLINE so a subsequent start begins from a clean slate.
 */
export const stopSyncScheduler = (): void => {
  if (recoveryEnabled()) getAtlasRecovery()?.stop();
  cancelTimer();

  if (netInfoUnsubscribe !== null) {
    netInfoUnsubscribe();
    netInfoUnsubscribe = null;
  }

  if (appStateSubscription !== null) {
    appStateSubscription.remove();
    appStateSubscription = null;
  }

  if (localWriteUnsubscribe !== null) {
    localWriteUnsubscribe();
    localWriteUnsubscribe = null;
  }

  state = { name: 'OFFLINE' };
};

/**
 * The production read of the scheduler's observable state. This is the single
 * shared accessor every consumer uses to learn how sync is doing — there is no
 * parallel read path. It is purely a snapshot getter: reading it never advances
 * the machine, fires a cycle, or mutates any state.
 *
 * It returns:
 *  - `state`: the current four-state machine state (with any armed deadline).
 *  - `online`: whether the latest NetInfo report was `isConnected === true`.
 *  - `network`: the three-valued projection ('unknown' until NetInfo reports a
 *    determined `isConnected`), for surfaces that must not present an
 *    unreported network as offline.
 *  - `lastCycleError`: the most recent cycle's failure message, or null when
 *    the latest cycle ended cleanly (or none has run yet).
 *  - `lastSuccessAtMs`: epoch-ms of the most recent clean cycle, or null.
 *  - `progress`: the first-sync progress snapshot (phase + monotonic counters),
 *    with `offline` overridden from the live network projection so a stale
 *    producer snapshot can never report the wrong network state. `offline` is
 *    true only once NetInfo has reported `isConnected === false`; an unknown
 *    network (before NetInfo's first determined report) is not offline.
 */
export const getSchedulerStatus = (): {
  state: SchedulerState;
  online: boolean;
  network: NetworkProjection;
  lastCycleError: string | null;
  lastSuccessAtMs: number | null;
  progress: SyncProgress;
} => {
  const progress = getSyncProgress();
  return {
    state,
    online: isOnline(),
    network: networkProjection,
    lastCycleError,
    lastSuccessAtMs,
    progress: { ...progress, offline: networkProjection === 'offline' },
  };
};

/**
 * Test-only inspector exposing the current state (and any armed deadline) plus
 * whether the machine considers itself online. Lets the unit suite walk the transition tables
 * cell-by-cell without reaching into module internals.
 */
export const __getSchedulerStateForTests = (): {
  state: SchedulerState;
  online: boolean;
  timerArmed: boolean;
} => ({
  state,
  online: isOnline(),
  timerArmed: timerHandle !== null,
});
