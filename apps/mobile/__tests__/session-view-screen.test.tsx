import { setExerciseListPreferences } from '@/src/exercise-catalog/list-preferences';
/* eslint-disable import/first */

/**
 * The session view over real data: the production screen, session lifecycle,
 * draft repository, gym directory, the Add exercise route's picker and catalog
 * caches over the
 * migrated in-memory SQLite database, seeded through the Maestro harness with
 * the `session-view` fixture (helpers/local-data.ts): an active session at the
 * block-history gym (Bench 3/5 with all three records, Incline 3/3, Cable Flys
 * 0/3) over the block-history fixture's completed sessions. Every write is
 * read back from the database.
 *
 * Replaced: the native database open, the router and navigation, the console
 * logger, and the GPS read (the simulator cannot fake a location). Two states
 * real data cannot produce are forced with `jest.spyOn` on the real module and
 * named in their tests: a failed comparison-history read and a failed draft
 * read.
 */

import * as mockReact from 'react';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { eq, inArray } from 'drizzle-orm';
import { Alert, StyleSheet } from 'react-native';
import NetInfo from '@react-native-community/netinfo';

jest.mock('@/src/data/bootstrap', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- hoisted mock factory.
  require('./helpers/local-data').localDataBootstrapModule()
);

const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockDismissTo = jest.fn();
const mockBack = jest.fn();
const mockCanGoBack = jest.fn(() => true);
const mockNavigation = {
  addListener: jest.fn((_event: string, _listener: (event: unknown) => void) => () => undefined),
  dispatch: jest.fn(),
  setOptions: jest.fn(),
};
// The workout in progress on the Train tab; Train swaps its disc back on `onEnded`.
const mockOnEnded = jest.fn();
const ON_TAB = { placement: 'tab', onEnded: mockOnEnded } as const;
// Every mounted focus callback, so a test can play "the screen came back".
const mockFocusCallbacks = new Set<() => void | (() => void)>();

jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useFocusEffect: (callback: () => void | (() => void)) => {
    mockReact.useEffect(() => {
      mockFocusCallbacks.add(callback);
      const cleanup = callback();
      return () => {
        mockFocusCallbacks.delete(callback);
        if (typeof cleanup === 'function') cleanup();
      };
    }, [callback]);
  },
  useLocalSearchParams: () => ({}),
  useNavigation: () => mockNavigation,
  useRouter: () => ({
    push: mockPush,
    replace: mockReplace,
    dismissTo: mockDismissTo,
    back: mockBack,
    canGoBack: mockCanGoBack,
  }),
}));

// Console only: adding an exercise logs an info event.
jest.mock('@/src/logging', () => ({ logEvent: jest.fn().mockResolvedValue(undefined) }));

// The GPS read: quiet (denied) unless a test says otherwise.
jest.mock('@/src/location/foreground-location-lazy', () => ({
  getCurrentForegroundPositionLazy: jest.fn(),
}));

// Signed out: the picker's group rows are signed-in only.
jest.mock('@/src/groups/use-group-exercise-linking', () => ({
  ...jest.requireActual('@/src/groups/use-group-exercise-linking'),
  useGroupLinkingUserId: () => null,
}));

import { AddExerciseScreen } from '../app/session/[sessionId]/add-exercise';
import { SessionCompareScreen } from '../app/session/[sessionId]/compare';
import { SessionViewScreen } from '@/components/session-view/session-view-screen';
import { RoutineFrame } from '@/components/sprites/boga-routine-player';
import { __resetCardSpritesForTests } from '@/components/sprites/card-sprite';
import { SessionBottomSprite } from '@/components/sprites/session-bottom-sprite';
import { __resetLastActivityForTests, recordActivity, recordLoggedSet } from '@/src/sprites/last-activity';
import { ExercisePageScreen } from '@/components/exercise-page/exercise-page-screen';
import { uiFonts, uiGeometry, uiSpace, uiTypography } from '@/components/ui/tokens';
import { upsertLocalGym, setLocalGymArchived } from '@/src/data/local-gyms';
import { exerciseDefinitions, exerciseSets, gyms, muscleGroups, sessionExercises, sessionExerciseTags, sessions, syncRuntimeState } from '@/src/data/schema';
import { getSignedInUserId } from '@/src/auth/session-user';
import * as connectedAgents from '@/src/auth/connected-agents';
import * as syncCycle from '@/src/sync/cycle';
import * as mergeRpc from '@/src/sync/exercise-merge';
import { BROAD_MUSCLE_PRESET } from '@/src/data/muscle-report-presets';
import { invalidateExerciseCatalogCache } from '@/src/exercise-catalog/invalidation';
import * as sessionFacts from '@/src/data/exercise-session-facts';
import * as sessionDrafts from '@/src/data/session-drafts';
import { listTrainingNotes } from '@/src/data/training-notes';
import { setSessionDeletedState } from '@/src/data/session-list';
import { EXERCISE_BLOCK_HISTORY_FIXTURE } from '@/src/maestro/exercise-block-history-fixture';
import { SESSION_VIEW_FIXTURE } from '@/src/maestro/session-view-fixture';
import { updatePreferences } from '@/src/preferences/hooks';
import * as insightsRepository from '@/src/session-insights/repository';
import { dismissRestTimer, getRestTimerEntry, startRestTimer } from '@/src/session-recorder/rest-timer';
import * as sessionLifecycle from '@/src/session-recorder/session-lifecycle';
import { setAccountLocalPreferences } from '@/src/preferences/account-local';
import { resetSessionPositions, SESSION_POSITION_RETRY_DELAY_MS } from '@/src/location/session-position';
import {
  bootLocalApp,
  closeLocalData,
  loadMaestroFixture,
  localDatabase,
  resetLocalData,
} from './helpers/local-data';
import { waitForGone } from './helpers/wait-for-gone';

import { DEFAULT_APPEARANCE } from '@/components/ui/theme-presets';
import { renderWithTheme, rolesFor } from './helpers/theme';

// Sets an exercise definition's synced animation, as a pull or the editor would, and reloads the catalogue.
const setSpriteAnimation = async (definitionId: string, animation: string | null) => {
  localDatabase().update(exerciseDefinitions).set({ spriteAnimation: animation })
    .where(eq(exerciseDefinitions.id, definitionId)).run();
  invalidateExerciseCatalogCache();
  await new Promise((resolve) => setTimeout(resolve, 0));
};

const defaultRoles = rolesFor(DEFAULT_APPEARANCE);

const location = jest.requireMock('@/src/location/foreground-location-lazy') as {
  getCurrentForegroundPositionLazy: jest.Mock;
};

const SESSION = SESSION_VIEW_FIXTURE.sessionId;
const BENCH = SESSION_VIEW_FIXTURE.benchExerciseId;
const FLY = SESSION_VIEW_FIXTURE.flyExerciseId;
const FIXTURE_GYM = EXERCISE_BLOCK_HISTORY_FIXTURE.gymId;
const BENCH_LABEL =
  'Barbell Bench Press, 3 of 5 sets done, new 1RM record 204.3 on 160.0 × 8, new top weight 162.5 × 6, new volume record 2255';
const FLY_LABEL = 'Cable Flys, 0 of 3 sets done';

const HARBOUR = { latitude: 51.5, longitude: -0.12 };

const positionAt = (coordinates: { latitude: number; longitude: number }, accuracyM = 20) => ({
  status: 'success',
  position: { ...coordinates, accuracyM, capturedAt: new Date() },
});

const located = (coordinates: { latitude: number; longitude: number }) => ({
  ...coordinates,
  accuracyM: 10,
  updatedAt: new Date('2026-09-01T10:00:00Z'),
});

const readSession = (sessionId: string) => sessionDrafts.loadSessionSnapshotById(sessionId);
const exerciseNames = async (sessionId: string) =>
  ((await readSession(sessionId))?.exercises ?? []).map((exercise) => exercise.name);
const setIds = async (sessionId: string, exerciseId: string) =>
  ((await readSession(sessionId))?.exercises.find((exercise) => exercise.id === exerciseId)?.sets ?? []).map(
    (row) => row.id
  );
const sessionRow = (sessionId: string) =>
  localDatabase().select().from(sessions).where(eq(sessions.id, sessionId)).get();

// Answers each Alert with the button labelled `answer`, recording the titles.
const answerAlerts = (answer: (title: string) => string) => {
  const titles: string[] = [];
  jest.spyOn(Alert, 'alert').mockImplementation((title, _message, buttons) => {
    const safeTitle = title ?? '';
    titles.push(safeTitle);
    const choice = answer(safeTitle);
    buttons?.find((button) => button.text === choice)?.onPress?.();
  });
  return titles;
};

const replayFocus = () =>
  act(async () => {
    mockFocusCallbacks.forEach((callback) => callback());
  });

const seed = async (prepare?: () => Promise<void> | void) => {
  await loadMaestroFixture('session-view');
  await prepare?.();
  await bootLocalApp();
};

const openGymSheet = async () => {
  await act(async () => {
    fireEvent.press(screen.getByTestId('session-view-summary-gym-button'));
  });
};

// Plays the root stack for the Add exercise page sheet: a push of its route
// shows the real route over the session view, and back closes it, after which
// the session view comes back into focus.
const addExerciseRoute = { incognito: false, sessionId: null as string | null, listeners: new Set<() => void>() };
const setAddExerciseRoute = (sessionId: string | null) => {
  addExerciseRoute.sessionId = sessionId;
  addExerciseRoute.listeners.forEach((listener) => listener());
};
const WithAddExerciseRoute = ({ children }: { children: mockReact.ReactNode }) => {
  const sessionId = mockReact.useSyncExternalStore(
    (listener) => {
      addExerciseRoute.listeners.add(listener);
      return () => addExerciseRoute.listeners.delete(listener);
    },
    () => addExerciseRoute.sessionId,
  );
  return (
    <>
      {children}
      {sessionId ? <AddExerciseScreen sessionId={sessionId} incognito={addExerciseRoute.incognito} /> : null}
    </>
  );
};
const renderSessionView = (sessionId: string, placement: 'tab' | 'page' = 'tab') =>
  renderWithTheme(
    <WithAddExerciseRoute>
      {placement === 'tab' ? (
        <SessionViewScreen {...ON_TAB} sessionId={sessionId} />
      ) : (
        <SessionViewScreen placement="page" sessionId={sessionId} />
      )}
    </WithAddExerciseRoute>,
  );

// The real picker: find the exercise, open its preselection, add one empty set.
const addExerciseThroughPicker = async (name: string) => {
  fireEvent.press(screen.getByTestId('session-view-add-exercise'));
  fireEvent.changeText(await screen.findByLabelText('Exercise filter input'), name);
  fireEvent.press(await screen.findByLabelText(`Select exercise ${name}`));
  const addEmptySet = await screen.findByLabelText(`Add empty set for ${name}`);
  await act(async () => {
    fireEvent.press(addEmptySet);
  });
  await waitForGone(() => screen.queryByTestId('exercise-picker'));
  await replayFocus();
};

beforeEach(() => {
  jest.clearAllMocks();
  resetLocalData();
  __resetCardSpritesForTests();
  // The session position cache outlives a single test otherwise.
  resetSessionPositions();
  mockFocusCallbacks.clear();
  setAddExerciseRoute(null);
  mockPush.mockImplementation((href: string) => {
    const match = /^\/session\/([^/]+)\/add-exercise(\?incognito=1)?$/.exec(href);
    addExerciseRoute.incognito = !!match?.[2];
    if (match) setAddExerciseRoute(decodeURIComponent(match[1]));
  });
  mockBack.mockImplementation(() => {
    if (addExerciseRoute.sessionId) setAddExerciseRoute(null);
  });
  mockCanGoBack.mockReturnValue(true);
  location.getCurrentForegroundPositionLazy.mockResolvedValue({ status: 'permission_denied', canAskAgain: true });
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
  closeLocalData();
});

describe('Session view', () => {
  const renderReady = async () => {
    renderSessionView(SESSION);
    await screen.findByLabelText(BENCH_LABEL);
  };

  const openSession = async (prepare?: () => Promise<void> | void) => {
    await seed(prepare);
    await renderReady();
  };

  it('keeps dated MCP history read only, exposes takeover and lets Done leave without saving', async () => {
    await loadMaestroFixture('session-view-ai');
    await bootLocalApp();
    localDatabase().update(sessions).set({ status: 'completed', completedAt: new Date(), durationSec: 3600 })
      .where(eq(sessions.id, SESSION)).run();
    const before = sessionRow(SESSION);
    await renderReady();
    fireEvent.press(await screen.findByTestId('session-view-ai-control'));
    expect(await screen.findByTestId('session-view-control-action')).toHaveTextContent('Take over logging');
    expect(screen.queryByTestId('session-view-abandon')).toBeNull();
    fireEvent(screen.getByTestId('session-view-options-sheet'), 'accessibilityEscape');
    expect(screen.getByTestId('session-view-start-time')).toHaveProp('editable', false);
    expect(screen.getByTestId('session-view-end-time')).toHaveProp('editable', false);
    expect(screen.queryByTestId('session-view-add-exercise')).toBeNull();
    expect(screen.getByTestId('session-view-summary-gym-button')).toBeDisabled();
    mockCanGoBack.mockReturnValue(false);
    fireEvent.press(screen.getByTestId('session-view-done-button'));
    expect(sessionRow(SESSION)).toEqual(before);
    expect(mockReplace).toHaveBeenCalledWith(`/completed-session/${SESSION}`);
  });

  it('shows an MCP-owned workout without editing entry points, with a working timer and locked Abandon', async () => {
    await loadMaestroFixture('session-view-ai');
    await bootLocalApp();
    await renderReady();
    expect(await screen.findByTestId('session-view-ai-control')).toBeTruthy();
    expect(screen.queryByTestId('session-view-add-exercise')).toBeNull();
    expect(screen.queryByTestId('session-view-finish-button')).toBeNull();
    expect(screen.getByTestId('session-view-summary-gym-button')).toBeDisabled();
    fireEvent.press(screen.getByTestId('session-view-summary-gym-button'));
    expect(screen.queryByTestId('session-view-gym-sheet')).toBeNull();
    fireEvent.press(screen.getByTestId('session-view-rest-timer-button'));
    expect(await screen.findByTestId('rest-timer-bar')).toBeTruthy();
    fireEvent.press(screen.getByTestId('session-view-ai-control'));
    expect(await screen.findByTestId('session-view-abandon')).toBeDisabled();
    expect(screen.getByTestId('session-view-control-action')).toHaveTextContent('Take over logging');
    jest.mocked(getSignedInUserId).mockRejectedValueOnce(new Error('Supabase environment variables are missing'));
    fireEvent.press(screen.getByTestId('session-view-control-action'));
    expect(await screen.findByTestId('session-control-notice')).toHaveTextContent(
      'Session control is unavailable. Check your account in Profile and try again.',
    );
    expect(screen.getByTestId('session-view-abandon')).toBeDisabled();
    expect((await readSession(SESSION))?.status).toBe('active');
  });

  it('takes over the same workout, then chooses an authorised client and gives control back through the existing sheet', async () => {
    await loadMaestroFixture('session-view-ai');
    await bootLocalApp();
    const database = localDatabase();
    const originalSetIds = database.select({ id: exerciseSets.id }).from(exerciseSets).all();
    for (const table of [sessions, sessionExercises, exerciseSets, sessionExerciseTags]) {
      database.update(table).set({ localDirty: false }).run();
    }
    database.insert(syncRuntimeState).values({ id: 'primary', accountUserId: 'owner' }).onConflictDoUpdate({
      target: syncRuntimeState.id, set: { accountUserId: 'owner' },
    }).run();
    // The HTTP/auth boundaries confirm control; the hook, durable request,
    // local repositories and screen reload remain production code.
    jest.mocked(getSignedInUserId).mockResolvedValue('owner');
    jest.spyOn(NetInfo, 'fetch').mockResolvedValue({ isConnected: true } as Awaited<ReturnType<typeof NetInfo.fetch>>);
    jest.spyOn(syncCycle, 'runSyncCycle').mockResolvedValue('converged');
    const grant = { clientId: 'coach-one', name: 'Coach One', grantedAt: '2026-11-10T12:00:00Z',
      agentName: null, lastAccessAt: null, scopes: [], planAccessEnabled: false, planEditEnabled: false, workoutLoggingEnabled: true };
    jest.spyOn(connectedAgents, 'listConnectedAgents').mockResolvedValue([grant, { ...grant, clientId: 'coach-two', name: 'Coach Two' }]);
    const rpc = jest.spyOn(mergeRpc, 'mergeRpc').mockImplementation(async (_name, args) => {
      database.update(sessions).set({ loggingClientId: args.p_client_id as string | null,
        loggingGrantedAt: args.p_granted_at as string | null, mergeRevision: (sessionRow(SESSION)?.mergeRevision ?? 0) + 1,
      }).where(eq(sessions.id, SESSION)).run();
      return {};
    });
    try {
      await renderReady();
      fireEvent.press(await screen.findByTestId('session-view-ai-control'));
      fireEvent.press(await screen.findByTestId('session-view-control-action'));
      expect(await screen.findByTestId('session-view-finish-button')).toBeEnabled();
      expect(await screen.findByTestId('session-view-add-exercise')).toBeEnabled();
      await waitForGone(() => screen.queryByTestId('session-view-options-sheet'));
      fireEvent.press(screen.getByTestId('session-view-options-button'));
      fireEvent.press(await screen.findByTestId('session-view-control-action'));
      expect(await screen.findByText('Coach One')).toBeTruthy();
      expect(screen.getByText('Coach Two')).toBeTruthy();
      expect(rpc).toHaveBeenCalledTimes(1);
      fireEvent.press(screen.getByText('Coach Two'));
      expect(await screen.findByTestId('session-view-ai-control')).toBeTruthy();
      await waitForGone(() => screen.queryByTestId('session-view-options-sheet'));
      expect(screen.queryByTestId('session-view-add-exercise')).toBeNull();
      expect(sessionRow(SESSION)?.loggingClientId).toBe('coach-two');
      expect(database.select({ id: exerciseSets.id }).from(exerciseSets).all()).toEqual(originalSetIds);
      expect(rpc.mock.calls[1][1]).toMatchObject({ p_client_id: 'coach-two', p_session_id: SESSION });
    } finally { jest.mocked(getSignedInUserId).mockResolvedValue(null); }
  });

  it('shows the summary and one read-only card per exercise, with its record band', async () => {
    await openSession();

    expect(screen.getByTestId('session-view-summary-gym-button')).toHaveProp(
      'accessibilityLabel',
      `Gym ${SESSION_VIEW_FIXTURE.gymName}`
    );
    // The title is `Training` and the elapsed time, without the time of day.
    expect(screen.getByTestId('session-view-title')).toHaveTextContent(/^Training · 47:\d{2}$/);
    expect(screen.queryByTestId('session-view-summary-time')).toBeNull();
    // Every exercise on the session counts, the untouched Cable Flys included;
    // the legend reads `Ex`, spoken in full.
    expect(screen.getByLabelText('Exercises 3')).toBeTruthy();
    expect(screen.getByText('Ex')).toBeTruthy();
    expect(screen.getByLabelText(`Sets ${SESSION_VIEW_FIXTURE.workingSetCount}`)).toBeTruthy();
    // Bench 2255 + both sides of the dumbbell press 1890; warm-up excluded.
    expect(screen.getByLabelText('Volume 4145')).toBeTruthy();
    expect(screen.getByTestId(`session-view-exercise-${BENCH}-record`)).toBeTruthy();
    // Incline has no history, so no record; Cable Flys has nothing done.
    expect(screen.getByLabelText('Incline Dumbbell Press, 3 of 3 sets done')).toBeTruthy();
    expect(screen.getByLabelText(FLY_LABEL)).toBeTruthy();
    expect(screen.queryByTestId(`session-view-exercise-${FLY}-record`)).toBeNull();
    // Mini legends label every metric column.
    expect(screen.getAllByText('1RM').length).toBeGreaterThan(0);
  });

  // `CardSprite`: only an exercise whose definition has an animation ([[sprites.settings]]),
  // only with sprites on in the session; a synced change shows once the catalogue reloads.
  it('draws a sprite on the cards of exercises given an animation, once sprites show in the session', async () => {
    const sprite = (id: string) => screen.queryByTestId(`session-view-exercise-${id}-sprite`, { includeHiddenElements: true });
    await openSession();
    act(() => updatePreferences({ spritesEnabled: true }));
    try {
      expect(sprite(BENCH)).toBeNull();
      await act(async () => setSpriteAnimation(EXERCISE_BLOCK_HISTORY_FIXTURE.secondaryExerciseId, 'squat'));
      await waitFor(() => expect(sprite(BENCH)).toBeTruthy());
      expect(sprite(BENCH)?.props.width).toBe(48);
      act(() => updatePreferences({ spriteSessionSize: 64 }));
      expect(sprite(BENCH)?.props.width).toBe(64);
      expect(sprite(FLY)).toBeNull();
      act(() => updatePreferences({ sessionSpriteMode: 'off' }));
      expect(sprite(BENCH)).toBeNull();
    } finally {
      act(() => updatePreferences({ spritesEnabled: false, sessionSpriteMode: 'cards', spriteSessionSize: 48 }));
      await act(async () => setSpriteAnimation(EXERCISE_BLOCK_HISTORY_FIXTURE.secondaryExerciseId, null));
    }
  });

  // [[sprites.placement]]: the Bottom sprite stands on + Add exercise and replays the last logged set.
  it('stands the Bottom sprite on + Add exercise and plays the set the exercise page last logged', async () => {
    const hidden = { includeHiddenElements: true };
    __resetLastActivityForTests();
    await seed();
    await setSpriteAnimation(EXERCISE_BLOCK_HISTORY_FIXTURE.secondaryExerciseId, 'squat');
    const benchSet = (await readSession(SESSION))!.exercises.find(exercise => exercise.id === BENCH)!.sets
      .find(set => set.performanceStatus === null && set.repsValue !== '')!;
    recordLoggedSet(SESSION, { setId: benchSet.id, oneRepMaxKg: null });
    updatePreferences({ spritesEnabled: true, sessionSpriteMode: 'bottom' });
    try {
      await renderReady();
      expect(screen.getByLabelText('Replay last exercise')).toBeTruthy();
      // Render order: the last card, the sprite, then + Add exercise.
      const tree = JSON.stringify(screen.toJSON());
      const at = (testID: string) => tree.indexOf(`"testID":"${testID}"`);
      expect(at('session-bottom-sprite-replay')).toBeGreaterThan(at(`session-view-exercise-${FLY}`));
      expect(at(`session-view-exercise-${FLY}`)).toBeGreaterThan(-1);
      expect(at('session-view-add-exercise')).toBeGreaterThan(at('session-bottom-sprite-replay'));
      await waitFor(() => expect(screen.UNSAFE_getByType(RoutineFrame).props).toMatchObject({ clip: 'squat/rep', repeat: 3 }));
      expect(screen.getByTestId('session-bottom-sprite', hidden).props.width).toBe(64);
      expect(screen.queryByTestId(`session-view-exercise-${BENCH}-sprite`, hidden)).toBeNull();
      expect(screen.queryByTestId('session-platform', hidden)).toBeNull();
      // It walks + Add exercise only, never onto the incognito button beside it.
      expect(screen.UNSAFE_getByType(SessionBottomSprite).props.endInset).toBe(0);
      act(() => updatePreferences({ incognitoExercises: true }));
      expect(screen.UNSAFE_getByType(SessionBottomSprite).props.endInset).toBe(uiGeometry.squareControl + uiSpace.sm);
    } finally {
      updatePreferences({ incognitoExercises: false });
      updatePreferences({ spritesEnabled: false, sessionSpriteMode: 'cards' });
      await setSpriteAnimation(EXERCISE_BLOCK_HISTORY_FIXTURE.secondaryExerciseId, null);
    }
  });

  // [[sprites.sleep]]: the overview hands the Bottom sprite its session, whose
  // clock and the Idle setting put it to sleep; the rest timer plays no part.
  it('puts the Bottom sprite to sleep the Idle setting\'s time after the session\'s last set, even with a rest running', async () => {
    const INCLINE_DEFINITION = 'seed_incline_dumbbell_press';
    __resetLastActivityForTests();
    await seed();
    // The last done set in card order is the incline press's; no log on this run, so nothing plays.
    await setSpriteAnimation(INCLINE_DEFINITION, 'squat');
    updatePreferences({ spritesEnabled: true, sessionSpriteMode: 'bottom', spritesInTimer: false, spriteIdleMin: 1 });
    const clip = () => screen.UNSAFE_queryAllByType(RoutineFrame).find(sprite => sprite.props.testID === 'session-bottom-sprite')?.props.clip;
    try {
      // Well inside the first third of a 1-minute Idle, so it still waits.
      recordActivity(SESSION, Date.now() - 5_000);
      await renderReady();
      act(() => startRestTimer(SESSION, 90));
      // The sprite stands with the exercise's lift once the catalog has loaded.
      await waitFor(() => expect(clip()).toBe('squat/waiting'));
      // A minute after the last set it is asleep, the rest still running.
      act(() => recordActivity(SESSION, Date.now() - 60_000));
      expect(clip()).toBe('asleep');
    } finally {
      dismissRestTimer(SESSION, { suppressAutoStart: false });
      __resetLastActivityForTests();
      updatePreferences({ spritesEnabled: false, sessionSpriteMode: 'cards', spritesInTimer: true, spriteIdleMin: 5 });
      await setSpriteAnimation(INCLINE_DEFINITION, null);
    }
  });

  it('draws no sprite on a finished session\'s cards, even with sprites on and the exercise assigned', async () => {
    await seed();
    localDatabase().update(sessions).set({ status: 'completed', completedAt: new Date(), durationSec: 3600 })
      .where(eq(sessions.id, SESSION)).run();
    updatePreferences({ spritesEnabled: true, sessionSpriteMode: 'platform' });
    await setSpriteAnimation(EXERCISE_BLOCK_HISTORY_FIXTURE.secondaryExerciseId, 'squat');
    try {
      await renderReady();
      expect(screen.queryByTestId('session-platform', { includeHiddenElements: true })).toBeNull();
      expect(screen.queryByTestId(`session-view-exercise-${BENCH}-sprite`, { includeHiddenElements: true })).toBeNull();
      act(() => updatePreferences({ sessionSpriteMode: 'bottom' }));
      expect(screen.queryByTestId('session-bottom-sprite-replay', { includeHiddenElements: true })).toBeNull();
    } finally {
      updatePreferences({ spritesEnabled: false, sessionSpriteMode: 'cards' });
      await setSpriteAnimation(EXERCISE_BLOCK_HISTORY_FIXTURE.secondaryExerciseId, null);
    }
  });

  it('leaves the history comparison off the view and opens it from the ⋮ sheet', async () => {
    await openSession();

    expect(screen.queryByTestId('session-insight-presentation')).toBeNull();
    fireEvent.press(screen.getByTestId('session-view-options-button'));
    fireEvent.press(screen.getByTestId('session-view-compare'));

    expect(mockPush).toHaveBeenCalledWith(`/session/${SESSION}/compare`);
  });

  it('adds a note to the whole session from the ⋮ sheet, saying where it goes', async () => {
    await openSession();

    fireEvent.press(screen.getByTestId('session-view-options-button'));
    fireEvent.press(screen.getByTestId('session-view-add-note'));

    expect(screen.queryByTestId('session-view-options-sheet')).toBeNull();
    expect(screen.getByTestId('attached-note-target')).toHaveTextContent('Attached to this session');
    fireEvent.changeText(screen.getByTestId('attached-note-body'), 'Slept badly, kept it light');
    fireEvent.press(screen.getByTestId('attached-note-save'));

    await waitForGone(() => screen.queryByTestId('attached-note-sheet'));
    expect(await listTrainingNotes()).toEqual([expect.objectContaining({
      body: 'Slept badly, kept it light', sessionId: SESSION, exerciseId: null, targetLabel: 'Workout',
    })]);
  });

  it('shows no record, and keeps the cards, when the earlier-bests read fails', async () => {
    const failedRead = jest
      .spyOn(sessionFacts, 'loadEarlierBestsByDefinition')
      .mockRejectedValueOnce(new Error('Facts read failed'));
    await seed();
    renderWithTheme(<SessionViewScreen {...ON_TAB} sessionId={SESSION} />);

    await waitFor(() => expect(failedRead).toHaveBeenCalled());
    await act(async () => {
      await failedRead.mock.results[0].value.catch(() => undefined);
    });
    expect(screen.getByLabelText('Barbell Bench Press, 3 of 5 sets done')).toBeTruthy();
    expect(screen.queryByTestId(`session-view-exercise-${BENCH}-record`)).toBeNull();
    expect(screen.queryByTestId('session-view-error')).toBeNull();
  });

  it('links each card to its exercise page', async () => {
    await openSession();

    fireEvent.press(screen.getByLabelText(FLY_LABEL));

    expect(mockPush).toHaveBeenCalledWith(`/session/${SESSION}/exercise/${FLY}`);
  });

  it('finishes through the cleanup prompts, completing the session with its done sets only', async () => {
    const titles = answerAlerts((title) =>
      title.startsWith('Remove exercises') ? 'Remove empty exercises and submit' : 'unexpected'
    );
    await openSession();
    const before = await readSession(SESSION);

    fireEvent.press(screen.getByTestId('session-view-rest-timer-button'));
    fireEvent.press(screen.getByTestId('timer-mode-selector-repeating'));
    expect(getRestTimerEntry()?.mode).toBe('repeating');

    await act(async () => {
      fireEvent.press(screen.getByTestId('session-view-finish-button'));
    });

    // The summary covers the tabs while Train returns to its disc beneath.
    await waitFor(() =>
      expect(mockPush).toHaveBeenCalledWith(`/completed-session/${SESSION}?presentation=completion`)
    );
    expect(mockOnEnded.mock.calls).toEqual([['on-return']]);
    expect(mockReplace).not.toHaveBeenCalled();
    expect(titles).toEqual(['Remove exercises with no sets and submit?']);
    const after = await readSession(SESSION);
    expect(after).toMatchObject({ status: 'completed', gymId: FIXTURE_GYM, startedAt: before!.startedAt });
    expect(after!.completedAt).toBeInstanceOf(Date);
    expect(getRestTimerEntry()).toBeNull();
    // Done sets only, planned rows and the all-planned exercise dropped.
    expect(after!.exercises.map((exercise) => exercise.name)).toEqual([
      'Barbell Bench Press',
      'Incline Dumbbell Press',
    ]);
    expect(after!.exercises[0].sets.map((row) => row.id)).toEqual([
      'maestro_session_view_bench_1',
      'maestro_session_view_bench_2',
      'maestro_session_view_bench_3',
    ]);
    expect(after!.exercises[0].sets.every((row) => row.performanceStatus === null)).toBe(true);
  });

  it('writes nothing when a finish prompt is declined', async () => {
    answerAlerts(() => 'Go back to edit session');
    await openSession();
    const before = await readSession(SESSION);

    await act(async () => {
      fireEvent.press(screen.getByTestId('session-view-finish-button'));
    });

    expect(await readSession(SESSION)).toEqual(before);
    expect(mockPush).not.toHaveBeenCalled();
    expect(mockOnEnded).not.toHaveBeenCalled();
  });

  it('abandons only after the destructive confirmation, then returns Train to its disc', async () => {
    let answer = 'Keep session';
    const titles = answerAlerts(() => answer);
    await openSession();

    fireEvent.press(screen.getByTestId('session-view-options-button'));
    await act(async () => {
      fireEvent.press(screen.getByTestId('session-view-abandon'));
    });
    expect(titles).toEqual(['Abandon session?']);
    expect(sessionRow(SESSION)?.deletedAt).toBeNull();

    answer = 'Abandon';
    fireEvent.press(screen.getByTestId('session-view-options-button'));
    await act(async () => {
      fireEvent.press(screen.getByTestId('session-view-abandon'));
    });
    expect(sessionRow(SESSION)?.deletedAt).toBeInstanceOf(Date);
    expect(await sessionDrafts.loadLatestSessionDraftSnapshot()).toBeNull();
    expect(mockOnEnded.mock.calls).toEqual([['now']]);
    expect(mockDismissTo).not.toHaveBeenCalled();
  });

  it('states a failed abandon inline as a danger line, and stays on the session (a failed write)', async () => {
    answerAlerts(() => 'Abandon');
    jest.spyOn(sessionLifecycle, 'abandonActiveSession').mockRejectedValueOnce(new Error('disk full'));
    await openSession();

    fireEvent.press(screen.getByTestId('session-view-options-button'));
    await act(async () => {
      fireEvent.press(screen.getByTestId('session-view-abandon'));
    });
    const notice = await screen.findByTestId('session-view-notice');
    expect(notice).toHaveTextContent("Couldn't abandon this session. Try again.");
    expect(StyleSheet.flatten(notice.props.style)).toMatchObject({
      fontFamily: uiFonts.body.family, fontWeight: '600', fontSize: uiTypography.size.base, color: defaultRoles.danger,
    });
    expect(mockOnEnded).not.toHaveBeenCalled();
  });

  it('draws no tab bar of its own on the Train tab: the tab layout draws it, so switching is a tab switch', async () => {
    await openSession();

    expect(screen.queryByTestId('top-level-tab-train')).toBeNull();
  });

  it('on the tab, hands a workout completed elsewhere back to Train rather than editing it there', async () => {
    await seed(async () => {
      await sessionDrafts.completeSessionDraft(SESSION, { completedAt: new Date(), now: new Date() });
    });
    renderSessionView(SESSION);

    await waitFor(() => expect(mockOnEnded.mock.calls).toEqual([['now']]));
  });

  it('as a page, finishes by replacing itself with the summary and leaves for a tab with no animation', async () => {
    answerAlerts(() => 'Remove empty exercises and submit');
    const frames: FrameRequestCallback[] = [];
    const frameSpy = jest
      .spyOn(global, 'requestAnimationFrame')
      .mockImplementation((callback) => frames.push(callback));
    await seed();
    renderSessionView(SESSION, 'page');
    await screen.findByLabelText(BENCH_LABEL);

    fireEvent.press(screen.getByTestId('top-level-tab-today'));
    expect(mockNavigation.setOptions).toHaveBeenCalledWith({ animation: 'none' });
    frames.forEach((frame) => frame(0));
    expect(mockDismissTo).toHaveBeenCalledWith('/today');

    await act(async () => {
      fireEvent.press(screen.getByTestId('session-view-finish-button'));
    });
    await waitFor(() =>
      expect(mockReplace).toHaveBeenCalledWith(`/completed-session/${SESSION}?presentation=completion`)
    );
    frameSpy.mockRestore();
  });

  it('adds an exercise from the picker with one empty set, leaving the rest as they were', async () => {
    await openSession();
    const benchBefore = await setIds(SESSION, BENCH);

    await addExerciseThroughPicker(EXERCISE_BLOCK_HISTORY_FIXTURE.noHistoryExerciseName);

    expect(await exerciseNames(SESSION)).toEqual([
      'Barbell Bench Press',
      'Incline Dumbbell Press',
      'Cable Flys',
      'Lat Pulldown',
    ]);
    const added = (await readSession(SESSION))!.exercises[3];
    expect(added.exerciseDefinitionId).toBe(EXERCISE_BLOCK_HISTORY_FIXTURE.noHistoryExerciseId);
    expect(added.sets).toHaveLength(1);
    expect(added.sets[0]).toMatchObject({ repsValue: '', weightValue: '', performanceStatus: 'unperformed' });
    expect(await setIds(SESSION, BENCH)).toEqual(benchBefore);
    expect(await screen.findByLabelText('Lat Pulldown, 0 of 1 sets done')).toBeTruthy();
  });

  it('adds a ledge after a committed picker add, with Geezer also selected', async () => {
    await openSession();
    const hidden = { includeHiddenElements: true };
    const platform = () => screen.getByTestId('session-platform', hidden);
    act(() => updatePreferences({
      spritesEnabled: true, sessionSpriteMode: 'platform', exerciseSpriteMode: 'mini',
      spriteReactions: {
        boga: { idle: 'resting', celebration: null, toughDay: null },
        'exercise-sprites': { idle: null, celebration: null, toughDay: null },
      },
    }));
    const anchor = (id: string) => screen.getByTestId(`session-platform-card-anchor-${id}`);
    fireEvent(screen.getByTestId('session-platform-gym-anchor'), 'layout', {
      nativeEvent: { layout: { width: 360, height: 64, x: 16, y: 32 } },
    });

    expect(platform()).toHaveProp('pointerEvents', 'none');
    expect(screen.queryByTestId(/^workout-mini-idle/, hidden)).toBeNull();
    expect(screen.getByTestId('session-platform-character', hidden)).toBeTruthy();
    expect(screen.getByTestId('session-view-scroll').props.stickyHeaderIndices).toBeUndefined();
    expect(anchor(BENCH)).toBeTruthy();
    expect(anchor(FLY)).toBeTruthy();
    expect(screen.getByTestId(`session-view-exercise-${BENCH}`)).toHaveStyle({ paddingBottom: 24 });
    fireEvent.press(platform());
    expect(platform()).toBeTruthy();

    await addExerciseThroughPicker(EXERCISE_BLOCK_HISTORY_FIXTURE.noHistoryExerciseName);
    await screen.findByLabelText('Lat Pulldown, 0 of 1 sets done');
    const added = (await readSession(SESSION))!.exercises.at(-1)!;
    expect(anchor(added.id)).toBeTruthy();
    expect(anchor(FLY)).toBeTruthy();

    act(() => updatePreferences({ sessionSpriteMode: 'off' }));
    expect(screen.queryByTestId('session-platform', hidden)).toBeNull();
  });

  it('keeps a private repeat through a failed save, then defaults to ordinary on the next add', async () => {
    await openSession();
    expect(screen.queryByLabelText('Add incognito exercise')).toBeNull();
    act(() => updatePreferences({ incognitoExercises: true }));
    const name = EXERCISE_BLOCK_HISTORY_FIXTURE.primaryExerciseName;
    fireEvent.press(screen.getByLabelText('Add incognito exercise'));
    expect(await screen.findByText('Add incognito exercise')).toBeTruthy();
    fireEvent.changeText(await screen.findByLabelText('Exercise filter input'), name);
    fireEvent.press(await screen.findByLabelText(`Select exercise ${name}`));
    const repeat = await screen.findByLabelText(`Repeat last workout for ${name}`);
    jest.spyOn(sessionLifecycle, 'appendPlanToSession').mockRejectedValueOnce(new Error('disk full'));
    fireEvent.press(repeat);
    expect(await screen.findByTestId('exercise-picker-notice')).toBeTruthy();
    fireEvent.press(await screen.findByLabelText(`Repeat last workout for ${name}`));
    await waitForGone(() => screen.queryByTestId('exercise-picker'));
    expect((await readSession(SESSION))!.exercises.at(-1)).toMatchObject({ excludeFromGroups: true, shareIncognitoName: true, name });
    act(() => updatePreferences({ incognitoExercises: false }));
    expect(screen.queryByLabelText('Add incognito exercise')).toBeNull();
    fireEvent.press(screen.getByTestId('session-view-add-exercise'));
    expect(mockPush).toHaveBeenLastCalledWith(`/session/${SESSION}/add-exercise`);
  });

  it('Add exercise opens the picker route; closing it adds nothing', async () => {
    await openSession();
    const before = await exerciseNames(SESSION);

    fireEvent.press(screen.getByTestId('session-view-add-exercise'));

    expect(mockPush).toHaveBeenCalledWith(`/session/${SESSION}/add-exercise`);
    fireEvent.press(await screen.findByLabelText('Close exercise picker'));
    expect(mockBack).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('exercise-picker')).toBeNull();
    expect(await exerciseNames(SESSION)).toEqual(before);
  });

  it("opens the catalogue from the picker's Manage, over the picker", async () => {
    await openSession();

    fireEvent.press(screen.getByTestId('session-view-add-exercise'));
    fireEvent.press(await screen.findByTestId('exercise-picker-manage-button'));

    expect(mockPush).toHaveBeenLastCalledWith('/exercise-catalog?source=session&intent=manage');
    // The picker stays where it was; the catalogue's back returns to it.
    expect(screen.getByTestId('exercise-picker-search')).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
  });

  it("appends an exercise's last session as planned sets through the picker route, then closes it", async () => {
    await openSession();
    const squat = EXERCISE_BLOCK_HISTORY_FIXTURE.primaryExerciseName;

    fireEvent.press(screen.getByTestId('session-view-add-exercise'));
    fireEvent.changeText(await screen.findByLabelText('Exercise filter input'), squat);
    fireEvent.press(await screen.findByLabelText(`Select exercise ${squat}`));
    await screen.findByTestId('exercise-picker-plan-source');
    await act(async () => {
      fireEvent.press(screen.getByLabelText(`Repeat last workout for ${squat}`));
    });
    await waitForGone(() => screen.queryByTestId('exercise-picker'));

    const added = (await readSession(SESSION))!.exercises.at(-1)!;
    expect(added.name).toBe(squat);
    expect(added.sets.length).toBeGreaterThan(0);
    expect(added.sets.every((row) => row.performanceStatus === 'planned')).toBe(true);
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it('writes one add at a time: a second pick while the first saves is ignored', async () => {
    await openSession();
    let finishFirst!: () => void;
    const addSpy = jest.spyOn(sessionLifecycle, 'addExerciseToSession').mockImplementationOnce(
      () => new Promise((resolve) => { finishFirst = () => resolve(undefined as never); }),
    );
    const pick = async (name: string) => {
      fireEvent.changeText(screen.getByLabelText('Exercise filter input'), name);
      fireEvent.press(await screen.findByLabelText(`Select exercise ${name}`));
      fireEvent.press(await screen.findByLabelText(`Add empty set for ${name}`));
    };

    fireEvent.press(screen.getByTestId('session-view-add-exercise'));
    await screen.findByLabelText('Exercise filter input');
    await pick(EXERCISE_BLOCK_HISTORY_FIXTURE.noHistoryExerciseName);
    await pick(EXERCISE_BLOCK_HISTORY_FIXTURE.primaryExerciseName);

    expect(addSpy).toHaveBeenCalledTimes(1);
    await act(async () => finishFirst());
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it('a failed add keeps the picker open and says nothing changed', async () => {
    await openSession();
    const before = await exerciseNames(SESSION);
    jest.spyOn(sessionLifecycle, 'addExerciseToSession').mockRejectedValueOnce(new Error('disk full'));

    fireEvent.press(screen.getByTestId('session-view-add-exercise'));
    const name = EXERCISE_BLOCK_HISTORY_FIXTURE.noHistoryExerciseName;
    fireEvent.changeText(await screen.findByLabelText('Exercise filter input'), name);
    fireEvent.press(await screen.findByLabelText(`Select exercise ${name}`));
    await act(async () => {
      fireEvent.press(await screen.findByLabelText(`Add empty set for ${name}`));
    });

    expect(await screen.findByTestId('exercise-picker-notice')).toHaveTextContent("Couldn't add that exercise. Try again.");
    expect(mockBack).not.toHaveBeenCalled();
    expect(await exerciseNames(SESSION)).toEqual(before);
  });

  it('picks the gym from the gym sheet by tapping the Gym stat', async () => {
    await openSession(() => upsertLocalGym({ id: 'gym-harbour', name: 'Harbour Barbell' }));
    const benchBefore = await setIds(SESSION, BENCH);

    await openGymSheet();
    // No gym, the seeded gyms, then the local ones; the current one marked.
    expect(screen.getByTestId('session-view-gym-option-none')).toBeTruthy();
    expect(screen.getByTestId('session-view-gym-option-downtown-iron-temple')).toBeTruthy();
    expect(screen.getByTestId(`session-view-gym-option-${FIXTURE_GYM}`)).toBeSelected();

    await act(async () => {
      fireEvent.press(screen.getByTestId('session-view-gym-option-gym-harbour'));
    });

    expect(await readSession(SESSION)).toMatchObject({ gymId: 'gym-harbour', status: 'active' });
    expect(await setIds(SESSION, BENCH)).toEqual(benchBefore);
    expect(screen.getByTestId('session-view-summary-gym-button')).toHaveProp('accessibilityLabel', 'Gym Harbour Barbell');
  });

  it('writes a seeded gym on first pick', async () => {
    await openSession();

    await openGymSheet();
    await act(async () => {
      fireEvent.press(screen.getByTestId('session-view-gym-option-westside-barbell-club'));
    });

    expect(localDatabase().select().from(gyms).where(eq(gyms.id, 'westside-barbell-club')).get()).toMatchObject({
      name: 'Westside Barbell Club',
    });
    expect(sessionRow(SESSION)?.gymId).toBe('westside-barbell-club');
  });

  it('clears the gym with No gym', async () => {
    await openSession();

    await openGymSheet();
    await act(async () => {
      fireEvent.press(screen.getByTestId('session-view-gym-option-none'));
    });

    expect(sessionRow(SESSION)?.gymId).toBeNull();
  });

  it('suggests the one nearby gym as the first row, and selects it only when tapped', async () => {
    location.getCurrentForegroundPositionLazy.mockResolvedValue(positionAt(HARBOUR));
    await openSession(() =>
      upsertLocalGym({ id: 'gym-harbour', name: 'Harbour Barbell', coordinates: located(HARBOUR) })
    );

    await openGymSheet();

    const suggestion = await screen.findByTestId('session-view-gym-suggestion');
    expect(screen.getByText('Nearby · Harbour Barbell')).toBeTruthy();
    // Suggest only: nothing is written until the lifter taps it.
    expect(sessionRow(SESSION)?.gymId).toBe(FIXTURE_GYM);
    expect(screen.getByTestId(`session-view-gym-option-${FIXTURE_GYM}`)).toBeSelected();

    await act(async () => {
      fireEvent.press(suggestion);
    });

    expect(sessionRow(SESSION)?.gymId).toBe('gym-harbour');
    expect(screen.queryByTestId('session-view-gym-sheet')).toBeNull();
  });

  it.each([
    ['permission denial', () => ({ status: 'permission_denied', canAskAgain: false })],
    ['services off', () => ({ status: 'unavailable', reason: 'services_disabled' })],
    ['a read failure', () => ({ status: 'read_failure', error: new Error('gps') })],
    ['no gym in range', () => positionAt({ latitude: 48.85, longitude: 2.35 })],
  ])('shows no suggestion row on %s', async (_case, result) => {
    location.getCurrentForegroundPositionLazy.mockResolvedValue(result());
    await openSession(() =>
      upsertLocalGym({ id: 'gym-harbour', name: 'Harbour Barbell', coordinates: located(HARBOUR) })
    );

    await openGymSheet();
    await act(async () => {});

    // No suggestion either way; the read budget itself is the acquisition's
    // own unit test (`session-position.test.ts`).
    expect(screen.getByTestId('session-view-gym-option-gym-harbour')).toBeTruthy();
    expect(screen.queryByTestId('session-view-gym-suggestion')).toBeNull();
  });

  it('suggests a gym from a coarse fix: accuracy gates nothing', async () => {
    location.getCurrentForegroundPositionLazy.mockResolvedValue(positionAt(HARBOUR, 3_000));
    await openSession(() =>
      upsertLocalGym({ id: 'gym-harbour', name: 'Harbour Barbell', coordinates: located(HARBOUR) })
    );

    await openGymSheet();

    expect(await screen.findByTestId('session-view-gym-suggestion')).toBeTruthy();
    expect(screen.getByText('Nearby · Harbour Barbell')).toBeTruthy();
  });

  it('suggests every gym within a kilometre nearest first, and none beyond', async () => {
    location.getCurrentForegroundPositionLazy.mockResolvedValue(positionAt(HARBOUR));
    // 0.001 degrees of latitude is ~111 m.
    await openSession(async () => {
      await upsertLocalGym({
        id: 'gym-far',
        name: 'Far Gym',
        coordinates: located({ latitude: HARBOUR.latitude + 0.01, longitude: HARBOUR.longitude }),
      });
      await upsertLocalGym({
        id: 'gym-800',
        name: 'Eight Hundred',
        coordinates: located({ latitude: HARBOUR.latitude + 0.0072, longitude: HARBOUR.longitude }),
      });
      await upsertLocalGym({
        id: 'gym-300',
        name: 'Three Hundred',
        coordinates: located({ latitude: HARBOUR.latitude + 0.0027, longitude: HARBOUR.longitude }),
      });
    });

    await openGymSheet();
    await act(async () => {});

    expect(screen.getByTestId('session-view-gym-suggestion')).toHaveTextContent('Nearby · Three Hundred');
    expect(screen.getByTestId('session-view-gym-suggestion-gym-800')).toHaveTextContent('Nearby · Eight Hundred');
    expect(screen.queryByTestId('session-view-gym-suggestion-gym-far')).toBeNull();
    expect(screen.queryByText('Nearby · Far Gym')).toBeNull();
  });

  it('suggests both nearby gyms when two share the location, and none when no gym has a location', async () => {
    location.getCurrentForegroundPositionLazy.mockResolvedValue(positionAt(HARBOUR));
    await openSession(async () => {
      await upsertLocalGym({ id: 'gym-harbour', name: 'Harbour Barbell', coordinates: located(HARBOUR) });
      await upsertLocalGym({
        id: 'gym-iron',
        name: 'Iron Works',
        coordinates: located({ latitude: 51.5001, longitude: -0.12 }),
      });
    });

    await openGymSheet();
    await act(async () => {});
    expect(screen.getByTestId('session-view-gym-suggestion')).toBeTruthy();
    expect(screen.getByTestId('session-view-gym-suggestion-gym-iron')).toBeTruthy();
    expect(screen.getByText('Nearby · Harbour Barbell')).toBeTruthy();
    expect(screen.getByText('Nearby · Iron Works')).toBeTruthy();
    expect(screen.getByTestId('session-view-gym-option-gym-iron')).toBeTruthy();

    fireEvent.press(screen.getByTestId('session-view-gym-sheet-backdrop', { includeHiddenElements: true }));
    await upsertLocalGym({ id: 'gym-harbour', name: 'Harbour Barbell', coordinates: null });
    await upsertLocalGym({ id: 'gym-iron', name: 'Iron Works', coordinates: null });
    await openGymSheet();
    await act(async () => {});
    expect(screen.getByTestId('session-view-gym-option-gym-harbour')).toBeTruthy();
    expect(screen.queryByTestId('session-view-gym-suggestion')).toBeNull();
  });

  it('suggests the nearest gym the moment the fix lands while the sheet is open', async () => {
    let resolveFix: (value: unknown) => void = () => undefined;
    location.getCurrentForegroundPositionLazy.mockReturnValue(
      new Promise((resolve) => {
        resolveFix = resolve;
      })
    );
    await openSession(() =>
      upsertLocalGym({ id: 'gym-harbour', name: 'Harbour Barbell', coordinates: located(HARBOUR) })
    );

    await openGymSheet();
    expect(screen.queryByTestId('session-view-gym-suggestion')).toBeNull();

    await act(async () => {
      resolveFix(positionAt(HARBOUR));
    });

    expect(await screen.findByTestId('session-view-gym-suggestion')).toBeTruthy();
    expect(screen.getByText('Nearby · Harbour Barbell')).toBeTruthy();
  });

  it('updates the suggestion as reading refines a coarse fix', async () => {
    // A coarse first fix ~1.3 km off puts the gym out of reach; the refined
    // second read, issued after the real retry wait, lands on it.
    let resolveRefined: (value: unknown) => void = () => undefined;
    const refined = new Promise((resolve) => {
      resolveRefined = resolve;
    });
    location.getCurrentForegroundPositionLazy
      .mockResolvedValueOnce(positionAt({ latitude: HARBOUR.latitude + 0.012, longitude: HARBOUR.longitude }, 1_500))
      .mockReturnValue(refined);
    await openSession(() =>
      upsertLocalGym({ id: 'gym-harbour', name: 'Harbour Barbell', coordinates: located(HARBOUR) })
    );

    await openGymSheet();
    await waitFor(() => expect(location.getCurrentForegroundPositionLazy.mock.calls.length).toBeGreaterThanOrEqual(2), {
      timeout: SESSION_POSITION_RETRY_DELAY_MS * 3,
    });
    expect(screen.queryByTestId('session-view-gym-suggestion')).toBeNull();

    await act(async () => {
      resolveRefined(positionAt(HARBOUR, 30));
    });

    expect(await screen.findByTestId('session-view-gym-suggestion')).toHaveTextContent('Nearby · Harbour Barbell');
  });

  it('does not suggest the gym the session already has', async () => {
    location.getCurrentForegroundPositionLazy.mockResolvedValue(positionAt(HARBOUR));
    await openSession(() => upsertLocalGym({ id: FIXTURE_GYM, name: SESSION_VIEW_FIXTURE.gymName, coordinates: located(HARBOUR) }));

    await openGymSheet();
    await act(async () => {});

    expect(screen.getByTestId(`session-view-gym-option-${FIXTURE_GYM}`)).toBeSelected();
    expect(screen.queryByTestId('session-view-gym-suggestion')).toBeNull();
  });

  it('leaves archived gyms out of the sheet, seeded ones included', async () => {
    location.getCurrentForegroundPositionLazy.mockResolvedValue(positionAt(HARBOUR));
    await openSession(async () => {
      await upsertLocalGym({ id: 'downtown-iron-temple', name: 'Downtown Iron Temple' });
      await setLocalGymArchived({ id: 'downtown-iron-temple', archived: true });
      await upsertLocalGym({ id: 'gym-garage', name: 'Old Garage', coordinates: located(HARBOUR) });
      await setLocalGymArchived({ id: 'gym-garage', archived: true });
    });

    await openGymSheet();
    await act(async () => {});

    expect(screen.getByTestId('session-view-gym-option-westside-barbell-club')).toBeTruthy();
    expect(screen.queryByTestId('session-view-gym-option-downtown-iron-temple')).toBeNull();
    expect(screen.queryByTestId('session-view-gym-option-gym-garage')).toBeNull();
    // An archived gym is never suggested either.
    expect(screen.queryByTestId('session-view-gym-suggestion')).toBeNull();
  });

  it('opens the Gyms screen from Manage gyms and reopens the sheet, reloaded, on return', async () => {
    await openSession();

    await openGymSheet();
    fireEvent.press(screen.getByTestId('session-view-gym-manage'));

    expect(mockPush).toHaveBeenCalledWith('/gyms');
    expect(screen.queryByTestId('session-view-gym-sheet')).toBeNull();

    // Added on the Gyms screen.
    await upsertLocalGym({ id: 'gym-canal', name: 'Canal Street Gym' });
    await replayFocus();

    expect(screen.getByTestId('session-view-gym-sheet')).toBeTruthy();
    expect(await screen.findByTestId('session-view-gym-option-gym-canal')).toBeTruthy();

    // A later return with the sheet closed leaves it closed.
    fireEvent.press(screen.getByTestId('session-view-gym-sheet-backdrop', { includeHiddenElements: true }));
    await replayFocus();
    expect(screen.queryByTestId('session-view-gym-sheet')).toBeNull();
  });

  it('says so when its session is no longer the active draft', async () => {
    await seed(() => setSessionDeletedState(SESSION, true));
    renderWithTheme(<SessionViewScreen {...ON_TAB} sessionId={SESSION} />);

    expect(await screen.findByText('This session is no longer active.')).toBeTruthy();
    fireEvent.press(screen.getByTestId('session-view-back'));
    expect(mockOnEnded.mock.calls).toEqual([['now']]);
  });

  it('shows a retryable error when the draft read fails (a failed read)', async () => {
    await seed();
    jest.spyOn(sessionDrafts, 'loadSessionSnapshotById').mockRejectedValueOnce(new Error('disk'));
    renderWithTheme(<SessionViewScreen {...ON_TAB} sessionId={SESSION} />);

    fireEvent.press(await screen.findByTestId('session-view-retry'));
    expect(await screen.findByLabelText(BENCH_LABEL)).toBeTruthy();
  });

  it.each(['rest', 'repeating'] as const)('shares the %s timer with the exercise page and clears it on Abandon', async (mode) => {
    jest.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    await openSession();
    expect(screen.queryByTestId('rest-timer-bar')).toBeNull();

    // Start manually from the session view top-bar timer button.
    fireEvent.press(screen.getByTestId('session-view-rest-timer-button'));
    expect(await screen.findByTestId('rest-timer-bar')).toBeTruthy();
    expect(screen.getByTestId('rest-timer-countdown')).toHaveTextContent('1:30');

    // Adjust +15s and -15s on the session view.
    fireEvent.press(screen.getByTestId('rest-timer-plus-15'));
    expect(screen.getByTestId('rest-timer-countdown')).toHaveTextContent('1:45');
    fireEvent.press(screen.getByTestId('rest-timer-minus-15'));
    expect(screen.getByTestId('rest-timer-countdown')).toHaveTextContent('1:30');

    if (mode === 'rest') {
      fireEvent.press(screen.getByLabelText('Expand rest timer'));
      expect(screen.getByTestId('rest-timer-focus-countdown')).toHaveTextContent('1:30');
      fireEvent.press(screen.getByTestId('rest-timer-focus-close'));
    }
    if (mode === 'repeating') {
      fireEvent.press(screen.getByTestId('timer-mode-selector-repeating'));
      expect(screen.getByTestId('repeating-timer-round')).toHaveTextContent('Get ready');
      fireEvent.press(screen.getByTestId('repeating-timer-expand'));
      expect(screen.getByTestId('repeating-timer-focus-countdown')).toHaveTextContent('0:15');
      fireEvent.press(screen.getByTestId('repeating-timer-focus-toggle'));
      const paused = getRestTimerEntry();
      fireEvent.press(screen.getByTestId('repeating-timer-focus-close'));
      expect(screen.queryByTestId('repeating-timer-focus')).toBeNull();
      expect(getRestTimerEntry()).toBe(paused);
    }
    const countdownId = mode === 'repeating' ? 'repeating-timer-countdown' : 'rest-timer-countdown';
    const countdown = mode === 'repeating' ? '0:15' : '1:30';

    // Navigating to the exercise page sees the same active rest timer.
    screen.unmount();
    renderWithTheme(<ExercisePageScreen sessionExerciseId={BENCH} sessionId={SESSION} />);
    expect(await screen.findByTestId('rest-timer-bar')).toBeTruthy();
    expect(screen.getByTestId(countdownId)).toHaveTextContent(countdown);
    if (mode === 'rest') {
      fireEvent.press(screen.getByLabelText('Expand rest timer'));
      fireEvent.press(screen.getByTestId('rest-timer-focus-minus'));
      expect(screen.getByTestId('rest-timer-focus-countdown')).toHaveTextContent('1:15');
      fireEvent.press(screen.getByTestId('rest-timer-focus-close'));
      expect(screen.getByTestId(countdownId)).toHaveTextContent('1:15');
    }
    if (mode === 'repeating') {
      fireEvent.press(screen.getByTestId('repeating-timer-expand'));
      expect(screen.getByTestId('repeating-timer-focus-toggle')).toHaveTextContent('Resume');
      fireEvent.press(screen.getByTestId('repeating-timer-focus-toggle'));
      fireEvent.press(screen.getByTestId('repeating-timer-focus-plus'));
      expect(screen.getByTestId('repeating-timer-focus-interval')).toHaveTextContent('1:15');
      expect(screen.getByTestId('repeating-timer-focus-countdown')).toHaveTextContent('0:15');
      fireEvent.press(screen.getByTestId('repeating-timer-focus-close'));
      expect(getRestTimerEntry()).toMatchObject({ intervalSec: 75, pausedAtMs: null });
    }

    // Returning to the session view and abandoning the session clears the timer.
    screen.unmount();
    renderWithTheme(<SessionViewScreen {...ON_TAB} sessionId={SESSION} />);
    expect(await screen.findByTestId('rest-timer-bar')).toBeTruthy();

    answerAlerts(() => 'Abandon');
    fireEvent.press(screen.getByTestId('session-view-options-button'));
    await act(async () => {
      fireEvent.press(await screen.findByTestId('session-view-abandon'));
    });
    expect(getRestTimerEntry()).toBeNull();
  });
});

// A completed session opened to edit it (History, completed-session `Edit`).
describe('Session view: editing a completed session', () => {
  const DONE = 'completed_edit_session';
  // Stored to the second, so Done can prove it keeps untouched instants.
  const STARTED_AT = new Date(2026, 1, 25, 10, 0, 30);
  const COMPLETED_AT = new Date(2026, 1, 25, 10, 45, 10);
  const BENCH_DEF = EXERCISE_BLOCK_HISTORY_FIXTURE.secondaryExerciseId;

  type StoredSet = {
    id: string;
    weightValue: string;
    repsValue: string;
    setType: string | null;
    performanceStatus?: 'planned' | 'unperformed' | 'skipped' | null;
    plannedWeightValue?: string | null;
    plannedRepsValue?: string | null;
    plannedSetType?: string | null;
  };
  type StoredExercise = { id: string; exerciseDefinitionId: string; name: string; sets: StoredSet[] };

  const performed = (id: string, weightValue: string, repsValue: string, setType: string | null): StoredSet => ({
    id,
    weightValue,
    repsValue,
    setType,
    performanceStatus: null,
  });

  const benchWith = (sets: StoredSet[]): StoredExercise => ({
    id: 'done_bench',
    exerciseDefinitionId: BENCH_DEF,
    name: 'Barbell Bench Press',
    sets,
  });

  const DEFAULT_EXERCISES = [
    benchWith([
      performed('c1', '160', '8', 'rir_1'),
      { ...performed('c2', '150', '8', 'rir_2'), performanceStatus: 'unperformed' },
    ]),
  ];

  // Written through the app's draft → complete path, on top of the
  // session-view fixture (its active session is another session; its history
  // is the rest).
  const openCompleted = async (
    exercises: StoredExercise[] = DEFAULT_EXERCISES,
    afterSeed?: () => Promise<unknown> | void
  ) => {
    await seed(async () => {
      await upsertLocalGym({ id: 'gym-iron', name: 'Iron Works' });
      await upsertLocalGym({ id: 'gym-harbour', name: 'Harbour Barbell' });
      await sessionDrafts.persistSessionDraftSnapshot(
        { sessionId: DONE, gymId: 'gym-iron', startedAt: STARTED_AT, exercises: exercises as never },
        { now: COMPLETED_AT }
      );
      await sessionDrafts.completeSessionDraft(DONE, { completedAt: COMPLETED_AT, now: COMPLETED_AT });
      await afterSeed?.();
    });
    renderSessionView(DONE, 'page');
  };

  const renderCompleted = async (exercises?: StoredExercise[]) => {
    await openCompleted(exercises);
    await screen.findByTestId('session-view-done-button');
  };

  const pressDone = async () => {
    await act(async () => {
      fireEvent.press(screen.getByTestId('session-view-done-button'));
    });
  };

  const expectActiveFixtureUntouched = async () => {
    expect(await sessionDrafts.loadLatestSessionDraftSnapshot()).toMatchObject({ sessionId: SESSION });
    expect(sessionRow(SESSION)?.status).toBe('active');
  };

  it('opens with Start/End in place of Time, Done in place of Finish and Abandon, and no comparisons', async () => {
    await renderCompleted();

    expect(screen.getByText('Edit session')).toBeTruthy();
    expect(screen.queryByTestId('session-view-finish-button')).toBeNull();
    expect(screen.queryByTestId('session-view-options-button')).toBeNull();
    expect(screen.queryByTestId('session-view-summary-time')).toBeNull();
    expect(screen.getByTestId('session-view-start-time')).toHaveProp('value', '25-02-2026 10:00');
    expect(screen.getByTestId('session-view-end-time')).toHaveProp('value', '25-02-2026 10:45');
    expect(screen.getByTestId('session-view-summary-gym-button')).toHaveProp('accessibilityLabel', 'Gym Iron Works');
    expect(screen.getByLabelText(/^Barbell Bench Press, 1 of 2 sets done/)).toBeTruthy();
    expect(screen.queryByTestId('session-view-times-notice')).toBeNull();
    // Editing history: no live comparisons, editing still available.
    expect(screen.queryByTestId('session-insight-presentation')).toBeNull();
    expect(screen.getByTestId('session-view-add-exercise')).toBeTruthy();
  });

  it('reformats mounted Start/End fields without writing or rounding their stored instants', async () => {
    await renderCompleted();
    const before = sessionRow(DONE);
    for (const [dateFormat, expected] of [['MM-DD-YYYY', '02-25-2026 10:00'], ['YYYY-MM-DD', '2026-02-25 10:00'], ['DD-MM-YYYY', '25-02-2026 10:00']] as const) {
      await act(async () => setExerciseListPreferences({ dateFormat }));
      await waitFor(() => expect(screen.getByTestId('session-view-start-time')).toHaveProp('value', expected));
      expect(screen.getByTestId('session-view-start-time')).toHaveProp('placeholder', `${dateFormat} HH:mm`);
      expect(sessionRow(DONE)?.startedAt).toEqual(before?.startedAt);
      expect(sessionRow(DONE)?.completedAt).toEqual(before?.completedAt);
    }
    await pressDone();
    expect(sessionRow(DONE)?.startedAt).toEqual(STARTED_AT);
    expect(sessionRow(DONE)?.completedAt).toEqual(COMPLETED_AT);
  });

  it('validates Start/End, and Done writes nothing until they are valid', async () => {
    await renderCompleted();
    const start = screen.getByTestId('session-view-start-time');
    const end = screen.getByTestId('session-view-end-time');

    fireEvent.changeText(start, '30-02-2026 10:00');
    fireEvent.changeText(end, '30-02-2026 10:50');
    await act(async () => {
      fireEvent(start, 'blur');
      fireEvent(end, 'blur');
    });
    expect(screen.getByTestId('session-view-start-time-error')).toHaveTextContent(
      'Enter a valid Start time.'
    );
    expect(screen.getByTestId('session-view-end-time-error')).toHaveTextContent(
      'Enter a valid End time.'
    );
    expect(screen.getByTestId('session-view-times-notice')).toHaveTextContent(
      'Autosave paused until Start/End times are valid.'
    );
    await pressDone();
    expect(sessionRow(DONE)?.completedAt).toEqual(COMPLETED_AT);

    fireEvent.changeText(start, '25-02-2026 10:00');
    fireEvent.changeText(end, '25-02-2026 09:55');
    expect(screen.queryByTestId('session-view-start-time-error')).toBeNull();
    expect(screen.getByTestId('session-view-end-time-error')).toHaveTextContent(
      'End time must be later than or equal to Start time.'
    );
    await pressDone();
    expect(sessionRow(DONE)?.completedAt).toEqual(COMPLETED_AT);

    fireEvent.changeText(end, '25-02-2026 10:50');
    expect(screen.queryByTestId('session-view-times-notice')).toBeNull();
    answerAlerts((title) => (title.startsWith('Discard unconfirmed') ? 'Discard unconfirmed sets and save changes' : 'x'));
    await pressDone();

    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    // Start still shows its stored minute, so it keeps the stored instant.
    expect(await readSession(DONE)).toMatchObject({
      status: 'completed',
      gymId: 'gym-iron',
      startedAt: STARTED_AT,
      completedAt: new Date(2026, 1, 25, 10, 50, 0, 0),
    });
    await expectActiveFixtureUntouched();
  });

  it('pauses autosave while the times are invalid and resumes, keeping every row, when they are valid', async () => {
    await renderCompleted();
    jest.useFakeTimers();

    fireEvent.changeText(screen.getByTestId('session-view-end-time'), '25-02-2026 09:50');
    await act(async () => {
      jest.advanceTimersByTime(3_000);
    });
    expect(sessionRow(DONE)?.completedAt).toEqual(COMPLETED_AT);
    expect(screen.getByTestId('session-view-times-notice')).toBeTruthy();

    fireEvent.changeText(screen.getByTestId('session-view-end-time'), '25-02-2026 10:50');
    await act(async () => {
      jest.advanceTimersByTime(3_000);
    });

    const written = await readSession(DONE);
    expect(written).toMatchObject({ startedAt: STARTED_AT, completedAt: new Date(2026, 1, 25, 10, 50) });
    // Autosave is lossless: the unconfirmed row stays until Done.
    expect(written!.exercises[0].sets.map((row) => [row.id, row.performanceStatus])).toEqual([
      ['c1', null],
      ['c2', 'unperformed'],
    ]);
    expect(screen.queryByTestId('session-view-times-notice')).toBeNull();
  });

  it('saves confirmed rows only on Done: planned and skipped rows drop out, zero-weight sets stay', async () => {
    const titles = answerAlerts(() => 'unexpected');
    await renderCompleted([
      benchWith([
        {
          ...performed('s-skipped', '', '', null),
          plannedWeightValue: '225',
          plannedRepsValue: '5',
          plannedSetType: 'rir_2',
          performanceStatus: 'skipped',
        },
        {
          ...performed('s-planned', '', '', null),
          plannedWeightValue: '245',
          plannedRepsValue: '3',
          plannedSetType: 'rir_1',
          performanceStatus: 'planned',
        },
        {
          ...performed('s-performed', '185', '8', 'rir_1'),
          plannedWeightValue: '185',
          plannedRepsValue: '8',
          plannedSetType: 'rir_2',
        },
        performed('s-zero', '0', '5', null),
      ]),
    ]);

    await pressDone();

    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(titles).toEqual([]);
    const written = await readSession(DONE);
    expect(written!.exercises).toHaveLength(1);
    expect(written!.exercises[0].sets).toEqual([
      expect.objectContaining({
        id: 's-performed',
        weightValue: '185',
        repsValue: '8',
        setType: 'rir_1',
        plannedWeightValue: null,
        plannedRepsValue: null,
        plannedSetType: null,
        performanceStatus: null,
      }),
      expect.objectContaining({ id: 's-zero', weightValue: '0', repsValue: '5' }),
    ]);
    await expectActiveFixtureUntouched();
  });

  it('asks before discarding with the completed-edit copy, and writes nothing when declined', async () => {
    let answer = 'Go back to edit session';
    const titles = answerAlerts(() => answer);
    await renderCompleted([
      benchWith([
        performed('c1', '225', '5', null),
        { ...performed('c2', '205', '', null), performanceStatus: 'unperformed' },
      ]),
      { id: 'done_fly', exerciseDefinitionId: 'seed_cable_flys', name: 'Cable Flys', sets: [] },
    ]);
    const before = await readSession(DONE);

    await pressDone();
    expect(titles).toEqual(['Remove incomplete sets and empty exercises?']);
    expect(await readSession(DONE)).toEqual(before);
    expect(mockBack).not.toHaveBeenCalled();

    answer = 'Remove and save changes';
    await pressDone();
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    const written = await readSession(DONE);
    expect(written!.exercises.map((exercise) => exercise.id)).toEqual(['done_bench']);
    expect(written!.exercises[0].sets.map((row) => row.id)).toEqual(['c1']);
  });

  it('labels each cleanup prompt for saving changes', async () => {
    const buttons: string[] = [];
    jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, alertButtons) => {
      const confirm = alertButtons?.find((button) => button.style !== 'cancel');
      buttons.push(confirm?.text ?? '');
      confirm?.onPress?.();
    });
    await renderCompleted();

    await pressDone();
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(buttons).toEqual(['Discard unconfirmed sets and save changes']);
  });

  // The stack keeps the session view mounted under the exercise page, so both
  // screens are rendered side by side: the page's logger edits a set after the
  // view has loaded the session, and Done must save that edit, not its own copy.
  it('saves on Done a set changed on the exercise page after the view opened, keeping the session completed', async () => {
    const titles = answerAlerts(() => 'unexpected');
    await seed(async () => {
      await sessionDrafts.persistSessionDraftSnapshot(
        {
          sessionId: DONE,
          gymId: null,
          startedAt: STARTED_AT,
          exercises: [benchWith([performed('c1', '160', '8', 'rir_1')])] as never,
        },
        { now: COMPLETED_AT }
      );
      await sessionDrafts.completeSessionDraft(DONE, { completedAt: COMPLETED_AT, now: COMPLETED_AT });
    });
    renderWithTheme(
      <>
        <SessionViewScreen placement="page" sessionId={DONE} />
        <ExercisePageScreen sessionExerciseId="done_bench" sessionId={DONE} />
      </>
    );
    await screen.findByTestId('session-view-done-button');
    await screen.findByTestId('exercise-page');

    fireEvent.press(screen.getByTestId('exercise-set-1-open'));
    fireEvent.changeText(await screen.findByTestId('exercise-set-logger-reps'), '9');
    await act(async () => {
      fireEvent.press(screen.getByTestId('exercise-set-logger-commit'));
    });
    await waitFor(async () =>
      expect((await readSession(DONE))!.exercises[0].sets[0]).toMatchObject({ id: 'c1', repsValue: '9' })
    );
    // The logger writes the completed session in place.
    expect(sessionRow(DONE)).toMatchObject({ status: 'completed', completedAt: COMPLETED_AT });

    await pressDone();

    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(titles).toEqual([]);
    expect(await readSession(DONE)).toMatchObject({
      status: 'completed',
      startedAt: STARTED_AT,
      completedAt: COMPLETED_AT,
      exercises: [
        expect.objectContaining({
          id: 'done_bench',
          sets: [expect.objectContaining({ id: 'c1', weightValue: '160', repsValue: '9', setType: 'rir_1' })],
        }),
      ],
    });
    await expectActiveFixtureUntouched();
  });

  it('goes to the completed session when there is nothing to go back to', async () => {
    mockCanGoBack.mockReturnValue(false);
    answerAlerts(() => 'Discard unconfirmed sets and save changes');
    await renderCompleted();

    await pressDone();
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(`/completed-session/${DONE}`));
  });

  it('writes pending valid times before the screen is removed', async () => {
    await renderCompleted();
    const listener = mockNavigation.addListener.mock.calls.find(([event]) => event === 'beforeRemove')?.[1];
    expect(listener).toBeTruthy();

    fireEvent.changeText(screen.getByTestId('session-view-end-time'), '25-02-2026 10:50');
    const preventDefault = jest.fn();
    const action = { type: 'GO_BACK' };
    await act(async () => {
      listener?.({ preventDefault, data: { action } });
    });

    expect(preventDefault).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(mockNavigation.dispatch).toHaveBeenCalledWith(action));
    expect(sessionRow(DONE)?.completedAt).toEqual(new Date(2026, 1, 25, 10, 50));
  });

  it('changes the gym in place, keeping the session completed and its times', async () => {
    await renderCompleted();

    await openGymSheet();
    await act(async () => {
      fireEvent.press(screen.getByTestId('session-view-gym-option-gym-harbour'));
    });

    const written = await readSession(DONE);
    expect(written).toMatchObject({
      status: 'completed',
      gymId: 'gym-harbour',
      startedAt: STARTED_AT,
      completedAt: COMPLETED_AT,
    });
    expect(written!.exercises[0].sets.map((row) => row.id)).toEqual(['c1', 'c2']);
    await expectActiveFixtureUntouched();
  });

  it('adds an exercise to the completed session, keeping it completed', async () => {
    await renderCompleted();

    await addExerciseThroughPicker(EXERCISE_BLOCK_HISTORY_FIXTURE.noHistoryExerciseName);

    const written = await readSession(DONE);
    expect(written!.exercises.map((exercise) => exercise.name)).toEqual(['Barbell Bench Press', 'Lat Pulldown']);
    expect(written).toMatchObject({ status: 'completed', completedAt: COMPLETED_AT });
    await expectActiveFixtureUntouched();
  });

  // Another completed session with one Bench set, written through the same path.
  const completeBenchSession = async (id: string, completedAt: Date, weightValue: string, repsValue = '8') => {
    await sessionDrafts.persistSessionDraftSnapshot(
      {
        sessionId: id,
        gymId: 'gym-iron',
        startedAt: new Date(completedAt.getTime() - 30 * 60_000),
        exercises: [{ ...benchWith([performed(`${id}-set`, weightValue, repsValue, 'rir_1')]), id: `${id}-bench` }] as never,
      },
      { now: completedAt }
    );
    await sessionDrafts.completeSessionDraft(id, { completedAt, now: completedAt });
  };

  it('measures its records against the sessions before it, not itself or later ones', async () => {
    await openCompleted(undefined, async () => {
      // 150 × 8 (1RM 190) the week before; 170 × 8 (1RM 215.3) the week after.
      await completeBenchSession('bench_before', new Date(2026, 1, 18, 10, 0), '150');
      await completeBenchSession('bench_after', new Date(2026, 2, 4, 10, 0), '170');
    });

    // Its 160 × 8 (1RM 204.3, Volume 1280) beats the earlier 150 × 8 on every
    // record; counted against itself it would only tie.
    expect(await screen.findByLabelText(
      'Barbell Bench Press, 1 of 2 sets done, new 1RM 204.3 and top weight 160.0 × 8, new volume record 1280'
    )).toBeTruthy();
  });

  it('bands a Weight record when the set is heavier than every earlier one but no 1RM beats the record', async () => {
    await openCompleted(undefined, async () => {
      // 155 × 12 (1RM 219.3) the week before: a higher 1RM, a lighter Weight.
      await completeBenchSession('bench_before', new Date(2026, 1, 18, 10, 0), '155', '12');
    });

    expect(await screen.findByLabelText('Barbell Bench Press, 1 of 2 sets done, new top weight 160.0 × 8')).toBeTruthy();
    expect(screen.getByTestId('session-view-exercise-done_bench-record')).toHaveTextContent('New top weight160.0 × 8');
    expect(screen.getByTestId('session-view-exercise-done_bench-set-1-values')).toHaveStyle({ color: defaultRoles.record });
    expect(screen.getByLabelText('1RM 204.3')).toBeTruthy();
  });

  it('re-reads its records when a saved End moves it past a heavier session', async () => {
    await openCompleted(undefined, async () => {
      await completeBenchSession('bench_before', new Date(2026, 1, 18, 10, 0), '150');
      await completeBenchSession('bench_after', new Date(2026, 2, 4, 10, 0), '170');
    });
    expect(await screen.findByTestId('session-view-exercise-done_bench-record')).toBeTruthy();

    // Now after the 170 × 8 (1RM 215.3) session, its 204.3 is no longer a record.
    const end = screen.getByTestId('session-view-end-time');
    fireEvent.changeText(end, '10-03-2026 10:45');
    await act(async () => {
      fireEvent(end, 'blur');
    });

    await waitForGone(() => screen.queryByTestId('session-view-exercise-done_bench-record'));
    expect(sessionRow(DONE)?.completedAt).toEqual(new Date(2026, 2, 10, 10, 45, 0, 0));
    expect(screen.getByLabelText('Barbell Bench Press, 1 of 2 sets done')).toBeTruthy();
  });

  it('shows no record when no session before it has the exercise', async () => {
    const earlierBests = jest.spyOn(sessionFacts, 'loadEarlierBestsByDefinition');
    // The fixture's Bench history is all later than this session.
    await renderCompleted();

    await waitFor(() => expect(earlierBests).toHaveBeenCalled());
    await act(async () => {
      expect(await earlierBests.mock.results[0].value).toEqual(new Map());
    });
    expect(screen.getByLabelText('Barbell Bench Press, 1 of 2 sets done')).toBeTruthy();
    expect(screen.queryByTestId('session-view-exercise-done_bench-record')).toBeNull();
  });

  it('says so when the completed session was deleted', async () => {
    await openCompleted(undefined, () => setSessionDeletedState(DONE, true));

    expect(await screen.findByTestId('session-view-missing')).toBeTruthy();
  });
});

describe('Session vs history', () => {
  it('rejects a delayed comparison when the saved look-back changes on the mounted session', async () => {
    await seed();
    let resolveOld!: (history: Awaited<ReturnType<typeof insightsRepository.loadSessionInsightHistory>>) => void;
    const read = jest.spyOn(insightsRepository, 'loadSessionInsightHistory')
      .mockReturnValueOnce(new Promise(resolve => { resolveOld = resolve; }))
      .mockRejectedValueOnce(new Error('new window failed'));
    renderWithTheme(<SessionCompareScreen sessionId={SESSION} />);
    await screen.findByText('Loading comparisons…');
    act(() => setAccountLocalPreferences({ historyLookbackWeeks: 1 }));
    await screen.findByText('Comparisons unavailable. Return to this session to retry.');
    expect(read).toHaveBeenLastCalledWith(expect.objectContaining({ historyLookbackWeeks: 1 }));
    await act(async () => resolveOld([]));
    expect(screen.getByText('Comparisons unavailable. Return to this session to retry.')).toBeTruthy();
  });

  it('pools the open session by name, in both groupings, while its history builds', async () => {
    await seed();
    renderWithTheme(<SessionCompareScreen sessionId={SESSION} />);

    expect(await screen.findByTestId('session-insight-comparison-unavailable-exercise')).toHaveTextContent(
      /Barbell Bench Press/
    );
    expect(screen.queryByTestId(`session-insight-exercise-${BENCH}`)).toBeNull();
    fireEvent.press(screen.getByTestId('session-insight-mode-muscle'));
    expect(await screen.findByTestId('session-insight-comparison-unavailable-muscle')).toHaveTextContent(/Pectoralis/);
  });

  it('groups the open session by the user\'s muscles under Broad', async () => {
    await seed();
    for (const muscle of BROAD_MUSCLE_PRESET.muscles) {
      localDatabase().update(muscleGroups).set({ reportGroup: muscle.key }).where(inArray(muscleGroups.id, [...muscle.entries])).run();
    }
    invalidateExerciseCatalogCache();
    renderWithTheme(<SessionCompareScreen sessionId={SESSION} />);

    await screen.findByTestId('session-insight-comparison-unavailable-exercise');
    fireEvent.press(screen.getByTestId('session-insight-mode-muscle'));
    const pooled = await screen.findByTestId('session-insight-comparison-unavailable-muscle');
    expect(pooled).toHaveTextContent(/Chest/);
    expect(pooled).not.toHaveTextContent(/Pectoralis/);
  });

  it('shows quartiles in both groupings when the viewed session has six prior observations', async () => {
    await seed();
    renderWithTheme(<SessionCompareScreen sessionId={EXERCISE_BLOCK_HISTORY_FIXTURE.onePrCompletionSessionId} />);

    expect(await screen.findByLabelText(/Barbell Back Squat, 1 set\. .*twenty-fifth to seventy-fifth percentile/)).toBeTruthy();
    fireEvent.press(screen.getByTestId('session-insight-mode-muscle'));
    expect(await screen.findByLabelText(/Quads, 1 set\. .*twenty-fifth to seventy-fifth percentile/)).toBeTruthy();
    act(() => setAccountLocalPreferences({ historyLookbackWeeks: 1 }));
    expect(await screen.findByTestId('session-insight-comparison-unavailable-muscle')).toHaveTextContent(/Quads/);
    fireEvent.press(screen.getByTestId('session-insight-mode-exercise'));
    expect(await screen.findByTestId('session-insight-comparison-unavailable-exercise')).toHaveTextContent(
      /Barbell Back Squat/
    );
  });

  it('says the comparisons are unavailable when the history read fails', async () => {
    jest
      .spyOn(insightsRepository, 'loadSessionInsightHistory')
      .mockRejectedValueOnce(new Error('History read failed'));
    await seed();
    renderWithTheme(<SessionCompareScreen sessionId={SESSION} />);

    await screen.findByText('Comparisons unavailable. Return to this session to retry.');
    expect(screen.queryByText('No comparison history yet')).toBeNull();
  });

  it('says the session is gone when it no longer exists', async () => {
    renderWithTheme(<SessionCompareScreen sessionId="missing-session" />);

    expect(await screen.findByText('This session is no longer active.')).toBeTruthy();
  });
});
