/* eslint-disable import/first */
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: { eas: { projectId: 'project' } } } } }));
const mockRpc = jest.fn();
const mockBearerHeaders: string[] = [];
jest.mock('@/src/auth/supabase', () => ({ getRequiredSupabaseMobileClient: () => ({
  schema: () => ({ rpc: (...args: unknown[]) => ({
    abortSignal: () => ({ setHeader: (_key: string, value: string) => { mockBearerHeaders.push(value); return mockRpc(...args); } }),
  }) }),
}) }));
import { Storage } from 'expo-sqlite/kv-store';
import * as Notifications from 'expo-notifications';
import { AppState, type AppStateStatus } from 'react-native';
import { fakeNotificationNative, notificationBinding, notificationSession, notificationUser } from './helpers/notification-native';
import { getNotificationNativeAdapter, __setNotificationNativeAdapterForTests } from '@/src/notifications/native-adapter';
import { __resetNotificationsForTests, disableNotifications, enableNotifications, getNotificationSnapshot,
  getGroupNotificationPreferences, refreshNotificationStatus, saveNotificationCategories, setGroupNotificationMeets, setGroupNotificationMuted,
  startNotificationLifecycle, subscribeNotificationState } from '@/src/notifications';
import { NOTIFICATION_PREFERENCES_MAX_AGE_MS } from '@/src/notifications/lifecycle';
import { clearStoredRegistration, NOTIFICATION_REGISTRATION_MAX_AGE_MS } from '@/src/notifications/registration-fingerprint';
import { setNotificationAccount, getNotificationAccount } from '@/src/notifications/auth-boundary';

const acquireNativeToken = getNotificationNativeAdapter().getToken;
let native: ReturnType<typeof fakeNotificationNative>;
const defaults = { activity: true, bests: true, ranks: true, muted: false, meets: true };
beforeEach(() => {
  native = fakeNotificationNative(); __setNotificationNativeAdapterForTests(native); __resetNotificationsForTests();
  mockRpc.mockReset(); mockBearerHeaders.length = 0;
  setNotificationAccount({ userId: notificationUser, authSessionId: notificationSession }, 'captured-token');
  mockRpc.mockImplementation(async name => ({ data: name === 'notification_register'
    ? { binding_id: notificationBinding, permission: true, opted_in: true, payload_version: 1 }
    : name === 'notification_unregister' ? { ok: true } : defaults, error: null, status: 200 }));
});

test('only an enable action asks permission; registration uses real wire fields and confirmed preferences', async () => {
  await refreshNotificationStatus();
  expect(native.requestPermission).not.toHaveBeenCalled(); expect(native.getToken).not.toHaveBeenCalled();
  await enableNotifications();
  expect(native.requestPermission).toHaveBeenCalledTimes(1);
  expect(mockRpc).toHaveBeenCalledWith('notification_register', expect.objectContaining({
    p_environment: 'preview', p_bundle_id: 'com.phano.boga3.dev', p_permission: true, p_opted_in: true, p_payload_version: 1,
  }));
  expect(getNotificationSnapshot()).toMatchObject({ enabled: true, registered: true, permission: 'granted', preferences: defaults, error: null });
});
test('denied permission offers an accurate disabled delivery state and never gets a token', async () => {
  native.requestPermission = jest.fn(async () => 'denied');
  await enableNotifications();
  expect(getNotificationSnapshot()).toMatchObject({ enabled: true, registered: false, permission: 'denied' });
  expect(native.getToken).not.toHaveBeenCalled();
});
test('registration failure stays retryable and never activates a shared key', async () => {
  mockRpc.mockResolvedValue({ data: null, error: { message: 'network down' }, status: 0 });
  await enableNotifications();
  expect(getNotificationSnapshot()).toMatchObject({ enabled: true, registered: false, busy: false });
  expect(getNotificationSnapshot().error).toMatch(/Try again/); expect(native.activateBinding).not.toHaveBeenCalled();
  mockRpc.mockImplementation(async name => ({ data: name === 'notification_register'
    ? { binding_id: notificationBinding, permission: true, opted_in: true, payload_version: 1 } : defaults, error: null }));
  await refreshNotificationStatus();
  expect(native.requestPermission).toHaveBeenCalledTimes(1);
  expect(getNotificationSnapshot().registered).toBe(true);
});
test('failed categories retain last confirmed choices and muted writes use membership RPC', async () => {
  await refreshNotificationStatus();
  mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'failed' }, status: 0 });
  await saveNotificationCategories({ activity: false, bests: false, ranks: false });
  expect(getNotificationSnapshot().preferences).toEqual(defaults);
  mockRpc.mockResolvedValueOnce({ data: { ...defaults, muted: true }, error: null });
  expect(await setGroupNotificationMuted('group', true)).toMatchObject({ muted: true });
  expect(mockRpc).toHaveBeenLastCalledWith('notification_group_mute', { p_group_id: 'group', p_muted: true });
  mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'NOT_FOUND: hidden' }, status: 400 });
  await expect(getGroupNotificationPreferences('group')).rejects.toMatchObject({ code: 'NOT_FOUND' });
});
test('the per-group Meets preference writes through its own RPC and rejects a read without it', async () => {
  mockRpc.mockResolvedValueOnce({ data: { ...defaults, meets: false }, error: null });
  expect(await setGroupNotificationMeets('group', false)).toMatchObject({ meets: false });
  expect(mockRpc).toHaveBeenLastCalledWith('notification_group_meets_set', { p_group_id: 'group', p_meets: false });
  mockRpc.mockResolvedValueOnce({ data: { activity: true, bests: true, ranks: true, muted: false }, error: null });
  await expect(getGroupNotificationPreferences('group')).rejects.toMatchObject({ code: 'UNAVAILABLE' });
});
test('disable invalidates local binding before remote unregister and retains disabled state offline', async () => {
  await enableNotifications();
  const order: string[] = [];
  const invalidate = native.invalidateBinding;
  native.invalidateBinding = jest.fn(() => { order.push('invalidate'); invalidate(); });
  mockRpc.mockImplementation(async name => { order.push(name); return { error: { message: 'offline' }, status: 0 }; });
  await disableNotifications();
  expect(order).toEqual(['invalidate', 'notification_unregister']);
  expect(getNotificationSnapshot()).toMatchObject({ enabled: false, registered: false });
  expect(native.readBinding()).toBeNull();
});
test('account transition stops on Keychain failure and does not publish the next account', async () => {
  await enableNotifications();
  native.invalidateBinding = jest.fn(() => { throw new Error('keychain'); });
  expect(() => setNotificationAccount(null)).toThrow('keychain');
  expect(getNotificationAccount()?.userId).toBe(notificationUser);
});
test('a registration resolving after account change cannot activate the old key', async () => {
  let finish!: (value: unknown) => void;
  let started!: () => void;
  const registering = new Promise<void>(resolve => { started = resolve; });
  mockRpc.mockImplementation(name => name === 'notification_register' ? new Promise(resolve => { finish = resolve; started(); }) : Promise.resolve({ data: defaults, error: null }));
  const enabled = enableNotifications();
  await registering;
  setNotificationAccount(null);
  finish({ data: { binding_id: notificationBinding, permission: true, opted_in: true, payload_version: 1 }, error: null });
  await enabled;
  expect(native.activateBinding).not.toHaveBeenCalled();
});
test('unsupported builds remain usable and never request native permission or registration', async () => {
  native.supported = false;
  await enableNotifications();
  expect(native.requestPermission).not.toHaveBeenCalled(); expect(mockRpc).not.toHaveBeenCalled();
  expect(Storage.getItemSync('boga-notifications-enabled:local')).toBeNull();
});

test('serializes delayed account A registration and unregister before account B binds the installation', async () => {
  const userB = '88888888-8888-4888-8888-888888888888';
  const sessionB = '99999999-9999-4999-8999-999999999999';
  const bindingB = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const writes: string[] = [];
  let serverAccount: string | null = null;
  let holdNextA = false;
  let releaseA!: () => void;
  let startedA!: () => void;
  const delayedA = new Promise<void>(resolve => { startedA = resolve; });
  let readBToken!: () => void;
  const gotBToken = new Promise<void>(resolve => { readBToken = resolve; });
  native.getToken = jest.fn(async () => {
    if (getNotificationAccount()?.userId === userB) readBToken();
    return 'ExpoPushToken[shared-installation]';
  });
  mockRpc.mockImplementation((name: string) => {
    const bearer = mockBearerHeaders.at(-1);
    if (name === 'notification_register') {
      const user = bearer === 'Bearer account-b-token' ? userB : notificationUser;
      const commit = () => {
        serverAccount = user; writes.push(`register:${user}`);
        return { data: { binding_id: user === userB ? bindingB : notificationBinding,
          permission: true, opted_in: true, payload_version: 1 }, error: null };
      };
      if (holdNextA && user === notificationUser) {
        holdNextA = false;
        return new Promise(resolve => { releaseA = () => resolve(commit()); startedA(); });
      }
      return Promise.resolve(commit());
    }
    if (name === 'notification_unregister') {
      writes.push(`unregister:${bearer}`); serverAccount = null;
      return Promise.resolve({ data: { ok: true }, error: null });
    }
    return Promise.resolve({ data: defaults, error: null });
  });
  await enableNotifications();
  clearStoredRegistration();
  holdNextA = true;
  const stop = startNotificationLifecycle();
  try {
    await delayedA;
    setNotificationAccount({ userId: userB, authSessionId: sessionB }, 'account-b-token');
    await gotBToken; await Promise.resolve();
    expect(writes).toEqual([`register:${notificationUser}`]);
    expect(mockRpc.mock.calls.filter(call => call[0] === 'notification_register')).toHaveLength(2);
    const registeredB = new Promise<void>(resolve => {
      const unsubscribe = subscribeNotificationState(() => {
        if (getNotificationSnapshot().registered && native.readBinding()?.userId === userB) { unsubscribe(); resolve(); }
      });
    });
    releaseA();
    await registeredB;
    expect(writes).toEqual([`register:${notificationUser}`, `register:${notificationUser}`, 'unregister:Bearer captured-token', `register:${userB}`]);
    expect(serverAccount).toBe(userB);
    expect(native.readBinding()).toMatchObject({ userId: userB, bindingId: bindingB, authSessionId: sessionB });
    expect(getNotificationSnapshot().registered).toBe(true);
  } finally { stop(); }
});


test('a stalled native token releases busy state, never registers late and allows a clean retry', async () => {
  jest.useFakeTimers();
  try {
    let finish!: (value: Notifications.ExpoPushToken) => void;
    jest.mocked(Notifications.getExpoPushTokenAsync).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    native.getToken = acquireNativeToken;
    const enabling = enableNotifications();
    await jest.advanceTimersByTimeAsync(0);
    expect(getNotificationSnapshot()).toMatchObject({ busy: true, registered: false, enabled: true, permission: 'granted' });
    await jest.advanceTimersByTimeAsync(10_000);
    await enabling;
    expect(getNotificationSnapshot()).toMatchObject({ busy: false, registered: false, enabled: true });
    expect(getNotificationSnapshot().error).toMatch(/Try again/);
    expect(mockRpc).not.toHaveBeenCalled();
    expect(native.activateBinding).not.toHaveBeenCalled();

    const timedOutState = getNotificationSnapshot();
    finish({ type: 'expo', data: 'ExpoPushToken[expired]' });
    await jest.advanceTimersByTimeAsync(0);
    expect(getNotificationSnapshot()).toBe(timedOutState);
    expect(mockRpc).not.toHaveBeenCalled();
    expect(native.activateBinding).not.toHaveBeenCalled();

    jest.mocked(Notifications.getExpoPushTokenAsync).mockResolvedValueOnce({ type: 'expo', data: 'ExpoPushToken[retry]' });
    await refreshNotificationStatus();
    expect(getNotificationSnapshot()).toMatchObject({ busy: false, registered: true, error: null, preferences: defaults });
    expect(native.requestPermission).toHaveBeenCalledTimes(1);
    expect(mockRpc.mock.calls.filter(call => call[0] === 'notification_register')).toEqual([
      ['notification_register', expect.objectContaining({ p_token: 'ExpoPushToken[retry]' })],
    ]);
    expect(native.activateBinding).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  } finally { jest.useRealTimers(); }
});


test('foreground preferences expire after ten minutes and permission or token changes refresh them early', async () => {
  jest.useFakeTimers();
  const subscribe = jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  await enableNotifications();
  mockRpc.mockClear();
  const stop = startNotificationLifecycle();
  try {
    const advance = (ms = 0) => jest.advanceTimersByTimeAsync(ms);
    const onStateChange = subscribe.mock.calls.find(([event]) => event === 'change')?.[1] as (status: AppStateStatus) => void;
    const reads = () => mockRpc.mock.calls.filter(([name]) => name === 'notification_preferences_get').length;
    await advance();
    expect(reads()).toBe(1);
    await advance(NOTIFICATION_PREFERENCES_MAX_AGE_MS - 1);
    onStateChange('active');
    await advance();
    expect(reads()).toBe(1);
    await advance(1);
    onStateChange('active');
    await advance();
    expect(reads()).toBe(2);

    jest.mocked(native.getPermission).mockResolvedValue('denied');
    onStateChange('active');
    await advance();
    expect(reads()).toBe(3);
    expect(getNotificationSnapshot().permission).toBe('denied');

    const onTokenChanged = jest.mocked(native.listen).mock.calls[0][1];
    onTokenChanged();
    await advance();
    expect(reads()).toBe(4);
  } finally {
    stop();
    subscribe.mockRestore();
    jest.useRealTimers();
  }
});

describe('registration fingerprint', () => {
  const registrations = () => mockRpc.mock.calls.filter(([name]) => name === 'notification_register');
  const key = 'boga-notifications-registration:local';
  let onStateChange: (status: AppStateStatus) => void;
  let stop: () => void;
  let subscribe: jest.SpyInstance;
  const advance = (ms = 0) => jest.advanceTimersByTimeAsync(ms);
  const foreground = async (ms = 0) => { await advance(ms); onStateChange('active'); await advance(); };
  beforeEach(async () => {
    jest.useFakeTimers();
    subscribe = jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
    await enableNotifications();
    mockRpc.mockClear();
    jest.mocked(native.getToken).mockClear();
    stop = startNotificationLifecycle();
    onStateChange = subscribe.mock.calls.find(([event]) => event === 'change')?.[1] as (status: AppStateStatus) => void;
    await advance();
  });
  afterEach(() => { stop(); subscribe.mockRestore(); jest.useRealTimers(); });

  test('a launch and foregrounds under 24 hours make no register call and a foreground never reads the token', async () => {
    expect(registrations()).toHaveLength(0);
    expect(getNotificationSnapshot().registered).toBe(true);
    jest.mocked(native.getToken).mockClear();
    await foreground(NOTIFICATION_PREFERENCES_MAX_AGE_MS);
    await foreground(NOTIFICATION_PREFERENCES_MAX_AGE_MS);
    await foreground(NOTIFICATION_REGISTRATION_MAX_AGE_MS - 3 * NOTIFICATION_PREFERENCES_MAX_AGE_MS - 1_000);
    expect(registrations()).toHaveLength(0);
    expect(native.getToken).not.toHaveBeenCalled();
    expect(getNotificationSnapshot().registered).toBe(true);
  });

  test('a fingerprint 24 hours old registers once and stores a new time', async () => {
    await foreground(NOTIFICATION_REGISTRATION_MAX_AGE_MS);
    expect(registrations()).toHaveLength(1);
    await foreground(NOTIFICATION_PREFERENCES_MAX_AGE_MS);
    expect(registrations()).toHaveLength(1);
  });

  test('a failed registration stores no fingerprint, so the next launch registers', async () => {
    stop();
    __resetNotificationsForTests();
    setNotificationAccount({ userId: notificationUser, authSessionId: notificationSession }, 'captured-token');
    clearStoredRegistration();
    mockRpc.mockClear();
    const respond = mockRpc.getMockImplementation()!;
    let failed = false;
    mockRpc.mockImplementation((name, args) => {
      if (!failed && name === 'notification_register') { failed = true; return Promise.resolve({ data: null, error: { message: 'offline' }, status: 0 }); }
      return respond(name, args);
    });
    await enableNotifications();
    expect(registrations()).toHaveLength(1);
    expect(Storage.getItemSync(key)).toBeNull();
    stop = startNotificationLifecycle();
    await advance();
    expect(registrations()).toHaveLength(2);
    expect(Storage.getItemSync(key)).not.toBeNull();
  });

  test.each([
    ['token rotation', () => jest.mocked(native.getToken).mockResolvedValue('ExpoPushToken[rotated]'), true],
    ['installation id', () => jest.mocked(native.getRegistrationMaterial).mockReturnValue({ installationId: '88888888-8888-4888-8888-888888888888',
      capability: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', encryptionKey: 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=' }), false],
    ['encryption key', () => jest.mocked(native.getRegistrationMaterial).mockReturnValue({ installationId: '77777777-7777-4777-8777-777777777777',
      capability: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', encryptionKey: 'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC=' }), false],
    ['capability', () => jest.mocked(native.getRegistrationMaterial).mockReturnValue({ installationId: '77777777-7777-4777-8777-777777777777',
      capability: 'DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD=', encryptionKey: 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=' }), false],
    ['permission', () => jest.mocked(native.getPermission).mockResolvedValue('provisional'), false],
  ])('a %s change registers at once', async (_label, change, viaTokenEvent) => {
    change();
    if (viaTokenEvent) jest.mocked(native.listen).mock.calls[0][1]();
    else onStateChange('active');
    await advance();
    // A changed key or installation no longer matches the Keychain binding either.
    expect(registrations()).toHaveLength(1);
    expect(getNotificationSnapshot().registered).toBe(true);
  });

  test('a new auth session or account registers the new binding and the old fingerprint is gone', async () => {
    setNotificationAccount({ userId: notificationUser, authSessionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' }, 'next-session-token');
    await advance();
    expect(registrations()).toHaveLength(1);
    expect(native.readBinding()).toMatchObject({ authSessionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' });
    setNotificationAccount({ userId: '99999999-9999-4999-8999-999999999999', authSessionId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' }, 'other-user-token');
    await advance();
    expect(registrations()).toHaveLength(2);
    setNotificationAccount(null);
    await advance();
    expect(Storage.getItemSync(key)).toBeNull();
    expect(registrations()).toHaveLength(2);
  });

  test('turning notifications off clears the fingerprint and turning them on registers again', async () => {
    await disableNotifications();
    expect(Storage.getItemSync(key)).toBeNull();
    await enableNotifications();
    expect(registrations()).toHaveLength(1);
    expect(Storage.getItemSync(key)).not.toBeNull();
  });

  test('losing the Keychain binding registers even under a matching fingerprint', async () => {
    native.invalidateBinding();
    await foreground();
    expect(registrations()).toHaveLength(1);
  });

  test('an unreadable stored fingerprint registers', async () => {
    Storage.setItemSync(key, '{not json');
    await foreground();
    expect(registrations()).toHaveLength(1);
    Storage.setItemSync(key, JSON.stringify({ inputs: 'x', token: 'y', at: Date.now() + 60_000 }));
    await foreground(NOTIFICATION_PREFERENCES_MAX_AGE_MS);
    expect(registrations()).toHaveLength(2);
  });
});


test.each(['notification_preferences_get', 'notification_register'])(
  'retries registration on foreground after token rotation fails at %s',
  async failure => {
    jest.useFakeTimers();
    const subscribe = jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
    await enableNotifications();
    const stop = startNotificationLifecycle();
    try {
      const advance = () => jest.advanceTimersByTimeAsync(0);
      await advance();
      const onStateChange = subscribe.mock.calls.find(([event]) => event === 'change')?.[1] as (status: AppStateStatus) => void;
      const onTokenChanged = jest.mocked(native.listen).mock.calls[0][1];
      jest.mocked(native.getToken).mockResolvedValue('ExpoPushToken[rotated]');

      const respond = mockRpc.getMockImplementation()!;
      let failed = false;
      mockRpc.mockImplementation((name, args) => {
        if (!failed && name === failure) {
          failed = true;
          return Promise.resolve({ data: null, error: { message: 'offline' }, status: 0 });
        }
        return respond(name, args);
      });

      onTokenChanged();
      await advance();
      expect(getNotificationSnapshot()).toMatchObject({ registered: true, error: expect.any(String) });

      onStateChange('active');
      await advance();
      expect(mockRpc).toHaveBeenLastCalledWith('notification_register', expect.objectContaining({ p_token: 'ExpoPushToken[rotated]' }));
      expect(getNotificationSnapshot()).toMatchObject({ registered: true, error: null });
    } finally {
      stop();
      subscribe.mockRestore();
      jest.useRealTimers();
    }
  }
);
