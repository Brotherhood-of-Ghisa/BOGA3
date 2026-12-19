import { AtlasRoute, ROUTE_RPC } from '@/src/auth/atlas-route';
import { ATLAS_ORIGIN, FRANKFURT_ORIGIN } from '@/src/config/atlas';

const t = 1_800_000_000_000;
const permit = { writer: 'atlas', epoch: 3, owner: 'a', checkpoint: t - 5_000, now: t, until: t + 60_000 };
const switchover = { ...permit, epoch: 4, writer: 'frankfurt' };
const push = '/rest/v1/rpc/sync_push';
const auth = (token: string) => ({ headers: { Authorization: 'Bearer ' + token } });
const ok = {} as Response;
let clock: number;
let gate: AtlasRoute;
beforeEach(() => {
  clock = t;
  gate = new AtlasRoute('a', { atlas: ATLAS_ORIGIN, frankfurt: FRANKFURT_ORIGIN }, () => clock);
});

it.each([null, { owner: 'b' }, { writer: 'cloud' }, { epoch: 1.1 }, { epoch: 0 }, { until: t },
  { now: '123' }, { checkpoint: t + 1 }, { checkpoint: t - 1_200_001 }])('refuses invalid authority %j', bad => {
  expect(() => gate.accept(bad && { ...permit, ...bad }, t)).toThrow('verified writer');
});

it('rejects replay, altered decisions and late responses even after losing authority', () => {
  gate.accept(switchover, t);
  gate.revoke();
  expect(() => gate.accept(permit, t)).toThrow();
  expect(() => gate.accept({ ...switchover, writer: 'atlas' }, t)).toThrow();
  expect(() => gate.accept({ ...switchover, checkpoint: t }, t)).toThrow();
  clock += 15_001;
  expect(() => gate.accept(switchover, t)).toThrow();
});

it('allows only pinned Auth and Frankfurt discovery without an active writer', async () => {
  const send = jest.fn(async () => ok);
  const dr = gate.transport('frankfurt', send);
  const atlas = gate.transport('atlas', send);
  const rpc = '/rest/v1/rpc/' + ROUTE_RPC;
  await dr(FRANKFURT_ORIGIN + rpc);
  await atlas(ATLAS_ORIGIN + '/auth/v1/user');
  await expect(atlas(ATLAS_ORIGIN + rpc)).rejects.toThrow();
  await expect(atlas(FRANKFURT_ORIGIN + '/auth/v1/user')).rejects.toThrow();
  await expect(dr(FRANKFURT_ORIGIN + '.evil/auth/v1/user')).rejects.toThrow();
  await expect(dr(FRANKFURT_ORIGIN + push)).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ redirect: 'error', credentials: 'omit' }));
});

it('permits a read before the SQLite check, blocks foreign tokens, then closes on expiry', async () => {
  const send = jest.fn(async () => ok);
  const dr = gate.transport('frankfurt', send);
  const route = gate.accept(switchover, t);
  gate.activate(route, 'secondary');
  await dr(FRANKFURT_ORIGIN + '/rest/v1/rpc/sync_pull_layers', auth('secondary'));
  await expect(dr(FRANKFURT_ORIGIN + push, auth('secondary'))).rejects.toThrow();
  gate.confirm(route);
  await expect(dr(FRANKFURT_ORIGIN + push, auth('primary'))).rejects.toThrow();
  await dr(FRANKFURT_ORIGIN + push, auth('secondary'));
  clock += 15_000;
  await expect(dr(FRANKFURT_ORIGIN + push, auth('secondary'))).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(2);
});

it('restores merge history and conflict reads before confirmation without allowing resolution writes', async () => {
  const send = jest.fn(async () => ok);
  const transport = gate.transport('atlas', send);
  gate.activate(gate.accept(permit, t), 'primary');
  const base = ATLAS_ORIGIN + '/rest/v1/rpc/exercise_merge_';
  for (const call of ['snapshot', 'review']) await transport(base + call, auth('primary'));
  await expect(transport(base + 'review', auth('secondary'))).rejects.toThrow();
  await expect(transport(base + 'save_conflict', auth('primary'))).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(2);
});

it('discards a late Atlas success after a switch', async () => {
  const route = gate.accept(permit, t);
  gate.activate(route, 'primary');
  gate.confirm(route);
  const send = jest.fn(async () => {
    gate.accept(switchover, t);
    return ok;
  });
  await expect(gate.transport('atlas', send)(ATLAS_ORIGIN + push, auth('primary'))).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(1);
});

describe('dedicated Preview configuration', () => {
  const env = process.env;
  const url = 'https://atlas.example.invalid:8443/mobile/' + 'a'.repeat(40);
  beforeEach(() => {
    process.env = { ...env, EXPO_PUBLIC_BOGA_ATLAS: '1', EXPO_PUBLIC_BOGA_RECOVERY: '1',
      EXPO_PUBLIC_BOGA_RECOVERY_OWNER: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      EXPO_PUBLIC_BOGA_RECOVERY_KEY: 'sb_publishable_dr', EXPO_PUBLIC_SUPABASE_URL: url,
      EXPO_PUBLIC_SUPABASE_ANON_KEY: 'sb_publishable_primary' };
  });
  afterEach(() => { process.env = env; });
  it('blocks the actual test deployment on the live identity before opening storage or starting any client', () => {
    jest.isolateModules(() => {
      jest.doMock('expo-application', () => ({ applicationId: 'com.phano.boga3' }));
      const sdk = jest.requireMock('@supabase/supabase-js');
      const kv = jest.requireMock('expo-sqlite/kv-store');
      const cfg: typeof import('@/src/config/atlas') = jest.requireActual('@/src/config/atlas');
      const auth: typeof import('@/src/auth/supabase') = jest.requireActual('@/src/auth/supabase');
      const fetch = jest.spyOn(global, 'fetch');
      try {
        expect(cfg.mobileDatabaseName).toThrow('Invalid Atlas');
        expect(() => jest.requireActual('@/src/config/device-storage')).toThrow('Invalid Atlas');
        expect(auth.getSupabaseMobileClient).toThrow('Invalid Atlas');
        expect(auth.getAtlasRecovery).toThrow('Invalid Atlas');
        expect(kv.SQLiteStorage).not.toHaveBeenCalled();
        expect(sdk.createClient).not.toHaveBeenCalled();
        expect(fetch).not.toHaveBeenCalled();
      } finally {
        fetch.mockRestore();
      }
    });
  });

  it.each(['com.phano.boga3.dev', 'com.phano.boga3'])('checks the native app ID for %s', applicationId => {
    jest.isolateModules(() => {
      jest.doMock('expo-application', () => ({ applicationId }));
      const cfg: typeof import('@/src/config/atlas') = jest.requireActual('@/src/config/atlas');
      if (applicationId.endsWith('.dev')) {
        expect(cfg.mobileDatabaseName()).toBe('boga-atlas.db');
        expect(() => cfg.requireAtlasAccount('atlas-observer@example.com')).toThrow();
        process.env.EXPO_PUBLIC_BOGA_RECOVERY_KEY = 'sb_publishable_primary';
        expect(cfg.mobileDatabaseName).toThrow();
      } else expect(cfg.mobileDatabaseName).toThrow();
    });
  });
});

const permanent = { ...permit, version: 2, activated: t - 1000, until: t + 15_000 };

it('keeps the original snapshot on fresh short permissions after a day on one writer', () => {
  const route = gate.accept(permanent, t);
  clock += 86_400_000;
  const renewed = gate.accept({ ...permanent, now: clock, until: clock + 15_000 }, clock);
  expect(renewed).toEqual(route);
  gate.activate(renewed, 'token');
  clock += 15_001;
  expect(() => gate.check(renewed)).toThrow('verified writer');
});

it.each([{ version: 3 }, { version: undefined }, { activated: undefined }, { activated: null },
  { activated: t + 1 }, { activated: t - 6_000 }, { activated: t - 1.5 },
  { checkpoint: t - 721_001 }, { until: t + 15_001 }])('rejects invalid controller proof %j', change => {
  expect(() => gate.accept({ ...permanent, ...change }, t)).toThrow('verified writer');
});

it('rejects an expired response presented again as a fresh poll', () => {
  gate.accept(permanent, t);
  clock += 16_000;
  expect(() => gate.accept(permanent, clock)).toThrow('verified writer');
  gate.revoke();
  expect(() => gate.accept(permanent, clock)).toThrow('verified writer');
  expect(gate.accept({ ...permanent, now: clock, until: clock + 15_000 }, clock)).toMatchObject({ writer: 'atlas' });
});

it('rejects rewritten activation, backward time and a legacy downgrade', () => {
  gate.accept(permanent, t);
  const newer = { ...permanent, now: t + 1 };
  expect(() => gate.accept({ ...newer, activated: t }, t)).toThrow();
  expect(() => gate.accept({ ...newer, activated: t - 2_000, epoch: 4 }, t)).toThrow();
  expect(() => gate.accept({ ...newer, epoch: 4, activated: t, checkpoint: t - 10_000 }, t)).toThrow();
  expect(() => gate.accept({ ...permit, epoch: 5 }, t)).toThrow();
});

describe('emergency Frankfurt activation', () => {
  const emergency = { ...switchover, version: 3, activated: t - 30_000, checkpoint: t - 86_400_000,
    acceptance: 'a'.repeat(64), lossUs: 60_000_000, until: t + 15_000 };

  it('keeps the original replay cutoff after a day on hold and pins the exact decision', () => {
    const route = gate.accept(emergency, t);
    expect(route).toMatchObject({ checkpoint: emergency.checkpoint, acceptance: emergency.acceptance, lossUs: emergency.lossUs });
    expect(() => gate.accept(emergency, t)).toThrow();
    const fresh = { ...emergency, now: t + 1 };
    expect(() => gate.accept({ ...fresh, acceptance: 'b'.repeat(64) }, t)).toThrow();
    expect(() => gate.accept({ ...fresh, lossUs: 12 }, t)).toThrow();
    expect(gate.accept(fresh, t)).toEqual(route);
    expect(() => gate.accept({ ...fresh, epoch: 5, now: t + 2 }, t)).toThrow();
    expect(() => gate.accept({ ...permit, epoch: 5, now: t + 2 }, t)).toThrow();
    expect(gate.accept({ ...permit, version: 2, activated: t, now: t + 2, until: t + 12_000, epoch: 6 }, t).writer).toBe('atlas');
  });

  it.each([{ version: 2 }, { version: 4 }, { writer: 'atlas' }, { acceptance: '' }, { acceptance: 'z'.repeat(64) },
    { lossUs: 0 }, { lossUs: 60_000_001 }, { lossUs: '30' }, { until: t + 15_001 }, { activated: t + 1 },
    { checkpoint: t - 149_999 }])('holds on unverified emergency permission %j', bad => {
    expect(() => gate.accept({ ...emergency, ...bad }, t)).toThrow();
  });
});
