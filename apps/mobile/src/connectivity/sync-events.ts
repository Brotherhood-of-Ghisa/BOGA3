import { getRecentLogs, subscribeToLogs } from '@/src/logging/buffer';
import type { LogRecord } from '@/src/logging/types';

import type { Writer } from '@/src/auth/atlas-route';
import type { BackendEvent } from './backend-status';

export type SyncEventData = {
  backend?: Writer;
  outcome: string;
  errorCode: string | null;
  errorMessage?: string;
  pushed: number;
  pulled: number;
  durationMs: number;
};

function readSyncEvent(record: LogRecord): SyncEventData | null {
  const context = record.context;
  if (record.source !== 'sync' || record.event !== 'sync.cycle_result' || !context) return null;
  const { outcome, error_code: errorCode, pushed_rows: pushed, pulled_rows: pulled, duration_ms: durationMs } = context;
  if (typeof outcome !== 'string' || (errorCode !== null && typeof errorCode !== 'string')) return null;
  if (typeof pushed !== 'number' || typeof pulled !== 'number' || typeof durationMs !== 'number') return null;
  const errorMessage = publicSyncError(context.exception_message);
  const backend = context.backend;
  return { outcome, errorCode, errorMessage, pushed, pulled, durationMs,
    ...(backend === 'atlas' || backend === 'frankfurt' ? { backend } : {}) };
}

function readBackendEvent(record: LogRecord): BackendEvent | null {
  if (record.source !== 'sync' || record.event !== 'sync.backend' || !record.context) return null;
  const { change, backend, count } = record.context;
  if (backend !== 'atlas' && backend !== 'frankfurt') return null;
  if (change === 'switched' || change === 'paused' || change === 'resumed') return { change, backend };
  if (change === 'recovered' && backend === 'frankfurt' && typeof count === 'number' && Number.isSafeInteger(count) && count > 0) {
    return { change, backend, count };
  }
  return null;
}

/** Pull recognizable transport failures out of the private developer log. */
function publicSyncError(message: unknown) {
  if (typeof message !== 'string') return;
  if (/request timed out/i.test(message)) return 'Request timed out';
  if (/network request failed|failed to fetch/i.test(message)) return 'Network request failed';
}

/** Uses the existing cycle outcome log, with an account filter for both replay and live updates. */
export function subscribeToSyncEvents(
  userId: string,
  onSync: (data: SyncEventData, at: number, seq: number) => void,
  onBackend?: (data: BackendEvent, at: number, seq: number) => void,
) {
  let seen = 0;
  function read() {
    const logs = getRecentLogs();
    for (const log of logs) {
      if (log.seq <= seen || log.userId !== userId) continue;
      const event = readSyncEvent(log);
      if (event) onSync(event, Date.parse(log.createdAt), log.seq);
      const backend = readBackendEvent(log);
      if (backend) onBackend?.(backend, Date.parse(log.createdAt), log.seq);
    }
    seen = logs.at(-1)?.seq ?? seen;
  }
  const unsubscribe = subscribeToLogs(read);
  read();
  return unsubscribe;
}
