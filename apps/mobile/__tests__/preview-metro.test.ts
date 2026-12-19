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
