import { spawnSync } from 'node:child_process';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

const preview = jest.requireActual('../preview-metro.cjs');
const route = jest.requireActual('../../../scripts/dev/metro-route.cjs');
const { proxy } = jest.requireActual('../scripts/preview-server.cjs');
const revision = 'a'.repeat(40);
const runtime = preview.runtime();
const env = { EXPO_PUBLIC_BOGA_METRO_BACKEND: 'atlas', EXPO_PUBLIC_BOGA_METRO_REVISION: revision,
  EXPO_PUBLIC_BOGA_METRO_RUNTIME: runtime };

test('native profile pins different private servers and only accepts a dev client key', () => {
  const inputs = { BOGA_METRO_ATLAS_HOST: 'atlas.example.ts.net', BOGA_METRO_MAC_HOST: 'mac.example.ts.net',
    BOGA_METRO_DEV_KEY: 'sb_publishable_local', BOGA_METRO_REVISION: revision };
  expect(preview.nativeConfig(inputs)).toEqual({ mac: 'https://mac.example.ts.net:9445',
    atlas: 'https://atlas.example.ts.net:9443', devUrl: 'https://mac.example.ts.net:9444',
    devKey: inputs.BOGA_METRO_DEV_KEY, runtime, revision });
  expect(() => preview.nativeConfig({ ...inputs, BOGA_METRO_DEV_KEY: 'sb_secret_invalid' })).toThrow();
  expect(() => preview.nativeConfig({ ...inputs, BOGA_METRO_MAC_HOST: 'localhost' })).toThrow();
  expect(() => preview.nativeConfig({ ...inputs, BOGA_METRO_MAC_HOST: inputs.BOGA_METRO_ATLAS_HOST })).toThrow();
});

test('a server identifies its deployment, refuses obsolete requests and preserves Expo middleware', () => {
  const next = jest.fn();
  const server = { enhanceMiddleware: () => next };
  preview.attach({ server }, env);
  const handle = server.enhanceMiddleware();
  const res = { writeHead: jest.fn(), end: jest.fn() };
  handle({ url: '/boga-preview' }, res);
  expect(JSON.parse(res.end.mock.calls[0][0])).toEqual({ backend: 'atlas', revision, runtime });
  handle({ url: '/entry.bundle?boga=previous' }, res);
  expect(res.writeHead).toHaveBeenCalledWith(409);
  expect(next).not.toHaveBeenCalled();
  handle({ url: '/entry.bundle?boga=' + [runtime, revision, 'atlas'].join('.') }, res);
  expect(next).toHaveBeenCalledTimes(1);
  expect(() => preview.attach({ server }, { ...env, EXPO_PUBLIC_BOGA_METRO_RUNTIME: 'old' })).toThrow();
  expect(() => preview.metadata({ ...env, EXPO_PUBLIC_BOGA_METRO_BACKEND: 'cloud' })).toThrow();
});

test('protect unrelated Tailscale ports and public Funnel mappings', () => {
  const host = 'mac.example.ts.net';
  const target = 'http://127.0.0.1:48971';
  const address = host + ':9445';
  const state = { TCP: { 9445: {} }, Web: { [address]: { Handlers: { '/': { Proxy: target } } } } };
  expect(() => route(null, host, 9445, target)).not.toThrow();
  expect(() => route(state, host, 9445, target)).not.toThrow();
  expect(() => route(state, host, 9445, 'other')).toThrow();
  expect(() => route({ AllowFunnel: { [address]: true } }, host, 9445, target)).toThrow();
});

test('the Serve proxy only forwards the owner and strips user identity headers', async () => {
  const upstream = http.createServer((req, res) => res.end(req.headers['tailscale-user-login'] ?? 'ok'));
  await new Promise<void>(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const server = proxy((upstream.address() as AddressInfo).port, 'owner');
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const url = 'http://127.0.0.1:' + server.address().port;
    const read = (user: string) => new Promise<[number | undefined, string]>((resolve, reject) => {
      http.get(url, { headers: { 'Tailscale-User-Login': user } }, response => {
        let text = '';
        response.on('data', chunk => { text += chunk; });
        response.on('end', () => resolve([response.statusCode, text]));
      }).on('error', reject);
    });
    expect(await read('other')).toEqual([403, '']);
    expect(await read('owner')).toEqual([200, 'ok']);
  } finally {
    server.close();
    upstream.close();
  }
});

test.each(['local', 'deploy', 'local --backend cloud', 'deploy --backend dev --backend atlas',
  'local --ref main --backend dev', 'rollback --backend dev'])('rejects invalid CLI before any service action: %s', args => {
  const cli = path.resolve(__dirname, '../../../boga');
  const result = spawnSync(cli, ['metro', ...args.split(' ')], { encoding: 'utf8' });
  expect(result.status).toBe(2);
  expect(result.stdout).toContain('--backend dev|atlas');
});

describe('Brotherhood of Ghisa Atlas Metro access', () => {
  const deployment = { location: 'atlas', backend: 'atlas', runtime, revision, host: 'atlas.example.ts.net' };
  const login = 'member@example.com';
  const cap = 'atlas.example.ts.net/cap/atlas-metro';
  const grant = JSON.stringify({ [cap]: [{ read: true }] });
  const bundle = '/.expo/.virtual-metro-entry.bundle?platform=ios&dev=true&minify=false&hot=false&transform.engine=hermes&boga='
    + [runtime, revision, 'atlas'].join('.');
  const asset = '/assets/?unstable_path=.%2Fassets%2Faudio%2Frepeating-short.wav&platform=ios&hash=' + 'f'.repeat(32);
  const nativeAsset = asset.replace('%2Frepeating', '/repeating').replace('&platform=', '?platform=');
  const requests: http.IncomingHttpHeaders[] = [];
  let upstream: http.Server;
  let server: http.Server;
  let url: string;

  async function listen(target: http.Server) {
    await new Promise<void>(resolve => target.listen(0, '127.0.0.1', resolve));
    return (target.address() as AddressInfo).port;
  }

  beforeEach(async () => {
    requests.length = 0;
    upstream = http.createServer((req, res) => {
      requests.push(req.headers);
      res.end('ok');
    });
    upstream.on('upgrade', (req, socket) => {
      requests.push(req.headers);
      socket.end('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n');
    });
    server = proxy(await listen(upstream), 'owner', deployment);
    url = 'http://127.0.0.1:' + await listen(server);
  });

  afterEach(() => {
    server.close();
    upstream.close();
  });

  function request(path: string, options: { user?: string; caps?: string; method?: string; upgrade?: boolean } = {}) {
    const { user = login, caps = grant, method = 'GET', upgrade = false } = options;
    return new Promise<number | undefined>((resolve, reject) => {
      const req = http.request(url + path, { method, headers: {
        ...(user && { 'Tailscale-User-Login': user }),
        ...(caps && { 'Tailscale-App-Capabilities': caps }),
        ...(upgrade && { Connection: 'Upgrade', Upgrade: 'websocket' }),
        Authorization: 'not-for-metro',
      } });
      req.on('response', response => { response.resume(); resolve(response.statusCode); });
      req.on('upgrade', (response, socket) => { socket.destroy(); resolve(response.statusCode); });
      req.on('error', error => {
        if (upgrade && (error as NodeJS.ErrnoException).code === 'ECONNRESET') resolve(undefined);
        else reject(error);
      });
      req.end();
    });
  }

  test('members read only launcher metadata, the current iOS bundle and media without forwarding their identity', async () => {
    for (const route of ['/boga-preview', bundle, asset, nativeAsset]) expect(await request(route)).toBe(200);
    expect(requests).toHaveLength(4);
    for (const headers of requests) {
      expect(headers.host).toBe('atlas.example.ts.net:9443');
      expect(headers.authorization).toBeUndefined();
      expect(headers['tailscale-user-login']).toBeUndefined();
      expect(headers['tailscale-app-capabilities']).toBeUndefined();
    }
    expect(await request('/boga-preview', { caps: '' })).toBe(403);
  });

  test('login and explicit read capability are both required on every request', async () => {
    expect(await request('/boga-preview', { user: '' })).toBe(403);
    for (const caps of ['', '{', 'null', '{"other":[{"read":true}]}', JSON.stringify({ [cap]: { read: true } }),
      JSON.stringify({ [cap]: [{ read: 'true' }] }), JSON.stringify({ [cap]: [{ read: false }] })]) {
      expect(await request('/boga-preview', { caps })).toBe(403);
    }
    expect(requests).toEqual([]);
  });

  test('no member control endpoints, unrelated paths, other bundles or WebSockets', async () => {
    for (const route of ['/deploy', '/rollback', '/reload', '/json/list', '/index.bundle', bundle + '1',
      nativeAsset.replace('ios', 'android'), nativeAsset + '&platform=ios', nativeAsset.replace('audio', '..'),
      asset.replace('audio', '..'), asset.replace('.wav', '.js'), asset + '&platform=android']) {
      expect(await request(route)).toBe(403);
    }
    expect(await request('/boga-preview', { method: 'POST' })).toBe(403);
    expect(await request('/hot', { upgrade: true })).toBeUndefined();
    expect(requests).toEqual([]);
    expect(await request('/hot', { user: 'owner', caps: '', upgrade: true })).toBe(101);
    expect(requests).toHaveLength(1);
  });

  test.each([['mac', 'dev'], ['mac', 'atlas'], ['atlas', 'dev']])('keep %s Metro with %s backend owner-only', async (location, backend) => {
    server.close();
    server = proxy((upstream.address() as AddressInfo).port, 'owner', { ...deployment, location, backend });
    url = 'http://127.0.0.1:' + await listen(server);
    expect(await request('/boga-preview')).toBe(403);
    expect(await request('/boga-preview', { user: 'owner', caps: '' })).toBe(200);
  });
});
