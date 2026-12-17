import { cleanup, configure } from '@testing-library/react-native';
import { AppState } from 'react-native';

import { createUncaughtErrorSink } from '@/__tests__/helpers/uncaught-react-errors';
import { forgetGroupCacheMemory } from '@/src/groups/cache';
import {
  __resetAccountLocalPreferencesForTests,
} from '@/src/preferences/account-local';
import { __resetRowsPushedForTests } from '@/src/sync/push-signal';

// Under multi-core parallel Jest runs across 200+ suites, 1s async timeout
// causes flaky timeouts under CPU scheduling contention; raise default to 5s.
configure({ asyncUtilTimeout: 5000 });

beforeEach(() => {
  AppState.currentState = 'active';
  __resetAccountLocalPreferencesForTests();
  // Module state that outlives a test's database fixture.
  forgetGroupCacheMemory();
  __resetRowsPushedForTests();
  // The kv-store mock below keeps one store per test file; start each test
  // empty. The launch theme was read at import, before any test.
  (jest.requireMock('expo-sqlite/kv-store') as typeof import('expo-sqlite/kv-store')).Storage.clearSync();
});

afterEach(() => {
  cleanup();
});

// Make React's uncaught render/effect errors fail the test that caused them.
//
// React 19 reports an error no boundary caught through `reportGlobalError`,
// which does `window.dispatchEvent(new window.ErrorEvent('error', { error }))`.
// jest-expo's environment installs a PARTIAL `window`: it has `ErrorEvent` but
// no `dispatchEvent`, so the reporter itself throws
// `TypeError: window.dispatchEvent is not a function` — the original error is
// destroyed, and that TypeError escapes into whichever test the event loop is
// running by then, blaming an innocent test.
//
// This hook exists to SURFACE those errors, never to swallow them: the sink
// records the real error and the `afterEach` below rethrows it, so the test
// that threw fails with the real message and stack. Two errors in one test
// come back as an `AggregateError` naming both rather than one of them
// silently winning (`__tests__/helpers/uncaught-react-errors.ts`).
const uncaughtReactErrors = createUncaughtErrorSink();
const partialWindow = (globalThis as { window?: { dispatchEvent?: unknown } }).window;
if (partialWindow && typeof partialWindow.dispatchEvent !== 'function') {
  partialWindow.dispatchEvent = uncaughtReactErrors.record;
}

afterEach(() => {
  const failure = uncaughtReactErrors.drain();
  if (failure !== null) throw failure;
});

// Worklets installs its native runtime on import; Jest has none, so any suite
// that loads reanimated (the root layout does) uses the library's own mock.
jest.mock('react-native-worklets', () => require('react-native-worklets/src/mock'));

// Jest has no native GL surface. Tests can drive onContextCreate with a recorded context.
jest.mock('expo-gl', () => ({ GLView: require('react-native').View }));

// The timer store is exercised without retaining native audio or screen locks.
// Its native adapter suite unmocks this boundary and checks the Expo calls.
jest.mock('@/src/session-recorder/repeating-timer-native', () => ({
  prepareRepeatingTimerAudio: jest.fn(),
  playRepeatingTimerCue: jest.fn(),
  stopRepeatingTimerAudio: jest.fn(),
  setRepeatingTimerAwake: jest.fn(),
}));

jest.mock('@/src/session-recorder/rest-timer-notification-native', () => ({
  REST_TIMER_NOTIFICATION_ID: 'boga-rest-timer',
  REST_TIMER_NOTIFICATION_CHANNEL_ID: 'boga-rest-timer',
  scheduleRestTimerNotification: jest.fn(),
  cancelRestTimerNotification: jest.fn(),
  flushRestTimerNotificationQueueForTests: jest.fn(async () => {}),
  __resetRestTimerNotificationForTests: jest.fn(),
}));

// Notifications cross the native boundary here; service/controller suites inject its outcomes.
jest.mock('expo-notifications', () => ({
  AndroidImportance: { UNKNOWN: 0, UNSPECIFIED: 1, NONE: 2, MIN: 3, LOW: 4, DEFAULT: 5, HIGH: 6, MAX: 7 },
  SchedulableTriggerInputTypes: {
    CALENDAR: 'calendar',
    DAILY: 'daily',
    WEEKLY: 'weekly',
    MONTHLY: 'monthly',
    YEARLY: 'yearly',
    DATE: 'date',
    TIME_INTERVAL: 'timeInterval',
  },
  IosAuthorizationStatus: { NOT_DETERMINED: 0, DENIED: 1, AUTHORIZED: 2, PROVISIONAL: 3, EPHEMERAL: 4 },
  DEFAULT_ACTION_IDENTIFIER: 'expo.modules.notifications.actions.DEFAULT',
  getPermissionsAsync: jest.fn(async () => ({ granted: false, canAskAgain: true, status: 'undetermined', ios: { status: 0 } })),
  requestPermissionsAsync: jest.fn(async () => ({ granted: false, canAskAgain: false, status: 'denied', ios: { status: 1 } })),
  scheduleNotificationAsync: jest.fn(async () => 'mock-notification-id'),
  cancelScheduledNotificationAsync: jest.fn(async () => undefined),
  getAllScheduledNotificationsAsync: jest.fn(async () => []),
  setNotificationChannelAsync: jest.fn(async () => null),
  getExpoPushTokenAsync: jest.fn(async () => { throw new Error('No native push provider in Jest'); }),
  addPushTokenListener: jest.fn(() => ({ remove: jest.fn() })),
  addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  getLastNotificationResponse: jest.fn(() => null),
  getLastNotificationResponseAsync: jest.fn(async () => null),
  clearLastNotificationResponse: jest.fn(),
  clearLastNotificationResponseAsync: jest.fn(async () => undefined),
  dismissAllNotificationsAsync: jest.fn(async () => undefined),
  cancelAllScheduledNotificationsAsync: jest.fn(async () => undefined),
  setNotificationHandler: jest.fn(),
  setNotificationCategoryAsync: jest.fn(async () => undefined),
}));

// react-native-gesture-handler's native runtime and dev-only RootView assertions
// are not needed in unit tests; provide lightweight stubs.
jest.mock('react-native-gesture-handler', () => {
  const React = require('react');
  const { Pressable, View } = require('react-native');

  const chainable = (type = 'gesture') => {
    const handlers: Record<string, Function> = {};
    const obj: Record<string, unknown> = { type, handlers };
    const methods = [
      'activeOffsetX', 'activeOffsetY', 'failOffsetX', 'failOffsetY',
      'onBegin', 'onStart', 'onUpdate', 'onChange', 'onEnd', 'onFinalize',
      'minDistance', 'maxDistance', 'maxDuration', 'maxPointers', 'minPointers', 'numberOfTaps',
      'enabled', 'shouldCancelWhenOutside', 'runOnJS',
    ];
    for (const m of methods) {
      obj[m] = (fn: unknown) => {
        if (typeof fn === 'function') handlers[m] = fn;
        return obj;
      };
    }
    return obj;
  };

  return {
    // Native header touch handling is verified on-device; preserve unit actions/a11y.
    Touchable: ({ children, ...props }: { children?: unknown }) =>
      React.createElement(Pressable, props, children),
    GestureHandlerRootView: ({ children, ...props }: { children?: unknown }) =>
      React.createElement(View, props, children),
    GestureDetector: ({ children, gesture }: { children?: React.ReactElement; gesture?: unknown }) =>
      React.isValidElement(children)
        ? React.cloneElement(children, { gesture } as any)
        : (children ?? null),
    usePanGesture: () => ({}),
    useTapGesture: () => ({}),
    useCompetingGestures: (...gestures: unknown[]) => ({ gestures }),
    usePinchGesture: () => ({}),
    useSimultaneousGestures: () => ({}),
    Gesture: {
      Pan: () => chainable('pan'),
      Tap: () => chainable('tap'),
      Pinch: () => chainable('pinch'),
      Rotation: () => chainable('rotation'),
      Fling: () => chainable('fling'),
      LongPress: () => chainable('longPress'),
      Manual: () => chainable('manual'),
      Native: () => chainable('native'),
      Race: (...gestures: unknown[]) => ({ gestures, ...chainable('race') }),
      Simultaneous: (...gestures: unknown[]) => ({ gestures, ...chainable('simultaneous') }),
      Exclusive: (...gestures: unknown[]) => ({ gestures, ...chainable('exclusive') }),
    },
  };
});

jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const { View, Text, Image, ScrollView } = require('react-native');
  return {
    __esModule: true,
    default: {
      View,
      Text,
      Image,
      ScrollView,
      createAnimatedComponent: (c: unknown) => c,
    },
    View,
    Text,
    Image,
    ScrollView,
    createAnimatedComponent: (c: unknown) => c,
    useSharedValue: (init: unknown) => {
      const ref = React.useRef({ value: init });
      return Object.assign(ref.current, { get: () => ref.current.value,
        set: (value: unknown) => { ref.current.value = value; } });
    },
    useAnimatedStyle: (fn: () => unknown) => fn(),
    useAnimatedReaction: () => undefined,
    withTiming: (toValue: unknown, _config?: unknown, callback?: (finished: boolean) => void) => {
      callback?.(true);
      return toValue;
    },
    withSpring: (toValue: unknown) => toValue,
    runOnJS: (fn: (...args: unknown[]) => unknown) => fn,
    cancelAnimation: jest.fn(),
    ReduceMotion: { System: 'system' },
    useReducedMotion: () => false,
  };
});

// expo-sqlite's key-value store needs the native SQLite module, which Jest does
// not have. An in-memory store per test file: the chosen theme preset
// (`components/ui/theme-launch.ts`) is read from it when `tokens.ts` loads, so
// every suite starts in the default theme unless it sets the key before
// importing tokens. As in the real store, an async read or write runs when its
// promise settles, in call order, not when it is called
// (`ui-theme-launch.test.ts` pins this).
// Setup loads account preferences before individual suites install their native
// bundle ID mocks. Keep that import on the in-memory store. The Atlas tests
// load the actual storage selector with their own native environment.
jest.mock('@/src/config/device-storage', () => jest.requireMock('expo-sqlite/kv-store'));

jest.mock('expo-sqlite/kv-store', () => {
  const items = new Map<string, string>();
  const Storage = {
    getItemSync: (key: string) => items.get(key) ?? null,
    getItem: async (key: string) => {
      await Promise.resolve();
      return items.get(key) ?? null;
    },
    setItemSync: (key: string, value: string) => {
      items.set(key, value);
    },
    setItem: async (key: string, value: string) => {
      await Promise.resolve();
      items.set(key, value);
    },
    removeItemSync: (key: string) => items.delete(key),
    getAllKeysSync: () => [...items.keys()],
    clearSync: () => items.clear(),
  };
  return { __esModule: true, Storage, SQLiteStorage: jest.fn(), AsyncStorage: Storage, default: Storage };
});

// Database snapshots write files under Documents and copy the native database,
// neither of which Jest has. Suites that boot the app or finish a workout get a
// stub; `database-backups.test.ts` unmocks it to drive the real module over a
// temporary directory and a real SQLite file.
jest.mock('@/src/backup/database-backups', () => {
  const stub = {
    start: () => () => undefined,
    snapshotNow: async () => ({ name: '', takenAtMs: 0 }),
    snapshotIfDue: async () => null,
    exportDatabase: async () => undefined,
    list: () => [],
    subscribe: () => () => undefined,
  };
  return {
    getDatabaseBackups: () => stub,
    snapshotAfterSessionCompleted: jest.fn(),
  };
});

jest.mock('react-native-safe-area-context', () => {
  const React = require('react');
  const { View } = require('react-native');
  const passthrough = ({ children }: { children?: unknown }) => children;
  const viewWrap = ({ children, ...props }: { children?: unknown }) =>
    React.createElement(View, props, children);
  const insets = { top: 0, right: 0, bottom: 0, left: 0 };
  const frame = { x: 0, y: 0, width: 0, height: 0 };
  return {
    // expo-router's Stack reads these through `use()` (SafeAreaProviderCompat).
    SafeAreaInsetsContext: React.createContext(insets),
    SafeAreaFrameContext: React.createContext(frame),
    SafeAreaProvider: passthrough,
    SafeAreaConsumer: ({ children }: { children: (insets: object) => unknown }) =>
      children({ top: 0, right: 0, bottom: 0, left: 0 }),
    SafeAreaView: viewWrap,
    useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
    useSafeAreaFrame: () => ({ x: 0, y: 0, width: 0, height: 0 }),
    initialWindowMetrics: {
      frame: { x: 0, y: 0, width: 0, height: 0 },
      insets: { top: 0, right: 0, bottom: 0, left: 0 },
    },
  };
});

// Safety floor: never let a suite construct a REAL Supabase client.
//
// The app wrapper (`src/auth/supabase.ts`) calls `createClient(...)` with
// `autoRefreshToken: true`, which starts a GoTrue refresh `setInterval` — a
// live timer that keeps the Node process alive and makes Jest hang at exit
// (this config runs WITHOUT `--forceExit`, by design). Today every suite that
// touches auth mocks it, but that is correct-by-discipline: one forgotten mock
// (or a new transitive import) would load the real transport and reintroduce
// the silent hang. Mocking `createClient` here makes the safe state the
// DEFAULT — the returned client opens no socket and starts no timer. Suites
// that need richer behaviour still override this with their own `jest.mock`
// (e.g. auth-service mocks `@supabase/supabase-js` directly; a test-file mock
// takes precedence over this setup-file one).
// The sync cycle asks which account the Supabase session belongs to before it
// syncs, and wipes the local store when that differs from the account the data
// belongs to (`src/sync/account-wipe.ts`). Most sync suites stub the Supabase
// client without an `auth` surface, so the default is "no session known", which
// leaves the ownership guard a no-op. Suites that exercise the guard set it
// (`jest.mocked(getSignedInUserId).mockResolvedValue(...)`); the module's own
// test reaches the real implementation with `jest.requireActual`.
jest.mock('@/src/auth/session-user', () => ({
  getSignedInUserId: jest.fn(async () => null),
}));

jest.mock('@supabase/supabase-js', () => {
  const resolved = (data: unknown = null) => Promise.resolve({ data, error: null });

  const makeQueryBuilder = () => {
    const builder: Record<string, unknown> = {};
    const chainable = [
      'select', 'insert', 'update', 'upsert', 'delete',
      'eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'like', 'ilike',
      'in', 'is', 'match', 'filter', 'order', 'limit', 'range',
    ];
    for (const method of chainable) {
      builder[method] = jest.fn(() => builder);
    }
    builder.single = jest.fn(() => resolved(null));
    builder.maybeSingle = jest.fn(() => resolved(null));
    // `await sb.from('t').select()...` awaits the builder itself → empty result.
    builder.then = (onFulfilled: (value: unknown) => unknown) =>
      resolved([]).then(onFulfilled);
    return builder;
  };

  const channel: { on: jest.Mock; subscribe: jest.Mock; unsubscribe: jest.Mock } = {
    on: jest.fn(() => channel),
    subscribe: jest.fn(() => channel),
    unsubscribe: jest.fn(() => resolved()),
  };

  const inertClient = {
    auth: {
      getSession: jest.fn(() => resolved({ session: null })),
      getUser: jest.fn(() => resolved({ user: null })),
      onAuthStateChange: jest.fn(() => ({
        data: { subscription: { unsubscribe: jest.fn() } },
      })),
      signInWithPassword: jest.fn(() => resolved({ user: null, session: null })),
      signInWithOtp: jest.fn(() => resolved({ user: null, session: null })),
      signOut: jest.fn(() => resolved()),
      refreshSession: jest.fn(() => resolved({ session: null })),
      setSession: jest.fn(() => resolved({ session: null })),
      updateUser: jest.fn(() => resolved({ user: null })),
    },
    from: jest.fn(() => makeQueryBuilder()),
    rpc: jest.fn(() => resolved(null)),
    channel: jest.fn(() => channel),
    removeChannel: jest.fn(() => resolved()),
    removeAllChannels: jest.fn(() => resolved()),
    getChannels: jest.fn(() => []),
  };

  return {
    __esModule: true,
    createClient: jest.fn(() => inertClient),
  };
});

jest.mock('@react-native-community/datetimepicker', () => {
  const React = require('react');
  const { View } = require('react-native');

  const MockDateTimePicker = (props: any) => {
    return React.createElement(View, {
      testID: props.testID ?? 'mock-datetime-picker',
      accessibilityLabel: 'mock-datetime-picker',
      ...props,
    });
  };

  return {
    __esModule: true,
    default: MockDateTimePicker,
    DateTimePickerAndroid: {
      open: jest.fn((options: any) => {
        if (options && typeof options.onChange === 'function') {
          options.onChange({ type: 'set' }, options.value ?? new Date());
        }
      }),
      dismiss: jest.fn(async () => true),
    },
  };
});

