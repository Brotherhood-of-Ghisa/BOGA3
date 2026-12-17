import { AppState } from 'react-native';
import { Storage } from '@/src/config/device-storage';
import { getAppFlavor } from '@/src/utils/app-flavor';
import { getNotificationAccount, getNotificationAccountRevision, subscribeNotificationAccount } from './auth-boundary';
import { getNotificationPreferences, NotificationApiError, registerNotificationInstallation,
  setNotificationCategories, unregisterNotificationInstallation } from './api';
import { getNotificationNativeAdapter } from './native-adapter';
import { clearStoredRegistration, registrationIsCurrent, storeRegistration, type RegistrationInputs } from './registration-fingerprint';
import { receiveNotificationTap, watchNotificationTapAccount } from './tap';
import type { NotificationCategories, NotificationSnapshot } from './types';

const optInKey = () => `boga-notifications-enabled:${getAppFlavor()}`;
const initial = (): NotificationSnapshot => ({ supported: getNotificationNativeAdapter().supported, permission: 'undetermined',
  enabled: false, registered: false, busy: false, preferences: null, error: null });
let state = initial();
export const NOTIFICATION_PREFERENCES_MAX_AGE_MS = 10 * 60_000;
type RefreshReason = 'foreground' | 'full';
let refreshQueued: RefreshReason | null = null;
let lastPreferencesReadAt: number | null = null;
// A launch, a token event or a settings visit reads the token; a plain foreground trusts the stored fingerprint.
let tokenCheckPending = true;
const listeners = new Set<() => void>();
const publish = (next: Partial<NotificationSnapshot>) => {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
};
export const getNotificationSnapshot = () => state;
export const subscribeNotificationState = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const message = (error: unknown): string => error instanceof NotificationApiError ? error.message : 'Notifications could not be updated. Try again.';
const permitted = () => state.permission === 'granted' || state.permission === 'provisional';
const run = async (operation: (revision: number) => Promise<void>): Promise<void> => {
  if (state.busy) return;
  const revision = getNotificationAccountRevision();
  publish({ busy: true, error: null });
  try { await operation(revision); }
  catch (error) { if (revision === getNotificationAccountRevision()) publish({ error: message(error) }); }
  finally {
    if (revision === getNotificationAccountRevision()) {
      publish({ busy: false });
      const queued = refreshQueued;
      refreshQueued = null;
      if (queued) void refreshStatus(queued);
    }
  }
};

const register = async (revision: number): Promise<void> => {
  const native = getNotificationNativeAdapter();
  const account = getNotificationAccount();
  if (!account || !native.supported || !native.environment || !native.projectId || !native.bundleId || !state.enabled || !permitted()) return;
  const material = native.getRegistrationMaterial(account.userId, native.environment);
  const inputs: RegistrationInputs = { installationId: material.installationId, keyMaterial: material.capability + material.encryptionKey,
    userId: account.userId, authSessionId: account.authSessionId, permission: state.permission, optedIn: true };
  const binding = native.readBinding();
  const bound = binding?.installationId === material.installationId && binding.userId === account.userId &&
    binding.authSessionId === account.authSessionId && binding.environment === native.environment;
  if (bound && !tokenCheckPending && registrationIsCurrent(inputs, null)) { publish({ registered: true }); return; }
  const token = await native.getToken();
  if (revision !== getNotificationAccountRevision()) return;
  if (bound && registrationIsCurrent(inputs, token)) { tokenCheckPending = false; publish({ registered: true }); return; }
  const bindingId = await registerNotificationInstallation({ ...material, token, environment: native.environment,
    projectId: native.projectId, bundleId: native.bundleId, permission: true, optedIn: true });
  if (revision !== getNotificationAccountRevision()) return;
  native.activateBinding({ ...account, installationId: material.installationId, bindingId, environment: native.environment, encryptionKey: material.encryptionKey });
  storeRegistration(inputs, token);
  tokenCheckPending = false;
  publish({ registered: true });
};
const stopBinding = async (): Promise<void> => {
  const native = getNotificationNativeAdapter();
  const binding = native.readBinding();
  native.invalidateBinding();
  clearStoredRegistration();
  publish({ registered: false });
  await Promise.all([native.clearNotifications(), binding ? unregisterNotificationInstallation(binding) : Promise.resolve()]);
};

const readPreferences = async (revision: number) => {
  const preferences = await getNotificationPreferences();
  if (revision !== getNotificationAccountRevision()) return;
  lastPreferencesReadAt = Date.now();
  publish({ preferences });
};

const readPermission = async (enabled: boolean, revision: number) => {
  const native = getNotificationNativeAdapter();
  if (!native.supported) return;
  const permission = await native.getPermission();
  if (revision !== getNotificationAccountRevision()) return;
  const changed = permission !== state.permission;
  publish({ permission });
  if (changed) lastPreferencesReadAt = null;
  if ((!permitted() || !enabled) && (changed || state.registered || native.readBinding())) await stopBinding();
};

const preferencesAreStale = () => lastPreferencesReadAt === null ||
  Date.now() - lastPreferencesReadAt >= NOTIFICATION_PREFERENCES_MAX_AGE_MS;

const refreshStatus = (reason: RefreshReason): Promise<void> => {
  if (reason === 'full') {
    lastPreferencesReadAt = null;
    tokenCheckPending = true;
  }
  if (state.busy) {
    if (refreshQueued !== 'full') refreshQueued = reason;
    return Promise.resolve();
  }
  return run(async revision => {
    const native = getNotificationNativeAdapter();
    const enabled = Storage.getItemSync(optInKey()) === 'true';
    publish({ supported: native.supported, enabled });
    if (!getNotificationAccount()) {
      publish({ registered: false, preferences: null });
      return;
    }
    await readPermission(enabled, revision);
    if (revision !== getNotificationAccountRevision()) return;
    if (preferencesAreStale()) await readPreferences(revision);
    if (revision !== getNotificationAccountRevision()) return;
    // The 24 h fingerprint limit, not a preferences read, catches a server-side retirement.
    await register(revision);
  });
};

export const refreshNotificationStatus = (): Promise<void> => refreshStatus('full');
export const enableNotifications = (): Promise<void> => run(async revision => {
  const native = getNotificationNativeAdapter();
  if (!getNotificationAccount()) throw new NotificationApiError('AUTH_REQUIRED');
  if (!native.supported) throw new NotificationApiError('UNAVAILABLE');
  const permission = await native.requestPermission();
  if (revision !== getNotificationAccountRevision()) return;
  Storage.setItemSync(optInKey(), 'true');
  publish({ permission, enabled: true });
  if (!permitted()) { await stopBinding(); return; }
  tokenCheckPending = true;
  await register(revision);
  if (revision === getNotificationAccountRevision()) await readPreferences(revision);
});
export const disableNotifications = (): Promise<void> => run(async () => {
  // Key invalidation precedes the setting and any remote cleanup.
  const native = getNotificationNativeAdapter();
  const binding = native.readBinding();
  native.invalidateBinding();
  clearStoredRegistration();
  Storage.setItemSync(optInKey(), 'false');
  publish({ enabled: false, registered: false });
  await Promise.all([native.clearNotifications(), binding ? unregisterNotificationInstallation(binding) : Promise.resolve()]);
});
export const saveNotificationCategories = (categories: NotificationCategories): Promise<void> => run(async revision => {
  if (!getNotificationAccount()) throw new NotificationApiError('AUTH_REQUIRED');
  const preferences = await setNotificationCategories(categories);
  if (revision === getNotificationAccountRevision()) publish({ preferences });
});
export const openNotificationSettings = async (): Promise<void> => {
  try { await getNotificationNativeAdapter().openSettings(); }
  catch (error) { publish({ error: message(error) }); }
};

let stopLifecycle: (() => void) | null = null;
export const startNotificationLifecycle = (): (() => void) => {
  if (stopLifecycle) return stopLifecycle;
  const stopTaps = watchNotificationTapAccount();
  const stopAccount = subscribeNotificationAccount(() => {
    refreshQueued = null;
    lastPreferencesReadAt = null;
    clearStoredRegistration();
    publish({ ...initial(), enabled: state.enabled });
    void refreshNotificationStatus();
  });
  let stopNative: () => void = () => undefined;
  try {
    if (getNotificationNativeAdapter().supported) stopNative = getNotificationNativeAdapter().listen(receiveNotificationTap, () => void refreshNotificationStatus());
  } catch (error) { publish({ error: message(error) }); }
  const appState = AppState.addEventListener('change', next => { if (next === 'active') void refreshStatus('foreground'); });
  void refreshNotificationStatus();
  stopLifecycle = () => { stopTaps(); stopAccount(); stopNative(); appState.remove(); stopLifecycle = null; };
  return stopLifecycle;
};
export const __resetNotificationLifecycleForTests = (): void => {
  stopLifecycle?.(); state = initial(); refreshQueued = null; lastPreferencesReadAt = null; tokenCheckPending = true; clearStoredRegistration();
  listeners.clear();
};
