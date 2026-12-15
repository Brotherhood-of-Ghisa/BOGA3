/* eslint-disable import/first */

jest.unmock('@/src/auth/session-user');

/**
 * Outcome: the full sync cycle converges local and server state over a real
 * push -> server-side last-write-wins -> pull -> local last-write-wins loop.
 *
 * This is the integration assertion the whole sync design exists to satisfy.
 * It runs the REAL cycle against a REAL Postgres + PostgREST + RLS endpoint
 * (not a stubbed RPC), authenticated as a real test user so the RLS-enforced
 * RPCs accept the call. It requires a live endpoint (URL + anon key in the
 * environment) and runs only through its own dedicated script; the fast test
 * lane excludes it. With no endpoint configured it fails hard with a clear
 * message rather than skipping.
 *
 * How this differs from the other cycle tests: the rest of the sync-cycle suite
 * drives `runSyncCycle` against an in-process, stubbed RPC. Those tests verify
 * the client's control flow (batching, layer order, the in-flight race, cursor
 * advance) but never touch a server, so they cannot catch a wire-contract bug —
 * the request shape, the Postgres schema the RPC lives in, server-side LWW, real
 * cursors, or RLS. This test is the only one that exercises that contract end to
 * end. It is exactly what surfaced the schema-targeting bug where the client
 * dispatched the RPCs against the wrong Postgres schema: every stubbed test
 * passed while the real round-trip failed, because the stub never enforced where
 * the RPC actually lives.
 *
 * What it asserts:
 *
 *   1. Push converges. A four-layer FK chain (gym -> session -> session
 *      exercise -> exercise set), all dirty, all clear after one cycle, and the
 *      server holds all four under the test user.
 *   2. A wiped client re-pulls everything via the layered drain. Dropping the
 *      local rows and re-running the cycle restores all four through the
 *      per-layer pull (layer 0 -> 1 -> 2 -> 3), each layer's cursor advancing.
 *   3. A no-op re-run moves nothing. With no local edits, a second cycle leaves
 *      dirty bits clear and does not advance any cursor (no new server rows).
 *   4. The push-in-flight race is preserved end to end. An edit injected
 *      mid-push, after the batch is serialised but before its ack, keeps that
 *      row dirty so the newer value re-pushes on the next round.
 *
 * The suite does NOT wipe the test user's server rows between cases: the shared
 * fixture user's server state accumulates across cases and across repeated runs,
 * and isolation comes solely from minting a unique row-id set per `it`, so
 * concurrent or repeated runs never collide. Each fixture database is stood up
 * fully migrated, with the `muscle_groups` taxonomy bundle seeded up front — so
 * a pulled `exercise_muscle_mappings` row never violates its FK into
 * `muscle_groups` (its Layer 0 synced parent, which drains first in production).
 */

import { and, eq } from 'drizzle-orm';

import {
  createInMemoryDatabase,
  type InMemoryDatabaseFixture,
  type InMemoryTestDatabase,
} from '../helpers/in-memory-db';
import { createBootstrapMockState, createClientMockState } from '../helpers/sync-cycle-mocks';
import {
  createAuthedTestClient,
  readSyncTestEndpoint,
  resetFixtureServerRows,
  SYNC_RPC_SCHEMA,
  type AuthedTestClient,
} from './helpers/sync-test-endpoint';

// Local handle and server handle live on mock-prefixed holders so the hoisted
// factories can close over them. The factory bodies come from the shared
// sync-cycle mock helper (required from inside the hoisted factory, the only
// hoist-safe way to reference a non-`mock` import).
const mockBootstrapState = createBootstrapMockState<InMemoryTestDatabase>();
const mockClientState = createClientMockState<unknown>();

jest.mock('@/src/data/bootstrap', () => ({
  // The cycle resolves its local DB through the mocked `bootstrapLocalDataLayer`
  // (a bare in-memory DB); the TEST seeds the `muscle_groups` taxonomy onto that
  // DB itself (see `seedFixtureDatabase`). Re-export the actual module so any
  // non-mocked helper the cycle reaches for resolves to the real implementation.
  ...(jest.requireActual('@/src/data/bootstrap') as typeof import('@/src/data/bootstrap')),
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- hoisted factory: require resolves at call time, after the import hoist.
  ...(require('../helpers/sync-cycle-mocks') as typeof import('../helpers/sync-cycle-mocks')).bootstrapMockFactory(
    () => mockBootstrapState,
  ),
}));

jest.mock('@/src/auth/supabase', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- hoisted factory: require resolves at call time, after the import hoist.
  (require('../helpers/sync-cycle-mocks') as typeof import('../helpers/sync-cycle-mocks')).supabaseClientMockFactory(
    () => mockClientState,
  ),
);

import { SYSTEM_MUSCLE_GROUP_SEEDS } from '@/src/data/exercise-catalog-seeds';
import { PRIMARY_RUNTIME_STATE_ID, type Transaction } from '@/src/data/clock';
import { linkExercise, listLinks, unlinkExercise } from '@/src/data/exercise-group-links';
import { joinSessionToMeet, leaveSessionMeet, listSessionLinksForMeet } from '@/src/data/session-meet-links';
import {
  bodyWeightMeasurements,
  exerciseDefinitions,
  exerciseGroupLinks,
  sessionMeetLinks,
  exerciseSets,
  gyms,
  muscleGroups,
  sessionExercises,
  sessions,
  syncRuntimeState, sessionPlans, sessionPlanExercises, sessionPlanSets,
} from '@/src/data/schema';
import { runFirstFullPull, runSyncCycle } from '@/src/sync/cycle';
import type { LocalDatabase } from '@/src/data/bootstrap';
import { loadAsOfWeightResolver } from '@/src/data/bodyweight';

// Reads the live-endpoint config; throws here (failing the suite) when the env
// is missing or incomplete, since this suite runs only when an endpoint has
// been provisioned.
const config = readSyncTestEndpoint();

interface ChainIds {
  gym: string;
  session: string;
  sessionExercise: string;
  exerciseSet: string;
  exerciseDefinition: string;
  group: string;
}

// A fresh, globally-unique id set per `it`. The suite no longer wipes the
// server between cases (see `beforeEach`), so the fixture user's server rows
// ACCUMULATE across cases and across repeated runs. Minting a distinct prefix
// for every case keeps each case's four-row chain isolated on that shared,
// growing server — two cases (or two back-to-back lane runs) can never collide
// on a primary key, and one case's leftover rows are invisible to the next.
let chainSeq = 0;
const makeChainIds = (): ChainIds => {
  chainSeq += 1;
  const run = `rt-${Date.now()}-${Math.floor(Math.random() * 1e6)}-${chainSeq}`;
  return {
    gym: `${run}-gym`,
    session: `${run}-session`,
    sessionExercise: `${run}-sx`,
    exerciseSet: `${run}-set`,
    exerciseDefinition: `${run}-def`,
    group: `${run}-grp`,
  };
};

type PushHook = (() => void) | null;

describe('sync cycle round-trip against a live endpoint', () => {
  let fixture: InMemoryDatabaseFixture;
  let database: InMemoryTestDatabase;
  let authed: AuthedTestClient;
  // The unique row-id set for the case currently running; assigned at the top of
  // each `it` from `makeChainIds()`.
  let ids: ChainIds;
  // A hook fired just before each sync_push request resolves, used to inject a
  // mid-flight edit for the race assertion. Null when not under test.
  let beforePushHook: PushHook = null;

  // Wraps the authed client so a sync_push call fires the hook (if set) before
  // delegating to the real RPC, modelling an edit landing while the request is
  // in flight.
  const wrapClientWithPushHook = (client: AuthedTestClient['client']): unknown => ({
    ...client,
    schema: (name: string) => {
      const scoped = client.schema(name);
      return {
        rpc: (fn: string, args?: unknown) => {
          if (fn === 'sync_push' && beforePushHook) {
            beforePushHook();
          }
          return scoped.rpc(fn, args);
        },
      };
    },
  });

  const seedDirtyChain = (): void => {
    const ms = Date.now();
    database
      .insert(gyms)
      .values({ id: ids.gym, name: 'Round Trip Gym', localDirty: true, localUpdatedAtMs: ms + 1 })
      .run();
    database
      .insert(sessions)
      .values({
        id: ids.session,
        gymId: ids.gym,
        status: 'active',
        startedAt: new Date(ms),
        localDirty: true,
        localUpdatedAtMs: ms + 2,
      })
      .run();
    database
      .insert(sessionExercises)
      .values({
        id: ids.sessionExercise,
        sessionId: ids.session,
        orderIndex: 0,
        name: 'Bench Press',
        localDirty: true,
        localUpdatedAtMs: ms + 3,
      })
      .run();
    database
      .insert(exerciseSets)
      .values({
        id: ids.exerciseSet,
        sessionExerciseId: ids.sessionExercise,
        orderIndex: 0,
        weightValue: '225',
        repsValue: '5',
        performanceStatus: 'unperformed',
        localDirty: true,
        localUpdatedAtMs: ms + 4,
      })
      .run();
  };

  const allFourClean = (): boolean => {
    const gym = database.select().from(gyms).where(eq(gyms.id, ids.gym)).get();
    const session = database.select().from(sessions).where(eq(sessions.id, ids.session)).get();
    const sx = database
      .select()
      .from(sessionExercises)
      .where(eq(sessionExercises.id, ids.sessionExercise))
      .get();
    const set = database
      .select()
      .from(exerciseSets)
      .where(eq(exerciseSets.id, ids.exerciseSet))
      .get();
    return [gym, session, sx, set].every((row) => row !== undefined && row.localDirty === false);
  };

  const readCursorMap = (): Record<string, unknown> => {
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

  // Stand up a fresh fixture DB with the `muscle_groups` taxonomy already
  // present, so a pulled `exercise_muscle_mappings` row never violates its NOT
  // NULL FK into `muscle_groups`. `muscle_groups` is a Layer 0 synced parent
  // that drains before its Layer 1 mapping child; on this re-pull path the
  // parent rows must exist before the child page lands. Seeding the bundle
  // directly is the minimal stand-in for that drained parent layer.
  //
  // FK enforcement is ON for this fixture (the same as the production expo-sqlite
  // handle), so this seed is load-bearing rather than cosmetic.
  const seedFixtureDatabase = (): void => {
    const now = new Date();
    for (const muscleGroup of SYSTEM_MUSCLE_GROUP_SEEDS) {
      database
        .insert(muscleGroups)
        .values({ ...muscleGroup, createdAt: now, updatedAt: now })
        .onConflictDoNothing({ target: muscleGroups.id })
        .run();
    }
  };

  // Re-create a fresh, empty local store so the re-pull starts from nothing —
  // mirrors wiping the local database on a reinstall, which re-migrates and then
  // drains `muscle_groups` (Layer 0) before its mapping child (Layer 1).
  const wipeLocalStore = (): void => {
    fixture.close();
    fixture = createInMemoryDatabase();
    database = fixture.database;
    mockBootstrapState.database = database;
    seedFixtureDatabase();
  };

  beforeAll(async () => {
    authed = await createAuthedTestClient(config);
  }, 60_000);

  afterAll(async () => {
    if (authed) {
      await resetFixtureServerRows(config, authed.userId);
      await authed.teardown();
    }
  });

  beforeEach(() => {
    beforePushHook = null;
    // A fresh id set per case: the server is no longer wiped between cases, so
    // its rows accumulate across cases and across repeated lane runs. Unique ids
    // keep each case's chain isolated on that shared, growing fixture-user store.
    ids = makeChainIds();
    fixture = createInMemoryDatabase();
    database = fixture.database;
    mockBootstrapState.database = database;
    seedFixtureDatabase();
    mockClientState.client = wrapClientWithPushHook(authed.client);

    // NOTE: we intentionally do NOT wipe the server here. The previous
    // `dev_wipe_my_data` call no-opped over the local PostgREST path anyway (it
    // returns FORBIDDEN_ENV because the local stack never sets `app.env`), so the
    // suite leaned on per-run unique ids for isolation rather than on the wipe.
    // Dropping it makes that the explicit, sole isolation mechanism and keeps the
    // suite robust against a non-empty / accumulating server. A focused
    // dev-wipe-my-data test can be extracted separately if that affordance ever
    // needs its own coverage.
  });

  afterEach(() => {
    fixture?.close();
    mockBootstrapState.database = null;
    mockClientState.client = null;
  });

  it.each([false, true])('requires the privacy-aware endpoint and restores both flags (named %s)', async shareIncognitoName => {
    seedDirtyChain();
    database.update(sessionExercises).set({ excludeFromGroups: true, shareIncognitoName }).where(eq(sessionExercises.id, ids.sessionExercise)).run();
    const client = wrapClientWithPushHook(authed.client) as typeof authed.client;
    const requests: string[] = [];
    mockClientState.client = {
      ...client, schema: (name: string) => {
        const scoped = client.schema(name);
        return { rpc: (fn: string, args: Record<string, unknown>) => {
          requests.push(fn);
          if (fn === 'sync_push_incognito') return {
            setHeader: () => ({ data: null, error: { code: 'PGRST202', message: 'Unsupported endpoint' } }),
          };
          return scoped.rpc(fn, args);
        } };
      },
    };
    await runSyncCycle().catch(() => undefined);
    expect(requests).toContain('sync_push_incognito');
    expect(database.select().from(sessionExercises).where(eq(sessionExercises.id, ids.sessionExercise)).get())
      .toMatchObject({ localDirty: true, excludeFromGroups: true, shareIncognitoName });
    mockClientState.client = client;
    await expect(runSyncCycle()).resolves.toBe('converged');
    const scoped = authed.client.schema(SYNC_RPC_SCHEMA);
    const cursors = { 4: null };
    const pull = await scoped.rpc('sync_pull_layers', { cursors }) as {
      data: { version: string };
      error: { message: string } | null;
    };
    expect(pull.error).toBeNull();
    for (const request of [{ known_version: pull.data.version }, { expected_version: '0' }]) {
      const denied = await fetch(config.url + '/rest/v1/rpc/sync_pull_layers', {
        method: 'POST',
        headers: {
          apikey: config.anonKey, Authorization: 'Bearer ' + authed.jwt,
          'x-boga-sync-protocol': '8', 'Content-Profile': SYNC_RPC_SCHEMA, 'Content-Type': 'application/json',
        },
        body: JSON.stringify({ cursors, ...request }),
      });
      expect(denied.ok).toBe(false);
      expect(await denied.text()).toContain('UPDATE_REQUIRED');
    }
    wipeLocalStore();
    await expect(runSyncCycle()).resolves.toBe('converged');
    expect(database.select().from(sessionExercises).where(eq(sessionExercises.id, ids.sessionExercise)).get())
      .toMatchObject({ localDirty: false, excludeFromGroups: true, shareIncognitoName });
    expect(database.select().from(exerciseSets).where(eq(exerciseSets.id, ids.exerciseSet)).get())
      .toMatchObject({ sessionExerciseId: ids.sessionExercise });
  });

  it('restores hold definitions, nullable-rep targets and corrected seconds after a real sync and reinstall', async () => {
    seedDirtyChain();
    const stamp = Date.now() + 10;
    database.insert(exerciseDefinitions).values({ id: ids.exerciseDefinition, name: 'Plank', recordingMode: 'hold',
      localDirty: true, localUpdatedAtMs: stamp }).run();
    database.update(sessionExercises).set({ exerciseDefinitionId: ids.exerciseDefinition }).where(eq(sessionExercises.id, ids.sessionExercise)).run();
    database.update(exerciseSets).set({ recordingMode: 'hold', durationSec: 45, repsValue: '', weightValue: '5',
      setType: null, performanceStatus: null }).where(eq(exerciseSets.id, ids.exerciseSet)).run();
    const plan = ids.session + '-plan', block = plan + '-block', target = plan + '-target';
    database.insert(sessionPlans).values({ id: plan, title: 'Hold routine', isRoutine: true,
      localDirty: true, localUpdatedAtMs: stamp }).run();
    database.insert(sessionPlanExercises).values({ id: block, sessionPlanId: plan, exerciseDefinitionId: ids.exerciseDefinition,
      name: 'Plank', orderIndex: 0, localDirty: true, localUpdatedAtMs: stamp }).run();
    database.insert(sessionPlanSets).values({ id: target, sessionPlanExerciseId: block, orderIndex: 0,
      recordingMode: 'hold', targetDurationSec: 45, targetReps: null, targetWeightValue: '5', targetSetType: 'rehab',
      localDirty: true, localUpdatedAtMs: stamp }).run();
    await expect(runSyncCycle()).resolves.toBe('converged');
    database.update(exerciseSets).set({ durationSec: 38, localDirty: true, localUpdatedAtMs: stamp + 1000 })
      .where(eq(exerciseSets.id, ids.exerciseSet)).run();
    await expect(runSyncCycle()).resolves.toBe('converged');
    wipeLocalStore();
    await expect(runSyncCycle()).resolves.toBe('converged');
    expect(database.select().from(exerciseDefinitions).where(eq(exerciseDefinitions.id, ids.exerciseDefinition)).get())
      .toMatchObject({ recordingMode: 'hold', localDirty: false });
    expect(database.select().from(exerciseSets).where(eq(exerciseSets.id, ids.exerciseSet)).get())
      .toMatchObject({ recordingMode: 'hold', durationSec: 38, repsValue: '', weightValue: '5', setType: null, performanceStatus: null, localDirty: false });
    expect(database.select().from(sessionPlanSets).where(eq(sessionPlanSets.id, target)).get())
      .toMatchObject({ recordingMode: 'hold', targetDurationSec: 45, targetReps: null, targetSetType: 'rehab', localDirty: false });
  });

  it('pushes the dirty chain, clears every dirty bit, and the server holds all four rows', async () => {
    seedDirtyChain();

    await runSyncCycle();

    // Every local row is now clean.
    expect(allFourClean()).toBe(true);

    // The server holds all four under the test user — assert by pulling each
    // layer directly through the authed client. The fixture user's server rows
    // accumulate across cases and runs (no wipe), so a single fixed-size page is
    // not guaranteed to contain THIS run's freshly pushed rows; drain every page
    // of each layer by following the cursor until the server reports no more.
    const scoped = authed.client.schema(SYNC_RPC_SCHEMA);
    const seen = new Set<string>();
    // Six layers under the Routine topology (0..5); exercise_sets moved
    // to layer 5.
    for (let layer = 0; layer < 6; layer += 1) {
      let cursor: unknown = null;
      // Bounded loop: the server always advances the cursor and eventually
      // reports `has_more = false`; the cap is a safety stop against a runaway.
      for (let guard = 0; guard < 1000; guard += 1) {
        const page = (await scoped.rpc('sync_pull', { layer, cursor, limit: 200 })) as {
          data?: {
            entities?: { type: string; id: string }[];
            next_cursor?: unknown;
            has_more?: boolean;
          };
        };
        for (const entity of page.data?.entities ?? []) {
          seen.add(`${entity.type}:${entity.id}`);
        }
        if (!page.data?.has_more) {
          break;
        }
        cursor = page.data?.next_cursor ?? null;
      }
    }
    expect(seen.has(`gyms:${ids.gym}`)).toBe(true);
    expect(seen.has(`sessions:${ids.session}`)).toBe(true);
    expect(seen.has(`session_exercises:${ids.sessionExercise}`)).toBe(true);
    expect(seen.has(`exercise_sets:${ids.exerciseSet}`)).toBe(true);
  }, 30_000);

  it('a wiped client re-pulls all four rows via the layered drain with advancing cursors', async () => {
    // First, push the chain to the server.
    seedDirtyChain();
    await runSyncCycle();
    expect(allFourClean()).toBe(true);

    // Wipe the local store and re-run: the cycle must pull all four back.
    wipeLocalStore();
    expect(database.select().from(gyms).all()).toHaveLength(0);

    await runSyncCycle();

    // All four restored locally, landed clean.
    expect(database.select().from(gyms).where(eq(gyms.id, ids.gym)).get()?.name).toBe(
      'Round Trip Gym',
    );
    expect(
      database.select().from(sessions).where(eq(sessions.id, ids.session)).get()?.gymId,
    ).toBe(ids.gym);
    expect(
      database
        .select()
        .from(sessionExercises)
        .where(eq(sessionExercises.id, ids.sessionExercise))
        .get()?.sessionId,
    ).toBe(ids.session);
    expect(
      database
        .select()
        .from(exerciseSets)
        .where(eq(exerciseSets.id, ids.exerciseSet))
        .get()?.sessionExerciseId,
    ).toBe(ids.sessionExercise);
    expect(
      database
        .select()
        .from(exerciseSets)
        .where(eq(exerciseSets.id, ids.exerciseSet))
        .get()?.performanceStatus,
    ).toBe('unperformed');
    expect(allFourClean()).toBe(true);

    // Each layer's cursor advanced (every layer drained at least one row).
    const cursorMap = readCursorMap();
    for (const layer of ['0', '1', '3', '4', '5']) {
      expect(cursorMap[layer]).not.toBeNull();
      expect(cursorMap[layer]).toBeDefined();
    }
  }, 45_000);

  it('restores kg readings without stored session context after reinstall and refreshes dated calculations', async () => {
    seedDirtyChain();
    const readingId = `${ids.session}-weight`;
    const ms = Date.now() + 20;
    database.insert(bodyWeightMeasurements).values({ id: readingId,
      weightKg: 79.8, measuredAt: database.select().from(sessions).where(eq(sessions.id, ids.session)).get()!.startedAt, localDirty: true, localUpdatedAtMs: ms,
    }).run();
    expect(await runSyncCycle()).toBe('converged');
    const storedReading = database.select().from(bodyWeightMeasurements).where(eq(bodyWeightMeasurements.id, readingId)).get();
    expect(storedReading?.localDirty).toBe(false);

    // Push adoption records a version without advancing cursors. Drain first
    // to model selective replay when the other layer cursors are caught up.
    await runFirstFullPull(database as unknown as LocalDatabase);
    // The reading and session chain must re-pull. Layers 0 and 1 keep their
    // positions because neither has changed since the drain.
    const existingCursors = readCursorMap();
    delete existingCursors['5'];
    delete existingCursors['2'];
    delete existingCursors['3'];
    database.update(sessions).set({
      localDirty: true, localUpdatedAtMs: ms + 100, durationSec: 123,
    }).where(eq(sessions.id, ids.session)).run();
    database.delete(bodyWeightMeasurements).run();
    database.update(syncRuntimeState).set({ pullCursor: existingCursors }).run();
    expect(await runSyncCycle()).toBe('converged');
    expect(database.select().from(bodyWeightMeasurements).where(eq(bodyWeightMeasurements.id, readingId)).get()).toEqual(storedReading);
    expect(readCursorMap()['5']).toBeDefined();
    for (const layer of ['0', '1']) expect(readCursorMap()[layer]).toEqual(existingCursors[layer]);
    expect(database.select().from(sessions).where(eq(sessions.id, ids.session)).get()).toMatchObject({
      durationSec: 123, localDirty: false,
    });

    // Reinstall restores the independent timeline and session, then derives context.
    wipeLocalStore();
    expect(await runSyncCycle()).toBe('converged');
    expect(database.select().from(bodyWeightMeasurements).where(eq(bodyWeightMeasurements.id, readingId)).get()).toEqual(storedReading);
    const restoredSession = database.select().from(sessions).where(eq(sessions.id, ids.session)).get()!;
    expect(restoredSession).not.toHaveProperty('bodyWeightKg');
    const resolve = () => loadAsOfWeightResolver(database)(restoredSession.startedAt);
    expect(resolve()).toMatchObject({ bodyWeightKg: 79.8, bodyWeightSource: 'reading', bodyWeightMeasurementId: readingId });
    const rawSet = database.select().from(exerciseSets).where(eq(exerciseSets.id, ids.exerciseSet)).get();
    expect(rawSet).toMatchObject({ weightValue: '225', repsValue: '5' });

    // A second authenticated device edits and redates the reading. The first
    // device recalculates on pull while its session/set rows remain identical.
    const remote = await createAuthedTestClient(config);
    try {
      for (const [index, delta, expected] of [[0, 0, 82], [1, 1, null], [2, 0, 82]] as const) {
        const { error, data } = await remote.client.schema(SYNC_RPC_SCHEMA).rpc('sync_push', { entities: [{
          type: 'body_weight_measurements', id: readingId, client_updated_at_ms: ms + 200 + index,
          fields: { weight_kg: 82,
            measured_at: restoredSession.startedAt.getTime() + delta,
            created_at: storedReading!.createdAt.getTime(), updated_at: ms + 200 + index, deleted_at: null },
        }] }) as { error: unknown; data: { ok: boolean } };
        expect(error).toBeNull(); expect(data.ok).toBe(true);
        expect(await runSyncCycle()).toBe('converged');
        // Redating can expose another earlier fixture reading, so prove that
        // this reading no longer applies, rather than assuming an empty owner.
        if (expected === null) expect(resolve().bodyWeightMeasurementId).not.toBe(readingId);
        else expect(resolve()).toMatchObject({ bodyWeightKg: expected, bodyWeightMeasurementId: readingId });
        expect(database.select().from(sessions).where(eq(sessions.id, ids.session)).get()).toEqual(restoredSession);
        expect(database.select().from(exerciseSets).where(eq(exerciseSets.id, ids.exerciseSet)).get()).toEqual(rawSet);
      }
    } finally { await remote.teardown(); }

  }, 45_000);

  it('a no-op re-run with no local edits moves nothing and does not advance the cursors', async () => {
    // Push, then wipe + re-pull so the local store is fully converged with the
    // server and the cursors point past the last row.
    seedDirtyChain();
    await runSyncCycle();
    wipeLocalStore();
    await runSyncCycle();
    const cursorAfterDrain = readCursorMap();

    // A further cycle with nothing dirty and no new server rows is a no-op.
    await runSyncCycle();

    expect(allFourClean()).toBe(true);
    // No row was re-dirtied, and the cursors did not move (no new rows landed).
    expect(readCursorMap()).toEqual(cursorAfterDrain);
  }, 45_000);

  it('round-trips an exercise_group_links row: link, unlink tombstone, relink undeletes the same id', async () => {
    // The link's only FK parent is the member's own exercise definition
    // (Layer 0); the group columns are plain text with no server group row.
    database
      .insert(exerciseDefinitions)
      .values({
        id: ids.exerciseDefinition,
        name: 'Link Press',
        localDirty: true,
        localUpdatedAtMs: Date.now(),
      })
      .run();
    const linkId = `${ids.group}:${ids.exerciseDefinition}`;
    const readLink = () =>
      database.select().from(exerciseGroupLinks).where(eq(exerciseGroupLinks.id, linkId)).get();

    // 1. Link → push → wiped client re-pulls the link (Layer 1) after its parent.
    await linkExercise(ids.exerciseDefinition, ids.group, 'gx-1');
    await runSyncCycle();
    expect(readLink()?.localDirty).toBe(false);
    wipeLocalStore();
    await runSyncCycle();
    expect(readLink()).toMatchObject({
      exerciseDefinitionId: ids.exerciseDefinition,
      groupId: ids.group,
      groupExerciseId: 'gx-1',
      deletedAt: null,
      localDirty: false,
    });

    // 2. Unlink → the tombstone syncs and survives a wiped re-pull.
    await unlinkExercise(ids.exerciseDefinition, ids.group);
    await runSyncCycle();
    wipeLocalStore();
    await runSyncCycle();
    expect(readLink()?.deletedAt).not.toBeNull();
    expect((await listLinks()).some((link) => link.id === linkId)).toBe(false);

    // 3. Relink → the same id is undeleted server-side (LWW, sync-v2 contract "LWW and undelete").
    await linkExercise(ids.exerciseDefinition, ids.group, 'gx-2');
    await runSyncCycle();
    wipeLocalStore();
    await runSyncCycle();
    expect(readLink()).toMatchObject({ groupExerciseId: 'gx-2', deletedAt: null, localDirty: false });
    expect(
      database.select().from(exerciseGroupLinks).all().filter((row) => row.groupId === ids.group),
    ).toHaveLength(1);
  }, 90_000);

  it('round-trips a session_meet_links row: join, leave tombstone, re-join undeletes the same id', async () => {
    // The link's only FK parent is the member's own session (Layer 3); meet_id
    // is plain text with no server meet row.
    const ms = Date.now();
    database
      .insert(sessions)
      .values({ id: ids.session, status: 'active', startedAt: new Date(ms), localDirty: true, localUpdatedAtMs: ms })
      .run();
    const meet = { meetId: `${ids.group}-meet`, startsAtMs: ms - 3_600_000, endsAtMs: ms + 3_600_000, cutoffAtMs: ms + 90_000_000 };
    const linkId = `${meet.meetId}:${ids.session}`;
    const readLink = () => database.select().from(sessionMeetLinks).where(eq(sessionMeetLinks.id, linkId)).get();

    // 1. Join → push → a wiped client re-pulls the link (Layer 4) after its session.
    await joinSessionToMeet(ids.session, meet);
    await runSyncCycle();
    expect(readLink()?.localDirty).toBe(false);
    wipeLocalStore();
    await runSyncCycle();
    expect(readLink()).toMatchObject({ sessionId: ids.session, meetId: meet.meetId, deletedAt: null, localDirty: false });

    // 2. Leave → the tombstone syncs and survives a wiped re-pull.
    await leaveSessionMeet(ids.session, meet);
    await runSyncCycle();
    wipeLocalStore();
    await runSyncCycle();
    expect(readLink()?.deletedAt).not.toBeNull();
    expect(await listSessionLinksForMeet(meet.meetId)).toEqual([]);

    // 3. Re-join → the same id is undeleted server-side.
    await joinSessionToMeet(ids.session, meet);
    await runSyncCycle();
    wipeLocalStore();
    await runSyncCycle();
    expect(readLink()).toMatchObject({ deletedAt: null, localDirty: false });
    expect(database.select().from(sessionMeetLinks).all()).toHaveLength(1);
  }, 90_000);

  it('re-pushes a row edited in every in-flight window, then converges losing nothing (push-in-flight race)', async () => {
    seedDirtyChain();

    // Before each push request (until the bound), bump the gym row's monotonic
    // timestamp after the batch was serialised but before the ack lands. The
    // cycle's ack handler clears the dirty bit only when the row's current
    // timestamp still equals the one it sent; while the row keeps moving, its ack
    // never matches, so it stays dirty and re-pushes the newer value next round.
    // The cycle has no round cap, so the edits MUST be bounded or the row never
    // settles and the cycle never converges. Once the edits stop, the next push
    // captures a stable timestamp, its ack matches, and the gym converges clean
    // carrying the LATEST in-flight value — proving no edit was silently
    // clobbered across the race.
    const RACE_EDITS = 3;
    let edits = 0;
    beforePushHook = () => {
      if (edits >= RACE_EDITS) {
        return;
      }
      edits += 1;
      (database as unknown as { transaction: (fn: (tx: Transaction) => void) => void }).transaction(
        (tx) => {
          tx.update(gyms)
            .set({ localUpdatedAtMs: Date.now() + edits * 1000, name: `Edited In Flight ${edits}` })
            .where(eq(gyms.id, ids.gym))
            .run();
        },
      );
    };

    await runSyncCycle();

    // The gym raced across every bounded in-flight window (the ack skipped it each
    // time), then settled clean once the edits stopped, carrying the last in-flight
    // value. The other three rows, never touched mid-flight, converged clean too.
    const gym = database.select().from(gyms).where(eq(gyms.id, ids.gym)).get();
    expect(edits).toBe(RACE_EDITS);
    expect(gym?.name).toBe(`Edited In Flight ${RACE_EDITS}`);
    expect(gym?.localDirty).toBe(false);

    const others = [
      database.select().from(sessions).where(eq(sessions.id, ids.session)).get(),
      database
        .select()
        .from(sessionExercises)
        .where(and(eq(sessionExercises.id, ids.sessionExercise)))
        .get(),
      database.select().from(exerciseSets).where(eq(exerciseSets.id, ids.exerciseSet)).get(),
    ];
    for (const row of others) {
      expect(row?.localDirty).toBe(false);
    }
  }, 45_000);
});
