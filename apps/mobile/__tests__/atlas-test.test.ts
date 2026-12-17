/* eslint-disable import/first */
jest.unmock('@/src/config/device-storage');
const mockApp = { id: 'com.phano.boga3.dev' };
jest.mock('expo-application', () => ({ get applicationId() { return mockApp.id; } }));
jest.mock('@/src/auth/supabase', () => ({ getRequiredSupabaseMobileClient: jest.fn() }));
jest.mock('expo/metro-config', () => ({ getDefaultConfig: () => ({ resolver: { blockList: [] } }) }));
jest.unmock('@/src/session-recorder/rest-timer-notification-native');
import { Storage, SQLiteStorage } from 'expo-sqlite/kv-store';
import * as Notifications from 'expo-notifications';
import { getCurrentForegroundPosition } from '@/src/location/foreground-location-service';
import { resolveDeviceStorage } from '@/src/config/device-storage';
import { migrateBrowsingPreferences } from '@/src/preferences/migration';
import {
  cancelRestTimerNotification, scheduleRestTimerNotification, flushRestTimerNotificationQueueForTests,
} from '@/src/session-recorder/rest-timer-notification-native';
import { ATLAS_ORIGIN, isAtlasTest, mobileDatabaseName, requireAtlasAccount, validAtlasTarget } from '@/src/config/atlas';
import { getAppFlavor, getAuthStorageKey } from '@/src/utils/app-flavor';
import { getBodyWeightHealthStoreAdapter, getHealthStoreAdapter } from '@/src/health-import/native-adapter';
import { listConnectedAgents, setAgentName } from '@/src/auth/connected-agents';
import { getRequiredSupabaseMobileClient } from '@/src/auth/supabase';
import { reportAtlasTiming, setAtlasTransport } from '@/src/utils/atlas-timing';

const key = 'sb_publishable_synthetic';
const normal = 'https://example.supabase.co';

describe('private Atlas session', () => {
  const originalFetch = global.fetch;
  const originalEnv = {
    EXPO_PUBLIC_BOGA_ATLAS: process.env.EXPO_PUBLIC_BOGA_ATLAS,
    EXPO_PUBLIC_SUPABASE_URL: process.env.EXPO_PUBLIC_SUPABASE_URL,
    EXPO_PUBLIC_SUPABASE_ANON_KEY: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
  };
  beforeEach(() => {
    mockApp.id = 'com.phano.boga3.dev';
    process.env.EXPO_PUBLIC_BOGA_ATLAS = '1';
    process.env.EXPO_PUBLIC_SUPABASE_URL = ATLAS_ORIGIN;
    process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = key;
  });
  afterEach(() => {
    for (const [name, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('requires the dev app, an explicit opt-in, the private origin, and a publishable key', () => {
    expect(validAtlasTarget(ATLAS_ORIGIN, key)).toBe(true);
    expect(getAppFlavor()).toBe('atlas');
    expect(mobileDatabaseName()).toBe('boga-atlas.db');
    expect(getAuthStorageKey()).toBe('boga3-auth-atlas');
    expect(validAtlasTarget(ATLAS_ORIGIN, 'sb_secret_not_allowed')).toBe(false);
    expect(validAtlasTarget(normal, key)).toBe(false);
    expect(validAtlasTarget(ATLAS_ORIGIN + '.invalid', key)).toBe(false);
    delete process.env.EXPO_PUBLIC_BOGA_ATLAS;
    expect(validAtlasTarget(ATLAS_ORIGIN, key)).toBe(false);
    expect(validAtlasTarget(normal, 'legacy')).toBe(true);
    expect(validAtlasTarget('https://atlas.example.invalid.:8443', key)).toBe(false);
    expect(validAtlasTarget('https://standby.example.invalid', key)).toBe(false);
    expect(mobileDatabaseName).toThrow('Invalid Atlas');
    process.env.EXPO_PUBLIC_SUPABASE_URL = normal;
    expect(mobileDatabaseName()).toBe('scaffolding-local.db');
    expect(getAuthStorageKey()).toBe('boga3-auth-preview');
  });

  it.each(['com.phano.boga3', 'com.anonymous.boga3'])('rejects the Atlas profile on %s', id => {
    mockApp.id = id;
    expect(isAtlasTest()).toBe(false);
    expect(mobileDatabaseName).toThrow('Invalid Atlas');
    expect(validAtlasTarget(ATLAS_ORIGIN, key)).toBe(false);
    expect(validAtlasTarget(normal, key)).toBe(false);
    expect(getAuthStorageKey).toThrow('Invalid Atlas');
  });

  it('confines logins to test users and disables the two Health readers and agent API', async () => {
    expect(() => requireAtlasAccount('live@example.com')).toThrow('Atlas test account');
    requireAtlasAccount('atlas-owner@example.com');
    requireAtlasAccount('atlas-observer@example.com');
    await expect(getCurrentForegroundPosition()).resolves.toEqual({ status: 'unavailable', reason: 'services_disabled' });
    expect(getBodyWeightHealthStoreAdapter().supported).toBe(false);
    expect(getHealthStoreAdapter().supported).toBe(false);
    await expect(listConnectedAgents()).resolves.toEqual([]);
    await expect(setAgentName('test-client', 'Coach')).rejects.toThrow('disabled on Atlas');
    expect(getRequiredSupabaseMobileClient).not.toHaveBeenCalled();
  });

  it('isolates sync preferences and skips the ordinary Keychain migration', async () => {
    expect(resolveDeviceStorage()).not.toBe(Storage);
    expect(SQLiteStorage).toHaveBeenCalledWith('boga-atlas-kv.db');
    const read = jest.spyOn(Storage, 'getItemSync');
    await migrateBrowsingPreferences('account:synthetic');
    expect(read).not.toHaveBeenCalled();
    delete process.env.EXPO_PUBLIC_BOGA_ATLAS;
    expect(resolveDeviceStorage).toThrow('Invalid Atlas');
    process.env.EXPO_PUBLIC_SUPABASE_URL = normal;
    expect(resolveDeviceStorage()).toBe(Storage);
  });

  it('leaves existing rest notifications untouched and never requests permission', async () => {
    scheduleRestTimerNotification(Date.now() + 90000);
    cancelRestTimerNotification();
    await flushRestTimerNotificationQueueForTests();
    expect(Notifications.getPermissionsAsync).not.toHaveBeenCalled();
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(Notifications.cancelScheduledNotificationAsync).not.toHaveBeenCalled();
  });

  it('keeps the local gate environment out of Atlas Metro only', () => {
    const blocked = (path: string) => {
      let ignored = false;
      jest.isolateModules(() => {
        const config = jest.requireActual('../metro.config.js');
        const originModulePath = require.resolve('../src/config/atlas-deployment');
        if (config.resolver.resolveRequest) {
          const resolveRequest = jest.fn(() => 'ordinary');
          const ctx = { originModulePath, resolveRequest };
          expect(config.resolver.resolveRequest(ctx, './atlas-hosts.json', 'ios').filePath)
            .toMatch(/atlas-hosts\.private\.json$/);
          expect(config.resolver.resolveRequest(ctx, './other', 'ios')).toBe('ordinary');
        }
        ignored = config.resolver.blockList.some((entry: RegExp) => entry.test(path));
      });
      return ignored;
    };
    expect(blocked('/mobile/.env.local')).toBe(true);
    expect(blocked('/mobile/.env')).toBe(true);
    expect(blocked('/mobile/src/config/atlas.ts')).toBe(false);
    delete process.env.EXPO_PUBLIC_BOGA_ATLAS;
    expect(blocked('/mobile/.env.local')).toBe(false);
  });

  it('reports only elapsed milliseconds without blocking on a connectivity failure', async () => {
    const send = jest.fn().mockRejectedValue(new Error('offline'));
    global.fetch = send;
    jest.spyOn(performance, 'now').mockReturnValue(151.2);
    setAtlasTransport('cellular');
    reportAtlasTiming('workout', 40);
    expect(send).toHaveBeenCalledWith(ATLAS_ORIGIN + '/_atlas/timing/cellular/workout/111', {
      method: 'POST', credentials: 'omit', signal: expect.anything(),
      headers: { apikey: key, 'x-boga-timing': 'atlas-v1' },
    });
    delete process.env.EXPO_PUBLIC_BOGA_ATLAS;
    reportAtlasTiming('login', 41);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

it('rejects a substitute release even when recovery flags and plausible public keys are provided', () => {
  const approve = require('../atlas-upgrade.cjs');
  const forged = {
    IOS_BUNDLE_ID: 'com.phano.boga3', EXPO_PUBLIC_BOGA_RECOVERY: '1',
    EXPO_PUBLIC_SUPABASE_URL: 'https://primary.invalid', BOGA_STANDBY_URL: 'https://backup.invalid',
    EXPO_PUBLIC_SUPABASE_ANON_KEY: 'sb_publishable_a', EXPO_PUBLIC_BOGA_RECOVERY_KEY: 'sb_publishable_b',
    BOGA_COACH_ISSUER: 'https://coach.invalid', BOGA_COACH_PUBLISHABLE_KEY: 'sb_publishable_c',
  };
  expect(() => approve(forged)).toThrow('approved');
  expect(() => approve({ ...forged, EXPO_PUBLIC_BOGA_RECOVERY_OWNER: 'owner' })).toThrow('approved');
  expect(() => approve({})).toThrow('approved');
});
