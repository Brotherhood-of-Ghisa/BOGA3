export type DeviceConnection = 'online' | 'offline' | 'unknown';

type Event = { id: number; at: number; label: string };

type Snapshot = {
  lastAttemptAt: number | null;
  lastError: string | null;
  groupUnavailable: boolean;
  events: readonly Event[];
};

type GroupRead = { failed: boolean; retry: () => Promise<void> };

const EVENT_LIMIT = 40;

/** In-memory diagnostics for the current account, without request arguments or raw errors. */
export function createConnectionDiagnostics(userId: string | null) {
  const listeners = new Set<() => void>();
  const reads = new Set<GroupRead>();
  let sequence = 0;
  let snapshot: Snapshot = { lastAttemptAt: null, lastError: null, groupUnavailable: false, events: [] };

  const publish = (changes: Partial<Snapshot>) => {
    snapshot = { ...snapshot, ...changes };
    listeners.forEach(listener => listener());
  };

  const log = (label: string, changes: Partial<Snapshot> = {}) => {
    const event = { id: ++sequence, at: Date.now(), label };
    publish({ ...changes, events: [event, ...snapshot.events].slice(0, EVENT_LIMIT) });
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
    log,
    startRead(label: string) {
      log(`${label} requested`, { lastAttemptAt: Date.now() });
      return (code?: string) => {
        if (code) log(`${label} failed · ${code}`, { lastError: code });
        else log(`${label} loaded`);
      };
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
