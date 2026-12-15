import { getSignedInUserId } from '@/src/auth/session-user';
import { withLocalDataLock } from '@/src/sync/account-wipe';
import { subscribeToBodyWeightContext } from '@/src/bodyweight/invalidation';
/**
 * Whole-cycle coverage with a stubbed server:
 *
 *  - Convergence: a server that hands back one new row on the first pull and is
 *    empty thereafter drives the cycle to terminate after two PULL/PUSH/PULL
 *    rounds (one that moved a row, one quiet round confirming convergence).
 *  - AUTH_REQUIRED: a server that returns the no-JWT envelope makes the cycle
 *    return cleanly without mutating SQLite and without throwing.
 *  - FK_VIOLATION: a server that rejects a push with the structural-error token
 *    makes the cycle return the 'fk-violation' outcome (non-retriable) and raise
 *    the gate error code, while leaving dirty bits set.
 *
 * The cycle's only outbound dependency is the Supabase RPC, stubbed here.
 */

import { eq } from 'drizzle-orm';

import { setLoggingUserId } from '@/src/logging/currentUser';
import type { LogEventParams } from '@/src/logging/logEvent';
import { __resetClockForTests, PRIMARY_RUNTIME_STATE_ID } from '@/src/data/clock';
import { exerciseSets, gyms, sessionExercises, sessions, syncRuntimeState } from '@/src/data/schema';
import { CURRENT_APP_VERSION } from '@/src/data/exercise-catalog-seeds';
// Bound to the stubbed bootstrap/supabase modules below; babel-jest hoists the
// jest.mock calls above every import so the cycle resolves the stubs.
import {
  __resetAuthRequiredSignalForTests,
  getAuthRequiredSignal,
  markAuthRequired,
} from '@/src/sync/auth-required-signal';
import {
  __resetCycleErrorSignalForTests,
  getCycleErrorCode,
} from '@/src/sync/cycle-error-signal';
import { BATCH_CAP, runSyncCycle, type WireEntity } from '@/src/sync/cycle';
import { getLastRowsPushedAtMs, subscribeToRowsPushed } from '@/src/sync/push-signal';

import {
  createInMemoryDatabase,
  type InMemoryDatabaseFixture,
  type InMemoryTestDatabase,
} from './helpers/in-memory-db';

const mockBootstrapState: { database: InMemoryTestDatabase | null } = { database: null };
const mockLogEvent = jest.fn<Promise<void>, [LogEventParams]>(() => Promise.resolve());

jest.mock('@/src/data/bootstrap', () => ({
  bootstrapLocalDataLayer: jest.fn(async () => {
    if (!mockBootstrapState.database) {
      throw new Error('Test database not initialised');
    }
    return mockBootstrapState.database;
  }),
}));

const mockRpc = jest.fn();
let mockVersionedPull = false;
const mockNotificationSession = jest.fn();

// The cycle selects the RPC schema before dispatching: `client.schema(...).rpc(...)`.
// Both the `.schema(name).rpc(...)` path and a bare `.rpc(...)` resolve to the
// same spy so the existing call assertions are unaffected.
jest.mock('@/src/auth/supabase', () => ({
  getRequiredSupabaseMobileClient: jest.fn(() => ({
    ...jest.requireActual('./helpers/sync-cycle-mocks').syncRpcClient(mockRpc, mockVersionedPull),
    auth: { getSession: mockNotificationSession },
  })),
}));

jest.mock('@/src/logging/logEvent', () => ({
  logEvent: (params: LogEventParams) => mockLogEvent(params),
}));

let fixture: InMemoryDatabaseFixture;
let database: InMemoryTestDatabase;

beforeEach(() => {
  __resetClockForTests();
  __resetAuthRequiredSignalForTests();
  __resetCycleErrorSignalForTests();
  fixture = createInMemoryDatabase();
  database = fixture.database;
  database.insert(syncRuntimeState).values({
    id: PRIMARY_RUNTIME_STATE_ID,
    appliedSeedMigrationAppVersion: CURRENT_APP_VERSION,
  }).run();
  mockBootstrapState.database = database;
  mockRpc.mockReset();
  jest.mocked(getSignedInUserId).mockResolvedValue(null);
  mockVersionedPull = false;
  mockNotificationSession.mockReset();
  mockNotificationSession.mockResolvedValue({ data: { session: null }, error: null });
  mockLogEvent.mockReset();
  mockLogEvent.mockResolvedValue(undefined);
});

afterEach(() => {
  fixture.close();
  mockBootstrapState.database = null;
  __resetClockForTests();
  __resetAuthRequiredSignalForTests();
  __resetCycleErrorSignalForTests();
});

const emptyPage = { entities: [], next_cursor: null, has_more: false };
const pushOk = { data: { ok: true, server_received_at: '2026-05-29T10:00:00.000Z' }, error: null };

const gymEntity = (id: string, ms: number) => ({
  type: 'gyms',
  id,
  client_updated_at_ms: ms,
  fields: {
    name: `Server ${id}`,
    latitude: null,
    longitude: null,
    coordinate_accuracy_m: null,
    coordinates_updated_at: null,
    created_at: ms,
    updated_at: ms,
    deleted_at: null,
  },
});

const orphanSessionEntity = (id: string, ms: number): WireEntity => ({
  type: 'sessions',
  id,
  client_updated_at_ms: ms,
  fields: {
    gym_id: 'missing-gym',
    status: 'active',
    started_at: ms,
    completed_at: null,
    duration_sec: null,
    created_at: ms,
    updated_at: ms,
    deleted_at: null,
  },
});

const markBootstrapDone = () => {
  database
    .insert(syncRuntimeState)
    .values({ id: PRIMARY_RUNTIME_STATE_ID, bootstrapCompletedAt: new Date(1_700_000_000_000) })
    .onConflictDoUpdate({
      target: syncRuntimeState.id,
      set: { bootstrapCompletedAt: new Date(1_700_000_000_000) },
    })
    .run();
};

const readPullCursorJson = (): Record<string, unknown> => {
  const row = database
    .select({ pullCursor: syncRuntimeState.pullCursor })
    .from(syncRuntimeState)
    .where(eq(syncRuntimeState.id, PRIMARY_RUNTIME_STATE_ID))
    .get();
  const raw = row?.pullCursor;
  if (!raw) {
    return {};
  }
  return (typeof raw === 'string' ? JSON.parse(raw) : raw) as Record<string, unknown>;
};

describe('cycle convergence', () => {
  it('terminates after one row arrives and a later pull is empty', async () => {
    // Layer-0 pull #1 returns one gym; every subsequent pull is empty and every
    // push acks. The cycle should converge without spinning to the round guard.
    let layer0Pulls = 0;
    mockRpc.mockImplementation(async (name: string, args: { layer?: number }) => {
      if (name === 'sync_pull') {
        if (args.layer === 0) {
          layer0Pulls += 1;
          if (layer0Pulls === 1) {
            return {
              data: {
                entities: [gymEntity('gym-server', 100)],
                next_cursor: { server_received_at: '2026-05-29T10:00:00.000Z', owner_user_id: 'u', type: 'gyms', id: 'gym-server' },
                has_more: false,
              },
              error: null,
            };
          }
        }
        return { data: emptyPage, error: null };
      }
      return pushOk;
    });

    const rowsPushed = jest.fn();
    const unsubscribe = subscribeToRowsPushed(rowsPushed);
    await expect(runSyncCycle()).resolves.toBe('converged');
    unsubscribe();

    // A cycle that pushed nothing tells no server-derived reader to refresh.
    expect(rowsPushed).not.toHaveBeenCalled();
    expect(getLastRowsPushedAtMs()).toBeNull();

    // The single server row landed locally and clean.
    const row = database.select().from(gyms).where(eq(gyms.id, 'gym-server')).get();
    expect(row?.name).toBe('Server gym-server');
    expect(row?.localDirty).toBe(false);

    // On a fresh, never-bootstrapped store the cycle runs the first-sign-in
    // bootstrapper before its convergence loop. The bootstrapper's first full
    // pull absorbs layer-0 pull #1 (the one carrying the server row), so the
    // convergence loop opens with everything already local: one quiet round of a
    // before-pull (#2) and an after-pull (#3) confirms convergence and the loop
    // exits on that first quiet round. Layer-0 pull count is therefore 3 (1
    // bootstrap + 2 convergence).
    expect(layer0Pulls).toBe(3);
  });

  it('pushes a locally dirty row and clears it on ack during convergence', async () => {
    database.insert(gyms).values({ id: 'gym-local', name: 'Local', localDirty: true, localUpdatedAtMs: 50 }).run();

    const pushedBatches: unknown[] = [];
    mockRpc.mockImplementation(async (name: string, args: { entities?: unknown[] }) => {
      if (name === 'sync_pull') {
        return { data: emptyPage, error: null };
      }
      pushedBatches.push(args.entities);
      return pushOk;
    });

    const rowsPushed = jest.fn();
    const unsubscribe = subscribeToRowsPushed(rowsPushed);
    await runSyncCycle();
    unsubscribe();

    expect(pushedBatches.length).toBeGreaterThanOrEqual(1);
    // Once, at the end of the cycle, however many push legs sent rows.
    expect(rowsPushed).toHaveBeenCalledTimes(1);
    const row = database.select().from(gyms).where(eq(gyms.id, 'gym-local')).get();
    expect(row?.localDirty).toBe(false);
  });
});

describe('convergence loop quietness and the absent round cap', () => {
  it('treats a no-op re-pull as quiet and converges without a wasted round', async () => {
    // The server hands the SAME already-applied gym back on the first
    // convergence pull (a benign echo the device already holds at an equal
    // timestamp). Quietness now counts rows actually CHANGED, not rows the server
    // returned, so that no-op reads as quiet and the loop exits on the first
    // round. The old "count rows received" heuristic would have read the no-op as
    // motion and spun a second, pointless round.
    let layer0Pulls = 0;
    mockRpc.mockImplementation(async (name: string, args: { layer?: number }) => {
      if (name === 'sync_pull') {
        if (args.layer === 0) {
          layer0Pulls += 1;
          // Same gym on the first two layer-0 pulls (bootstrap full-pull #1, then
          // convergence before-pull #2); empty thereafter. The second delivery is
          // a no-op because the row is already local at the same timestamp.
          if (layer0Pulls <= 2) {
            return {
              data: {
                entities: [gymEntity('gym-echo', 100)],
                next_cursor: { server_received_at: '2026-05-29T10:00:00.000Z', owner_user_id: 'u', type: 'gyms', id: 'gym-echo' },
                has_more: false,
              },
              error: null,
            };
          }
        }
        return { data: emptyPage, error: null };
      }
      return pushOk;
    });

    await expect(runSyncCycle()).resolves.toBe('converged');

    const row = database.select().from(gyms).where(eq(gyms.id, 'gym-echo')).get();
    expect(row?.localDirty).toBe(false);

    // 3 layer-0 pulls: bootstrap #1 (applies the gym), convergence before-pull #2
    // (re-delivers it as a no-op → 0 changed → quiet), after-pull #3 (empty). The
    // received-counting heuristic would have read pull #2 as motion and run a
    // second round (5 layer-0 pulls).
    expect(layer0Pulls).toBe(3);
  });

  it('drains a long fresh stream and converges without a round cap truncating it', async () => {
    // The server hands back a fresh, distinct, strictly-newer row on each of the
    // first STREAM_LEN layer-0 pulls, then goes empty. Every such pull CHANGES a
    // row (a new insert), so no round is quiet until the stream stops. The old
    // 5-round cap bounded the loop to ~10 layer-0 convergence pulls and would have
    // force-returned 'converged' partway through, stranding the tail; with no cap
    // the loop follows the whole stream.
    const STREAM_LEN = 12;
    let layer0Pulls = 0;
    mockRpc.mockImplementation(async (name: string, args: { layer?: number }) => {
      if (name === 'sync_pull') {
        if (args.layer === 0) {
          layer0Pulls += 1;
          if (layer0Pulls <= STREAM_LEN) {
            const n = layer0Pulls;
            return {
              data: {
                entities: [gymEntity(`gym-churn-${n}`, 100 + n)],
                next_cursor: { server_received_at: `2026-05-29T10:00:${String(n).padStart(2, '0')}.000Z`, owner_user_id: 'u', type: 'gyms', id: `gym-churn-${n}` },
                has_more: false,
              },
              error: null,
            };
          }
        }
        return { data: emptyPage, error: null };
      }
      return pushOk;
    });

    await expect(runSyncCycle()).resolves.toBe('converged');

    // Every streamed row landed locally — the loop followed the full stream past
    // where the old 5-round cap would have stopped (it would have left only the
    // first 11). The bootstrapper did not seed (the first pull returned a row).
    const allGyms = database.select().from(gyms).all();
    expect(allGyms).toHaveLength(STREAM_LEN);
    expect(
      database.select().from(gyms).where(eq(gyms.id, `gym-churn-${STREAM_LEN}`)).get(),
    ).toBeDefined();
  });
});

describe('AUTH_REQUIRED handling', () => {
  it('returns cleanly with no SQLite mutation when the pull RPC reports no JWT', async () => {
    database.insert(gyms).values({ id: 'gym-local', name: 'Local', localDirty: true, localUpdatedAtMs: 50 }).run();

    mockRpc.mockImplementation(async () => ({
      data: { error: { code: 'AUTH_REQUIRED', message: 'requires an authenticated JWT' } },
      error: null,
    }));

    await expect(runSyncCycle()).resolves.toBe('auth-required');

    // Dirty bit untouched; nothing pulled.
    const row = database.select().from(gyms).where(eq(gyms.id, 'gym-local')).get();
    expect(row?.localDirty).toBe(true);
    expect(row?.localUpdatedAtMs).toBe(50);
    expect(database.select().from(sessions).all()).toHaveLength(0);
    // The no-JWT outcome is surfaced as the route-to-sign-in signal, not an error.
    expect(getAuthRequiredSignal()).toBe(true);
  });

  it('returns cleanly when the push RPC raises the no-JWT token', async () => {
    database.insert(gyms).values({ id: 'gym-local', name: 'Local', localDirty: true, localUpdatedAtMs: 50 }).run();

    mockRpc.mockImplementation(async (name: string) => {
      if (name === 'sync_pull') {
        return { data: emptyPage, error: null };
      }
      return { data: null, error: { code: 'P0001', message: 'AUTH_REQUIRED: sync_push requires an authenticated user' } };
    });

    await expect(runSyncCycle()).resolves.toBe('auth-required');

    const row = database.select().from(gyms).where(eq(gyms.id, 'gym-local')).get();
    expect(row?.localDirty).toBe(true);
    expect(getAuthRequiredSignal()).toBe(true);
  });

  it('lowers a previously raised auth-required signal once a cycle converges with a session', async () => {
    // A prior unauthenticated cycle left the signal raised.
    markAuthRequired();
    expect(getAuthRequiredSignal()).toBe(true);

    mockRpc.mockImplementation(async (name: string) => {
      if (name === 'sync_pull') {
        return { data: emptyPage, error: null };
      }
      return pushOk;
    });

    await runSyncCycle();

    // The authenticated cycle converged, so the route layer should stop routing
    // the user to sign-in.
    expect(getAuthRequiredSignal()).toBe(false);
  });
});

describe('FK_VIOLATION handling', () => {
  it('returns the fk-violation outcome, raises the gate error code, and leaves dirty bits set', async () => {
    database.insert(gyms).values({ id: 'gym-local', name: 'Local', localDirty: true, localUpdatedAtMs: 50 }).run();

    mockRpc.mockImplementation(async (name: string) => {
      if (name === 'sync_pull') {
        return { data: emptyPage, error: null };
      }
      return { data: null, error: { code: 'P0001', message: 'FK_VIOLATION: parent not found' } };
    });

    // The cycle no longer throws: a structural FK violation is classified into a
    // single returned outcome so the scheduler and the gate read one consistent
    // view. It still surfaces as an error + Retry in the gate via the error code.
    await expect(runSyncCycle()).resolves.toBe('fk-violation');
    expect(getCycleErrorCode()).toBe('FK_VIOLATION');

    const row = database.select().from(gyms).where(eq(gyms.id, 'gym-local')).get();
    expect(row?.localDirty).toBe(true);
  });

  it('classifies and logs a pull-side local FK failure without advancing the failed layer cursor', async () => {
    fixture.close();
    fixture = createInMemoryDatabase({ foreignKeys: true });
    database = fixture.database;
    mockBootstrapState.database = database;
    markBootstrapDone();

    const failedCursor = {
      server_received_at: '2026-05-29T10:00:00.000Z',
      owner_user_id: 'u',
      type: 'sessions',
      id: 'sess-orphan',
    };
    let servedOrphan = false;
    mockRpc.mockImplementation(async (name: string, args: { layer?: number }) => {
      if (name === 'sync_pull') {
        // sessions live in Layer 3 under the session planning topology.
        if (args.layer === 3 && !servedOrphan) {
          servedOrphan = true;
          return {
            data: {
              entities: [orphanSessionEntity('sess-orphan', 100)],
              next_cursor: failedCursor,
              has_more: false,
            },
            error: null,
          };
        }
        return { data: emptyPage, error: null };
      }
      return pushOk;
    });

    await expect(runSyncCycle()).resolves.toBe('fk-violation');

    expect(getCycleErrorCode()).toBe('LOCAL_FK_VIOLATION');
    expect(database.select().from(sessions).where(eq(sessions.id, 'sess-orphan')).get()).toBeUndefined();
    expect(readPullCursorJson()).not.toHaveProperty('3');
    expect(mockLogEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        level: 'error',
        source: 'database',
        event: 'sync.pull_local_fk_violation',
        context: expect.objectContaining({
          layer: 3,
          entity_types: ['sessions'],
          row_count: 1,
          operation: 'pull_page_apply',
          error_code: 'LOCAL_FK_VIOLATION',
          exception_message: expect.stringMatching(/foreign key/i),
        }),
      }),
    );
  });

  it('does not let pull FK diagnostic logging replace the original sync error', async () => {
    fixture.close();
    fixture = createInMemoryDatabase({ foreignKeys: true });
    database = fixture.database;
    mockBootstrapState.database = database;
    markBootstrapDone();
    mockLogEvent.mockRejectedValueOnce(new Error('log insert failed'));

    mockRpc.mockImplementation(async (name: string, args: { layer?: number }) => {
      if (name === 'sync_pull') {
        if (args.layer === 3) {
          return {
            data: {
              entities: [orphanSessionEntity('sess-orphan', 100)],
              next_cursor: {
                server_received_at: '2026-05-29T10:00:00.000Z',
                owner_user_id: 'u',
                type: 'sessions',
                id: 'sess-orphan',
              },
              has_more: false,
            },
            error: null,
          };
        }
        return { data: emptyPage, error: null };
      }
      return pushOk;
    });

    await expect(runSyncCycle()).resolves.toBe('fk-violation');
    expect(getCycleErrorCode()).toBe('LOCAL_FK_VIOLATION');
  });

  it('returns the internal outcome and raises the gate error code on a transport error', async () => {
    database.insert(gyms).values({ id: 'gym-local', name: 'Local', localDirty: true, localUpdatedAtMs: 50 }).run();

    mockRpc.mockImplementation(async (name: string) => {
      if (name === 'sync_pull') {
        return { data: emptyPage, error: null };
      }
      return { data: null, error: { code: '500', message: 'network blip' } };
    });

    await expect(runSyncCycle()).resolves.toBe('internal');
    expect(getCycleErrorCode()).toBe('INTERNAL');

    const row = database.select().from(gyms).where(eq(gyms.id, 'gym-local')).get();
    expect(row?.localDirty).toBe(true);
  });

  it('restarts the round and converges when the arbitration recovery pull changes rows', async () => {
    database.insert(gyms).values({ id: 'gym-local', name: 'Local', localDirty: true, localUpdatedAtMs: 50 }).run();

    let pushAttempts = 0;
    let winnerDelivered = false;
    mockRpc.mockImplementation(async (name: string, args: { layer?: number }) => {
      if (name === 'sync_pull') {
        if (args.layer === 0 && pushAttempts === 1 && !winnerDelivered) {
          winnerDelivered = true;
          return {
            data: {
              entities: [gymEntity('gym-winner', 100)],
              next_cursor: { server_received_at: '2026-05-29T10:00:00.000Z', owner_user_id: 'u', type: 'gyms', id: 'gym-winner' },
              has_more: false,
            },
            error: null,
          };
        }
        return { data: emptyPage, error: null };
      }
      pushAttempts += 1;
      if (pushAttempts === 1) {
        return {
          data: null,
          error: { code: 'P0001', message: 'BLOCK_ALREADY_ATTACHED: duplicate key value violates unique constraint' },
        };
      }
      return pushOk;
    });

    await expect(runSyncCycle()).resolves.toBe('converged');
    expect(winnerDelivered).toBe(true);
    expect(pushAttempts).toBeGreaterThanOrEqual(2);
    expect(database.select().from(gyms).where(eq(gyms.id, 'gym-winner')).get()).toBeDefined();
    expect(database.select().from(gyms).where(eq(gyms.id, 'gym-local')).get()?.localDirty).toBe(false);
  });

  it('stops arbitration retries and returns internal outcome when recovery pull makes no progress', async () => {
    database.insert(sessions).values({ id: 'sess-1', startedAt: new Date(100), localDirty: true, localUpdatedAtMs: 50 }).run();

    let pushAttempts = 0;
    mockRpc.mockImplementation(async (name: string) => {
      if (name === 'sync_pull') {
        return { data: emptyPage, error: null };
      }
      if (name === 'sync_push') {
        pushAttempts += 1;
        return {
          data: null,
          error: {
            code: 'P0001',
            message: 'BLOCK_ALREADY_ATTACHED: duplicate key value violates unique constraint',
          },
        };
      }
      return { data: null, error: null };
    });

    await expect(runSyncCycle()).resolves.toBe('internal');
    expect(getCycleErrorCode()).toBe('INTERNAL');
    // Must NOT have spun in an infinite retry loop: attempted push once, recovery pull changed 0, stopped
    expect(pushAttempts).toBe(1);
  });
});

describe('structured cycle-result logging', () => {
  const cycleResultLogs = (): LogEventParams[] =>
    mockLogEvent.mock.calls.map(([params]) => params).filter((p) => p.event === 'sync.cycle_result');

  it('logs a converged result at info with a null error code', async () => {
    mockRpc.mockImplementation(async (name: string) => {
      if (name === 'sync_pull') {
        return { data: emptyPage, error: null };
      }
      return pushOk;
    });

    await runSyncCycle();

    const logs = cycleResultLogs();
    expect(logs).toHaveLength(1);
    expect(logs[0].level).toBe('info');
    expect(logs[0].source).toBe('sync');
    expect(logs[0].context).toMatchObject({ outcome: 'converged', error_code: null });
    // A clean cycle carries no exception message.
    expect(logs[0].context).not.toHaveProperty('exception_message');
  });

  it.each(['converged', 'internal'] as const)('counts successful transfers across batches and pages on %s', async outcome => {
    database.insert(gyms).values(Array.from({ length: BATCH_CAP + 1 }, (_, id) =>
      ({ id: `pending-${id}`, name: `Local ${id}`, localDirty: true, localUpdatedAtMs: 50 }))).run();
    let pulls = 0;
    let pushes = 0;
    mockRpc.mockImplementation(async (name: string, args: { layer?: number }) => {
      if (name === 'sync_push') {
        pushes += 1;
        return outcome === 'internal' && pushes === 2
          ? { data: null, error: { code: '500', message: 'network blip' } }
          : pushOk;
      }
      if (args.layer !== 0 || pulls >= 2) return { data: emptyPage, error: null };
      pulls += 1;
      const id = `received-${pulls}`;
      return { data: {
        entities: [gymEntity(id, 100)],
        next_cursor: { server_received_at: '2026-05-29T10:00:00.000Z', owner_user_id: 'u', type: 'gyms', id },
        has_more: pulls === 1,
      }, error: null };
    });

    await expect(runSyncCycle()).resolves.toBe(outcome);
    const reports = cycleResultLogs();
    expect(reports).toHaveLength(1);
    expect(reports[0].context).toMatchObject({
      outcome, pulled_rows: 2, pushed_rows: outcome === 'converged' ? BATCH_CAP + 1 : BATCH_CAP,
      duration_ms: expect.any(Number),
    });
  });

  it('logs an auth-required result at warn with no exception message', async () => {
    mockRpc.mockImplementation(async () => ({
      data: { error: { code: 'AUTH_REQUIRED', message: 'requires an authenticated JWT' } },
      error: null,
    }));

    await runSyncCycle();

    const logs = cycleResultLogs();
    expect(logs).toHaveLength(1);
    expect(logs[0].level).toBe('warn');
    expect(logs[0].context).toMatchObject({ outcome: 'auth-required', error_code: null });
    expect(logs[0].context).not.toHaveProperty('exception_message');
  });

  it('logs a retryable result at warn with the INTERNAL code and a sanitized message', async () => {
    database.insert(gyms).values({ id: 'gym-local', name: 'Local', localDirty: true, localUpdatedAtMs: 50 }).run();
    mockRpc.mockImplementation(async (name: string) => {
      if (name === 'sync_pull') {
        return { data: emptyPage, error: null };
      }
      return { data: null, error: { code: '500', message: 'network blip' } };
    });

    await runSyncCycle();

    const logs = cycleResultLogs();
    expect(logs).toHaveLength(1);
    expect(logs[0].level).toBe('warn');
    expect(logs[0].context).toMatchObject({
      outcome: 'internal',
      error_code: 'INTERNAL',
      exception_message: expect.stringContaining('network blip'),
    });
  });

  it('keeps a result anonymous after sign-out clears the initiating account’s logging mirror', async () => {
    const owner = 'signing-out';
    jest.mocked(getSignedInUserId).mockResolvedValue(owner);
    mockNotificationSession.mockResolvedValue({ data: { session: { user: { id: owner }, access_token: 'test' } } });
    database.update(syncRuntimeState).set({ accountUserId: owner }).run();
    setLoggingUserId(owner);
    mockRpc.mockImplementation(async () => {
      setLoggingUserId(null);
      return { data: null, error: { code: '500', message: 'Old account request detail' } };
    });

    try {
      await expect(runSyncCycle()).resolves.toBe('internal');
      const [report] = cycleResultLogs();
      expect(report).toMatchObject({ userId: null, context: { outcome: 'internal', error_code: 'INTERNAL' } });
      expect(report.context).not.toHaveProperty('exception_message');
    } finally {
      setLoggingUserId(null);
      jest.mocked(getSignedInUserId).mockResolvedValue(null);
    }
  });

  it('logs a structural result at error with the FK code when the cycle classifies a FK failure', async () => {
    database.insert(gyms).values({ id: 'gym-local', name: 'Local', localDirty: true, localUpdatedAtMs: 50 }).run();
    mockRpc.mockImplementation(async (name: string) => {
      if (name === 'sync_pull') {
        return { data: emptyPage, error: null };
      }
      return { data: null, error: { code: 'P0001', message: 'FK_VIOLATION: parent not found' } };
    });

    await expect(runSyncCycle()).resolves.toBe('fk-violation');

    const logs = cycleResultLogs();
    expect(logs).toHaveLength(1);
    expect(logs[0].level).toBe('error');
    expect(logs[0].context).toMatchObject({
      outcome: 'fk-violation',
      error_code: 'FK_VIOLATION',
    });
  });

  it('does not let a cycle-result logging failure mask a converged result', async () => {
    // The result log insert rejects; the cycle must still resolve converged.
    mockLogEvent.mockRejectedValueOnce(new Error('log insert failed'));
    mockRpc.mockImplementation(async (name: string) => {
      if (name === 'sync_pull') {
        return { data: emptyPage, error: null };
      }
      return pushOk;
    });

    await expect(runSyncCycle()).resolves.toBe('converged');
  });
});


describe('required app update', () => {
  it.each(['transport', 'envelope'])('preserves pending writes and cursors for a %s rejection', async kind => {
    markBootstrapDone();
    database.insert(gyms).values({ id: 'update-pending', name: 'Offline gym', localDirty: true, localUpdatedAtMs: 50 }).run();
    const before = database.select().from(syncRuntimeState).get();
    mockRpc.mockResolvedValue(kind === 'transport'
      ? { data: null, error: { message: 'UPDATE_REQUIRED: Update BoGa to continue syncing.' } }
      : { data: { error: { code: 'UPDATE_REQUIRED', message: 'Update BoGa to continue syncing.' } }, error: null });
    await expect(runSyncCycle()).resolves.toBe('update-required');
    expect(getCycleErrorCode()).toBe('UPDATE_REQUIRED');
    expect(database.select().from(gyms).where(eq(gyms.id, 'update-pending')).get()?.localDirty).toBe(true);
    expect(database.select().from(syncRuntimeState).get()?.pullCursor).toEqual(before?.pullCursor);
    expect(mockRpc).toHaveBeenCalledTimes(1);
  });
});

it('refreshes dated projections after a committed pull even if the following push fails', async () => {
  markBootstrapDone();
  database.insert(gyms).values({ id: 'pending', name: 'Pending', localDirty: true, localUpdatedAtMs: 100 }).run();
  const changed = jest.fn();
  const unsubscribe = subscribeToBodyWeightContext(changed);
  let served = false;
  mockRpc.mockImplementation(async (name: string, args: { layer?: number }) => {
    if (name !== 'sync_pull') return { data: null, error: { message: 'Network unavailable' } };
    if (args.layer === 5 && !served) {
      served = true;
      return { data: { ...emptyPage, entities: [{ type: 'body_weight_measurements', id: 'r', client_updated_at_ms: 100,
        fields: { weight_kg: 80, measured_at: 1000,
          created_at: 1000, updated_at: 1000, deleted_at: null } }] }, error: null };
    }
    return { data: emptyPage, error: null };
  });
  try {
    await runSyncCycle();
    expect(served).toBe(true);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(database.select().from(gyms).get()?.localDirty).toBe(true);
  } finally { unsubscribe(); }
});

it('confirms only after quiet convergence, keeps the local-data lock, and ignores acknowledgement failure', async () => {
  markBootstrapDone();
  database.update(syncRuntimeState).set({ accountUserId: 'notification-user' }).where(eq(syncRuntimeState.id, PRIMARY_RUNTIME_STATE_ID)).run();
  database.insert(sessions).values({ id: 'notify-completed', status: 'completed', startedAt: new Date(10), completedAt: new Date(20),
    localDirty: true, localUpdatedAtMs: 50 }).run();
  jest.mocked(getSignedInUserId).mockResolvedValue('notification-user');
  mockNotificationSession.mockResolvedValue({ data: { session: { user: { id: 'notification-user' }, access_token: 'notification-bearer' } }, error: null });
  let release!: (value: unknown) => void;
  let started!: () => void;
  const acknowledging = new Promise<void>(resolve => { started = resolve; });
  mockRpc.mockImplementation((name: string) => {
    if (name === 'sync_pull') return Promise.resolve({ data: emptyPage, error: null });
    if (name === 'sync_push') return Promise.resolve(pushOk);
    return { abortSignal: () => ({ setHeader: () => {
      if (name === 'notification_pending_completions') return Promise.resolve({ data: { session_ids: ['notify-completed'], next_session_id: null }, error: null });
      started(); return new Promise(resolve => { release = resolve; });
    } }) };
  });
  const cycle = runSyncCycle();
  await acknowledging;
  expect(database.select().from(sessions).where(eq(sessions.id, 'notify-completed')).get()?.localDirty).toBe(false);
  const names = mockRpc.mock.calls.map(call => call[0]);
  expect(names.indexOf('notification_pending_completions')).toBeGreaterThan(names.lastIndexOf('sync_pull'));
  let enteredAfterLock = false;
  const afterLock = withLocalDataLock(async () => { enteredAfterLock = true; });
  await Promise.resolve(); expect(enteredAfterLock).toBe(false);
  release({ data: null, error: { message: 'network unavailable' }, status: 0 });
  await expect(cycle).resolves.toBe('converged');
  await afterLock; expect(enteredAfterLock).toBe(true);
  expect(getCycleErrorCode()).toBeNull();
});


describe.each([false, true])('sync call counts (versioned = %s)', versioned => {
  it('measures one idle scheduler tick and one logged set in the real cycle', async () => {
    markBootstrapDone();
    mockVersionedPull = versioned;
    let serverVersion = '1';
    mockRpc.mockImplementation(async (name: string, args: VersionedRequest) => {
      if (name === 'sync_pull_layers') {
        return versionedPages(serverVersion, args);
      }
      if (name === 'sync_pull') return { data: emptyPage, error: null };
      const before = serverVersion;
      serverVersion = '2';
      return pushVersion(before, serverVersion);
    });
    database.insert(sessions).values({ id: 'workout', status: 'active', startedAt: new Date(10) }).run();
    database.insert(sessionExercises).values({ id: 'bench', sessionId: 'workout', orderIndex: 0, name: 'Bench' }).run();

    // Complete capability discovery and the one-time replay ahead of the idle tick.
    await expect(runSyncCycle()).resolves.toBe('converged');
    mockRpc.mockClear();
    await expect(runSyncCycle()).resolves.toBe('converged');
    expect(syncRequests()).toEqual(versioned ? ['sync_pull_layers'] : Array(12).fill('sync_pull'));

    mockRpc.mockClear();
    database.insert(exerciseSets).values({
      id: 'logged', sessionExerciseId: 'bench', orderIndex: 0, weightValue: '80', repsValue: '8',
      localUpdatedAtMs: 100, localDirty: true,
    }).run();
    await expect(runSyncCycle()).resolves.toBe('converged');
    expect(database.select().from(exerciseSets).get()?.localDirty).toBe(false);
    expect(syncRequests()).toEqual(versioned
      ? ['sync_pull_layers', 'sync_push']
      : [...Array(6).fill('sync_pull'), 'sync_push', ...Array(18).fill('sync_pull')]);
    if (versioned) expect(readPullCursorJson()).toHaveProperty('applied_version', '2');
  });
});

const syncRequests = () => mockRpc.mock.calls.map(([name]) => name).filter(name => name.startsWith('sync_'));

const pushVersion = (before: string, after: string) => ({
  data: { ok: true, version_before: before, version_after: after, version_needs_pull: false },
  error: null,
});

const gymPage = (id: string) => ({
  entities: [gymEntity(id, 200)],
  has_more: false,
  next_cursor: { id, type: 'gyms', owner_user_id: 'u', server_received_at: '2026-12-14T12:00:00Z' },
});

type VersionedRequest = { known_version?: string; expected_version?: string; cursors: Record<string, unknown> };

const versionedPages = (
  version: string,
  request: Pick<Partial<VersionedRequest>, 'known_version' | 'cursors'>,
  changed: Record<string, unknown> = {},
) => ({
  data: {
    version,
    unchanged: request.known_version === version || undefined,
    merge_sequence: 0,
    merge_conflict_count: 0,
    pages: Object.fromEntries(Object.keys(request.cursors ?? {}).map(layer => [layer, changed[layer] ?? emptyPage])),
  },
  error: null,
});

describe('version-aware cycle', () => {
  beforeEach(() => {
    markBootstrapDone();
    mockVersionedPull = true;
  });

  it('replays a legacy cursor once to recover a row that committed behind it', async () => {
    const missed = gymPage('missed-by-legacy');
    const ahead = { ...missed.next_cursor, server_received_at: '2026-12-14T13:00:00Z' };
    database.update(syncRuntimeState).set({ pullCursor: { 0: ahead } as never }).run();
    mockRpc.mockImplementation(async (_name: string, args: VersionedRequest) =>
      versionedPages('3', args, { 0: missed }));
    await expect(runSyncCycle()).resolves.toBe('converged');
    expect(mockRpc).toHaveBeenCalledWith('sync_pull_layers', expect.objectContaining({ cursors: { 0: null, 1: null,
      2: null, 3: null, 4: null, 5: null } }));
    expect(database.select().from(gyms).get()?.id).toBe('missed-by-legacy');
    mockRpc.mockClear();
    await expect(runSyncCycle()).resolves.toBe('converged');
    expect(mockRpc).toHaveBeenCalledWith('sync_pull_layers', expect.objectContaining({
      known_version: '3', cursors: expect.objectContaining({ 0: missed.next_cursor }),
    }));
    expect(readPullCursorJson()).toHaveProperty('0', missed.next_cursor);
  });

  it('drains another device’s write committed between the check and push', async () => {
    database.insert(gyms).values({ id: 'my-gym', name: 'Mine', localDirty: true, localUpdatedAtMs: 101 }).run();
    let version = '4';
    mockRpc.mockImplementation(async (name: string, args: VersionedRequest) => {
      if (name === 'sync_push') {
        version = '6';
        return pushVersion('5', '6');
      }
      return versionedPages(version, args, version === '6' ? { 0: gymPage('other-device') } : {});
    });
    await expect(runSyncCycle()).resolves.toBe('converged');
    expect(syncRequests()).toEqual(['sync_pull_layers', 'sync_push', 'sync_pull_layers']);
    expect(database.select().from(gyms).where(eq(gyms.id, 'other-device')).get()?.name).toBe('Server other-device');
    expect(readPullCursorJson()).toHaveProperty('applied_version', '6');
  });

  it('fetches a new remote version on an idle cycle after an agent write', async () => {
    mockRpc.mockImplementation(async (_name: string, request: VersionedRequest) => versionedPages('7', request));
    await expect(runSyncCycle()).resolves.toBe('converged');
    mockRpc.mockClear();
    mockRpc.mockImplementation(async (_name: string, request: VersionedRequest) =>
      versionedPages('8', request, { 0: gymPage('agent-gym') }));
    await expect(runSyncCycle()).resolves.toBe('converged');
    expect(syncRequests()).toEqual(['sync_pull_layers']);
    expect(mockRpc).toHaveBeenCalledWith('sync_pull_layers', expect.objectContaining({ known_version: '7' }));
    expect(database.select().from(gyms).get()?.id).toBe('agent-gym');
  });

  it('restarts a paginated snapshot from committed cursors when the version changes', async () => {
    const first = gymPage('first-page');
    const next = gymPage('during-drain');
    let requests = 0;
    mockRpc.mockImplementation(async (_name: string, args: VersionedRequest) => {
      requests += 1;
      if (requests === 1) return versionedPages('2', args, {
        0: { ...first, has_more: true },
        3: { ...emptyPage, entities: [orphanSessionEntity('discarded-prefetch', 200)] },
      });
      if (requests === 2) {
        expect(args).toMatchObject({ expected_version: '2', cursors: { 0: first.next_cursor } });
        expect(Object.keys(args.cursors)).toEqual(['0']);
        expect(readPullCursorJson()).not.toHaveProperty('applied_version');
        return { data: { version: '3', restart: true, pages: {} }, error: null };
      }
      expect(args.cursors).toMatchObject({ 0: first.next_cursor, 5: null });
      return versionedPages('3', args, { 0: next });
    });
    await expect(runSyncCycle()).resolves.toBe('converged');
    expect(syncRequests()).toEqual(Array(3).fill('sync_pull_layers'));
    expect(database.select().from(gyms).all().map(row => row.id).sort()).toEqual(['during-drain', 'first-page']);
    expect(readPullCursorJson()).toHaveProperty('applied_version', '3');
    expect(mockLogEvent).toHaveBeenCalledWith(expect.objectContaining({
      event: 'sync.cycle_result', context: expect.objectContaining({ pulled_rows: 3 }),
    }));
  });

  it('counts the full received payload when a local apply fails', async () => {
    mockRpc.mockImplementation(async (_name: string, args: VersionedRequest) => versionedPages('2', args, {
      3: { ...emptyPage, entities: [orphanSessionEntity('local-fk-failure', 200)] },
      5: { ...emptyPage, entities: [{ type: 'body_weight_measurements', id: 'received-before-apply',
        client_updated_at_ms: 100, fields: { weight_kg: 80, measured_at: 1000, created_at: 1000, updated_at: 1000 } }] },
    }));
    await expect(runSyncCycle()).resolves.toBe('fk-violation');
    expect(readPullCursorJson()).not.toHaveProperty('applied_version');
    expect(mockLogEvent).toHaveBeenCalledWith(expect.objectContaining({
      event: 'sync.cycle_result', context: expect.objectContaining({ pulled_rows: 2 }),
    }));
  });
});
