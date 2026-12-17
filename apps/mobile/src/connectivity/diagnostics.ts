import type { BackendEvent } from './backend-status';
import type { SyncEventData } from './sync-events';

export type DeviceConnection = 'online' | 'offline' | 'unknown';

export type ConnectionError = { at: number; code: string; source: 'device' | 'groups' | 'sync' };
type EventEntry = { id: number; at: number };
export type ConnectionEvent = EventEntry & (
  | { kind: 'connection'; state: 'online' | 'offline' }
  | { kind: 'error'; error: ConnectionError; operation?: string }
  | { kind: 'backend'; data: BackendEvent }
  | { kind: 'sync'; data: SyncEventData }
);

type Snapshot = {
  device: DeviceConnection;
  deviceSince: number | null;
  lastAttemptAt: number | null;
  lastError: ConnectionError | null;
  groupUnavailable: boolean;
  events: readonly ConnectionEvent[];
};

type GroupRead = { failed: boolean; retry: () => Promise<void> };

export const CONNECTION_EVENT_LIMIT = 100;
export const EMPTY_CONNECTION_DIAGNOSTICS: Snapshot = {
  device: 'unknown', deviceSince: null, lastAttemptAt: null, lastError: null, groupUnavailable: false, events: [],
};

/** Recent diagnostics for the current account. Event details never include row data. */
export function createConnectionDiagnostics(userId: string | null) {
  const listeners = new Set<() => void>();
  const reads = new Set<GroupRead>();
  let sequence = 0;
  let lastSyncSequence = 0;
  let snapshot = EMPTY_CONNECTION_DIAGNOSTICS;
  let lastKnownDevice: Snapshot['device'] = 'unknown';
  let lastKnownAt: number | null = null;

  const publish = (changes: Partial<Snapshot>) => {
    snapshot = { ...snapshot, ...changes };
    listeners.forEach(listener => listener());
  };

  const addEvent = (event: ConnectionEvent, changes: Partial<Snapshot>) => {
    const events = [event, ...snapshot.events].sort((a, b) => b.at - a.at || b.id - a.id);
    publish({ ...changes, events: events.slice(0, CONNECTION_EVENT_LIMIT) });
  };

  const lastErrorChange = (error: ConnectionError | null) =>
    error && (!snapshot.lastError || error.at >= snapshot.lastError.at) ? { lastError: error } : {};

  const reportError = (source: ConnectionError['source'], code: string, operation?: string) => {
    const at = Date.now();
    const error = { at, code, source };
    addEvent({ id: ++sequence, at, kind: 'error', error, operation }, lastErrorChange(error));
  };

  const updateAvailability = () => {
    const groupUnavailable = [...reads].some(read => read.failed);
    if (groupUnavailable !== snapshot.groupUnavailable) publish({ groupUnavailable });
  };

  return {
    userId,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot: () => snapshot,
    setDevice(device: DeviceConnection) {
      if (device === snapshot.device) return false;
      if (device === 'unknown' || device === lastKnownDevice) {
        publish({ device, deviceSince: device === 'unknown' ? null : lastKnownAt });
        return false;
      }
      const reconnected = lastKnownDevice === 'offline' && device === 'online';
      const at = Date.now();
      lastKnownDevice = device;
      lastKnownAt = at;
      addEvent({ id: ++sequence, at, kind: 'connection', state: device }, { device, deviceSince: at });
      return reconnected;
    },
    reportError,
    reportBackend(data: BackendEvent, at: number, seq: number) {
      if (seq <= lastSyncSequence) return;
      lastSyncSequence = seq;
      addEvent({ id: ++sequence, at, kind: 'backend', data }, {});
    },
    reportSync(data: SyncEventData, at: number, seq: number) {
      if (seq <= lastSyncSequence) return;
      lastSyncSequence = seq;
      const code = data.outcome === 'auth-required' ? 'AUTH_REQUIRED' : data.errorCode;
      const error = code ? { at, code, source: 'sync' as const } : null;
      addEvent({ id: ++sequence, at, kind: 'sync', data }, lastErrorChange(error));
    },
    startRead(operation: string) {
      publish({ lastAttemptAt: Date.now() });
      return (code?: string) => { if (code) reportError('groups', code, operation); };
    },
    registerRead(read: GroupRead) {
      reads.add(read);
      updateAvailability();
      return () => {
        reads.delete(read);
        updateAvailability();
      };
    },
    async retryReads() {
      const activeReads = [...reads];
      await Promise.allSettled(activeReads.map(async read => read.retry()));
      return activeReads.length;
    },
  };
}

export type ConnectionDiagnostics = ReturnType<typeof createConnectionDiagnostics>;
