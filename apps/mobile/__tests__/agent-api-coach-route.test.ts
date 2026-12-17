import { webcrypto } from 'node:crypto';
import {
  forward, receive, routing, type Broker, type Controls, type Decision, type Writer,
} from '../../../supabase/functions/agent-api/coach-route.ts';

const realFetch = globalThis.fetch;
const cryptoDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
beforeAll(() => Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true }));
afterEach(() => { globalThis.fetch = realFetch; });
afterAll(() => {
  if (cryptoDescriptor) Object.defineProperty(globalThis, 'crypto', cryptoDescriptor);
  else Reflect.deleteProperty(globalThis, 'crypto');
});

const config: Broker = {
  role: 'issuer',
  atlas: { origin: 'https://node.tailnet.ts.net:10000', key: 'a'.repeat(64) },
  frankfurt: { origin: 'https://abcdefghijklmnopqrst.supabase.co', key: 'b'.repeat(64) },
};
const identity = {
  userId: 'owner', clientId: 'coach', grantedAt: '2026-01-01T00:00:00Z',
  expiresAt: 4102444800, scopes: ['openid'], accessToken: 'private-bearer',
  permissions: { plan: true, edit: false, workout: false },
};
const path = '/v1/agent/workouts?limit=2';
const request = () => new Request('https://issuer.invalid' + path, {
  method: 'POST', body: '{"name":"test"}',
  headers: { authorization: 'Bearer private-bearer', cookie: 'private-cookie', 'idempotency-key': 'receipt',
    'content-type': 'application/json', 'x-boga-proof': 'spoof', 'x-boga-owner': 'spoof' },
});

function harness(writer: Writer = 'atlas') {
  let current: Decision = { writer, epoch: 10 };
  const received: Request[] = [];
  const requests: Request[] = [];
  const consumed = new Set<string>();
  const controls: Controls = {
    locate: jest.fn(async () => current),
    challenge: jest.fn(async () => crypto.randomUUID()),
    gate: jest.fn(async ({ frame, operation }, finish) => {
      if (operation.writer !== current.writer || operation.epoch !== current.epoch) return false;
      if (finish) return consumed.has(frame.nonce);
      if (consumed.has(frame.nonce)) return false;
      consumed.add(frame.nonce);
      return true;
    }),
    dispatch: jest.fn(async (req, agent) => {
      received.push(req);
      return Response.json({ owner: agent.userId, writer: current.writer }, { headers: { 'set-cookie': 'private' } });
    }),
  };
  const accept = (role: Writer, req: Request) => receive({ role, key: config[role].key }, req, controls);
  globalThis.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(String(input), init);
    expect(init?.redirect).toBe('error');
    requests.push(req.clone());
    const role = req.url.startsWith(config.atlas.origin + '/') ? 'atlas' : 'frankfurt';
    expect(req.url).toBe(config[role].origin + '/functions/v1/agent-api/internal');
    return accept(role, req);
  }) as typeof fetch;
  const reserve = jest.fn(async () => ({ issued: Date.now(), version: 1, permissions: identity.permissions }));
  const send = () => forward(config, request(), identity, 'trace', path, reserve);
  return { reserve, requests, received, accept, controls, send, change: (next: Decision) => { current = next; } };
}

it('requires an explicit role and separate HTTPS destinations and proof keys', () => {
  expect(routing(undefined)).toBeNull();
  expect(routing(JSON.stringify(config))).toEqual(config);
  expect(routing(JSON.stringify({ role: 'atlas', key: config.atlas.key }))?.role).toBe('atlas');
  for (const obj of [{}, null, { role: 'atlas', key: '' }, { ...config, atlas: config.frankfurt },
    { ...config, atlas: { ...config.atlas, origin: config.atlas.origin + '@other.invalid' } },
    { ...config, frankfurt: { ...config.frankfurt, key: config.atlas.key } }]) {
    expect(() => routing(JSON.stringify(obj))).toThrow();
  }
});

it.each(['atlas', 'frankfurt'] as const)('rebuilds only signed fields at %s and strips credentials', async writer => {
  const h = harness(writer);
  const result = await h.send();
  expect(await result.json()).toEqual({ owner: 'owner', writer });
  expect(result.headers.get('set-cookie')).toBeNull();
  expect(result.headers.get('x-boga-reply')).toBeNull();
  expect(h.received).toHaveLength(1);
  const [req] = h.received;
  expect(req.url).toBe('https://internal.invalid' + path);
  expect(req.method).toBe('POST');
  expect(req.headers.get('idempotency-key')).toBe('receipt');
  expect(await req.json()).toEqual({ name: 'test' });
  expect(req.headers.has('authorization')).toBe(false);
  for (const item of h.requests) {
    expect(item.headers.has('authorization')).toBe(false);
    expect(await item.text()).not.toMatch(/private-bearer|private-cookie|spoof/);
  }
});

it('refuses altered, replayed and cross-writer messages before dispatch', async () => {
  const h = harness();
  await h.send();
  const req = h.requests[2];
  await expect(h.accept('atlas', req.clone())).rejects.toThrow();
  await expect(h.accept('frankfurt', req.clone())).rejects.toThrow();
  const altered = (await req.clone().text()).replace('owner', 'other');
  await expect(h.accept('atlas', new Request(req, { body: altered }))).rejects.toThrow();
  expect(h.received).toHaveLength(1);
});

it('does not release stale data or retry when authority changes after execution', async () => {
  const h = harness();
  jest.mocked(h.controls.locate).mockResolvedValueOnce({ writer: 'atlas', epoch: 10 })
    .mockResolvedValueOnce({ writer: 'frankfurt', epoch: 11 });
  await expect(h.send()).rejects.toThrow();
  expect(h.received).toHaveLength(1);
  expect(h.requests).toHaveLength(4);
});

it('fails closed on a missing decision, denied grant, expired message, or failed completion', async () => {
  const h = harness();
  jest.mocked(h.controls.locate).mockRejectedValueOnce(new Error('hold'));
  await expect(h.send()).rejects.toThrow();
  jest.mocked(h.controls.gate).mockResolvedValueOnce(false);
  await expect(h.send()).rejects.toThrow();
  expect(h.received).toHaveLength(0);
  jest.mocked(h.controls.gate).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  await expect(h.send()).rejects.toThrow();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 9000);
  try { await expect(h.accept('atlas', h.requests[3].clone())).rejects.toThrow(); } finally { clock.mockRestore(); }
  expect(h.received).toHaveLength(1);
});

it('bounds unsigned request content before consulting the controller and rejects a different receiver path', async () => {
  const h = harness();
  const huge = new Request('https://issuer.invalid' + path, { method: 'POST', body: 'x'.repeat(65537) });
  await expect(forward(config, huge, identity, 'trace', path, h.reserve)).rejects.toThrow();
  expect(h.requests).toHaveLength(0);
  await h.send();
  const req = h.requests[1];
  const other = new Request(req.url + '?redirect=1', { method: 'POST', headers: req.headers, body: await req.text() });
  await expect(h.accept('atlas', other)).rejects.toThrow();
  expect(h.received).toHaveLength(1);
});

it('binds concurrent dispatches to distinct consumed nonces', async () => {
  const h = harness();
  await Promise.all([h.send(), h.send()]);
  const scoped = jest.mocked(h.controls.dispatch).mock.calls.map(args => args[2]);
  const authorized = jest.mocked(h.controls.gate).mock.calls.filter(args => !args[1]).map(args => args[0].frame.nonce);
  expect(new Set(scoped).size).toBe(2);
  expect(scoped.sort()).toEqual(authorized.sort());
});

it('requires committed authority for the exact operation before dispatch and never extends a delayed reservation', async () => {
  const h = harness();
  h.reserve.mockRejectedValueOnce(new Error('connection lost'));
  await expect(h.send()).rejects.toThrow();
  expect(h.requests).toHaveLength(2);
  expect(h.reserve).toHaveBeenCalledWith(expect.objectContaining({
    writer: 'atlas', epoch: 10, userId: 'owner', path, idempotency: 'receipt',
  }), expect.any(String));
  for (const offset of [-8000, 2000]) {
    h.reserve.mockResolvedValueOnce({ issued: Date.now() + offset, version: 2, permissions: identity.permissions });
    await expect(h.send()).rejects.toThrow();
  }
  h.reserve.mockResolvedValueOnce({ issued: Date.now(), version: 3, permissions: { ...identity.permissions, plan: false } });
  await expect(h.send()).rejects.toThrow();
  expect(h.controls.gate).not.toHaveBeenCalled();
  expect(h.received).toHaveLength(0);
});
