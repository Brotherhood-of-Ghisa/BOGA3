/* eslint-disable import/first */
jest.unmock('@supabase/supabase-js');
jest.unmock('@/src/config/device-storage');
import { resolveDeviceStorage } from '@/src/config/device-storage';
import { SQLiteStorage } from 'expo-sqlite/kv-store';
const mockApp = { id: 'com.phano.boga3.dev' };
jest.mock('expo-application', () => ({ get applicationId() { return mockApp.id; } }));
jest.mock('expo-constants', () => ({ expoConfig: { extra: {} } }));
import Constants from 'expo-constants';
import { backendProfile, backendStorage, requireAtlasAccount, isAtlasTest, mobileDatabaseName } from '@/src/config/atlas';
import { requireSharingAllowed } from '@/src/config/preview';
import { comparePreview } from '@/src/auth/preview-comparison';
import { getMobileAuthRuntimeConfig, __resetSupabaseMobileClientForTests } from '@/src/auth/supabase';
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
  expect(() => requireAtlasAccount('any@example.test')).toThrow('Cloud comparison');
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

test.each(['valid', 'empty', 'foreign', 'retired', 'bad count', 'wrong email', 'short proof',
  'challenge denied', 'password denied', 'proof denied', 'logout denied', 'unexpected logout', 'compare denied'])('Cloud comparison %s', async mode => {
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
      snapshot: now, completed: mode === 'empty' ? 0 : mode === 'bad count' ? -1 : 4,
      latest: mode === 'empty' ? null : now - 10000 }, mode === 'compare denied');
  };
  const result = comparePreview(user.email, password);
  if (mode === 'valid' || mode === 'empty') {
    await expect(result).resolves.toEqual({ snapshot: new Date(now), completed: mode === 'empty' ? 0 : 4,
      latest: mode === 'empty' ? null : new Date(now - 10000) });
  } else await expect(result).rejects.toThrow();
  const expected = [pair.primary + '/preview/challenge'];
  if (mode !== 'challenge denied') expected.push(pair.authOrigin + '/auth/v1/token?grant_type=password');
  if (!['challenge denied', 'password denied'].includes(mode)) {
    if (mode !== 'wrong email') expected.push(pair.authOrigin + '/functions/v1/preview-auth');
    expected.push(pair.authOrigin + '/auth/v1/logout?scope=local');
  }
  if (['valid', 'empty', 'foreign', 'retired', 'bad count', 'compare denied'].includes(mode)) {
    expected.push(pair.primary + '/preview/compare');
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
      expect(body).toEqual(index ? { owner: user.id, challenge, signature, expires } : {});
    } else {
      expect(headers.get('apikey')).toBe(pair.authKey);
      expect(headers.get('authorization')).toBe(index === 1 ? null : 'Bearer cloud-access');
      expect(body).toEqual(index === 1 ? { email: user.email, password }
        : calls[index].endsWith('scope=local') ? {} : { batch: pair.batch, challenge });
    }
    expect(JSON.stringify(request)).not.toContain('cloud-refresh');
  });
});
