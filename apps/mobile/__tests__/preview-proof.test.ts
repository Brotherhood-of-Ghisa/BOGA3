import { createHash, generateKeyPairSync, randomUUID, webcrypto } from 'node:crypto';
import { request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

const origin = 'https://aaaaaaaaaaaaaaaaaaaa.supabase.co';
const batch = 'a'.repeat(32);
const now = Math.floor(Date.now() / 1000);
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const owners = Array.from({ length: 5 }, (_, i) => {
  const id = randomUUID();
  const email = 'user' + i + '@example.invalid';
  return { id, email, binding: createHash('sha256').update(id + '|' + email).digest('hex'),
    alias: 'trial-' + String(i).repeat(24) + '@example.invalid', password: String(i).repeat(48) };
});
const config = { host: 'preview.test.ts.net:10000', key: 'sb_publishable_' + batch, batch,
  mode: 'compare', owners, snapshot: 1000, until: Date.now() + 3600000,
  publicKey: publicKey.export({ format: 'pem', type: 'spki' }) };
const issuer = { batch, origin, pins: owners.map(o => o.binding),
  signingKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64') };
const env: Record<string, string> = { SUPABASE_URL: origin, SUPABASE_ANON_KEY: 'anon', BOGA_PREVIEW_AUTH: JSON.stringify(issuer) };
const oldFetch = global.fetch;
const oldCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
let issue: (req: Request) => Promise<Response>;
let gateway: Server;
let who = owners[0];
let upstream: jest.Mock;
let deny = '';

beforeAll(() => {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
  Object.assign(globalThis, { Deno: { serve: (fn: typeof issue) => { issue = fn; }, env: { get: (k: string) => env[k] } } });
  jest.requireActual('../../../supabase/scripts/failover/preview-auth.ts');
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, 'Deno');
  if (oldCrypto) Object.defineProperty(globalThis, 'crypto', oldCrypto);
  else Reflect.deleteProperty(globalThis, 'crypto');
  global.fetch = oldFetch;
});
const response = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
beforeEach(async () => {
  who = owners[0];
  deny = '';
  upstream = jest.fn(async (url: string, init: RequestInit) => {
    const token = new Headers(init.headers).get('authorization');
    if (url.endsWith('grant_type=password')) {
      if (JSON.parse(String(init.body)).email !== who.alias) throw new Error();
      return response({ access_token: 'atlas-only', user: { id: deny === 'local' ? 'other' : who.id, email: who.alias,
        role: 'authenticated', email_confirmed_at: 'date', app_metadata: { preview_batch: batch, preview_mode: 'compare' } } });
    }
    if (token !== 'Bearer atlas-only') throw new Error();
    if (url.endsWith('scope=local')) return new Response(null, { status: deny === 'logout' ? 500 : 204 });
    if (!url.endsWith('preview_compare')) throw new Error();
    return response({ owner: deny === 'foreign' ? 'other' : who.id, batch, snapshot: config.snapshot,
      completed: 0, latest: null, extra: 'never send' });
  });
  gateway = jest.requireActual('../../../supabase/scripts/failover/preview-gateway.cjs').create(config, upstream);
  await new Promise<void>(resolve => gateway.listen(0, '127.0.0.1', resolve));
});
afterEach(() => new Promise<void>(resolve => gateway.close(() => resolve())));

function send(path: string, body: object | undefined, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; data: Record<string, string> }>((resolve, reject) => {
    const req = request({ method: body ? 'POST' : 'GET', host: '127.0.0.1', port: (gateway.address() as AddressInfo).port, path,
      headers: { host: config.host, apikey: config.key, 'x-boga-preview': batch, 'content-type': 'application/json', ...headers } },
    res => {
      let text = '';
      res.on('data', chunk => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode!, data: JSON.parse(text) }));
    });
    req.on('error', reject);
    req.end(JSON.stringify(body));
  });
}
async function sign(challenge: string, patch = {}, user = {}, exercise = false) {
  const claims = { iss: origin + '/auth/v1', role: 'authenticated', aud: 'authenticated', sub: who.id, email: who.email,
    session_id: randomUUID(), iat: now, exp: now + 300, amr: [{ method: 'password', timestamp: now }], ...patch };
  const bearer = 'Bearer header.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.cloud';
  global.fetch = jest.fn(async () => response({ id: who.id, email: who.email, role: 'authenticated',
    aud: 'authenticated', email_confirmed_at: 'date', ...user }));
  const result = await issue(new Request(origin + '/functions/v1/preview-auth', {
    method: 'POST', headers: { authorization: bearer, 'content-type': 'application/json' },
    body: JSON.stringify({ challenge, batch, ...(exercise ? { mode: 'exercise' } : {}) }),
  }));
  if (exercise && !JSON.parse(env.BOGA_PREVIEW_AUTH).workouts) {
    expect(global.fetch).not.toHaveBeenCalled();
    return result;
  }
  expect(global.fetch).toHaveBeenCalledWith(origin + '/auth/v1/user', expect.objectContaining({
    headers: { apikey: 'anon', authorization: bearer }, redirect: 'error',
  }));
  return result;
}
async function proof() {
  const { data: { challenge } } = await send('/preview/challenge', {});
  const res = await sign(challenge);
  expect(res.status).toBe(200);
  const data = await res.json();
  expect(Object.keys(data).sort()).toEqual(['expires', 'signature']);
  return { challenge, owner: who.id, ...data };
}

test.each([0, 1, 2, 3, 4])('one proof and one comparison for owner %i, even with concurrent replay', async i => {
  who = owners[i];
  const ticket = await proof();
  const results = await Promise.all([send('/preview/compare', ticket), send('/preview/compare', ticket)]);
  expect(results.map(r => r.status).sort()).toEqual([200, 403]);
  expect(results.find(r => r.status === 200)?.data).toEqual({ owner: who.id, snapshot: 1000, batch, completed: 0, latest: null });
  expect(upstream).toHaveBeenCalledTimes(3);
  expect(upstream.mock.calls.every(([url]) => url.startsWith('http://127.0.0.1:48950/'))).toBe(true);
  expect(JSON.stringify(upstream.mock.calls)).not.toContain(who.email);
  expect(upstream.mock.calls[2][0]).toMatch(/scope=local$/);
});

test.each([{ client_id: 'agent' }, { exp: now - 1 }, { sub: randomUUID() }, { aud: 'anon' },
  { iss: 'https://foreign.invalid' }, { amr: [{ method: 'password', timestamp: now - 100 }] },
  { amr: [{ method: 'otp', timestamp: now }] }])('rejects non-fresh or unauthorized Cloud session %#', async patch => {
  expect((await sign('a'.repeat(64), patch)).status).toBe(403);
});
test.each([{ email_confirmed_at: null }, { is_anonymous: true }, { factors: [{ status: 'verified' }] },
  { email: 'changed@example.invalid' }])('rejects ineligible accounts %#', async patch => {
  expect((await sign('a'.repeat(64), {}, patch)).status).toBe(403);
});
test.each(['local', 'foreign', 'logout'])('refuses a failed Atlas check and closes the local login %s', async reason => {
  deny = reason;
  expect((await send('/preview/compare', await proof())).status).toBe(403);
  expect(upstream.mock.calls.at(-1)?.[0]).toMatch(/scope=local$/);
});
test.each([{ owner: owners[1].id }, { expires: 1 }, { signature: '0'.repeat(128) }, { challenge: '0'.repeat(64) }])(
  'a modified proof never opens an Atlas session %#', async patch => {
    expect((await send('/preview/compare', { ...await proof(), ...patch })).status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });
test('rejects stale batches, credentials, sync, agents and legacy login', async () => {
  expect((await send('/preview/challenge', {}, { 'x-boga-preview': 'b'.repeat(32) })).status).toBe(403);
  expect((await send('/preview/challenge', {}, { authorization: 'Bearer cloud' })).status).toBe(403);
  for (const path of ['/auth/v1/token?grant_type=password', '/rest/v1/rpc/sync_push', '/functions/v1/agent-api']) {
    expect((await send(path, {})).status).toBe(404);
  }
  expect(upstream).not.toHaveBeenCalled();
});

test.each(['malformed', 'oversized', 'compressed', 'missing bearer'])('rejects %s input before contacting Auth', async kind => {
  global.fetch = jest.fn();
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (kind !== 'missing bearer') headers.authorization = 'Bearer a.b.c';
  if (kind === 'compressed') headers['content-encoding'] = 'gzip';
  const body = JSON.stringify({ batch, challenge: 'a'.repeat(64) });
  const result = await issue(new Request(origin + '/functions/v1/preview-auth', {
    method: 'POST', headers, body: kind === 'malformed' ? '{' : kind === 'oversized' ? ' '.repeat(512) + body : body,
  }));
  expect(result.status).toBe(403);
  expect(global.fetch).not.toHaveBeenCalled();
});

describe('workout gateway', () => {
  const token = 'atlas.test.session';
  const auth = { authorization: 'Bearer ' + token };
  let writer = 'atlas';
  beforeEach(async () => {
    await new Promise<void>(resolve => gateway.close(() => resolve()));
    writer = 'atlas';
    env.BOGA_PREVIEW_AUTH = JSON.stringify({ ...issuer, workouts: true });
    upstream = jest.fn(async (url: string, init: RequestInit) => {
      const body = init.body ? JSON.parse(String(init.body)) : {};
      const headers = new Headers(init.headers);
      const user = { id: who.id, email: who.alias, role: 'authenticated', email_confirmed_at: 'date',
        app_metadata: { preview_mode: 'exercise', preview_batch: batch } };
      const session = { user, access_token: token, refresh_token: 'local-refresh' };
      if (url.endsWith('grant_type=password')) {
        if (body.email !== who.alias || body.password !== who.password) throw new Error();
        return response(session);
      }
      if (url.endsWith('grant_type=refresh_token') && body.refresh_token === 'local-refresh') return response(session);
      if (headers.get('authorization') !== auth.authorization) return new Response(null, { status: 401 });
      if (url.endsWith('scope=local')) return new Response(null, { status: 204 });
      if (url.endsWith('/auth/v1/user')) return response(user);
      if (headers.get('x-boga-preview') !== batch || headers.get('content-profile') !== 'app_public') throw new Error();
      if (url.endsWith('/preview_recovery_route')) return response({ now, until: now + 10, writer,
        owner: who.id, version: 2, preview_batch: batch });
      if (init.method === 'GET' && url.includes('/rest/v1/user_')) return response({ id: who.id });
      if (url.endsWith('/sync_push') && headers.get('x-boga-sync-protocol') === '8') return response(body);
      throw new Error();
    });
    gateway = jest.requireActual('../../../supabase/scripts/failover/preview-gateway.cjs')
      .create({ ...config, mode: 'exercise' }, upstream);
    await new Promise<void>(resolve => gateway.listen(0, '127.0.0.1', resolve));
  });
  afterEach(() => { env.BOGA_PREVIEW_AUTH = JSON.stringify(issuer); });

  async function ticket(workout = true) {
    const { data: { challenge } } = await send('/preview/challenge', { mode: 'exercise' });
    const result = await sign(challenge, {}, {}, workout);
    expect(result.status).toBe(200);
    return { challenge, owner: who.id, ...await result.json() };
  }

  test.each([0, 1, 2, 3, 4])('owner %i gets only Atlas tokens and can sync', async i => {
    who = owners[i];
    const proof = await ticket();
    expect(await send('/preview/session', proof)).toEqual({ status: 200,
      data: { owner: who.id, batch, access_token: token, refresh_token: 'local-refresh' } });
    expect((await send('/preview/session', proof)).status).toBe(403);
    expect((await send('/rest/v1/rpc/sync_push', { owner: who.id },
      { ...auth, 'x-boga-sync-protocol': '8', 'content-profile': 'public' })).data).toEqual({ owner: who.id });
    expect((await send('/auth/v1/token?grant_type=refresh_token', { refresh_token: 'local-refresh' })).status).toBe(200);
    expect(await new Promise<number>(resolve => {
      request({ host: '127.0.0.1', port: (gateway.address() as AddressInfo).port,
        path: '/auth/v1/logout?scope=local', method: 'POST',
        headers: { ...auth, host: config.host, apikey: config.key, 'x-boga-preview': batch } },
      res => { res.resume(); resolve(res.statusCode!); }).end();
    })).toBe(204);
    expect(upstream.mock.calls.every(([url]) => url.startsWith('http://127.0.0.1:48950/'))).toBe(true);
    expect(JSON.stringify(upstream.mock.calls)).not.toContain(who.email);
  });

  it('limits profile reads to the signed-in UUID and target reads to its RLS-scoped settings row', async () => {
    const profile = '/rest/v1/user_profiles?select=id%2Cusername&id=eq.';
    const settings = '/rest/v1/user_settings?select=weekly_working_set_target&id=eq.';
    for (const path of [profile + who.id, settings + 'settings']) {
      expect((await send(path, undefined, auth)).status).toBe(200);
    }
    for (const path of [profile + owners[1].id, profile + 'settings', settings + owners[1].id,
      settings + who.id, settings + 'settings&id=eq.other', settings + 'settings&limit=1']) {
      expect((await send(path, undefined, auth)).status).toBe(403);
    }
  });

  it('refuses comparison tickets, old clients, unauthenticated sync, Coach and held routes', async () => {
    expect((await send('/preview/challenge', {})).status).toBe(403);
    expect((await send('/preview/session', await ticket(false))).status).toBe(403);
    for (const path of ['/preview/compare', '/auth/v1/token?grant_type=password', '/rest/v1/rpc/coach_set_control',
      '/rest/v1/rpc/group_join', '/rest/v1/rpc/notification_register']) {
      expect((await send(path, {}, auth)).status).toBe(404);
    }
    expect((await send('/rest/v1/rpc/sync_push', {})).status).toBe(401);
    expect(upstream).not.toHaveBeenCalled();
    writer = 'frankfurt';
    expect((await send('/preview/session', await ticket())).status).toBe(403);
    expect(upstream.mock.calls.at(-1)?.[0]).toContain('/logout?scope=local');
    env.BOGA_PREVIEW_AUTH = JSON.stringify(issuer);
    expect((await sign('a'.repeat(64), {}, {}, true)).status).toBe(403);
  });
});
