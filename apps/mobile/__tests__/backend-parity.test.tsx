import { act, render, screen } from '@testing-library/react-native';

import { backendProfile, backendStorage, mobileDatabaseName } from '@/src/config/atlas';
import { BackendRows } from '@/components/sync-status/backend-rows';
import { ConnectionEventLog } from '@/components/connectivity/connection-event-log';
import { __resetSupabaseMobileClientForTests, getAtlasRecovery, getMobileAuthRuntimeConfig } from '@/src/auth/supabase';
import { createConnectionDiagnostics } from '@/src/connectivity/diagnostics';
import { subscribeToSyncEvents } from '@/src/connectivity/sync-events';
import { PRIMARY_RUNTIME_STATE_ID } from '@/src/data/clock';
import { CURRENT_APP_VERSION } from '@/src/data/exercise-catalog-seeds';
import { sessions, syncRuntimeState } from '@/src/data/schema';
import { __resetLogBufferForTests } from '@/src/logging/buffer';
import { setLoggingUserId } from '@/src/logging/currentUser';
import { runSyncCycle, type WireEntity } from '@/src/sync/cycle';
import { TOPO_LAYERS } from '@/src/sync/topo-order';
import { getAuthStorageKey, PROD_BUNDLE_ID } from '@/src/utils/app-flavor';
import { DEV_BUNDLE_ID } from '@/src/utils/isDevMode';
import { createInMemoryDatabase, type InMemoryTestDatabase } from './helpers/in-memory-db';

// Only the test registry admits BOTH identities to these reserved test domains.
// Use the real app config resolver, Supabase SDK, transport checks, SQLite cycle and views.
jest.mock('@/src/config/atlas-deployment', () => ({
  ATLAS_UPGRADE: {
    applications: ['com.phano.boga3.dev', 'com.phano.boga3'],
    primary: 'https://migrated.invalid', standby: 'https://standby.invalid',
    primaryKey: 'sb_publishable_primary', standbyKey: 'sb_publishable_secondary',
    issuer: 'https://coach.invalid', issuerKey: 'sb_publishable_coach',
  },
  ATLAS_DEPLOYMENT: {
    applications: ['com.phano.boga3.dev', 'com.phano.boga3'], synthetic: false,
    primary: /^https:\/\/primary\.invalid$/, standby: 'https://standby.invalid',
    reservedHosts: ['primary.invalid', 'standby.invalid'], email: 'owner@example.invalid',
  },
}));
jest.unmock('@supabase/supabase-js');
jest.unmock('@/src/auth/session-user');
let mockIdentity: string;
let mockDb: InMemoryTestDatabase;
const mockSessions = new Map<string, string>();
const mockReads = new Set<string>();
jest.mock('expo-application', () => ({ get applicationId() { return mockIdentity; } }));
jest.mock('@/src/auth/storage', () => ({
  __resetAuthStorageAdapterForTests: jest.fn(),
  getAuthStorageAdapter: () => ({
    getItem: async (key: string) => { mockReads.add(key); return mockSessions.get(key) ?? null; },
    setItem: async (key: string, value: string) => { mockSessions.set(key, value); },
    removeItem: async (key: string) => { mockSessions.delete(key); },
  }),
}));
jest.mock('@/src/data/bootstrap', () => ({ bootstrapLocalDataLayer: async () => mockDb }));
jest.mock('@/src/sync/muscle-target-adoption', () => ({ adoptOrUploadMuscleTargets: jest.fn() }));
jest.mock('@/src/sync/combined-muscle-migration', () => ({ migrateLegacyMuscleSetupLogged: jest.fn() }));
jest.mock('@/src/preferences/hooks', () => ({ useDateFormat: () => 'DD-MM-YYYY' }));

const user = { id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', email: 'owner@example.invalid' };
const originalEnv = { ...process.env };
const originalFetch = global.fetch;
const checkpoint = Date.now() - 60_000;
function session(writer: string) {
  return JSON.stringify({ user, token_type: 'bearer', access_token: writer, refresh_token: writer + '-refresh',
    expires_in: 3600, expires_at: Math.round(Date.now() / 1000) + 3600 });
}

function recordWorkout(id: string, seconds: number) {
  const start = checkpoint + seconds * 1000;
  mockDb.insert(sessions).values({
    id, status: 'completed', startedAt: new Date(start), completedAt: new Date(start + 100),
    localUpdatedAtMs: start + 101, localDirty: true,
  }).run();
}

function server() {
  const writes: string[] = [];
  const dataCalls: string[] = [];
  let writer = 'atlas';
  let epoch = 1;
  let version = 1;
  const rows: WireEntity[] = [];
  const reply = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
  const send: typeof fetch = async (input, init) => {
    const { host, pathname } = new URL(String(input));
    const target = host === 'primary.invalid' || host === 'migrated.invalid' ? 'atlas' : host === 'standby.invalid' ? 'frankfurt' : 'invalid';
    const headers = new Headers(init?.headers);
    if (headers.get('authorization') !== 'Bearer ' + target) throw new Error('wrong token');
    if (pathname === '/auth/v1/user') return reply(user);
    if (pathname === '/rest/v1/rpc/preview_recovery_route' && target === 'frankfurt') {
      const now = Date.now();
      return reply({ writer, owner: user.id, checkpoint, epoch, now, until: now + 15_000,
        version: 2, activated: checkpoint + 500 });
    }
    dataCalls.push(target);
    if (target !== writer) throw new Error('unauthorized target');
    const args = JSON.parse(String(init?.body));
    if (pathname === '/rest/v1/rpc/sync_push') {
      for (const row of args.entities) {
        writes.push(target + '/' + row.id);
        rows.push(row);
      }
      const before = String(version++);
      return reply({ ok: true, version_before: before, version_after: String(version), version_needs_pull: false });
    }
    if (pathname !== '/rest/v1/rpc/sync_pull_layers') throw new Error('unexpected operation');
    const pages = Object.fromEntries(Object.keys(args.cursors).map(i => [i, {
      entities: rows.filter(row => TOPO_LAYERS[Number(i)].includes(row.type)), has_more: false, next_cursor: null,
    }]));
    return reply({ pages, version: String(version), unchanged: args.known_version === String(version) || undefined });
  };
  return {
    send, writes, dataCalls,
    route(next: string) {
      epoch++;
      writer = next;
      if (next === 'frankfurt') rows.length = 0; // Lagging standby. Handback uses its reconciled contents.
    },
  };
}

const pending = () => mockDb.select().from(sessions).all().filter(row => row.localDirty).map(row => row.id);
async function sync(expectSuccess = true) {
  await act(async () => {
    const result = await runSyncCycle();
    expect(result === 'converged').toBe(expectSuccess);
  });
}

it.each([[DEV_BUNDLE_ID, 'preview'], [PROD_BUNDLE_ID, 'production']])(
  'uses the same routing, offline replay and diagnostics with an approved pair on %s', async (identity, namespace) => {
    __resetSupabaseMobileClientForTests();
    mockIdentity = identity;
    Object.assign(process.env, { EXPO_PUBLIC_BOGA_ATLAS: '1', EXPO_PUBLIC_BOGA_RECOVERY: '1',
      EXPO_PUBLIC_BOGA_RECOVERY_OWNER: user.id, EXPO_PUBLIC_BOGA_RECOVERY_KEY: 'sb_publishable_secondary',
      EXPO_PUBLIC_SUPABASE_URL: 'https://primary.invalid', EXPO_PUBLIC_SUPABASE_ANON_KEY: 'sb_publishable_primary' });
    const fixture = createInMemoryDatabase();
    mockDb = fixture.database;
    const api = server();
    global.fetch = api.send;
    const cloud = 'boga3-auth-' + namespace;
    const auth = cloud + '-recovery';
    const existing = session('cloud');
    mockSessions.set(cloud, existing);
    const diagnostics = createConnectionDiagnostics(user.id);
    const stop = subscribeToSyncEvents(user.id, diagnostics.reportSync, diagnostics.reportBackend);
    try {
      expect(getAuthStorageKey()).toBe(auth);
      expect(mobileDatabaseName()).toBe('boga-recovery.db');
      expect(backendStorage()).toMatchObject({ preferences: 'boga-recovery-kv.db', backups: 'recovery-backups' });
      const { signInWithPassword }: typeof import('@/src/auth/service') = jest.requireActual('@/src/auth/service');
      const send = jest.spyOn(global, 'fetch');
      await expect(signInWithPassword({ email: 'cloud@example.invalid', password: 'dummy' })).rejects.toThrow('recovery account');
      expect(send).not.toHaveBeenCalled();
      send.mockRestore();
      mockSessions.set(auth, session('atlas'));
      mockSessions.set(auth + '-frankfurt', session('frankfurt'));
      setLoggingUserId(user.id);
      mockDb.insert(syncRuntimeState).values({
        id: PRIMARY_RUNTIME_STATE_ID, accountUserId: user.id, bootstrapCompletedAt: new Date(checkpoint),
        appliedSeedMigrationAppVersion: CURRENT_APP_VERSION,
      }).run();
      recordWorkout('accepted', 1);
      expect([backendProfile().mode, getMobileAuthRuntimeConfig().isConfigured]).toEqual(['recovery', true]);
      expect(getAtlasRecovery()).toBeTruthy();
      render(<BackendRows userId={user.id} />);
      await sync();
      expect(screen.getByTestId('settings-active-backend')).toHaveTextContent(/Atlas NAS$/);
      expect(screen.getByTestId('settings-standby')).toHaveTextContent(/Frankfurt$/);
      expect(pending()).toEqual([]);
      api.route('hold');
      const before = api.dataCalls.length;
      recordWorkout('offline', 2);
      await sync(false);
      expect(api.dataCalls).toHaveLength(before);
      expect(pending()).toEqual(['offline']);
      expect(screen.getByTestId('settings-active-backend')).toHaveTextContent(/Awaiting verification$/);
      api.route('frankfurt');
      await sync();
      expect(pending()).toEqual([]);
      expect(screen.getByTestId('settings-active-backend')).toHaveTextContent(/Frankfurt$/);
      expect(screen.getByTestId('settings-standby')).toHaveTextContent(/None$/);
      api.route('atlas');
      await sync();
      await sync();
      expect(pending()).toEqual([]);
      expect(api.writes).toEqual(['atlas/accepted', 'frankfurt/accepted', 'frankfurt/offline']);
      expect(mockDb.select().from(sessions).all()).toHaveLength(2);
      expect(mockReads.has(cloud)).toBe(false);
      expect(mockReads.has(auth)).toBe(true);
      expect(mockReads.has(auth + '-frankfurt')).toBe(true);
      expect(mockSessions.get(cloud)).toBe(existing);
      expect(screen.getByTestId('settings-active-backend')).toHaveTextContent(/Atlas NAS$/);
      expect(screen.getByTestId('settings-last-switch')).toHaveTextContent(/\d\d:\d\d:\d\d/);
      const { events } = diagnostics.getSnapshot();
      expect(events.flatMap(e => e.kind === 'backend' ? [e.data] : [])).toEqual([
        { change: 'switched', backend: 'atlas' },
        { change: 'recovered', backend: 'frankfurt', count: 1 },
        { change: 'switched', backend: 'frankfurt' },
        { change: 'paused', backend: 'atlas' },
      ]);
      render(<ConnectionEventLog events={events} />);
      expect(screen.getByText('Recovered 1 workout')).toBeTruthy();
      expect(screen.getByText('Returned to Atlas NAS')).toBeTruthy();
      expect(screen.getByLabelText(/Sync completed, .*Frankfurt/)).toBeTruthy();
    } finally {
      stop();
      act(() => __resetSupabaseMobileClientForTests());
      setLoggingUserId(null);
      __resetLogBufferForTests();
      fixture.close();
      mockSessions.clear();
      mockReads.clear();
      for (const name of Object.keys(process.env)) if (!(name in originalEnv)) delete process.env[name];
      Object.assign(process.env, originalEnv);
      global.fetch = originalFetch;
    }
  },
);


it.each([[DEV_BUNDLE_ID, 'preview'], [PROD_BUNDLE_ID, 'production']])(
  'preserves pending local data and isolates the new logins on a same-dataset upgrade of %s', async (identity, namespace) => {
    __resetSupabaseMobileClientForTests();
    mockIdentity = identity;
    Object.assign(process.env, { EXPO_PUBLIC_BOGA_ATLAS: 'upgrade', EXPO_PUBLIC_BOGA_RECOVERY: '1',
      EXPO_PUBLIC_BOGA_RECOVERY_OWNER: '', EXPO_PUBLIC_BOGA_RECOVERY_KEY: 'sb_publishable_secondary',
      EXPO_PUBLIC_SUPABASE_URL: 'https://migrated.invalid', EXPO_PUBLIC_SUPABASE_ANON_KEY: 'sb_publishable_primary' });
    const fixture = createInMemoryDatabase();
    mockDb = fixture.database;
    const api = server();
    global.fetch = api.send;
    const cloud = 'boga3-auth-' + namespace;
    mockSessions.set(cloud, session('cloud'));
    try {
      expect(mobileDatabaseName()).toBe('scaffolding-local.db');
      expect(backendStorage()).toBeNull();
      expect(getAuthStorageKey()).toBe(cloud + '-paired');
      mockDb.insert(syncRuntimeState).values({
        id: PRIMARY_RUNTIME_STATE_ID, accountUserId: user.id, bootstrapCompletedAt: new Date(checkpoint),
        appliedSeedMigrationAppVersion: CURRENT_APP_VERSION,
      }).run();
      recordWorkout('pending-before-upgrade', 3);
      mockSessions.set(cloud + '-paired', session('atlas'));
      mockSessions.set(cloud + '-paired-frankfurt', session('frankfurt'));
      setLoggingUserId(user.id);
      const recovery = getAtlasRecovery()!;
      await expect(recovery.select()).rejects.toThrow();
      expect(pending()).toEqual(['pending-before-upgrade']);
      await sync(); // Cold background cycle must bind the existing SQLite owner.
      expect(() => recovery.bindDevice('different', false)).toThrow();
      expect(api.writes).toEqual(['atlas/pending-before-upgrade']);
      expect(mockReads.has(cloud)).toBe(false);
      expect(mockSessions.get(cloud)).toContain('cloud');
      expect(pending()).toHaveLength(0);
      process.env.EXPO_PUBLIC_BOGA_RECOVERY_OWNER = user.id;
      expect(backendProfile).toThrow();
      process.env.EXPO_PUBLIC_BOGA_RECOVERY_OWNER = '';
      process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://primary.invalid';
      expect(backendProfile).toThrow();
      delete process.env.EXPO_PUBLIC_BOGA_ATLAS;
      delete process.env.EXPO_PUBLIC_BOGA_RECOVERY;
      delete process.env.EXPO_PUBLIC_BOGA_RECOVERY_KEY;
      process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://migrated.invalid';
      expect(backendProfile).toThrow();
    } finally {
      __resetSupabaseMobileClientForTests();
      setLoggingUserId(null);
      fixture.close();
      mockSessions.clear();
      mockReads.clear();
      for (const name of Object.keys(process.env)) if (!(name in originalEnv)) delete process.env[name];
      Object.assign(process.env, originalEnv);
      global.fetch = originalFetch;
    }
  },
);


it.each([user.id, null])('keeps existing local edits private when the stored owner is %s and a different user signs in', async owner => {
  mockIdentity = PROD_BUNDLE_ID;
  Object.assign(process.env, { EXPO_PUBLIC_BOGA_ATLAS: 'upgrade', EXPO_PUBLIC_BOGA_RECOVERY: '1',
    EXPO_PUBLIC_BOGA_RECOVERY_OWNER: '', EXPO_PUBLIC_BOGA_RECOVERY_KEY: 'sb_publishable_secondary',
    EXPO_PUBLIC_SUPABASE_URL: 'https://migrated.invalid', EXPO_PUBLIC_SUPABASE_ANON_KEY: 'sb_publishable_primary' });
  const fixture = createInMemoryDatabase();
  mockDb = fixture.database;
  const api = server();
  global.fetch = api.send;
  const auth: typeof import('@/src/auth/service') = jest.requireActual('@/src/auth/service');
  auth.__resetAuthForTests();
  const published: string[] = [];
  const unsubscribe = auth.subscribeToAuthState(() => {
    const account = auth.getAuthSnapshot().user;
    if (account) published.push(account.id);
  });
  try {
    mockDb.insert(syncRuntimeState).values({
      id: PRIMARY_RUNTIME_STATE_ID, accountUserId: owner, bootstrapCompletedAt: new Date(checkpoint),
      appliedSeedMigrationAppVersion: CURRENT_APP_VERSION,
    }).run();
    recordWorkout('not-yet-synced', 2);
    mockSessions.set(getAuthStorageKey(), session('atlas').replace(user.id,'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'));
    const result = await auth.bootstrapAuthState();
    expect(result).toMatchObject({ status: 'ready', user: null, session: null });
    if (owner === null) expect(result.lastError).toContain('preserved');
    expect(published).toEqual([]);
    expect(pending()).toEqual(['not-yet-synced']);
    expect(api.writes).toEqual([]);
  } finally {
    unsubscribe();
    auth.__resetAuthForTests();
    fixture.close();
    mockSessions.clear();
    mockReads.clear();
    for (const name of Object.keys(process.env)) if (!(name in originalEnv)) delete process.env[name];
    Object.assign(process.env, originalEnv);
    global.fetch = originalFetch;
  }
});

it.each(['return', 'throw'])('clears the published account and preserves pending edits on sign-out failure (%s)', async failure => {
  mockIdentity = PROD_BUNDLE_ID;
  Object.assign(process.env, { EXPO_PUBLIC_BOGA_ATLAS: 'upgrade', EXPO_PUBLIC_BOGA_RECOVERY: '1',
    EXPO_PUBLIC_BOGA_RECOVERY_OWNER: '', EXPO_PUBLIC_BOGA_RECOVERY_KEY: 'sb_publishable_secondary',
    EXPO_PUBLIC_SUPABASE_URL: 'https://migrated.invalid', EXPO_PUBLIC_SUPABASE_ANON_KEY: 'sb_publishable_primary' });
  const fixture = createInMemoryDatabase();
  mockDb = fixture.database;
  global.fetch = server().send;
  const auth: typeof import('@/src/auth/service') = jest.requireActual('@/src/auth/service');
  auth.__resetAuthForTests();
  try {
    mockDb.insert(syncRuntimeState).values({
      id: PRIMARY_RUNTIME_STATE_ID, accountUserId: user.id, bootstrapCompletedAt: new Date(checkpoint),
      appliedSeedMigrationAppVersion: CURRENT_APP_VERSION,
    }).run();
    recordWorkout('pending-signout', 3);
    const key = getAuthStorageKey();
    mockSessions.set(key, session('atlas'));
    mockSessions.set(key + '-frankfurt', session('frankfurt'));
    expect((await auth.bootstrapAuthState()).user?.id).toBe(user.id);
    const client = getAtlasRecovery()!;
    const fail = jest.spyOn(client.current.auth, 'signOut');
    const error = new Error('refresh unavailable');
    if (failure === 'throw') fail.mockRejectedValueOnce(error);
    else fail.mockResolvedValueOnce({ error: error as import('@supabase/supabase-js').AuthError });
    await expect(auth.signOut()).rejects.toThrow('refresh unavailable');
    expect(auth.getAuthSnapshot()).toMatchObject({ session: null, user: null });
    expect(pending()).toEqual(['pending-signout']);
    expect(mockSessions.has(key)).toBe(false);
    expect(mockSessions.has(key + '-frankfurt')).toBe(false);
  } finally {
    auth.__resetAuthForTests();
    fixture.close();
    mockSessions.clear();
    mockReads.clear();
    for (const name of Object.keys(process.env)) if (!(name in originalEnv)) delete process.env[name];
    Object.assign(process.env, originalEnv);
    global.fetch = originalFetch;
  }
});

it('restores the bound owner when a background cycle has already selected Frankfurt', async () => {
  mockIdentity = PROD_BUNDLE_ID;
  Object.assign(process.env, { EXPO_PUBLIC_BOGA_ATLAS: 'upgrade', EXPO_PUBLIC_BOGA_RECOVERY: '1',
    EXPO_PUBLIC_BOGA_RECOVERY_OWNER: '', EXPO_PUBLIC_BOGA_RECOVERY_KEY: 'sb_publishable_secondary',
    EXPO_PUBLIC_SUPABASE_URL: 'https://migrated.invalid', EXPO_PUBLIC_SUPABASE_ANON_KEY: 'sb_publishable_primary' });
  const fixture = createInMemoryDatabase();
  mockDb = fixture.database;
  const auth: typeof import('@/src/auth/service') = jest.requireActual('@/src/auth/service');
  auth.__resetAuthForTests();
  try {
    mockDb.insert(syncRuntimeState).values({
      id: PRIMARY_RUNTIME_STATE_ID, accountUserId: user.id, bootstrapCompletedAt: new Date(checkpoint),
      appliedSeedMigrationAppVersion: CURRENT_APP_VERSION,
    }).run();
    recordWorkout('pending-offline', 3);
    const key = getAuthStorageKey();
    mockSessions.set(key, session('atlas'));
    mockSessions.set(key + '-frankfurt', session('frankfurt'));
    const api = server();
    global.fetch = api.send;
    const client = getAtlasRecovery()!;
    client.bindDevice(user.id, false);
    api.route('frankfurt');
    expect((await client.select()).writer).toBe('frankfurt');
    expect(() => client.atlasPasswordClient()).toThrow();
    expect((await auth.bootstrapAuthState()).user?.id).toBe(user.id);
    expect(pending()).toEqual(['pending-offline']);
    expect(api.writes).toEqual([]);
  } finally {
    auth.__resetAuthForTests();
    fixture.close();
    mockSessions.clear();
    mockReads.clear();
    for (const name of Object.keys(process.env)) if (!(name in originalEnv)) delete process.env[name];
    Object.assign(process.env, originalEnv);
    global.fetch = originalFetch;
  }
});
