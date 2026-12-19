/* eslint-disable import/first */
jest.unmock('@supabase/supabase-js');
jest.unmock('@/src/config/device-storage');
jest.mock('expo-secure-store', () => {
  const values = new Map<string, string>();
  return {
    getItemAsync: async (key: string) => values.get(key) ?? null,
    setItemAsync: async (key: string, value: string) => { values.set(key, value); },
    deleteItemAsync: async (key: string) => { values.delete(key); },
  };
});
import { resolveDeviceStorage } from '@/src/config/device-storage';
import { SQLiteStorage } from 'expo-sqlite/kv-store';
const mockApp = { id: 'com.phano.boga3.dev' };
jest.mock('expo-application', () => ({ get applicationId() { return mockApp.id; } }));
jest.mock('expo-constants', () => ({ expoConfig: { extra: {} } }));
import Constants from 'expo-constants';
import { backendProfile, backendStorage, requireAtlasAccount, isAtlasTest, mobileDatabaseName } from '@/src/config/atlas';
import { requireSharingAllowed } from '@/src/config/preview';
import { previewSession } from '@/src/auth/preview-session';
import { getAtlasRecovery, getMobileAuthRuntimeConfig, __resetSupabaseMobileClientForTests } from '@/src/auth/supabase';
import { getAuthStorageKey } from '@/src/utils/app-flavor';
import { isDevMode } from '@/src/utils/isDevMode';
import { getGroupInviteCode, joinGroup } from '@/src/groups/api';
import eas from '../eas.json';
import appConfig from '../app.config';

const build = eas.build['preview-atlas'];
const pair = { primary: 'https://atlas.invalid', standby: 'https://frankfurt.invalid',
  authOrigin: 'https://aaaaaaaaaaaaaaaaaaaa.supabase.co', authKey: 'sb_publishable_cloud',
  primaryKey: 'sb_publishable_primary', standbyKey: 'sb_publishable_dr', batch: 'a'.repeat(32) };
const oldEnv = { ...process.env };
const oldFetch = global.fetch;
declare const globalThis: { __DEV__: boolean };
const dev = globalThis.__DEV__;
const extra = Constants.expoConfig!.extra!;
beforeEach(() => {
  Object.assign(process.env, build.env);
  globalThis.__DEV__ = false;
  mockApp.id = build.env.IOS_BUNDLE_ID;
  extra.env = build.env.APP_ENV;
  extra.preview = { ...pair };
});
afterEach(() => {
  __resetSupabaseMobileClientForTests();
  for (const key of Object.keys(process.env)) if (!(key in oldEnv)) delete process.env[key];
  Object.assign(process.env, oldEnv);
  globalThis.__DEV__ = dev;
  global.fetch = oldFetch;
  delete extra.preview;
  delete extra.env;
});

test('only the dedicated Release profile can supply the isolated pair', () => {
  expect(build.developmentClient).toBe(false);
  expect(build.ios).toEqual({ distribution: 'store', buildConfiguration: 'Release' });
  expect(eas.submit['preview-atlas']).toEqual(eas.submit.preview);
  expect(eas.submit['preview-atlas'].ios.ascAppId).not.toBe(eas.submit.prod.ios.ascAppId);
  expect(eas.build.preview.developmentClient).toBe(true);
  expect(eas.build.prod.environment).toBe('production');
  expect(process.env.EXPO_PUBLIC_SUPABASE_URL).toBe('https://preview.invalid');
  const evaluate = () => appConfig({ config: { name: 'Boga3 Preview', slug: 'boga3' } });
  expect(evaluate).toThrow('Unapproved');
  process.env.BOGA_PREVIEW_PAIR = JSON.stringify([pair.primary, pair.standby, pair.primaryKey, pair.standbyKey]);
  process.env.BOGA_PREVIEW_BATCH = pair.batch;
  expect(evaluate).toThrow('Unapproved');
});

test('sessions, preferences, backups and queues stay with one trial', () => {
  expect(isDevMode()).toBe(false);
  expect(() => requireAtlasAccount('any@example.test')).toThrow('Cloud proof');
  expect(isAtlasTest()).toBe(true);
  expect(getMobileAuthRuntimeConfig()).toMatchObject({ url: pair.primary, anonKey: pair.primaryKey });
  expect(backendProfile()).toMatchObject({ mode: 'recovery', origins: { atlas: pair.primary, frankfurt: pair.standby } });
  expect(backendProfile()).not.toHaveProperty('issuer');
  expect(backendProfile()).not.toHaveProperty('reuseLocalData');
  resolveDeviceStorage();
  expect(SQLiteStorage).toHaveBeenCalledWith(':memory:');
  const storage = backendStorage()!;
  const key = getAuthStorageKey();
  expect(key).toContain(pair.batch);
  for (const name of Object.values(storage)) expect(name).toContain(pair.batch);
  extra.preview.batch = 'b'.repeat(32);
  expect(mobileDatabaseName()).not.toBe(storage.database);
  expect(getAuthStorageKey()).not.toBe(key);
  expect(() => requireSharingAllowed()).toThrow('disabled');
});

test.each(['Metro', 'production', 'missing flag', 'missing pair', 'wrong run', 'shared key', 'unsafe URL',
  'wrong issuer', 'reused key', 'issuer as primary', 'issuer as standby', 'partial', 'unexpected owner', 'Cloud fallback'])('fails closed before opening storage with %s', change => {
  if (change === 'Metro') globalThis.__DEV__ = true;
  if (change === 'production') mockApp.id = eas.build.prod.env.IOS_BUNDLE_ID;
  if (change === 'missing flag') delete process.env.EXPO_PUBLIC_BOGA_ATLAS;
  if (change === 'missing pair') delete extra.preview;
  if (change === 'wrong run') extra.preview.batch = '../';
  if (change === 'shared key') extra.preview.standbyKey = pair.primaryKey;
  if (change === 'unsafe URL') extra.preview.primary = 'http://atlas.invalid';
  if (change === 'wrong issuer') extra.preview.authOrigin = 'http://example.com';
  if (change === 'reused key') extra.preview.authKey = pair.standbyKey;
  if (change === 'issuer as primary') extra.preview.primary = pair.authOrigin;
  if (change === 'issuer as standby') extra.preview.standby = pair.authOrigin;
  if (change === 'partial') delete extra.env;
  if (change === 'unexpected owner') process.env.EXPO_PUBLIC_BOGA_RECOVERY_OWNER = 'injected';
  if (change === 'Cloud fallback') process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://cloud.invalid';
  expect(mobileDatabaseName).toThrow('Invalid Atlas');
  expect(getAuthStorageKey).toThrow('Invalid Atlas');
});

test('invites and joins cannot send requests', async () => {
  global.fetch = jest.fn();
  await expect(getGroupInviteCode('abc')).rejects.toThrow('disabled');
  await expect(joinGroup('abc')).rejects.toThrow('disabled');
  expect(global.fetch).not.toHaveBeenCalled();
});

test.each(['valid', 'wrong device', 'foreign', 'retired', 'missing refresh', 'wrong email', 'short proof',
  'challenge denied', 'password denied', 'proof denied', 'logout denied', 'unexpected logout', 'session denied'])('Preview workout session %s', async mode => {
  const calls: string[] = [];
  const now = Date.now();
  const user = { id: '12345678-1234-1234-1234-123456789abc', email: 'test@example.invalid' };
  const challenge = '3'.repeat(64);
  const signature = '1'.repeat(128);
  const expires = now + 20000;
  const password = 'private-test-password';
  const response = (data: unknown, denied = false) => new Response(JSON.stringify(data), { status: denied ? 403 : 200 });
  const requests: RequestInit[] = [];
  global.fetch = async (input, init) => {
    const url = String(input);
    calls.push(url);
    requests.push(init!);
    if (url.endsWith('/preview/challenge')) return response({ challenge }, mode === 'challenge denied');
    if (url.endsWith('grant_type=password')) return response({
      user: mode === 'wrong email' ? { ...user, email: 'other@example.invalid' } : user,
      access_token: 'cloud-access', refresh_token: 'cloud-refresh',
    }, mode === 'password denied');
    if (url.endsWith('/preview-auth')) return response({
      signature: mode === 'short proof' ? 'short' : signature, expires, extra: 'cloud-access',
    }, mode === 'proof denied');
    if (url.endsWith('scope=local')) return new Response(null, {
      status: mode === 'logout denied' ? 403 : mode === 'unexpected logout' ? 202 : 204,
    });
    return response({ batch: mode === 'retired' ? 'old' : pair.batch, owner: mode === 'foreign' ? 'other' : user.id,
      access_token: 'atlas-token', refresh_token: mode === 'missing refresh' ? null : 'atlas-refresh' }, mode === 'session denied');
  };
  const result = previewSession(user.email, password, mode === 'wrong device' ? 'another-owner' : '');
  if (mode === 'valid') {
    await expect(result).resolves.toEqual({ access_token: 'atlas-token', refresh_token: 'atlas-refresh' });
  } else await expect(result).rejects.toThrow();
  const expected = [pair.primary + '/preview/challenge'];
  if (mode !== 'challenge denied') expected.push(pair.authOrigin + '/auth/v1/token?grant_type=password');
  if (!['challenge denied', 'password denied'].includes(mode)) {
    if (mode !== 'wrong email') expected.push(pair.authOrigin + '/functions/v1/preview-auth');
    expected.push(pair.authOrigin + '/auth/v1/logout?scope=local');
  }
  if (['valid', 'foreign', 'retired', 'missing refresh', 'session denied'].includes(mode)) {
    expected.push(pair.primary + '/preview/session');
  }
  expect(calls).toEqual(expected);
  requests.forEach((request, index) => {
    expect(request).toMatchObject({ method: 'POST', redirect: 'error', credentials: 'omit' });
    const headers = new Headers(request.headers);
    const body = JSON.parse(request.body as string);
    if (calls[index].startsWith(pair.primary)) {
      expect(headers.get('authorization')).toBeNull();
      expect(headers.get('apikey')).toBe(pair.primaryKey);
      expect(headers.get('x-boga-preview')).toBe(pair.batch);
      expect(body).toEqual(index ? { owner: user.id, challenge, signature, expires } : { mode: 'exercise' });
    } else {
      expect(headers.get('apikey')).toBe(pair.authKey);
      expect(headers.get('authorization')).toBe(index === 1 ? null : 'Bearer cloud-access');
      expect(body).toEqual(index === 1 ? { email: user.email, password }
        : calls[index].endsWith('scope=local') ? {} : { batch: pair.batch, challenge, mode: 'exercise' });
    }
    expect(JSON.stringify(request)).not.toContain('cloud-refresh');
  });
});

test('the real SDK opens one Atlas session and sends workout changes only after a confirmed route', async () => {
  let id = '12345678-1234-1234-1234-123456789abc';
  const email = 'user@example.test';
  const alias = () => ({ id, email: 'trial@example.invalid', role: 'authenticated',
    app_metadata: { preview_mode: 'exercise', preview_batch: pair.batch } });
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const token = () => [encode({ alg: 'HS256' }), encode({ sub: id, exp }), 'dGVzdA'].join('.');
  const seen: string[] = [];
  const reply = (data: unknown) => new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });
  global.fetch = async (input, init) => {
    const url = String(input);
    const h = new Headers(init?.headers);
    seen.push(url);
    if (url === pair.authOrigin + '/auth/v1/token?grant_type=password') return reply({ user: { id, email }, access_token: 'cloud' });
    if (url === pair.authOrigin + '/functions/v1/preview-auth') return reply({ signature: 'a'.repeat(128), expires: Date.now() + 20000 });
    if (url === pair.authOrigin + '/auth/v1/logout?scope=local') return new Response(null, { status: 204 });
    expect(url.startsWith(pair.primary + '/')).toBe(true);
    expect(h.get('x-boga-preview')).toBe(pair.batch);
    expect(h.get('apikey')).toBe(pair.primaryKey);
    expect(JSON.stringify(init?.body ?? '')).not.toContain('password');
    if (url.endsWith('/preview/challenge')) return reply({ challenge: 'a'.repeat(64) });
    if (url.endsWith('/preview/session')) return reply({ batch: pair.batch, owner: id, access_token: token(), refresh_token: 'refresh' });
    expect(h.get('authorization')).toBe('Bearer ' + token());
    if (url.endsWith('/auth/v1/user')) return reply(alias());
    const now = Date.now();
    if (url.endsWith('/preview_recovery_route')) return reply({ version: 2, owner: id, writer: 'atlas', epoch: 7,
      checkpoint: now - 1000, activated: now - 500, now, until: now + 15000, preview_batch: pair.batch });
    if (url.endsWith('/sync_push')) return reply({ ok: true });
    if (url.endsWith('/auth/v1/logout?scope=local')) return new Response(null, { status: 204 });
    throw new Error('Unexpected endpoint');
  };
  const recovery = getAtlasRecovery()!;
  recovery.bindDevice(null, true);
  const result = await recovery.signInPreview(email, 'password');
  expect(result.error).toBeNull();
  recovery.acceptPrimary(result.data.session);
  const route = await recovery.select();
  expect(recovery.previewAccess(id)).toBe(false);
  recovery.confirm(route);
  expect(recovery.previewAccess(id)).toBe(true);
  const push = await recovery.current.schema('app_public').rpc('sync_push', { entities: [] });
  expect(push.data).toEqual({ ok: true });
  await expect(recovery.signOutBoth(async () => { throw new Error('wipe failed'); })).rejects.toThrow('wipe failed');
  const oldId = id;
  id = '12345678-1234-1234-1234-123456789def';
  await expect(recovery.signInPreview(email, 'password')).rejects.toThrow();
  id = oldId;
  recovery.acceptPrimary((await recovery.signInPreview(email, 'password')).data.session);
  await recovery.signOutBoth(async () => undefined);
  expect(recovery.owner(result.data.session)).toBe(false);
  id = '12345678-1234-1234-1234-123456789def';
  const other = await recovery.signInPreview(email, 'password');
  recovery.acceptPrimary(other.data.session);
  recovery.confirm(await recovery.select());
  expect(recovery.previewAccess(oldId)).toBe(false);
  expect(recovery.previewAccess(id)).toBe(true);
  await recovery.signOutBoth();
  expect(recovery.previewAccess(id)).toBe(false);
  expect(seen.filter(u => u.includes('/sync_push'))).toEqual([pair.primary + '/rest/v1/rpc/sync_push']);
  expect(seen.filter(u => u.startsWith(pair.standby))).toEqual([]);
});

describe('direct-install Preview launcher', () => {
  const runtime = 'c'.repeat(64);
  const revision = 'd'.repeat(40);
  const metro = { devUrl: 'https://mac.example.ts.net:9444', mac: 'https://mac.example.ts.net:9445',
    devKey: 'sb_publishable_local', runtime, revision };

  function connect(backend: string) {
    globalThis.__DEV__ = true;
    process.env.EXPO_PUBLIC_BOGA_METRO_BACKEND = backend;
    process.env.EXPO_PUBLIC_BOGA_METRO_RUNTIME = runtime;
    process.env.EXPO_PUBLIC_BOGA_METRO_REVISION = revision;
  }

  beforeEach(() => { extra.metro = { ...metro }; });
  afterEach(() => { delete extra.metro; });

  test('same bundle ID, direct distribution and no store submission', () => {
    const profile = eas.build['preview-metro'];
    expect(profile.extends).toBe('preview-atlas');
    expect(profile.ios).toEqual({ distribution: 'internal', buildConfiguration: 'Debug' });
    expect(eas.submit).not.toHaveProperty('preview-metro');
  });

  test('embedded and Metro Atlas share the batch, Dev keeps separate sessions and queued edits', () => {
    const atlas = backendStorage();
    const auth = getAuthStorageKey();
    connect('atlas');
    expect(backendStorage()).toEqual(atlas);
    expect(getAuthStorageKey()).toBe(auth);
    expect(isDevMode()).toBe(false);
    expect(backendProfile()).toMatchObject({ mode: 'recovery', preview: { batch: pair.batch } });
    connect('dev');
    const devStore = backendStorage();
    expect(devStore?.database).not.toBe(atlas?.database);
    expect(devStore?.preferences).not.toBe(atlas?.preferences);
    expect(getAuthStorageKey()).not.toBe(auth);
    expect(getMobileAuthRuntimeConfig()).toMatchObject({ url: metro.devUrl, anonKey: metro.devKey });
    expect(() => requireAtlasAccount('a@dev.local')).not.toThrow();
    expect(() => requireAtlasAccount('live@example.com')).toThrow('development account');
    expect(() => requireSharingAllowed()).toThrow('disabled');
    expect(isDevMode()).toBe(false);
    connect('atlas');
    expect(backendStorage()).toEqual(atlas);
  });

  test.each(['missing host', 'bad host', 'changed runtime', 'other ID', 'unknown', 'no revision',
    'standalone', 'missing backend', 'wrong key', 'regular dev client'])('rejects %s before storage', problem => {
    connect('dev');
    if (problem === 'missing host') delete extra.metro.devUrl;
    if (problem === 'bad host') extra.metro.devUrl = pair.authOrigin;
    if (problem === 'changed runtime') extra.metro.runtime = 'other';
    if (problem === 'other ID') mockApp.id = eas.build.prod.env.IOS_BUNDLE_ID;
    if (problem === 'unknown') connect('cloud');
    if (problem === 'no revision') delete process.env.EXPO_PUBLIC_BOGA_METRO_REVISION;
    if (problem === 'standalone') globalThis.__DEV__ = false;
    if (problem === 'missing backend') delete process.env.EXPO_PUBLIC_BOGA_METRO_BACKEND;
    if (problem === 'wrong key') extra.metro.devKey = pair.primaryKey;
    if (problem === 'regular dev client') delete extra.metro;
    expect(mobileDatabaseName).toThrow('Invalid Atlas');
  });
});
