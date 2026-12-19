import { Alert } from 'react-native';
import { AtlasRecovery } from '@/src/auth/atlas-recovery';
const ATLAS_ORIGIN = 'https://primary.invalid/mobile/path';
const FRANKFURT_ORIGIN = 'https://secondary.invalid';

jest.unmock('@supabase/supabase-js');
const mockStore = new Map<string, string>();
jest.mock('@/src/auth/storage', () => ({
  getAuthStorageAdapter: () => ({
    getItem: async (key: string) => mockStore.get(key) ?? null,
    setItem: async (key: string, value: string) => { mockStore.set(key, value); },
    removeItem: async (key: string) => { mockStore.delete(key); },
  }),
}));

const original = global.fetch;
const primary = 'boga3-auth-atlas';
const secondary = primary + '-frankfurt';
const user = { id: 'owner', email: 'atlas-owner@example.com' };
const session = (name: string) => ({
  user, access_token: 'test-' + name, refresh_token: 'refresh-' + name, expires_in: 3600,
  expires_at: Math.round(Date.now() / 1000) + 3600, token_type: 'bearer',
});
const response = (data: unknown) => new Response(JSON.stringify(data), {
  status: 200, headers: { 'Content-Type': 'application/json' },
});
let client: AtlasRecovery;
let writer: string;
let epoch: number;
let wrongUser: boolean;
let checkpoint: number;
let requests: string[];
const transport: typeof fetch = async (input, init) => {
  const url = String(input);
  const dr = url.startsWith(FRANKFURT_ORIGIN + '/');
  const path = url.slice((dr ? FRANKFURT_ORIGIN : ATLAS_ORIGIN).length);
  const headers = new Headers(init?.headers);
  const name = dr ? 'secondary' : 'primary';
  requests.push(name + ' ' + path);
  expect(headers.get('apikey')).toBe('sb_publishable_' + name);
  if (path === '/auth/v1/token?grant_type=password' && dr) return response(session(name));
  expect(headers.get('Authorization')).toBe('Bearer test-' + name);
  if (path === '/auth/v1/user') return response(wrongUser ? { ...user, id: 'different' } : user);
  if (path === '/rest/v1/rpc/preview_recovery_route' && dr) {
    expect(headers.get('content-profile')).toBe('app_public');
    const now = Date.now();
    if (mockStore.has(primary + '-coach')) {
      return response({ owner: user.id, writer, epoch, checkpoint, now, until: now + 15_000, version: 2, activated: checkpoint });
    }
    return response({ owner: user.id, writer, epoch, checkpoint, now, until: now + 30_000 });
  }
  if (path === '/rest/v1/rpc/sync_push') return response({ ok: true });
  if (path.startsWith('/auth/v1/logout')) return response({});
  throw new Error('Unexpected request ' + path);
};
beforeEach(() => {
  mockStore.clear();
  mockStore.set(primary, JSON.stringify(session('primary')));
  mockStore.set(secondary, JSON.stringify(session('secondary')));
  global.fetch = transport;
  requests = [];
  checkpoint = Date.now() - 60_000;
  writer = 'atlas';
  epoch = 1;
  wrongUser = false;
});
afterEach(() => {
  client?.stop();
  global.fetch = original;
  jest.restoreAllMocks();
});
const start = () => {
  client = new AtlasRecovery({
    mode: 'recovery', owner: user.id, email: user.email, drKey: 'sb_publishable_secondary',
    origins: { atlas: ATLAS_ORIGIN, frankfurt: FRANKFURT_ORIGIN },
  }, 'sb_publishable_primary', primary);
};

it('uses independent persisted SDK sessions and switches the same running client twice', async () => {
  start();
  const onSwitch = jest.fn();
  client.onSwitch = onSwitch;
  const atlas = client.current;
  for (const name of ['atlas', 'frankfurt', 'atlas']) {
    writer = name;
    const route = await client.select();
    expect(client.status.getSnapshot().active).toBeNull();
    client.confirm(route);
    expect(client.status.getSnapshot().active).toBe(name);
    expect(route.writer).toBe(name);
    const result = await client.current.schema('app_public').rpc('sync_push', { entities: [] });
    expect(result.error).toBeNull();
    expect(client.current === atlas).toBe(name === 'atlas');
    epoch++;
  }
  expect(requests.filter(path => path.endsWith('/sync_push'))).toEqual([
    'primary /rest/v1/rpc/sync_push', 'secondary /rest/v1/rpc/sync_push', 'primary /rest/v1/rpc/sync_push',
  ]);
  expect(onSwitch).toHaveBeenCalledTimes(2);
  expect((await client.signOutBoth()).error).toBeNull();
  expect(client.status.getSnapshot()).toMatchObject({ active: null, switchedAt: null, verifiedAt: null });
  expect(mockStore.has(primary)).toBe(false);
  expect(mockStore.has(secondary)).toBe(false);
});

it('withdraws the previously active writer when the control service withholds permission', async () => {
  start();
  client.confirm(await client.select());
  const previous = client.status.getSnapshot().verifiedAt;
  writer = 'hold';
  epoch++;
  await expect(client.select()).rejects.toThrow();
  expect(client.status.getSnapshot()).toMatchObject({ active: null, switchedAt: null, verifiedAt: previous });
});

it('can cold start with the approved Frankfurt session while Atlas is unavailable', async () => {
  mockStore.delete(primary);
  writer = 'frankfurt';
  start();
  expect((await client.select()).writer).toBe('frankfurt');
  expect(() => client.atlasPasswordClient()).toThrow('Reopen BoGa');
  const active = (await client.current.auth.getSession()).data.session!;
  expect(client.owner(active)).toBe(true);
  expect(client.owner({ ...active, user: { ...active.user, email: 'atlas-observer@example.com' } })).toBe(false);
  expect(requests.every(r => r.startsWith('secondary'))).toBe(true);
});

it('refuses the wrong authenticated identity and cancels an in-flight selection on stop', async () => {
  start();
  wrongUser = true;
  await expect(client.select()).rejects.toThrow();
  wrongUser = false;
  const pending = client.select();
  client.stop();
  await expect(pending).rejects.toThrow();
});

it('asks for the test password once and persists only a distinct secondary session', async () => {
  mockStore.delete(secondary);
  const prompt = jest.spyOn(Alert, 'prompt').mockImplementation((_title, _message, buttons) => {
    if (Array.isArray(buttons)) buttons[1].onPress?.('synthetic');
  });
  start();
  await client.enrol();
  await client.enrol();
  expect(prompt).toHaveBeenCalledTimes(1);
  expect(mockStore.get(secondary)).toContain('test-secondary');
  expect(mockStore.get(primary)).toContain('test-primary');
  expect(mockStore.get(secondary)).not.toContain('synthetic');
});

it('clears both persisted sessions when Frankfurt cannot revoke its token', async () => {
  global.fetch = async (url, init) => String(url).startsWith(FRANKFURT_ORIGIN + '/auth/v1/logout')
    ? new Response('{"message":"offline"}', { status: 500 }) : transport(url, init);
  start();
  await client.select();
  expect((await client.signOutBoth()).error).toBeTruthy();
  expect(mockStore.has(primary)).toBe(false);
  expect(mockStore.has(secondary)).toBe(false);
  await expect(client.select()).rejects.toThrow();
});

it('clears the pair even if the SDK cannot obtain a session before logout', async () => {
  start();
  await client.select();
  const failure = new Error('expired session unavailable');
  jest.spyOn(client.current.auth, 'signOut').mockRejectedValueOnce(failure);
  await expect(client.signOutBoth()).rejects.toBe(failure);
  expect(mockStore.has(primary)).toBe(false);
  expect(mockStore.has(secondary)).toBe(false);
});

it('binds an empty installation only once and refuses unowned pending work', () => {
  client = new AtlasRecovery({
    mode: 'recovery', reuseLocalData: true, owner: '', email: '', drKey: 'sb_publishable_secondary',
    origins: { atlas: ATLAS_ORIGIN, frankfurt: FRANKFURT_ORIGIN },
  }, 'sb_publishable_primary', primary);
  expect(() => client.bindDevice(null, false)).toThrow();
  client.bindDevice(null, true);
  const loggedIn = session('primary') as unknown as import('@supabase/supabase-js').Session;
  client.acceptPrimary(loggedIn);
  expect(client.owner(loggedIn)).toBe(true);
  const other = { ...loggedIn, user: { ...loggedIn.user, id: 'different' } };
  client.acceptPrimary(other);
  expect(client.owner(other)).toBe(false);
});

function withIssuer(mismatch = false) {
  const issuer = { url: 'https://coach.invalid', key: 'sb_publishable_coach' };
  const calls: string[] = [];
  global.fetch = async (input, init) => {
    if (!String(input).startsWith(issuer.url + '/')) return transport(input, init);
    const url = new URL(String(input));
    calls.push(url.pathname);
    const headers = new Headers(init?.headers);
    expect(headers.get('apikey')).toBe(issuer.key);
    expect(init?.redirect).toBe('error');
    if (url.pathname === '/auth/v1/token') return response(session('coach'));
    expect(headers.get('Authorization')).toBe('Bearer test-coach');
    if (url.pathname === '/auth/v1/user') return response(mismatch ? { ...user, id: 'other' } : user);
    return response([]);
  };
  client = new AtlasRecovery({
    mode: 'recovery', owner: user.id, email: user.email, drKey: 'sb_publishable_secondary',
    origins: { atlas: ATLAS_ORIGIN, frankfurt: FRANKFURT_ORIGIN }, reuseLocalData: true, issuer,
  }, 'sb_publishable_primary', primary);
  return calls;
}

it('pairs Cloud controls only on demand and never sends training calls or writer credentials there', async () => {
  const calls = withIssuer();
  expect(calls).toEqual([]);
  const prompt = jest.spyOn(Alert, 'prompt').mockImplementation((_title, _message, buttons) => {
    if (Array.isArray(buttons)) buttons[1].onPress?.('synthetic');
  });
  const [cloud, same] = await Promise.all([client.coachControls(), client.coachControls()]);
  expect(same).toBe(cloud);
  expect(prompt).toHaveBeenCalledTimes(1);
  expect(mockStore.get(primary + '-coach')).toContain('test-coach');
  expect((await cloud.auth.oauth.listGrants()).error).toBeNull();
  expect((await cloud.from('agent_plan_permissions').select('*')).error).toBeNull();
  expect((await cloud.from('sessions').select('*')).error).toBeTruthy();
  expect(calls).toEqual(['/auth/v1/token', '/auth/v1/user', '/auth/v1/user/oauth/grants', '/rest/v1/agent_plan_permissions']);
  expect((await client.signOutBoth()).error).toBeNull();
  expect(mockStore.has(primary + '-coach')).toBe(false);
});

it('clears a mismatched issuer account without reading grants', async () => {
  mockStore.set(primary + '-coach', JSON.stringify(session('coach')));
  const calls = withIssuer(true);
  await expect(client.coachControls()).rejects.toThrow();
  expect(calls).toEqual(['/auth/v1/user', '/auth/v1/logout']);
  expect(mockStore.has(primary + '-coach')).toBe(false);
});

it('cannot resume an outstanding Cloud prompt after sign-out', async () => {
  const calls = withIssuer();
  let resume!: () => void;
  const prompted = new Promise<void>(resolve => {
    jest.spyOn(Alert, 'prompt').mockImplementation((_title, _message, buttons) => {
      if (Array.isArray(buttons)) resume = () => buttons[1].onPress?.('synthetic');
      resolve();
    });
  });
  const waiting = client.coachControls();
  await prompted;
  await client.signOutBoth();
  resume();
  await expect(waiting).rejects.toThrow();
  expect(calls).toEqual([]);
});

it('allows only the issuer proof RPC and binds the request to the confirmed workout owner and writer', async () => {
  mockStore.set(primary + '-coach', JSON.stringify(session('coach')));
  const calls = withIssuer();
  const route = await client.select();
  expect(() => client.coachWriter(user.id)).toThrow();
  client.confirm(route);
  expect(() => client.coachWriter('someone-else')).toThrow();
  expect(client.coachWriter(user.id)).toEqual({ p_writer: 'atlas', p_epoch: 1 });
  const issuer = (await client.coachControls()).schema('app_public');
  expect((await issuer.rpc('coach_handoff', {})).error).toBeNull();
  expect((await issuer.rpc('coach_reserve', {})).error).toBeTruthy();
  expect(calls).toEqual(['/auth/v1/user', '/rest/v1/rpc/coach_handoff']);
});

it.each(['approve', 'cancel', 'changed route', 'wrong account'])(
  'requires an owner-bound login when the replacement has no previous session (%s)', async mode => {
    mockStore.delete(primary);
    writer = 'frankfurt';
    const prompt = jest.spyOn(Alert, 'prompt').mockImplementation((_title, _message, buttons) => {
      if (mode === 'changed route') writer = 'hold';
      if (Array.isArray(buttons)) buttons[mode === 'cancel' ? 0 : 1].onPress?.('test-password');
    });
    jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const login = jest.fn();
    global.fetch = async (input, init) => {
      if (String(input) === ATLAS_ORIGIN + '/auth/v1/token?grant_type=password') {
        login(JSON.parse(String(init?.body)));
        const identity = mode === 'wrong account' ? { ...user, id: 'other' } : user;
        return response({ ...session('primary'), user: identity });
      }
      return transport(input, init);
    };
    start();
    client.confirm(await client.select());
    const standby = client.current;
    epoch++;
    writer = 'atlas';
    if (mode === 'approve') {
      const selected = await client.select();
      expect(selected.writer).toBe('atlas');
      expect(login).toHaveBeenCalledWith(expect.objectContaining({ email: user.email, password: 'test-password' }));
      expect(client.current).not.toBe(standby);
      expect(client.status.getSnapshot().active).toBeNull();
      client.confirm(selected);
      expect(client.status.getSnapshot().active).toBe('atlas');
    } else {
      await expect(client.select()).rejects.toThrow();
      expect(client.current).toBe(standby);
      expect(mockStore.has(primary)).toBe(false);
      if (mode !== 'wrong account') expect(login).not.toHaveBeenCalled();
    }
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(mockStore.get(secondary)).toContain('test-secondary');
    expect([...mockStore.values()].join('')).not.toContain('test-password');
  },
);

it('binds a fresh Preview store to a verified exercise owner and refuses an older controller batch', async () => {
  const batch = 'a'.repeat(32);
  const active = { ...user, app_metadata: { preview_mode: 'exercise', preview_batch: batch } };
  let decision = batch;
  for (const name of ['primary', 'secondary']) {
    mockStore.set(name === 'primary' ? primary : secondary, JSON.stringify({ ...session(name), user: active }));
  }
  const paths: string[] = [];
  global.fetch = async (input, init) => {
    expect(new Headers(init?.headers).get('x-boga-preview')).toBe(batch);
    const url = String(input);
    paths.push(url);
    if (url === ATLAS_ORIGIN + '/auth/v1/user') return response(active);
    if (url === ATLAS_ORIGIN + '/rest/v1/rpc/preview_recovery_route') {
      const now = Date.now();
      return response({ owner: active.id, writer, epoch, checkpoint, now, until: now + 15_000,
        version: 2, activated: checkpoint, preview_batch: decision });
    }
    throw new Error('Unexpected destination');
  };
  client = new AtlasRecovery({
    mode: 'recovery', owner: '', email: '', drKey: 'sb_publishable_secondary',
    origins: { atlas: ATLAS_ORIGIN, frankfurt: FRANKFURT_ORIGIN },
    preview: { batch, key: 'sb_publishable_primary', authOrigin: 'https://cloud.invalid', authKey: 'sb_publishable_auth' },
  }, 'sb_publishable_primary', primary);
  expect(() => client.bindDevice(null, false)).toThrow();
  client.bindDevice(null, true);
  const login = (await client.current.auth.getSession()).data.session!;
  const comparison = { ...login, user: { ...login.user, app_metadata: { preview_mode: 'compare', preview_batch: batch } } };
  client.acceptPrimary(comparison);
  expect(client.owner(comparison)).toBe(false);
  client.acceptPrimary(login);
  expect(client.owner(login)).toBe(true);
  expect(() => client.bindDevice('different', false)).toThrow();
  const route = await client.select();
  expect(client.previewAccess(user.id)).toBe(false);
  client.confirm(route);
  expect(client.previewAccess(user.id)).toBe(true);
  expect(client.previewAccess('different')).toBe(false);
  const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 16_000);
  expect(client.previewAccess(user.id)).toBe(false);
  clock.mockRestore();
  expect(client.status.getSnapshot().active).toBe('atlas');
  await client.enrol();
  expect(paths.every(p => p.startsWith(ATLAS_ORIGIN))).toBe(true);
  writer = 'frankfurt';
  await expect(client.select()).rejects.toThrow();
  expect(client.previewAccess(user.id)).toBe(false);
  writer = 'atlas';
  decision = 'b'.repeat(32);
  await expect(client.select()).rejects.toThrow();
  expect(client.status.getSnapshot().active).toBeNull();
  expect(client.previewAccess(user.id)).toBe(false);
  expect(paths.filter(path => path.includes('preview_recovery_route'))).toHaveLength(3);
});
