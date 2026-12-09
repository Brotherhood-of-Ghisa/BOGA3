import { CONNECTION_EVENT_LIMIT, createConnectionDiagnostics } from '@/src/connectivity/diagnostics';
import { subscribeToSyncEvents, type SyncEventData } from '@/src/connectivity/sync-events';
import { __resetLogBufferForTests, pushLog } from '@/src/logging/buffer';
import { buildRecord } from '@/src/logging/record';

const sync: SyncEventData = { outcome: 'converged', errorCode: null, pushed: 4, pulled: 2, durationMs: 300 };

afterEach(() => {
  jest.restoreAllMocks();
  __resetLogBufferForTests();
});

it('tracks when a confirmed device transition happened without inventing one after an unknown reading', () => {
  const now = jest.spyOn(Date, 'now').mockReturnValue(20_000);
  const diagnostics = createConnectionDiagnostics('owner');
  diagnostics.setDevice('online');
  now.mockReturnValue(50_000);
  diagnostics.setDevice('unknown');
  diagnostics.setDevice('online');
  expect(diagnostics.getSnapshot()).toMatchObject({ device: 'online', deviceSince: 20_000, events: [{ state: 'online' }] });

  expect(diagnostics.setDevice('offline')).toBe(false);
  now.mockReturnValue(77_000);
  expect(diagnostics.setDevice('online')).toBe(true);
  expect(diagnostics.getSnapshot()).toMatchObject({ deviceSince: 77_000, events: [
    { state: 'online', at: 77_000 },
    { state: 'offline', at: 50_000 },
    { state: 'online', at: 20_000 },
  ] });
});

it('retains the latest error time and caps the event log after successful cycles', () => {
  const diagnostics = createConnectionDiagnostics('owner');
  diagnostics.reportSync({ ...sync, outcome: 'internal', errorCode: 'INTERNAL' }, 1000, 1);
  for (let index = 2; index <= CONNECTION_EVENT_LIMIT + 2; index += 1) {
    diagnostics.reportSync(sync, index * 1000, index);
  }
  const { lastError, events } = diagnostics.getSnapshot();
  expect(events).toHaveLength(CONNECTION_EVENT_LIMIT);
  expect(events[0]).toMatchObject({ kind: 'sync', at: (CONNECTION_EVENT_LIMIT + 2) * 1000 });
  expect(lastError).toEqual({ at: 1000, source: 'sync', code: 'INTERNAL' });
});

it('replays only the current account’s measured cycles and does not duplicate a replay', () => {
  const diagnostics = createConnectionDiagnostics('owner');
  const append = (userId: string, count: number) => pushLog(buildRecord({
    level: 'info', source: 'sync', event: 'sync.cycle_result', userId,
    context: { outcome: 'converged', error_code: null, pushed_rows: count, pulled_rows: 2, duration_ms: 300 },
  }));
  append('owner', 4);
  append('other', 99);
  subscribeToSyncEvents('owner', diagnostics.reportSync)();
  const stop = subscribeToSyncEvents('owner', diagnostics.reportSync);
  append('owner', 6);
  stop();

  expect(diagnostics.getSnapshot().events).toMatchObject([
    { data: { pushed: 6 } }, { data: { pushed: 4 } },
  ]);
});
