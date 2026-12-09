import { getRecentLogs, subscribeToLogs } from '@/src/logging/buffer';
import type { LogRecord } from '@/src/logging/types';

export type SyncEventData = {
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
  return { outcome, errorCode, errorMessage, pushed, pulled, durationMs };
}

/** Pull recognizable transport failures out of the private developer log. */
function publicSyncError(message: unknown) {
  if (typeof message !== 'string') return;
  if (/request timed out/i.test(message)) return 'Request timed out';
  if (/network request failed|failed to fetch/i.test(message)) return 'Network request failed';
}

/** Uses the existing cycle outcome log, with an account filter for both replay and live updates. */
export function subscribeToSyncEvents(userId: string, onSync: (data: SyncEventData, at: number, seq: number) => void) {
  let seen = 0;
  function read() {
    const logs = getRecentLogs();
    for (const log of logs) {
      if (log.seq <= seen || log.userId !== userId) continue;
      const event = readSyncEvent(log);
      if (event) onSync(event, Date.parse(log.createdAt), log.seq);
    }
    seen = logs.at(-1)?.seq ?? seen;
  }
  const unsubscribe = subscribeToLogs(read);
  read();
  return unsubscribe;
}
