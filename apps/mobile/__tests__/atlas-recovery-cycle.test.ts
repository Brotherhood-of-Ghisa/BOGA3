import { setLoggingUserId } from '@/src/logging/currentUser';
import { logEvent } from '@/src/logging/logEvent';
import { getSignedInUserId } from '@/src/auth/session-user';
import type { Route } from '@/src/auth/atlas-route';
import { PRIMARY_RUNTIME_STATE_ID, type Transaction } from '@/src/data/clock';
import { CURRENT_APP_VERSION } from '@/src/data/exercise-catalog-seeds';
import { exerciseDefinitions, exerciseSets, sessionExercises, sessions, syncRuntimeState } from '@/src/data/schema';
import { applyMergeRows, entityToWire, runSyncCycle, type WireEntity } from '@/src/sync/cycle';
import { clearAuthRequired, getAuthRequiredSignal } from '@/src/sync/auth-required-signal';
import { getCycleErrorCode, getCycleErrorDetail } from '@/src/sync/cycle-error-signal';
import { TOPO_LAYERS } from '@/src/sync/topo-order';
import { createInMemoryDatabase, type InMemoryDatabaseFixture, type InMemoryTestDatabase } from './helpers/in-memory-db';

let mockDatabase: InMemoryTestDatabase;
let fixture: InMemoryDatabaseFixture;
const mockRpc = jest.fn();
let mockPreview = false;
jest.mock('@/src/config/atlas', () => ({
  ...jest.requireActual('@/src/config/atlas'),
  backendProfile: () => ({ mode: 'recovery', preview: mockPreview ? { batch: 'trial' } : undefined }),
}));
const mockRecovery = { select: jest.fn(), confirm: jest.fn(), assertCurrent: jest.fn() };
jest.mock('@/src/data/bootstrap', () => ({ bootstrapLocalDataLayer: async () => mockDatabase }));
jest.mock('@/src/auth/supabase', () => ({
  getAtlasRecovery: () => mockRecovery,
  getRequiredSupabaseMobileClient: () => jest.requireActual('./helpers/sync-cycle-mocks').syncRpcClient(mockRpc, true),
}));
jest.mock('@/src/logging/logEvent', () => ({ logEvent: jest.fn(async () => undefined) }));
jest.mock('@/src/sync/muscle-target-adoption', () => ({ adoptOrUploadMuscleTargets: jest.fn() }));
jest.mock('@/src/sync/combined-muscle-migration', () => ({ migrateLegacyMuscleSetupLogged: jest.fn() }));

const atlas: Route = { epoch: 1, owner: 'test-owner', writer: 'atlas', checkpoint: 100 };
const frankfurt: Route = { ...atlas, writer: 'frankfurt', epoch: 2 };
const returned: Route = { ...atlas, epoch: 3 };
let remote: WireEntity[];
let saved: WireEntity[];
let writes: WireEntity[][];
let version: number;

function server(name: string, args: { entities: WireEntity[]; cursors: Record<string, unknown>; known_version?: string }) {
  if (name === 'sync_push') {
    writes.push(args.entities);
    remote.push(...args.entities);
    const before = String(version++);
    return { data: { ok: true, version_before: before, version_after: String(version), version_needs_pull: false }, error: null };
  }
  if (name !== 'sync_pull_layers') throw new Error('Unexpected call ' + name);
  const pages = Object.fromEntries(Object.keys(args.cursors).map(i => [i, {
    entities: remote.filter(row => TOPO_LAYERS[Number(i)].includes(row.type)), has_more: false, next_cursor: null,
  }]));
  return { data: { version: String(version), pages, unchanged: args.known_version === String(version) || undefined }, error: null };
}

beforeEach(async () => {
  setLoggingUserId(atlas.owner);
  jest.mocked(getSignedInUserId).mockResolvedValue(atlas.owner);
  fixture = createInMemoryDatabase();
  mockDatabase = fixture.database;
  seedDevice();
  remote = [entityToWire(mockDatabase.select().from(exerciseDefinitions).get()!, 'exercise_definitions')];
  writes = [];
  version = 10;
  mockRecovery.select.mockResolvedValue(atlas);
  mockRpc.mockImplementation(server);
  await expect(runSyncCycle()).resolves.toBe('converged');
  expect(writes.flat().map(r => r.id)).toEqual(['workout', 'block', 'set']);
  expect(mockDatabase.select().from(exerciseSets).get()?.localDirty).toBe(false);
  saved = [...remote];
  remote = saved.slice(0, 1);
  mockRecovery.select.mockResolvedValue(frankfurt);
  writes = [];
  mockRpc.mockClear();
  mockRecovery.confirm.mockClear();
});

function seedDevice() {
  // Both phones start from the same saved rows, even across a SQLite clock tick.
  const timestamps = { createdAt: new Date(100), updatedAt: new Date(200) };
  mockDatabase.insert(syncRuntimeState).values({
    id: PRIMARY_RUNTIME_STATE_ID, accountUserId: atlas.owner, bootstrapCompletedAt: new Date(1),
    appliedSeedMigrationAppVersion: CURRENT_APP_VERSION,
  }).run();
  mockDatabase.insert(exerciseDefinitions).values({ id: 'known', name: 'Press', localUpdatedAtMs: 50 }).run();
  mockDatabase.insert(sessions).values({
    ...timestamps, id: 'workout', startedAt: new Date(150), completedAt: new Date(200), status: 'completed', localUpdatedAtMs: 201, localDirty: true,
  }).run();
  mockDatabase.insert(sessionExercises).values({
    ...timestamps, id: 'block', sessionId: 'workout', name: 'Press', exerciseDefinitionId: 'known', orderIndex: 0, localUpdatedAtMs: 202, localDirty: true,
  }).run();
  mockDatabase.insert(exerciseSets).values({
    ...timestamps, id: 'set', sessionExerciseId: 'block', weightValue: '20', repsValue: '7', orderIndex: 0, localUpdatedAtMs: 203, localDirty: true,
  }).run();
}

afterEach(() => {
  mockPreview = false;
  setLoggingUserId(null);
  fixture.close();
  jest.clearAllMocks();
});

it('replays acknowledged rows under their original IDs, then refuses an incomplete handback', async () => {
  await expect(runSyncCycle()).resolves.toBe('converged');
  expect(writes.flat()).toEqual(saved.slice(1));
  expect(mockRpc.mock.calls[0][1]).toMatchObject({ cursors: { 0: null, 3: null, 4: null, 5: null } });
  await expect(runSyncCycle()).resolves.toBe('converged');
  expect(writes).toHaveLength(1);
  mockRecovery.select.mockResolvedValue(returned);
  remote = saved.slice(0, -1);
  await expect(runSyncCycle()).resolves.not.toBe('converged');
  remote = saved;
  await expect(runSyncCycle()).resolves.toBe('converged');
  expect(writes).toHaveLength(1);
  expect(mockRecovery.confirm).toHaveBeenLastCalledWith(returned, 'frankfurt');
  mockRecovery.select.mockResolvedValue(frankfurt);
  await expect(runSyncCycle()).resolves.not.toBe('converged');
});

it.each(['same permission', 'renewed', 'lost response'])('counts the completed recovery once after a retry with %s', async mode => {
  const recovered = () => jest.mocked(logEvent).mock.calls
    .map(([entry]) => entry).filter(entry => entry.event === 'sync.backend');
  expect(recovered()).toEqual([]);
  mockRpc.mockImplementation((name, args) => {
    if (name === 'sync_push') {
      if (mode === 'lost response') server(name, args);
      throw new Error('interrupted');
    }
    return server(name, args);
  });
  await expect(runSyncCycle()).resolves.not.toBe('converged');
  expect(recovered()).toEqual([]);
  if (mode !== 'same permission') mockRecovery.select.mockResolvedValue({ ...frankfurt, epoch: 3 });
  mockRpc.mockImplementation(server);
  await expect(runSyncCycle()).resolves.toBe('converged');
  await expect(runSyncCycle()).resolves.toBe('converged');
  expect(recovered()).toEqual([{
    event: 'sync.backend', userId: atlas.owner, source: 'sync', level: 'info',
    context: { change: 'recovered', backend: 'frankfurt', count: 1 },
  }]);
  const destinations = jest.mocked(logEvent).mock.calls.flatMap(([entry]) =>
    entry.event === 'sync.cycle_result' ? [entry.context?.backend] : []);
  expect(destinations).toEqual(['atlas', 'frankfurt', 'frankfurt', 'frankfurt']);
});

it('will not carry a pending retry to another checkpoint', async () => {
  mockRpc.mockImplementation((name, args) => {
    if (name === 'sync_push') throw new Error('interrupted');
    return server(name, args);
  });
  await expect(runSyncCycle()).resolves.not.toBe('converged');
  mockRpc.mockImplementation(server);
  mockRecovery.select.mockResolvedValue({ ...frankfurt, epoch: 3, checkpoint: frankfurt.checkpoint + 1 });
  await expect(runSyncCycle()).resolves.not.toBe('converged');
  expect(writes).toHaveLength(0);
  expect(mockDatabase.select().from(sessions).get()?.localDirty).toBe(true);
});

it('retains acknowledged changes through a primary permit renewal and a later outage', async () => {
  remote = saved;
  mockRecovery.select.mockResolvedValue({ ...atlas, epoch: 2 });
  await expect(runSyncCycle()).resolves.toBe('converged');
  expect(writes).toHaveLength(0);
  remote = saved.slice(0, 1);
  mockRecovery.select.mockResolvedValue({ ...frankfurt, epoch: 3 });
  await expect(runSyncCycle()).resolves.toBe('converged');
  expect(writes.flat()).toEqual(saved.slice(1));
});

function emptyStore() {
  fixture.close();
  fixture = createInMemoryDatabase();
  mockDatabase = fixture.database;
  mockDatabase.insert(syncRuntimeState).values({
    id: PRIMARY_RUNTIME_STATE_ID, appliedSeedMigrationAppVersion: CURRENT_APP_VERSION,
  }).run();
}

it('routes a signed-out Preview launch to sign-in without a stale writer error during the first pull', async () => {
  emptyStore();
  mockPreview = true;
  jest.mocked(getSignedInUserId).mockResolvedValue(null);
  mockRecovery.select.mockClear().mockRejectedValue(new Error('Recovery is waiting for a verified writer.'));
  await expect(runSyncCycle()).resolves.toBe('auth-required');
  expect(getAuthRequiredSignal()).toBe(true);
  expect(mockRecovery.select).not.toHaveBeenCalled();
  expect(mockRpc).not.toHaveBeenCalled();
  expect(mockDatabase.select().from(syncRuntimeState).get()?.accountUserId).toBeNull();

  jest.mocked(getSignedInUserId).mockResolvedValue(atlas.owner);
  mockRecovery.select.mockResolvedValue(atlas);
  clearAuthRequired();
  expect(getCycleErrorCode()).toBeNull();
  expect(getCycleErrorDetail()).toBeNull();
  await expect(runSyncCycle()).resolves.toBe('converged');
  expect(mockRecovery.confirm).toHaveBeenCalledWith(atlas, undefined);
});

it('keeps a real writer failure visible after Preview sign-in and blocks data requests', async () => {
  emptyStore();
  mockPreview = true;
  mockRecovery.select.mockRejectedValueOnce(new Error('No verified writer'));
  await expect(runSyncCycle()).resolves.toBe('internal');
  expect(getAuthRequiredSignal()).toBe(false);
  expect(getCycleErrorCode()).toBe('INTERNAL');
  expect(getCycleErrorDetail()).toContain('No verified writer');
  expect(mockRpc).not.toHaveBeenCalled();
  expect(mockRecovery.confirm).not.toHaveBeenCalled();
});

it('initializes an empty store only with Atlas as the verified writer', async () => {
  emptyStore();
  await expect(runSyncCycle()).resolves.not.toBe('converged');
  expect(mockRpc).not.toHaveBeenCalled();
  mockRecovery.select.mockResolvedValue(returned);
  await expect(runSyncCycle()).resolves.toBe('converged');
  expect(mockDatabase.select().from(syncRuntimeState).get()).toMatchObject({
    accountUserId: atlas.owner, bootstrapCompletedAt: expect.any(Date),
  });
});

it('holds a switch after a clean local deletion until the destination also has the tombstone', async () => {
  mockRecovery.select.mockResolvedValue(atlas);
  remote = saved.slice(0, -1);
  mockDatabase.update(exerciseSets).set({ deletedAt: new Date(400), localUpdatedAtMs: 400, localDirty: true }).run();
  await expect(runSyncCycle()).resolves.toBe('converged');
  const tombstone = writes.flat().find(row => row.id === 'set')!;
  expect(tombstone.fields.deleted_at).toBe(400);
  writes = [];
  mockRecovery.select.mockResolvedValue(frankfurt);
  remote = saved;
  await expect(runSyncCycle()).resolves.not.toBe('converged');
  remote = saved.slice(0, -1);
  await expect(runSyncCycle()).resolves.not.toBe('converged');
  remote.push(tombstone);
  await expect(runSyncCycle()).resolves.toBe('converged');
  expect(writes).toEqual([]);
});

it('only requeues the missing child if the parent and exercise were copied', async () => {
  remote = saved.slice(0, -1);
  await expect(runSyncCycle()).resolves.toBe('converged');
  expect(writes.flat()).toEqual(saved.slice(-1));
});

it('keeps an offline edit through loss of authority and restores the latest set once', async () => {
  mockDatabase.update(exerciseSets).set({ repsValue: '8', localUpdatedAtMs: 300, localDirty: true }).run();
  mockRecovery.select.mockRejectedValueOnce(new Error('no route'));
  await expect(runSyncCycle()).resolves.not.toBe('converged');
  expect(mockRpc).not.toHaveBeenCalled();
  await expect(runSyncCycle()).resolves.toBe('converged');
  expect(writes.flat()[2]).toMatchObject({ id: 'set', fields: { reps_value: '8' } });
  expect(mockDatabase.select().from(exerciseSets).get()?.localDirty).toBe(false);
});

it.each(['wrong account', 'tombstone', 'conflict', 'changed version', 'missing definition', 'expired', 'page gap'])(
  'refuses to write on %s and retains the local workout', async reason => {
    if (reason === 'wrong account') mockDatabase.update(syncRuntimeState).set({ accountUserId: 'other' }).run();
    if (reason === 'missing definition') remote = [];
    if (reason === 'expired') mockRecovery.assertCurrent.mockImplementationOnce(() => { throw new Error('expired'); });
    if (reason === 'tombstone' || reason === 'conflict') {
      remote = saved;
      remote[3].fields[reason === 'tombstone' ? 'deleted_at' : 'reps_value'] = 900;
    }
    if (reason === 'changed version' || reason === 'page gap') {
      mockRpc.mockReturnValueOnce({ data: { version: '12', restart: reason === 'changed version', pages: {} }, error: null });
    }
    await expect(runSyncCycle()).resolves.not.toBe('converged');
    expect(mockRecovery.confirm).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
    expect(mockDatabase.select().from(sessions).get()).toMatchObject({ localDirty: false, id: 'workout' });
  },
);

it('uses the decision saved in SQLite to reject changed or downgraded authority after a restart', async () => {
  const decision = { ...frankfurt, version: 2 as const, activated: 120 };
  mockRecovery.select.mockResolvedValue(decision);
  await expect(runSyncCycle()).resolves.toBe('converged');
  mockRpc.mockClear();
  for (const altered of [{ ...decision, activated: 121 }, { ...decision, epoch: 3, activated: 121, checkpoint: 99 },
    { ...returned, epoch: 4 }]) {
    mockRecovery.select.mockResolvedValue(altered);
    await expect(runSyncCycle()).resolves.not.toBe('converged');
    expect(mockRpc).not.toHaveBeenCalled();
  }
  mockRecovery.select.mockResolvedValue(decision);
  await expect(runSyncCycle()).resolves.toBe('converged');
});

it('continues to acknowledge workout rows past the old 500 receipt boundary', async () => {
  mockRecovery.select.mockResolvedValue(atlas);
  remote = saved;
  for (let index = 0; index < 500; index++) {
    mockDatabase.insert(exerciseSets).values({
      id: 'additional-' + index, sessionExerciseId: 'block', weightValue: '20', repsValue: '8',
      orderIndex: index + 1, localUpdatedAtMs: 204 + index, localDirty: true,
    }).run();
  }
  await expect(runSyncCycle()).resolves.toBe('converged');
  expect(writes.flat()).toHaveLength(500);
  expect(mockDatabase.select().from(exerciseSets).all().some(row => row.localDirty)).toBe(false);
  const state = mockDatabase.select().from(syncRuntimeState).get()!.pullCursor;
  const journal = typeof state === 'string' ? JSON.parse(state) : state;
  expect(journal.atlas_recovery.receipts).toHaveLength(503);
});

it('reconciles two phones with the same receipt without replaying the missing workout twice', async () => {
  const other = createInMemoryDatabase();
  try {
    mockDatabase = other.database;
    seedDevice();
    mockRecovery.select.mockResolvedValue(atlas);
    await expect(runSyncCycle()).resolves.toBe('converged');
    expect(remote).toEqual(saved);
    remote = saved.slice(0, 1);
    writes = [];
    mockRecovery.select.mockResolvedValue(frankfurt);
    mockDatabase = fixture.database;
    await expect(runSyncCycle()).resolves.toBe('converged');
    mockDatabase = other.database;
    await expect(runSyncCycle()).resolves.toBe('converged');
    expect(writes.flat()).toEqual(saved.slice(1));
    expect(remote).toEqual(saved);
    mockRecovery.select.mockResolvedValue(returned);
    await expect(runSyncCycle()).resolves.toBe('converged');
    mockDatabase = fixture.database;
    await expect(runSyncCycle()).resolves.toBe('converged');
    expect(writes).toHaveLength(1);
  } finally {
    mockDatabase = fixture.database;
    other.close();
  }
});

it('replays from the original checkpoint after a delayed emergency and pins the accepted decision in SQLite', async () => {
  const emergency = { ...frankfurt, version: 3 as const, activated: 86_400_000, lossUs: 60_000_000, acceptance: 'a'.repeat(64) };
  mockRecovery.select.mockResolvedValue(emergency);
  await expect(runSyncCycle()).resolves.toBe('converged');
  expect(writes.flat()).toEqual(saved.slice(1));
  mockRpc.mockClear();
  for (const altered of [{ ...emergency, acceptance: 'b'.repeat(64) }, { ...emergency, lossUs: 1 }, frankfurt]) {
    mockRecovery.select.mockResolvedValue(altered);
    await expect(runSyncCycle()).resolves.not.toBe('converged');
    expect(mockRpc).not.toHaveBeenCalled();
  }
  mockRecovery.select.mockResolvedValue(emergency);
  await expect(runSyncCycle()).resolves.toBe('converged');
  expect(writes).toHaveLength(1);
});

it('uses the clean winner from a second device as the base for a later offline edit', async () => {
  mockRecovery.select.mockResolvedValue(atlas);
  const set = saved[3];
  remote = [...saved.slice(0, 3), { ...set, client_updated_at_ms: 310, fields: { ...set.fields, reps_value: '9' } }];
  version++;
  await expect(runSyncCycle()).resolves.toBe('converged');
  expect(mockDatabase.select().from(exerciseSets).get()?.repsValue).toBe('9');
  mockDatabase.update(exerciseSets).set({ localDirty: true, localUpdatedAtMs: 320, repsValue: '10' }).run();
  mockRecovery.select.mockResolvedValue(frankfurt);
  remote[3].fields.reps_value = '8';
  await expect(runSyncCycle()).resolves.not.toBe('converged');
  expect(writes).toEqual([]);
  expect(mockDatabase.select().from(exerciseSets).get()?.localDirty).toBe(true);
  remote[3].fields.reps_value = '9';
  await expect(runSyncCycle()).resolves.toBe('converged');
  expect(writes.flat()).toMatchObject([{ id: 'set', fields: { reps_value: '10' } }]);
});

it('recovers a workout from the second phone that only pulled it, with no duplicate from the first', async () => {
  const second = createInMemoryDatabase();
  try {
    mockDatabase = second.database;
    mockDatabase.insert(syncRuntimeState).values({
      id: PRIMARY_RUNTIME_STATE_ID, accountUserId: atlas.owner, bootstrapCompletedAt: new Date(1),
      appliedSeedMigrationAppVersion: CURRENT_APP_VERSION,
    }).run();
    mockRecovery.select.mockResolvedValue(atlas);
    remote = [...saved];
    await expect(runSyncCycle()).resolves.toBe('converged');
    expect(writes).toHaveLength(0);
    remote = saved.slice(0, 1);
    mockRecovery.select.mockResolvedValue(frankfurt);
    await expect(runSyncCycle()).resolves.toBe('converged');
    expect(writes.flat()).toEqual(saved.slice(1));
    mockDatabase = fixture.database;
    await expect(runSyncCycle()).resolves.toBe('converged');
    expect(writes).toHaveLength(1);
  } finally {
    mockDatabase = fixture.database;
    second.close();
  }
});

it('requires reconciliation of a pulled Coach-controlled session before replaying its children', async () => {
  mockRecovery.select.mockResolvedValue(atlas);
  remote = [...saved];
  const session = remote[1];
  remote[1] = { ...session, client_updated_at_ms: 310, fields: {
    ...session.fields, merge_revision: 2, logging_client_id: 'coach', logging_granted_at: '2026-01-01T00:00:00Z',
  } };
  version++;
  await expect(runSyncCycle()).resolves.toBe('converged');
  // Higher merge revisions land via the canonical graph, never via LWW.
  mockDatabase.transaction(tx => applyMergeRows(tx as Transaction, remote.slice(1), true));
  expect(mockDatabase.select().from(sessions).get()?.loggingClientId).toBe('coach');
  const reconciled = remote;
  mockRecovery.select.mockResolvedValue(frankfurt);
  remote = saved.slice(0, 1);
  await expect(runSyncCycle()).resolves.not.toBe('converged');
  expect(writes).toEqual([]);
  remote = reconciled.slice(0, -1);
  await expect(runSyncCycle()).resolves.not.toBe('converged');
  expect(writes).toEqual([]);
  remote = reconciled;
  await expect(runSyncCycle()).resolves.toBe('converged');
  expect(writes).toEqual([]);
});

it('finishes a large account snapshot beyond fifty pages and refuses a cycling cursor', async () => {
  let page = 0;
  function paged(cycle: boolean) {
    return (name: string, args: Parameters<typeof server>[1]) => {
      if (name !== 'sync_pull_layers' || page >= 52) return server(name, args);
      page++;
      const pages = Object.fromEntries(Object.keys(args.cursors).map(i => [i, i === '5' ? {
        entities: [{ ...saved[3], id: 'other-' + page }], has_more: true,
        next_cursor: { owner_user_id: atlas.owner, server_received_at: '2026-01-01', type: 'exercise_sets',
          id: 'other-' + (cycle ? page % 2 : page) },
      } : { entities: i === '0' ? remote : [], has_more: false, next_cursor: null }]));
      return { data: { version: String(version), pages }, error: null };
    };
  }
  mockRpc.mockImplementation(paged(true));
  await expect(runSyncCycle()).resolves.not.toBe('converged');
  expect(page).toBe(3);
  expect(writes).toEqual([]);
  page = 0;
  mockRpc.mockImplementation(paged(false));
  await expect(runSyncCycle()).resolves.toBe('converged');
  expect(page).toBe(52);
  expect(writes.flat()).toEqual(saved.slice(1));
});

it('lets the full replay advance a clean phone behind another device, without pushing a stale revision', async () => {
  const set = saved[3];
  remote = [...saved.slice(0, 3), { ...set, client_updated_at_ms: 310, fields: { ...set.fields, reps_value: '9' } }];
  version++;
  await expect(runSyncCycle()).resolves.toBe('converged');
  expect(mockDatabase.select().from(exerciseSets).get()).toMatchObject({ localDirty: false, repsValue: '9', localUpdatedAtMs: 310 });
  mockRecovery.select.mockResolvedValue(returned);
  await expect(runSyncCycle()).resolves.toBe('converged');
  expect(writes).toEqual([]);
});
