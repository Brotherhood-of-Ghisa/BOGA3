/* eslint-disable import/first */

/**
 * The root stack through the real Expo Router: which route a user lands on as
 * auth and the first sync change, with the navigator mounted throughout.
 *
 * The old route guard and first-sync gate swapped the whole navigator out for a
 * `<Redirect>` or the block. On expo-router 57 that unmount reverts the route, so
 * sign-in and sign-out looped until React aborted with "Maximum update depth
 * exceeded". Every transition here fails on that error.
 */

type MockAuth = { isConfigured: boolean; session: unknown; status: 'idle' | 'restoring' | 'ready' };
let mockAuth: MockAuth;
let mockGalleryAllowed = true;
jest.mock('@/src/utils/isUiGalleryAllowed', () => ({ isUiGalleryAllowed: () => mockGalleryAllowed }));
const mockAuthListeners = new Set<() => void>();
const mockSetAuth = (next: Partial<MockAuth>) => {
  mockAuth = { ...mockAuth, ...next };
  mockAuthListeners.forEach((listener) => listener());
};

jest.mock('@/src/auth', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  return {
    useAuth: () => {
      const snapshot = React.useSyncExternalStore(
        (listener: () => void) => {
          mockAuthListeners.add(listener);
          return () => mockAuthListeners.delete(listener);
        },
        () => mockAuth,
      );
      return {
        ...snapshot,
        clearAuthError: () => undefined,
        disabledReason: snapshot.isConfigured ? null : 'Supabase mobile auth is not configured.',
        lastError: null,
        signInWithPassword: async () => undefined,
      };
    },
  };
});

import { act, screen } from '@testing-library/react-native';
import { router as navigate, Stack } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { Text } from 'react-native';

import { AuthRouteGuard } from '@/components/navigation/auth-route-guard';
import { completedSessionOptions, RootStack } from '@/components/navigation/root-stack';
import {
  __resetAuthRequiredSignalForTests,
  clearAuthRequired,
  markAuthRequired,
} from '@/src/sync/auth-required-signal';
import { __resetSyncGateStateForTests, publishSyncGateState } from '@/src/sync/sync-gate-state';

import IndexRoute from '../app/index';
import SignInRoute from '../app/sign-in';

const SESSION = { user: { id: 'user-a' } };


// The guard wraps the stack as in `app/_layout.tsx`.
function RootLayout() {
  return (
    <AuthRouteGuard>
      <RootStack />
    </AuthRouteGuard>
  );
}

const render = async (initialUrl: string) =>
  await renderRouter(
    {
      _layout: RootLayout,
      'sign-in': SignInRoute,
      'sync-setup': () => <Text testID="sync-setup-stub">Setting up</Text>,
      index: IndexRoute,
      '(tabs)/_layout': () => <Stack screenOptions={{ headerShown: false }} />,
      '(tabs)/today': () => <Text testID="today-stub">Today</Text>,
      profile: () => <Text testID="profile-stub">Profile</Text>,
      'settings-recovery': () => <Text testID="recovery-stub">Recovery settings</Text>,
      'group/[groupId]/meets/index': () => <Text testID="meet-list-stub">Meets</Text>,
      'group/[groupId]/meets/[meetId]': () => <Text testID="meet-detail-stub">Meet</Text>,
      'group/[groupId]/meets/schedule': () => <Text testID="meet-schedule-stub">Schedule meet</Text>,
      'group/[groupId]/predictions/[marketId]': () => <Text testID="prediction-thread-stub">Prediction</Text>,
      'group/[groupId]/predictions/history': () => <Text testID="prediction-history-stub">Past weeks</Text>,
      'rm-curve': () => <Text testID="curve-stub">RM curve</Text>,
      'maestro-harness': () => <Text testID="harness-stub">Harness</Text>,
      'ui-gallery': () => <Text testID="gallery-stub">Gallery</Text>,
    },
    { initialUrl },
  );

const setBootstrapped = (done: boolean) =>
  act(async () => {
    publishSyncGateState({
      bootstrapCompletedAt: done ? new Date(1_700_000_000_000) : null,
      lastCycleErrorCode: null,
      forcedProgress: null,
      bootstrapFlagKnown: true,
    });
  });

const signIn = () =>
  act(async () => {
    // The auth service clears the signal before publishing the live session.
    clearAuthRequired();
    mockSetAuth({ session: SESSION });
  });

let consoleErrors: string[];

beforeEach(() => {
  mockGalleryAllowed = true;
  mockAuth = { isConfigured: true, session: null, status: 'ready' };
  mockAuthListeners.clear();
  __resetAuthRequiredSignalForTests();
  __resetSyncGateStateForTests();
  consoleErrors = [];
  jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    consoleErrors.push(args.map(String).join(' '));
  });
  // The layout declares every app route; this test mounts only a few of them.
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
  expect(consoleErrors.filter((message) => message.includes('Maximum update depth'))).toEqual([]);
});

it('keeps a cold-launch deep link through the session restore and the first flag read', async () => {
  mockAuth = { ...mockAuth, status: 'idle' };
  const router = await render('/profile');
  expect(await screen.findByTestId('auth-guard-loading')).toBeTruthy();

  await act(async () => mockSetAuth({ status: 'restoring' }));
  await act(async () => mockSetAuth({ status: 'ready', session: SESSION }));
  // The restored session is signed in, but the persisted flag is not read yet.
  expect(screen.getByTestId('auth-guard-loading')).toBeTruthy();

  await setBootstrapped(true);
  expect(screen.getByTestId('profile-stub')).toBeTruthy();
  expect(router.getPathname()).toBe('/profile');
});

it('lands a signed-out launch on sign-in', async () => {
  const router = await render('/');

  expect(await screen.findByTestId('sign-in-screen')).toBeTruthy();
  expect(router.getPathname()).toBe('/sign-in');
});

it.each(['/profile', '/rm-curve?exerciseDefinitionId=curve', '/settings-recovery'])('keeps a signed-out app link %s on sign-in', async href => {
  const router = await render(href);

  expect(await screen.findByTestId('sign-in-screen')).toBeTruthy();
  expect(router.getPathname()).toBe('/sign-in');
  expect(screen.queryByTestId('profile-stub')).toBeNull();
  expect(screen.queryByTestId('curve-stub')).toBeNull();
  expect(screen.queryByTestId('recovery-stub')).toBeNull();
});

it('opens Recovery settings behind the app gate with its exact native title', async () => {
  mockAuth = { ...mockAuth, isConfigured: false };
  const router = await render('/settings-recovery');
  expect(await screen.findByTestId('recovery-stub')).toBeTruthy();
  expect(screen.UNSAFE_getAllByProps({ title: 'Recovery' }).length).toBeGreaterThan(0);
  expect(router.getPathname()).toBe('/settings-recovery');
});

it('keeps the RM chart behind first sync until the app is available', async () => {
  mockAuth = { ...mockAuth, session: SESSION };
  await setBootstrapped(false);
  const router = await render('/rm-curve?exerciseDefinitionId=curve');
  expect(await screen.findByTestId('sync-setup-stub')).toBeTruthy();
  expect(router.getPathname()).toBe('/sync-setup');
  expect(screen.queryByTestId('curve-stub')).toBeNull();
});

it('allows a bootstrapped user to open the RM chart', async () => {
  mockAuth = { ...mockAuth, session: SESSION };
  await setBootstrapped(true);
  const router = await render('/rm-curve?exerciseDefinitionId=curve');
  expect(await screen.findByTestId('curve-stub')).toBeTruthy();
  expect(router.getPathname()).toBe('/rm-curve');
});

it('moves from sign-in to the first-sync block, then to the app once the first sync drains', async () => {
  const router = await render('/');
  await screen.findByTestId('sign-in-screen');

  await signIn();
  expect(screen.getByTestId('sync-setup-stub')).toBeTruthy();
  expect(router.getPathname()).toBe('/sync-setup');

  await setBootstrapped(true);
  expect(screen.getByTestId('today-stub')).toBeTruthy();
  expect(router.getPathname()).toBe('/today');
});

it('goes straight to the app when a restored session has already synced', async () => {
  mockAuth = { ...mockAuth, session: SESSION };
  await setBootstrapped(true);
  const router = await render('/');

  expect(await screen.findByTestId('today-stub')).toBeTruthy();
  expect(router.getPathname()).toBe('/today');
});

it('returns to sign-in from a pushed app screen on sign-out, and back to the app on sign-in', async () => {
  mockAuth = { ...mockAuth, session: SESSION };
  await setBootstrapped(true);
  const router = await render('/');
  await screen.findByTestId('today-stub');
  act(() => navigate.push('/profile'));
  expect(screen.getByTestId('profile-stub')).toBeTruthy();

  await act(async () => mockSetAuth({ session: null }));
  expect(screen.getByTestId('sign-in-screen')).toBeTruthy();
  expect(router.getPathname()).toBe('/sign-in');

  await signIn();
  expect(router.getPathname()).toBe('/today');
});

it('routes a signed-in user to sign-in when a cycle reports no signed-in user', async () => {
  mockAuth = { ...mockAuth, session: SESSION };
  await setBootstrapped(true);
  const router = await render('/');
  await screen.findByTestId('today-stub');

  await act(async () => markAuthRequired());

  expect(screen.getByTestId('sign-in-screen')).toBeTruthy();
  expect(router.getPathname()).toBe('/sign-in');
});

it('holds on sign-in, without looping, while a live session still has auth-required raised', async () => {
  const router = await render('/');
  await screen.findByTestId('sign-in-screen');
  markAuthRequired();

  // A cycle that started before sign-in ends after it, still with no signed-in user.
  await act(async () => mockSetAuth({ session: SESSION }));
  expect(router.getPathname()).toBe('/sign-in');

  // The next cycle converges with the session and clears the signal.
  await act(async () => clearAuthRequired());
  expect(router.getPathname()).toBe('/sync-setup');
});

it('keeps the dev/test harness reachable over the first-sync block, and not while signed out', async () => {
  mockAuth = { ...mockAuth, session: SESSION };
  await setBootstrapped(false);
  const signedInRouter = await render('/maestro-harness');
  expect(await screen.findByTestId('harness-stub')).toBeTruthy();
  expect(signedInRouter.getPathname()).toBe('/maestro-harness');
  signedInRouter.unmount();

  mockAuth = { ...mockAuth, session: null };
  const signedOutRouter = await render('/maestro-harness');
  expect(await screen.findByTestId('sign-in-screen')).toBeTruthy();
  expect(signedOutRouter.getPathname()).toBe('/sign-in');
});

it('opens the app on an unconfigured build and still reaches the disabled sign-in screen', async () => {
  mockAuth = { isConfigured: false, session: null, status: 'ready' };
  const router = await render('/');

  expect(await screen.findByTestId('today-stub')).toBeTruthy();
  act(() => navigate.push('/sign-in'));

  expect(screen.getByTestId('sign-in-screen')).toBeTruthy();
  expect(router.getPathname()).toBe('/sign-in');
});

it('keeps the gallery behind auth while allowing its selected development context through first sync', async () => {
  mockAuth = { ...mockAuth, session: SESSION };
  await setBootstrapped(false);
  const signedIn = await render('/ui-gallery');
  expect(await screen.findByTestId('gallery-stub')).toBeTruthy();
  expect(signedIn.getPathname()).toBe('/ui-gallery');
  signedIn.unmount();
  mockAuth = { ...mockAuth, session: null };
  const signedOut = await render('/ui-gallery');
  expect(await screen.findByTestId('sign-in-screen')).toBeTruthy();
  expect(signedOut.getPathname()).toBe('/sign-in');
});

it('never declares the gallery as reachable when its runtime guard is false', async () => {
  mockAuth = { ...mockAuth, session: SESSION };
  mockGalleryAllowed = false;
  await setBootstrapped(true);
  const blocked = await render('/ui-gallery');
  expect(await screen.findByTestId('today-stub')).toBeTruthy();
  expect(blocked.getPathname()).toBe('/today');
});

describe('completedSessionOptions', () => {
  it('fades the summary after Finish in and out, since it ends the workout rather than drilling in', () => {
    expect(completedSessionOptions({ route: { params: { sessionId: 's1', presentation: 'completion' } } })).toEqual({
      animation: 'fade',
    });
  });

  it('slides View Session in like any other page', () => {
    expect(completedSessionOptions({ route: { params: { sessionId: 's1' } } })).toEqual({});
    expect(completedSessionOptions({ route: { params: { sessionId: 's1', presentation: 'summary' } } })).toEqual({});
    expect(completedSessionOptions({ route: {} })).toEqual({});
  });
});

it.each([
  ['/group/g1/meets', 'meet-list-stub'],
  ['/group/g1/meets/m1', 'meet-detail-stub'],
  ['/group/g1/meets/schedule', 'meet-schedule-stub'],
  ['/group/g1/predictions/m1', 'prediction-thread-stub'],
  ['/group/g1/predictions/history', 'prediction-history-stub'],
])('protects %s until signed in and bootstrapped', async (path, id) => {
  const router = await render(path);
  expect(await screen.findByTestId('sign-in-screen')).toBeTruthy();
  expect(screen.queryByTestId(id)).toBeNull();
  await signIn(); await setBootstrapped(false);
  await act(async () => navigate.push(path as never));
  expect(await screen.findByTestId('sync-setup-stub')).toBeTruthy();
  expect(screen.queryByTestId(id)).toBeNull();
  await setBootstrapped(true);
  await act(async () => navigate.push(path as never));
  expect(await screen.findByTestId(id)).toBeTruthy();
  expect(router.getPathname()).toBe(path);
});
