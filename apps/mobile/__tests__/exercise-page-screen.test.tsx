/* eslint-disable import/first */

/**
 * The exercise page over real data: the production screen, draft repository,
 * exercise history and catalog caches over the migrated in-memory SQLite
 * database, seeded through the Maestro harness with the `exercise-page`
 * fixture (helpers/local-data.ts). An active session whose Barbell Bench Press
 * has two performed sets and three planned ones, plus two completed bench
 * sessions 12 and 42 days ago for the records panel. Persistence is asserted
 * by reading the session back from the database.
 */

import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { eq } from 'drizzle-orm';
import { Alert, AppState, DeviceEventEmitter, Keyboard, Platform, StyleSheet, type AlertButton } from 'react-native';
import * as Reanimated from 'react-native-reanimated';

jest.mock('@/src/data/bootstrap', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- hoisted mock factory.
  require('./helpers/local-data').localDataBootstrapModule()
);

const mockRouter = {
  back: jest.fn(),
  canGoBack: jest.fn(() => true),
  push: jest.fn(),
  replace: jest.fn(),
};
// The switcher swaps this route's params through the screen's own navigation.
const mockSetParams = jest.fn();
let mockRouteParams: Record<string, string> = {};
let mockPathname = '/train';
let mockRootAccess = 'app';

jest.mock('@/src/navigation/root-route-access', () => ({
  useRootRouteAccess: () => mockRootAccess,
}));

jest.mock('expo-router', () => {
  const mockReact = jest.requireActual('react');
  return {
    useRouter: () => mockRouter,
    // No beforeRemove listener; `getState` for the exercise editor page's stack read.
    useNavigation: () => ({ getState: () => ({ routes: [] }), isFocused: () => true, setParams: mockSetParams }),
    useLocalSearchParams: () => mockRouteParams,
    usePathname: () => mockPathname,
    // The exercise editor page's title (helpers/exercise-editor-page.tsx).
    Stack: { Screen: () => null },
    useFocusEffect: (callback: () => void | (() => void)) => {
      mockReact.useEffect(() => callback(), [callback]);
    },
  };
});

// Signed out unless a test signs in: the ⋮ Link item is signed-in only.
let mockLinkingUserId: string | null = null;
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true, default: { addEventListener: () => () => undefined },
}));

jest.mock('@/src/groups/use-group-exercise-linking', () => ({
  ...jest.requireActual('@/src/groups/use-group-exercise-linking'),
  useGroupLinkingUserId: () => mockLinkingUserId,
}));

import ExercisePageRoute from '@/app/session/[sessionId]/exercise/[sessionExerciseId]';
import { ExercisePageScreen, MINI_COMPLETION_TIMEOUT_MS } from '@/components/exercise-page/exercise-page-screen';
import { ExerciseRepSprite, ImportedSpriteArtwork } from '@/components/sprites/exercise-rep-sprite';
import { KettlebellSwingSprite } from '@/components/sprites/kettlebell-swing-sprite';
import { ReactionSprite } from '@/components/sprites/reaction-sprite';
import { RoutineFrame } from '@/components/sprites/boga-routine-player';
import { SpriteView } from '@/components/sprites/sprite-view';
import { UmarellSprite } from '@/components/sprites/umarell-sprite';
import { WorkoutMiniHost } from '@/components/sprites/workout-mini-host';
import { TechniqueVideoContext } from '@/components/technique-video/playback-context';
import { Icon } from '@/components/ui/icon';
import { uiIconSize } from '@/components/ui/tokens';
import { defaultSessionExerciseDraftClient, type SessionExerciseDraftClient } from '@/src/session-recorder/session-exercise-draft';
import { upsertLocalGym } from '@/src/data/local-gyms';
import { exerciseDefinitions, exerciseSets, sessionExercises, sessions, syncRuntimeState } from '@/src/data/schema';
import { listMergeLocal } from '@/src/data/exercise-merge-store';
import { saveExerciseCatalogExercise } from '@/src/data/exercise-catalog';
import * as sessionFacts from '@/src/data/exercise-session-facts';
import { loadSessionSnapshotById } from '@/src/data/session-drafts';
import { WorkoutChangesSavedForReview } from '@/src/data/session-edit-baseline';
import { setSessionDeletedState } from '@/src/data/session-list';
import { invalidateExerciseCatalogCache } from '@/src/exercise-catalog/invalidation';
import {
  __resetExerciseListPreferencesForTests,
  setExerciseListPreferences,
} from '@/src/exercise-catalog/list-preferences';
import { EXERCISE_PAGE_FIXTURE } from '@/src/maestro/exercise-page-fixture';
import { updatePreferences } from '@/src/preferences/hooks';
import { setAccountLocalPreferenceAccount, ensureAccountLocalPreferencesLoaded } from '@/src/preferences/account-local';
import { __resetRestTimerForTests, startRestTimer } from '@/src/session-recorder/rest-timer';
import { idleRotation, nextIdleClip } from '@/src/sprites/idle-clips';
import { __resetLastActivityForTests, lastLoggedSet, recordActivity } from '@/src/sprites/last-activity';
import type { SpriteAnimation } from '@/src/sprites/animations';
import { clipById, SPRITE_FPS } from '@/src/sprites/clips';
import { bridge } from '@/src/sprites/routine';
import rack from '@/src/sprites/back-squat-rack.reaction.json';
import backSquat from '@/src/sprites/barbell-back-squat.preview.json';
import bicepsCurl from '@/src/sprites/dumbbell-biceps-curl.preview.json';
import inclineBench from '@/src/sprites/incline-dumbbell-bench-press.preview.json';
import facePull from '@/src/sprites/lying-face-pull.preview.json';
import arnoldPress from '@/src/sprites/dumbbell-arnold-press-exercise-sprites.preview.json';
import landmine from '@/src/sprites/landmine-press.preview.json';
import luRaise from '@/src/sprites/lu-raise.preview.json';
import plank from '@/src/sprites/plank.preview.json';
import sidePlank from '@/src/sprites/side-plank.preview.json';
import { DEFAULT_SPRITE_REACTIONS } from '@/src/sprites/reactions';
import { REACTION_ARTWORK } from '@/src/sprites/reaction-artwork';
import {
  bootLocalApp,
  closeLocalData,
  loadMaestroFixture,
  localDatabase,
  resetLocalData,
} from './helpers/local-data';
import { waitForGone } from './helpers/wait-for-gone';
import * as trainingNotesData from '@/src/data/training-notes';
import { exerciseEditorPage, WithExerciseEditorPage } from './helpers/exercise-editor-page';
import { DEFAULT_APPEARANCE } from '@/components/ui/theme-presets';
import { renderWithTheme, rolesFor } from './helpers/theme';

const themeRoles = rolesFor(DEFAULT_APPEARANCE);

const SESSION = EXERCISE_PAGE_FIXTURE.activeSessionId;
const BENCH = EXERCISE_PAGE_FIXTURE.benchSessionExerciseId;
const SQUAT = EXERCISE_PAGE_FIXTURE.squatSessionExerciseId;
const BENCH_DEF = EXERCISE_PAGE_FIXTURE.benchExerciseId;
const loggerPath = (exerciseId: string = BENCH) => `/session/${SESSION}/exercise/${exerciseId}`;
const miniIdle = () => screen.queryByTestId('workout-mini-idle', { includeHiddenElements: true });
// A BoGa Geezer's routine player: the frame on screen, and what plays as runs of
// [clip, exit | entry | own frames] (bridges left out) until `done` holds.
const geezerFrame = () => within(screen.getByTestId('workout-mini')).UNSAFE_getByType(RoutineFrame).props;
const geezerTick = () => act(() => { jest.advanceTimersByTime(1000 / SPRITE_FPS); });
const geezerRuns = (done: (frame: ReturnType<typeof geezerFrame>) => boolean, limit = 400) => {
  const runs: [string, string, number][] = [];
  for (let frame = 0; frame < limit; frame += 1) {
    const shown = geezerFrame();
    const part: string = shown.transit ?? (shown.bridge ? 'bridge' : 'own');
    const previous = runs.at(-1);
    if (previous && previous[0] === shown.clip && previous[1] === part) previous[2] += 1;
    else runs.push([shown.clip, part, 1]);
    if (done(shown)) return runs.filter(([, kind]) => kind !== 'bridge');
    geezerTick();
  }
  throw new Error(`Geezer still plays ${geezerFrame().clip} after ${limit} frames`);
};
const miniKeyboard = (shown: boolean) => act(() => {
  DeviceEventEmitter.emit(shown ? 'keyboardWillShow' : 'keyboardDidHide');
});
const NEWER_HISTORY = 'maestro_exercise_page_history_2';
const OLDER_HISTORY = 'maestro_exercise_page_history_1';
const DATE = String.raw`\d{2}-\d{2}-\d{4}`;

const readSession = (sessionId: string = SESSION) => loadSessionSnapshotById(sessionId);
const benchSets = async (sessionId: string = SESSION, exerciseId: string = BENCH) =>
  (await readSession(sessionId))?.exercises.find((exercise) => exercise.id === exerciseId)?.sets ?? [];
const setStates = async () =>
  (await benchSets()).map(({ weightValue, repsValue, setType, performanceStatus }) => ({
    weightValue,
    repsValue,
    setType,
    performanceStatus,
  }));

const seedPage = async (prepare?: () => Promise<void> | void) => {
  await loadMaestroFixture('exercise-page');
  await prepare?.();
  await bootLocalApp();
};

const seedMiniBench = (withSquat = false, animation: SpriteAnimation = 'bench') => seedPage(async () => {
  setAccountLocalPreferenceAccount(null, false);
  await ensureAccountLocalPreferencesLoaded();
  localDatabase().update(exerciseDefinitions).set({ spriteAnimation: animation }).where(eq(exerciseDefinitions.id, BENCH_DEF)).run();
  if (withSquat) {
    localDatabase().update(exerciseDefinitions).set({ spriteAnimation: 'squat' })
      .where(eq(exerciseDefinitions.id, EXERCISE_PAGE_FIXTURE.squatExerciseId)).run();
  }
  invalidateExerciseCatalogCache();
});

const renderPage = async ({
  sessionId = SESSION,
  sessionExerciseId = BENCH,
  record = '1RM102.1',
}: { sessionId?: string; sessionExerciseId?: string; record?: string } = {}) => {
  renderWithTheme(<ExercisePageScreen sessionExerciseId={sessionExerciseId} sessionId={sessionId} />);
  await screen.findByTestId('exercise-page');
  await waitFor(() => expect(screen.getByTestId('exercise-records-1rm')).toHaveTextContent(record));
};

const openPage = async (options?: Parameters<typeof renderPage>[0]) => {
  await seedPage();
  await renderPage(options);
};

const atGym = async (gymId: string, name: string, sessionIds: string[]) => {
  await upsertLocalGym({ id: gymId, name });
  for (const sessionId of sessionIds) {
    localDatabase().update(sessions).set({ gymId }).where(eq(sessions.id, sessionId)).run();
  }
};

const rowActionNames = (setNumber: number) =>
  (screen.getByTestId(`exercise-set-${setNumber}-open`).props.accessibilityActions ?? []).map(
    (action: { name: string }) => action.name
  );

// The symbols of one side's swipe underlay, one per cross-fading ground.
const swipeSymbols = (setNumber: number, side: 'left' | 'right') =>
  within(screen.getByTestId(`exercise-set-swipe-${setNumber}-${side}`))
    .UNSAFE_getAllByType(Icon)
    .map((icon) => icon.props.name);

// Confirms the fixture's three planned rows, leaving no row open: the closed
// ones from their glyph, the open one from the logger's confirm action (not the
// last row, so nothing is added).
const confirmEveryPlannedSet = async () => {
  for (const number of [4, 5]) {
    fireEvent.press(screen.getByTestId(`exercise-set-${number}-toggle`));
    // eslint-disable-next-line no-await-in-loop -- one confirmation at a time.
    await waitFor(async () => expect((await benchSets())[number - 1]?.performanceStatus).toBeNull());
  }
  fireEvent(screen.getByTestId('exercise-set-logger-header'), 'accessibilityAction', {
    nativeEvent: { actionName: 'confirm' },
  });
  await waitFor(async () => expect((await benchSets())[2]?.performanceStatus).toBeNull());
};

const pressAlertButton = (label: string) => {
  const call = jest.mocked(Alert.alert).mock.calls.at(-1);
  const button = (call?.[2] as AlertButton[] | undefined)?.find((candidate) => candidate.text === label);
  act(() => button?.onPress?.());
};

describe('ExercisePageScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetLocalData();
    __resetExerciseListPreferencesForTests();
    mockLinkingUserId = null;
    mockRouteParams = {};
    mockPathname = '/train';
    mockRootAccess = 'app';
    exerciseEditorPage.reset();
    jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  });

  afterEach(() => {
    __resetRestTimerForTests();
    __resetLastActivityForTests();
    updatePreferences({ spriteReps: 0 });
    jest.useRealTimers();
    jest.restoreAllMocks();
    closeLocalData();
  });

  it('shows and resizes Geezer only inside the matching active logger', async () => {
    jest.replaceProperty(AppState, 'currentState', 'active');
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
    await seedMiniBench();
    act(() => updatePreferences({ spritesEnabled: true }));
    mockPathname = loggerPath();
    const view = (exerciseId?: string, covered = false) => (
      <TechniqueVideoContext.Provider value={{ play: jest.fn(), cover: () => jest.fn(), coversOverlays: covered }}>
        {exerciseId && <ExercisePageScreen key={exerciseId} sessionExerciseId={exerciseId} sessionId={SESSION} />}
        <WorkoutMiniHost />
      </TechniqueVideoContext.Provider>
    );
    const { rerender } = renderWithTheme(view(BENCH));
    await screen.findByTestId('exercise-page');
    expect(screen.queryByTestId('workout-mini')).toBeNull();
    act(() => updatePreferences({ exerciseSpriteMode: 'mini', sessionSpriteMode: 'platform' }));
    await screen.findByLabelText('Geezer, Barbell Bench Press');
    expect(miniIdle()).toHaveProp('width', 64);
    fireEvent.press(screen.getByTestId('exercise-set-4-toggle'));
    expect(miniIdle()).toBeTruthy();
    expect(screen.getByTestId('rest-timer-sprite', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByTestId('exercise-page-sprite', { includeHiddenElements: true })).toBeNull();

    const resize = () => fireEvent(screen.getByTestId('workout-mini'), 'accessibilityAction', { nativeEvent: { actionName: 'resize' } });
    resize();
    expect(miniIdle()).toHaveProp('width', 96);
    resize();
    expect(miniIdle()).toHaveProp('width', 128);
    resize();
    expect(miniIdle()).toHaveProp('width', 64);

    mockPathname = '/today';
    rerender(view());
    expect(screen.queryByTestId('workout-mini')).toBeNull();
    mockPathname = loggerPath();
    rerender(view(BENCH));
    await screen.findByTestId('workout-mini');
    rerender(view(BENCH, true));
    expect(screen.queryByTestId('workout-mini')).toBeNull();
    mockRootAccess = 'sign-in';
    rerender(view(BENCH));
    expect(screen.queryByTestId('workout-mini')).toBeNull();
    mockRootAccess = 'app';

    mockPathname = loggerPath(SQUAT);
    rerender(view(SQUAT));
    await screen.findByText('Barbell Back Squat');
    expect(screen.queryByTestId('workout-mini')).toBeNull();

    mockPathname = loggerPath();
    rerender(view(BENCH));
    await screen.findByTestId('workout-mini');
    await act(async () => {
      setAccountLocalPreferenceAccount('other-account', true);
      await ensureAccountLocalPreferencesLoaded();
      updatePreferences({ spritesEnabled: true, exerciseSpriteMode: 'mini' });
    });
    expect(screen.queryByTestId('workout-mini')).toBeNull();
  });

  it('moves and resizes Umarell independently of Geezer and keeps him in loggers without an assigned sprite', async () => {
    jest.replaceProperty(AppState, 'currentState', 'active');
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
    await seedMiniBench();
    act(() => updatePreferences({
      spritesEnabled: true, sessionSpriteMode: 'platform', exerciseSpriteMode: 'mini', spritesInUmarell: true, umarellStyle: 'flat-cap',
    }));
    mockPathname = loggerPath();
    const view = (id: string) => (
      <>
        <ExercisePageScreen key={id} sessionExerciseId={id} sessionId={SESSION} />
        <WorkoutMiniHost />
      </>
    );
    const { rerender } = renderWithTheme(view(BENCH));
    await screen.findByLabelText('Umarell, Barbell Bench Press');
    await screen.findByLabelText('Geezer, Barbell Bench Press');
    const umarell = () => screen.getByTestId('workout-umarell');
    const position = (id: string) => StyleSheet.flatten(screen.getByTestId(`${id}-frame`).props.style).transform;
    expect(position('workout-umarell')[0].translateX).toBeLessThan(position('workout-mini')[0].translateX);
    expect(within(umarell()).UNSAFE_getByType(UmarellSprite).props.variant).toBe('flat-cap');

    fireEvent(umarell(), 'accessibilityAction', { nativeEvent: { actionName: 'moveTop' } });
    fireEvent(umarell(), 'accessibilityAction', { nativeEvent: { actionName: 'resize' } });
    expect(position('workout-umarell')[1].translateY).toBeLessThan(position('workout-mini')[1].translateY);
    expect(screen.getByTestId('workout-umarell-sprite', { includeHiddenElements: true })).toHaveProp('width', 96);
    expect(miniIdle()).toHaveProp('width', 64);

    miniKeyboard(true);
    expect(screen.queryByTestId('workout-umarell')).toBeNull();
    expect(screen.queryByTestId('workout-mini')).toBeNull();
    miniKeyboard(false);
    expect(position('workout-umarell')[1].translateY).toBeLessThan(position('workout-mini')[1].translateY);

    mockPathname = loggerPath(SQUAT);
    rerender(view(SQUAT));
    await screen.findByLabelText('Umarell, Barbell Back Squat');
    expect(screen.queryByTestId('workout-mini')).toBeNull();
    act(() => updatePreferences({ spritesInUmarell: false }));
    expect(screen.queryByTestId('workout-umarell')).toBeNull();
  });

  it('plays the logged reps when the keyboard closes and holds the finish pose before the saved reaction', async () => {
    jest.replaceProperty(AppState, 'currentState', 'active');
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(false);
    await seedMiniBench();
    act(() => updatePreferences({
      spritesEnabled: true, exerciseSpriteMode: 'mini',
      spriteReactions: { ...DEFAULT_SPRITE_REACTIONS, boga: { idle: 'resting', celebration: 'sunglasses', toughDay: null } },
    }));
    mockPathname = loggerPath();
    jest.useFakeTimers();
    renderWithTheme(<>
      <ExercisePageScreen sessionExerciseId={BENCH} sessionId={SESSION} />
      <WorkoutMiniHost />
    </>);
    await screen.findByLabelText('Geezer, Barbell Bench Press');
    await act(async () => {});
    expect(miniIdle()).toBeTruthy();

    miniKeyboard(true);
    fireEvent.changeText(screen.getByTestId('exercise-set-logger-weight'), '120');
    fireEvent.changeText(screen.getByTestId('exercise-set-logger-reps'), '3');
    fireEvent.press(screen.getByTestId('exercise-set-logger-commit'));
    // 120 × 3 takes the 1RM record: Celebration, which the Bottom sprite replays too.
    expect(lastLoggedSet(SESSION)).toMatchObject({ outcome: 'celebration' });
    expect(screen.queryByTestId('workout-mini')).toBeNull();
    miniKeyboard(false);
    // Hidden behind the keyboard, Geezer reappears on the bench for the reps; the
    // final pose holds a second before stepping off for the reaction and the idle.
    expect(geezerFrame()).toMatchObject({ clip: 'bench/rep', repeat: 3, bridge: false });
    expect(miniIdle()).toBeNull();
    const repFrames = clipById('bench/rep').keyframes.length;
    const runs = geezerRuns(({ clip, bridge: bridging }) => clip === 'standing' && !bridging);
    expect(runs.map(([clip, part]) => [clip, part])).toEqual([
      ['bench/rep', 'own'], ['sunglasses', 'exit'], ['sunglasses', 'own'], ['standing', 'own'],
    ]);
    // Three reps whose final pose shows 12 frames (1 s at 12 fps): the last rep
    // frame and 11 of its 12 held copies; the last copy hands over to the exit.
    expect(runs[0][2]).toBe(repFrames * 3 + 11);
    // The reaction plays whole; its last frame hands over to the bridge into the idle.
    expect(runs[2][2]).toBe(clipById('sunglasses').keyframes.length - 1);
    expect(miniIdle()).toBeTruthy();
    expect(screen.queryByTestId('geezer-completion-fade')).toBeNull();
    // Waiting on, it plays the first idle clip this exercise draws.
    const firstIdle = nextIdleClip(idleRotation(BENCH_DEF)).clip;
    geezerRuns(({ clip }) => clip === firstIdle);
  });

  it('replaces the swing count on the next set and returns to idle when a hold is confirmed', async () => {
    jest.replaceProperty(AppState, 'currentState', 'active');
    await seedMiniBench(false, 'kettlebell-swing');
    localDatabase().insert(exerciseSets).values({
      id: 'mixed-hold', sessionExerciseId: BENCH, orderIndex: 5, recordingMode: 'hold',
      durationSec: 30, repsValue: '', weightValue: '0', setType: 'rir_0', performanceStatus: 'unperformed',
    }).run();
    act(() => updatePreferences({ spritesEnabled: true, exerciseSpriteMode: 'mini' }));
    mockPathname = loggerPath();
    renderWithTheme(<><ExercisePageScreen sessionExerciseId={BENCH} sessionId={SESSION} /><WorkoutMiniHost /></>);
    const swing = () => within(screen.getByTestId('workout-mini')).UNSAFE_getByType(KettlebellSwingSprite).props;
    await screen.findByTestId('workout-mini');
    jest.useFakeTimers();
    for (const reps of [4, 2]) {
      fireEvent.changeText(screen.getByTestId('exercise-set-logger-reps'), String(reps));
      fireEvent.press(screen.getByTestId('exercise-set-logger-commit'));
      expect(swing()).toMatchObject({ repeat: reps, paused: false });
    }
    fireEvent.press(screen.getByTestId('exercise-set-6-toggle'));
    expect(miniIdle()).toBeTruthy();
  });

  it('holds the restored incline press finish pose and idles with no reaction selected', async () => {
    jest.replaceProperty(AppState, 'currentState', 'active');
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(false);
    await seedMiniBench(false, 'incline-dumbbell-bench-press');
    act(() => updatePreferences({ spritesEnabled: true, exerciseSpriteMode: 'mini' }));
    mockPathname = loggerPath();
    renderWithTheme(<><ExercisePageScreen sessionExerciseId={BENCH} sessionId={SESSION} /><WorkoutMiniHost /></>);
    await screen.findByTestId('workout-mini');
    await act(async () => {});
    jest.useFakeTimers();

    fireEvent.changeText(screen.getByTestId('exercise-set-logger-weight'), '120');
    fireEvent.changeText(screen.getByTestId('exercise-set-logger-reps'), '2');
    fireEvent.press(screen.getByTestId('exercise-set-logger-commit'));
    const mini = () => within(screen.getByTestId('workout-mini'));
    const rep = () => mini().UNSAFE_getByType(ExerciseRepSprite).props;
    const repMs = inclineBench.frames.at(-1)!.atMs;
    expect(rep()).toMatchObject({ repeat: 2, paused: false });
    act(() => jest.advanceTimersByTime(repMs));
    expect(rep().paused).toBe(false);
    act(() => jest.advanceTimersByTime(repMs));
    expect(rep().paused).toBe(true);
    expect(mini().UNSAFE_queryByType(ReactionSprite)).toBeNull();
    act(() => jest.advanceTimersByTime(1000));
    expect(miniIdle()).toBeTruthy();
  });

  it('keeps an Exercise Sprites set on its own sprites: reps, the held finish pose, then the set reaction', async () => {
    jest.replaceProperty(AppState, 'currentState', 'active');
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(false);
    await seedMiniBench(false, 'incline-dumbbell-bench-press');
    act(() => updatePreferences({
      spritesEnabled: true, exerciseSpriteMode: 'mini',
      spriteReactions: { ...DEFAULT_SPRITE_REACTIONS, 'exercise-sprites': { idle: null, celebration: 'medal', toughDay: null } },
    }));
    mockPathname = loggerPath();
    renderWithTheme(<><ExercisePageScreen sessionExerciseId={BENCH} sessionId={SESSION} /><WorkoutMiniHost /></>);
    await screen.findByTestId('workout-mini');
    await act(async () => {});
    jest.useFakeTimers();

    fireEvent.changeText(screen.getByTestId('exercise-set-logger-weight'), '120');
    fireEvent.changeText(screen.getByTestId('exercise-set-logger-reps'), '3');
    fireEvent.press(screen.getByTestId('exercise-set-logger-commit'));
    const mini = () => within(screen.getByTestId('workout-mini'));
    expect(mini().UNSAFE_queryByType(RoutineFrame)).toBeNull();
    act(() => jest.advanceTimersByTime(inclineBench.frames.at(-1)!.atMs * 3));
    expect(mini().UNSAFE_getByType(ExerciseRepSprite).props.paused).toBe(true);
    act(() => jest.advanceTimersByTime(1000));
    const reaction = () => screen.queryByTestId('workout-mini-set-reaction-medal', { includeHiddenElements: true });
    expect(reaction()).toBeTruthy();
    act(() => jest.advanceTimersByTime(REACTION_ARTWORK.medal.frames.length * 1000 / SPRITE_FPS));
    expect(reaction()).toBeNull();
    expect(miniIdle()).toBeTruthy();
  });

  it.each([
    ['barbell-back-squat', backSquat], ['lying-face-pull', facePull],
    ['dumbbell-biceps-curl', bicepsCurl], ['dumbbell-arnold-press-exercise-sprites', arnoldPress],
    ['lu-raise', luRaise], ['plank', plank], ['side-plank', sidePlank],
    ['landmine-press', landmine],
  ] as const)('plays the imported %s selected in the editor and returns to waiting', async (animation, preview) => {
    jest.replaceProperty(AppState, 'currentState', 'active');
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(false);
    await seedMiniBench(true);
    act(() => updatePreferences({ spritesEnabled: true, exerciseSpriteMode: 'mini' }));
    mockPathname = loggerPath(SQUAT);
    jest.useFakeTimers();
    renderWithTheme(
      <WithExerciseEditorPage>
        <ExercisePageScreen sessionExerciseId={SQUAT} sessionId={SESSION} />
        <WorkoutMiniHost />
      </WithExerciseEditorPage>,
    );
    const mini = () => within(screen.getByTestId('workout-mini'));
    await screen.findByLabelText('Geezer, Barbell Back Squat');
    expect(miniIdle()).toBeTruthy();

    const toggle = () => fireEvent.press(screen.getByTestId('exercise-set-1-toggle'));
    const commit = () => fireEvent.press(screen.getByTestId('exercise-set-logger-commit'));
    const confirmAgain = () => {
      toggle(); // Undo the fixture's confirmed set.
      commit();
    };
    const saveAnimation = async (option: string, previous?: string) => {
      mockRouter.push.mockImplementationOnce((href: unknown) => exerciseEditorPage.push(href));
      mockRouter.back.mockImplementationOnce(() => exerciseEditorPage.back());
      fireEvent.press(screen.getByTestId('exercise-page-options'));
      fireEvent.press(await screen.findByTestId('exercise-options-edit'));
      fireEvent.press(await screen.findByTestId('exercise-editor-animation'));
      if (previous) expect(screen.getByTestId(`exercise-editor-animation-${previous}`))
        .toHaveProp('accessibilityState', expect.objectContaining({ checked: true }));
      fireEvent.press(screen.getByTestId(`exercise-editor-animation-${option}`));
      await act(async () => fireEvent.press(screen.getByLabelText('Save exercise definition')));
      await waitForGone(() => screen.queryByTestId('exercise-editor'));
    };

    await saveAnimation(animation);
    confirmAgain();
    expect(mini().UNSAFE_getByType(ExerciseRepSprite).props).toMatchObject({ animation, size: 64, repeat: 5, onEnd: expect.any(Function) });
    miniKeyboard(true);
    miniKeyboard(false);
    expect(miniIdle()).toBeTruthy();
    confirmAgain();
    expect(mini().UNSAFE_getByType(ExerciseRepSprite)).toBeTruthy();
    const repMs = preview.frames.at(-1)!.atMs;
    act(() => jest.advanceTimersByTime(repMs * 4));
    expect(mini().UNSAFE_getByType(ExerciseRepSprite).props.paused).toBe(false);
    act(() => jest.advanceTimersByTime(repMs));
    expect(mini().UNSAFE_getByType(ExerciseRepSprite).props.paused).toBe(true);
    act(() => jest.advanceTimersByTime(1000));
    expect(miniIdle()).toBeTruthy();

    await saveAnimation('none', animation);
    await waitForGone(() => screen.queryByTestId('workout-mini'));
  });

  it.each(['scrolling-phone', 'mirror-check'] as const)('picks up the bar for the set and racks it before %s', async (exerciseIdle) => {
    jest.replaceProperty(AppState, 'currentState', 'active');
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(false);
    await seedMiniBench(false, 'barbell-back-squat');
    act(() => updatePreferences({
      spritesEnabled: true, exerciseSpriteMode: 'mini',
      spriteReactions: {
        boga: { idle: 'resting', celebration: null, toughDay: null },
        'exercise-sprites': { idle: exerciseIdle, celebration: null, toughDay: null },
      },
    }));
    mockPathname = loggerPath();
    jest.useFakeTimers();
    renderWithTheme(<><ExercisePageScreen sessionExerciseId={BENCH} sessionId={SESSION} /><WorkoutMiniHost /></>);
    await screen.findByTestId('workout-mini');
    const mini = () => within(screen.getByTestId('workout-mini'));
    const art = () => mini().UNSAFE_getByType(ImportedSpriteArtwork);
    const advance = (ms: number) => act(() => jest.advanceTimersByTime(ms));
    expect(mini().UNSAFE_getByType(ReactionSprite).props).toMatchObject({ clip: exerciseIdle, afterSquat: true });
    advance(rack.frames.length * 1000 / SPRITE_FPS);
    expect(art().props.viewBox).toBe(REACTION_ARTWORK[exerciseIdle].viewBox);

    fireEvent.press(screen.getByTestId('exercise-set-logger-commit'));
    expect(art().props.testID).toBe('workout-mini-pick-up-bar');
    advance(rack.frames.length * 1000 / SPRITE_FPS);
    const squatProps = () => mini().UNSAFE_getByType(ExerciseRepSprite).props;
    expect(squatProps()).toMatchObject({ repeat: 6, paused: false });
    advance(backSquat.frames.at(-1)!.atMs * 6);
    expect(squatProps().paused).toBe(true);
    advance(1000);
    expect(mini().UNSAFE_getByType(ReactionSprite).props).toMatchObject({ clip: exerciseIdle, afterSquat: true });
  });

  it('completes from the current bar position when pickup is interrupted', async () => {
    jest.replaceProperty(AppState, 'currentState', 'active');
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(false);
    await seedMiniBench(false, 'barbell-back-squat');
    act(() => updatePreferences({
      spritesEnabled: true, exerciseSpriteMode: 'mini',
      spriteReactions: {
        ...DEFAULT_SPRITE_REACTIONS, 'exercise-sprites': { idle: 'mirror-check', celebration: 'medal', toughDay: null },
      },
    }));
    mockPathname = loggerPath();
    jest.useFakeTimers();
    renderWithTheme(<><ExercisePageScreen sessionExerciseId={BENCH} sessionId={SESSION} /><WorkoutMiniHost /></>);
    await screen.findByTestId('workout-mini');
    act(() => jest.advanceTimersByTime(1000));
    fireEvent.press(screen.getByTestId('exercise-set-logger-commit'));
    act(() => jest.advanceTimersByTime(250));

    const pickup = within(screen.getByTestId('workout-mini')).UNSAFE_getByType(ImportedSpriteArtwork).props.frame;
    expect(rack.frames.indexOf(pickup)).toBeGreaterThan(0);
    expect(rack.frames.indexOf(pickup)).toBeLessThan(rack.frames.length - 1);
    await act(async () => {
      fireEvent.press(screen.getByTestId('exercise-complete'));
      pressAlertButton('Complete');
    });
    const reaction = within(screen.getByTestId('geezer-completion-fade')).UNSAFE_getByType(ImportedSpriteArtwork);
    expect(reaction.props.frame).toBe(pickup);
  });

  it('holds the selected completion still with Reduce Motion and waits when the logger reopens', async () => {
    jest.replaceProperty(AppState, 'currentState', 'active');
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
    await seedMiniBench(true);
    act(() => updatePreferences({
      spritesEnabled: true, exerciseSpriteMode: 'mini',
      spriteReactions: { ...DEFAULT_SPRITE_REACTIONS, boga: { idle: null, celebration: 'fist-pump', toughDay: null } },
    }));
    mockPathname = loggerPath();
    const page = (id: string) => <><ExercisePageScreen key={id} sessionExerciseId={id} sessionId={SESSION} /><WorkoutMiniHost /></>;
    const { rerender } = renderWithTheme(page(BENCH));
    await screen.findByTestId('workout-mini');
    const completion = () => screen.getByTestId('workout-mini-celebration-fist-pump', { includeHiddenElements: true });

    jest.useFakeTimers();
    await act(async () => {
      fireEvent.press(screen.getByTestId('exercise-complete'));
      pressAlertButton('Complete');
    });
    expect(completion()).toBeTruthy();
    expect(screen.queryByTestId('geezer-completion-fade')).toBeNull();
    expect(screen.getByTestId('exercise-complete')).toBeDisabled();
    fireEvent.press(screen.getByTestId('exercise-set-1-toggle'));
    fireEvent.press(screen.getByTestId('exercise-set-logger-commit'));
    expect(completion()).toBeTruthy();
    act(() => jest.advanceTimersByTime(1999));
    expect(mockRouter.back).not.toHaveBeenCalled();
    act(() => jest.advanceTimersByTime(1));
    expect(mockRouter.back).toHaveBeenCalledTimes(1);

    mockPathname = '/train';
    rerender(<WorkoutMiniHost />);
    expect(screen.queryByTestId('workout-mini')).toBeNull();
    mockPathname = loggerPath(SQUAT);
    rerender(page(SQUAT));
    await screen.findByTestId('workout-mini');
    expect(miniIdle()).toBeTruthy();

    mockPathname = loggerPath();
    rerender(page(BENCH));
    await screen.findByLabelText('Geezer, Barbell Bench Press');
    expect(miniIdle()).toBeTruthy();
    act(() => jest.advanceTimersByTime(2000));
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    await act(async () => { fireEvent.press(screen.getByTestId('exercise-add-set')); });
    expect(miniIdle()).toBeTruthy();
    jest.useRealTimers();

    await act(async () => {
      localDatabase().update(sessions).set({ deletedAt: new Date() }).where(eq(sessions.id, SESSION)).run();
      invalidateExerciseCatalogCache();
    });
    await waitForGone(() => screen.queryByTestId('workout-mini'));
  });

  it('returns immediately after saving when BoGa has no Celebration and only Exercise Sprites has Medal', async () => {
    jest.replaceProperty(AppState, 'currentState', 'active');
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
    await seedMiniBench(true);
    act(() => updatePreferences({
      spritesEnabled: true, exerciseSpriteMode: 'mini',
      spriteReactions: {
        boga: { idle: 'resting', celebration: null, toughDay: null },
        'exercise-sprites': { idle: null, celebration: 'medal', toughDay: null },
      },
    }));
    mockPathname = loggerPath();
    renderWithTheme(<><ExercisePageScreen sessionExerciseId={BENCH} sessionId={SESSION} /><WorkoutMiniHost /></>);
    await screen.findByTestId('workout-mini');
    expect(miniIdle()).toBeTruthy();

    jest.useFakeTimers();
    await act(async () => {
      fireEvent.press(screen.getByTestId('exercise-complete'));
      pressAlertButton('Complete');
    });
    expect(miniIdle()).toBeTruthy();
    expect(screen.queryByTestId(/workout-mini-celebration-/, { includeHiddenElements: true })).toBeNull();
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
  });

  it('interrupts the bench set hold with the saved Tough Day clip and goes back when it ends', async () => {
    jest.replaceProperty(AppState, 'currentState', 'active');
    await seedMiniBench();
    localDatabase().update(exerciseSets).set({ weightValue: '40' }).where(eq(exerciseSets.id, `${BENCH}_set_2`)).run();
    act(() => updatePreferences({
      spritesEnabled: true, exerciseSpriteMode: 'mini',
      spriteReactions: {
        boga: { idle: null, celebration: null, toughDay: 'wipeout' },
        'exercise-sprites': { idle: null, celebration: 'medal', toughDay: 'defeat' },
      },
    }));
    mockPathname = loggerPath();
    renderWithTheme(<><ExercisePageScreen sessionExerciseId={BENCH} sessionId={SESSION} /><WorkoutMiniHost /></>);
    await screen.findByTestId('workout-mini');
    await act(async () => {});
    jest.useFakeTimers();

    fireEvent.changeText(screen.getByTestId('exercise-set-logger-weight'), '45');
    fireEvent.changeText(screen.getByTestId('exercise-set-logger-reps'), '2');
    fireEvent.press(screen.getByTestId('exercise-set-logger-commit'));
    act(() => jest.advanceTimersByTime(2 * clipById('bench/rep').keyframes.length * 1000 / SPRITE_FPS));
    expect(geezerFrame()).toMatchObject({ clip: 'bench/rep', bridge: false });
    await act(async () => {
      fireEvent.press(screen.getByTestId('exercise-complete'));
      pressAlertButton('Complete');
    });
    // The completion starts from the held pose: off the bench, then Tough Day; no crossfade.
    expect(screen.getByTestId('workout-mini-toughDay-wipeout', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByTestId('geezer-completion-fade')).toBeNull();
    expect(geezerFrame()).toMatchObject({ clip: 'wipeout', transit: 'exit' });
    const runs = geezerRuns(({ clip, bridge: bridging }) => clip === 'wipeout' && !bridging);
    expect(runs.map(([clip, part]) => [clip, part])).toEqual([['wipeout', 'exit'], ['wipeout', 'own']]);
    expect(mockRouter.back).not.toHaveBeenCalled();
    act(() => jest.advanceTimersByTime(clipById('wipeout').keyframes.length * 1000 / SPRITE_FPS));
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    act(() => jest.advanceTimersByTime(MINI_COMPLETION_TIMEOUT_MS));
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
  });

  // [[sprites.workout-reactions]]: Off (−5% to −15% of the 1RM record) plays nothing; a set takes no reaction unless it took the record.
  it('goes straight back after Complete exercise when the best working set is Off against the 1RM record', async () => {
    jest.replaceProperty(AppState, 'currentState', 'active');
    await seedMiniBench();
    // 72 × 8 ≈ 91.2, 89% of the 102.1 record; the 60 × 10 warm-up counts for nothing.
    localDatabase().update(exerciseSets).set({ weightValue: '72' }).where(eq(exerciseSets.id, `${BENCH}_set_2`)).run();
    act(() => updatePreferences({
      spritesEnabled: true, exerciseSpriteMode: 'mini',
      spriteReactions: { ...DEFAULT_SPRITE_REACTIONS, boga: { idle: null, celebration: 'sunglasses', toughDay: 'wipeout' } },
    }));
    mockPathname = loggerPath();
    renderWithTheme(<><ExercisePageScreen sessionExerciseId={BENCH} sessionId={SESSION} /><WorkoutMiniHost /></>);
    await screen.findByTestId('workout-mini');
    await act(async () => {});
    await act(async () => {
      fireEvent.press(screen.getByTestId('exercise-complete'));
      pressAlertButton('Complete');
    });
    expect(screen.queryByTestId(/workout-mini-(celebration|toughDay)-/, { includeHiddenElements: true })).toBeNull();
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
  });

  it('plays a logged working set\'s reps without a reaction when it takes no 1RM record', async () => {
    jest.replaceProperty(AppState, 'currentState', 'active');
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(false);
    await seedMiniBench();
    act(() => updatePreferences({
      spritesEnabled: true, exerciseSpriteMode: 'mini',
      spriteReactions: { ...DEFAULT_SPRITE_REACTIONS, boga: { idle: null, celebration: 'sunglasses', toughDay: 'wipeout' } },
    }));
    mockPathname = loggerPath();
    jest.useFakeTimers();
    renderWithTheme(<><ExercisePageScreen sessionExerciseId={BENCH} sessionId={SESSION} /><WorkoutMiniHost /></>);
    await screen.findByLabelText('Geezer, Barbell Bench Press');
    await act(async () => {});
    // 60 × 3 is far below the 102.1 record: it would have been Tough Day by tier, but a set reacts only to a record.
    fireEvent.changeText(screen.getByTestId('exercise-set-logger-weight'), '60');
    fireEvent.changeText(screen.getByTestId('exercise-set-logger-reps'), '3');
    fireEvent.press(screen.getByTestId('exercise-set-logger-commit'));
    expect(geezerFrame()).toMatchObject({ clip: 'bench/rep', repeat: 3 });
    const runs = geezerRuns(({ clip, bridge: bridging }) => clip !== 'bench/rep' && !bridging);
    expect(runs.map(([clip]) => clip)).not.toContain('sunglasses');
    expect(runs.map(([clip]) => clip)).not.toContain('wipeout');
    expect(geezerFrame().clip).not.toMatch(/sunglasses|wipeout/);
  });

  it('lets the imported squat rack and play Medal when the keyboard delays the reaction', async () => {
    jest.replaceProperty(AppState, 'currentState', 'active');
    await seedMiniBench(false, 'barbell-back-squat');
    act(() => updatePreferences({
      spritesEnabled: true, exerciseSpriteMode: 'mini',
      spriteReactions: {
        ...DEFAULT_SPRITE_REACTIONS, 'exercise-sprites': { idle: null, celebration: 'medal', toughDay: null },
      },
    }));
    mockPathname = loggerPath();
    renderWithTheme(<><ExercisePageScreen sessionExerciseId={BENCH} sessionId={SESSION} /><WorkoutMiniHost /></>);
    await screen.findByTestId('workout-mini');
    expect(within(screen.getByTestId('workout-mini')).UNSAFE_getByType(ExerciseRepSprite).props.still).toBe(true);
    jest.useFakeTimers();
    miniKeyboard(true);
    await act(async () => {
      fireEvent.press(screen.getByTestId('exercise-complete'));
      pressAlertButton('Complete');
    });
    act(() => jest.advanceTimersByTime(350));
    miniKeyboard(false);
    expect(screen.getByTestId('workout-mini-celebration-medal', { includeHiddenElements: true })).toBeTruthy();
    act(() => jest.advanceTimersByTime(2700));
    expect(mockRouter.back).not.toHaveBeenCalled();
    act(() => jest.advanceTimersByTime(250));
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
  });

  it('plays the seated leg curl in Geezer with the saved celebration, ignoring a saved BoGa idle', async () => {
    jest.replaceProperty(AppState, 'currentState', 'active');
    await seedMiniBench(false, 'seated-leg-curl-machine');
    act(() => updatePreferences({
      spritesEnabled: true, exerciseSpriteMode: 'mini',
      spriteReactions: { ...DEFAULT_SPRITE_REACTIONS, boga: { idle: 'resting', celebration: 'victory-selfie', toughDay: null } },
    }));
    mockPathname = loggerPath();
    renderWithTheme(<><ExercisePageScreen sessionExerciseId={BENCH} sessionId={SESSION} /><WorkoutMiniHost /></>);
    await screen.findByTestId('workout-mini');
    // Waits on the machine at first.
    expect(geezerFrame()).toMatchObject({ clip: 'seated-leg-curl-machine/waiting', transit: null });
    jest.useFakeTimers();
    fireEvent.press(screen.getByTestId('exercise-set-logger-commit'));
    expect(geezerFrame()).toMatchObject({ clip: 'seated-leg-curl-machine/rep', transit: null });
    await act(async () => {
      fireEvent.press(screen.getByTestId('exercise-complete'));
      pressAlertButton('Complete');
    });
    expect(screen.queryByTestId('geezer-completion-fade')).toBeNull();
    expect(screen.getByTestId('workout-mini-celebration-victory-selfie', { includeHiddenElements: true })).toBeTruthy();
    expect(geezerFrame()).toMatchObject({ clip: 'victory-selfie', bridge: true });
    // The reaction's end, not the fallback timeout, goes back.
    const runs = geezerRuns(({ clip, bridge: bridging }) => clip === 'victory-selfie' && !bridging);
    expect(runs.at(-1)).toEqual(['victory-selfie', 'own', 1]);
    act(() => jest.advanceTimersByTime(clipById('victory-selfie').keyframes.length * 1000 / SPRITE_FPS));
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['fails to save', new Error('disk full'), 0],
    ['is saved for review', new WorkoutChangesSavedForReview(), 1],
  ])('keeps Geezer waiting when completion %s', async (_outcome, error, backCalls) => {
    jest.replaceProperty(AppState, 'currentState', 'active');
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
    await seedMiniBench();
    act(() => updatePreferences({ spritesEnabled: true, exerciseSpriteMode: 'mini' }));
    mockPathname = loggerPath();
    const failingClient = {
      ...defaultSessionExerciseDraftClient,
      persistSessionDraftSnapshot: jest.fn().mockRejectedValue(error),
    };
    renderWithTheme(<>
      <ExercisePageScreen sessionExerciseId={BENCH} sessionId={SESSION} draftClient={failingClient} />
      <WorkoutMiniHost />
    </>);
    await screen.findByTestId('workout-mini');
    fireEvent.press(screen.getByTestId('exercise-complete'));
    pressAlertButton('Complete');
    await screen.findByTestId('exercise-save-error');
    expect(miniIdle()).toBeTruthy();
    expect(mockRouter.back).toHaveBeenCalledTimes(backCalls);
  });

  it('cancels the delayed Geezer exit when the user switches to another exercise', async () => {
    jest.replaceProperty(AppState, 'currentState', 'active');
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
    await seedMiniBench();
    act(() => updatePreferences({
      spritesEnabled: true, exerciseSpriteMode: 'mini',
      spriteReactions: { ...DEFAULT_SPRITE_REACTIONS, boga: { idle: null, celebration: 'fist-pump', toughDay: null } },
    }));
    mockPathname = loggerPath();
    renderWithTheme(<>
      <ExercisePageScreen sessionExerciseId={BENCH} sessionId={SESSION} />
      <WorkoutMiniHost />
    </>);
    await screen.findByTestId('workout-mini');
    jest.useFakeTimers();
    await act(async () => {
      fireEvent.press(screen.getByTestId('exercise-complete'));
      pressAlertButton('Complete');
    });
    expect(screen.getByTestId('workout-mini-celebration-fist-pump', { includeHiddenElements: true })).toBeTruthy();
    fireEvent.press(screen.getByTestId('exercise-page-title'));
    await act(async () => { fireEvent.press(screen.getByTestId(`exercise-switcher-row-${SQUAT}`)); });
    expect(mockSetParams).toHaveBeenCalledWith({ sessionExerciseId: SQUAT });
    act(() => jest.advanceTimersByTime(2000));
    expect(mockRouter.back).not.toHaveBeenCalled();
  });

  it('refreshes a stale active editor after saving its input for review and permits a fresh completed-history edit', async () => {
    await openPage();
    const db = localDatabase();
    db.update(syncRuntimeState).set({ accountUserId: 'handoff-owner' }).run();
    fireEvent.changeText(screen.getByTestId('exercise-set-logger-weight'), '90');
    db.update(sessions).set({ status: 'completed', completedAt: new Date(), mergeRevision: 1 }).where(eq(sessions.id, SESSION)).run();
    db.update(sessionExercises).set({ mergeRevision: 1 }).where(eq(sessionExercises.sessionId, SESSION)).run();
    db.update(exerciseSets).set({ mergeRevision: 1 }).run();
    fireEvent.press(screen.getByTestId('exercise-set-logger-commit'));
    await screen.findByText(/Your changes are saved for review in Data & Sync/);
    await waitFor(() => expect(screen.getByTestId('exercise-set-logger-weight')).toHaveProp('value', '82.5'));
    expect(listMergeLocal(db, 'handoff-owner', 'pending')).toHaveLength(1);
    fireEvent.changeText(screen.getByTestId('exercise-set-logger-weight'), '95');
    fireEvent.press(screen.getByTestId('exercise-set-logger-commit'));
    await waitFor(async () => expect((await benchSets())[2].weightValue).toBe('95'));
    expect((await readSession())?.status).toBe('completed');
  });

  it.each([['Plank', ''], ['Hollow Hold', '5']])('logs and reopens %s with seconds, editable effort and no strength figures', async (name, weightValue) => {
    jest.replaceProperty(AppState, 'currentState', 'active');
    await seedPage(async () => {
      setAccountLocalPreferenceAccount(null, false);
      await ensureAccountLocalPreferencesLoaded();
      const db = localDatabase();
      db.update(exerciseDefinitions).set({ name, recordingMode: 'hold', spriteAnimation: 'bench' }).where(eq(exerciseDefinitions.id, BENCH_DEF)).run();
      db.update(sessionExercises).set({ name }).where(eq(sessionExercises.id, BENCH)).run();
      db.delete(exerciseSets).where(eq(exerciseSets.sessionExerciseId, BENCH)).run();
      db.insert(exerciseSets).values([
        { id: 'hold-first', sessionExerciseId: BENCH, orderIndex: 0, recordingMode: 'hold', durationSec: 30,
          repsValue: '', weightValue: weightValue || '0', setType: 'rir_2', performanceStatus: null },
        { id: 'hold-next', sessionExerciseId: BENCH, orderIndex: 1, recordingMode: 'hold', durationSec: 45,
          repsValue: '', weightValue, setType: 'rir_0', performanceStatus: 'unperformed' },
      ]).run();
      invalidateExerciseCatalogCache();
    });
    act(() => updatePreferences({ spritesEnabled: true, exerciseSpriteMode: 'mini' }));
    mockPathname = loggerPath();
    renderWithTheme(<><ExercisePageScreen sessionExerciseId={BENCH} sessionId={SESSION} /><WorkoutMiniHost /></>);
    await screen.findByTestId('exercise-set-logger-duration');
    await screen.findByTestId('workout-mini');
    expect(screen.getByTestId('exercise-set-logger-effort')).toHaveTextContent('RIR 0', { exact: false });
    expect(screen.getByLabelText('Set 2 time in seconds')).toHaveProp('value', '45');
    expect(screen.getByTestId('exercise-set-1-values')).toHaveTextContent('30 s', { exact: false });
    expect(screen.queryByTestId('exercise-records-1rm')).toBeNull();
    expect(screen.queryByTestId('exercise-set-logger-reps')).toBeNull();
    expect(screen.queryByTestId('exercise-set-logger-preview')).toBeNull();
    expect(screen.queryByTestId('exercise-set-1-1rm')).toBeNull();
    fireEvent.changeText(screen.getByTestId('exercise-set-logger-duration'), '0');
    expect(screen.getByTestId('exercise-set-logger-commit')).toBeDisabled();
    fireEvent.changeText(screen.getByTestId('exercise-set-logger-duration'), '');
    fireEvent.changeText(screen.getByTestId('exercise-set-logger-duration'), '1.5');
    expect(screen.getByTestId('exercise-set-logger-commit')).toBeDisabled();
    fireEvent.changeText(screen.getByTestId('exercise-set-logger-duration'), '301');
    expect(screen.getByText('Enter whole seconds from 1 to 300.')).toBeTruthy();
    expect(screen.getByTestId('exercise-set-logger-commit')).toBeDisabled();
    fireEvent.changeText(screen.getByTestId('exercise-set-logger-duration'), '38');
    fireEvent(screen.getByTestId('exercise-set-logger-effort'), 'longPress');
    fireEvent.press(await screen.findByTestId('exercise-effort-option-none'));
    fireEvent.press(screen.getByTestId('exercise-set-logger-commit'));
    await screen.findByTestId('exercise-set-2-open');
    expect(miniIdle()).toBeTruthy();
    expect(screen.getByTestId('exercise-set-2-values')).toHaveTextContent('38 s', { exact: false });
    expect((await benchSets())[1]).toMatchObject({ recordingMode: 'hold', durationSec: 38, repsValue: '',
      weightValue: weightValue || '0', setType: null, performanceStatus: null });
    fireEvent.press(screen.getByTestId('exercise-set-2-open'));
    expect(screen.getByTestId('exercise-set-logger-duration')).toHaveProp('value', '38');
    expect(screen.getByLabelText('Change effort, currently none')).toBeTruthy();
  });

  it('renders the default state: records collapsed, set list, logger on the current set', async () => {
    await openPage();

    expect(screen.getByTestId('exercise-page-title')).toHaveTextContent('Barbell Bench Press');
    expect(screen.getByTestId('exercise-records-max')).toHaveTextContent('Max82.5');
    expect(screen.getByTestId('exercise-records-vol')).toHaveTextContent('Vol2080');

    expect(screen.getByTestId('exercise-set-1-values')).toHaveTextContent('60.0 × 10');
    expect(screen.getByTestId('exercise-set-1-1rm')).toHaveTextContent('1RM80.8');
    expect(screen.getByTestId('exercise-set-2-toggle')).toHaveProp('accessibilityState', { checked: true });

    const logger = screen.getByTestId('exercise-set-logger');
    expect(within(logger).getByText('Set 3')).toBeTruthy();
    expect(screen.getByTestId('exercise-set-logger-weight')).toHaveProp('value', '82.5');
    expect(screen.getByTestId('exercise-set-logger-reps')).toHaveProp('value', '6');
    expect(screen.getByTestId('exercise-set-logger-effort')).toHaveTextContent('EffortRIR 1');
    expect(screen.getByTestId('exercise-set-logger-preview')).toHaveTextContent('1RM 99.3 · VOL 495');
    // The effort control leads the fields row, ahead of the narrowed weight input.
    const fields = within(logger).getAllByTestId(/^exercise-set-logger-(effort|weight|reps|commit)$/);
    expect(fields.map((node) => node.props.testID)).toEqual([
      'exercise-set-logger-effort',
      'exercise-set-logger-weight',
      'exercise-set-logger-reps',
      'exercise-set-logger-commit',
    ]);
    expect(screen.getByTestId('exercise-set-4-values')).toHaveTextContent('82.5 × 6');
    // Only the logger carries the unit label; the other set rows stay quiet.
    expect(screen.getAllByText('Weight')).toHaveLength(1);
    expect(screen.getByLabelText('Set 3 weight')).toHaveProp('value', '82.5');
  });

  it('keeps the recorder weight label for per-side exercises', async () => {
    await seedPage();
    await saveExerciseCatalogExercise({ id: BENCH_DEF, name: EXERCISE_PAGE_FIXTURE.benchExerciseName,
      loadInputMode: 'per_side_load', bodyweightContribution: 0,
      mappings: [{ muscleGroupId: 'chest', role: 'primary', weight: 1 }] });
    renderWithTheme(<ExercisePageScreen sessionExerciseId={BENCH} sessionId={SESSION} />);
    expect(await screen.findByLabelText('Set 3 weight')).toHaveProp('value', '82.5');
    expect(screen.getAllByText('Weight')).toHaveLength(1);
    expect(screen.queryByText('Weight per side · kg')).toBeNull();
    expect(screen.queryByLabelText('Set 3 weight per side in kilograms')).toBeNull();
  });

  it('edits the full target weight/rep range and still rejects invalid input', async () => {
    await openPage();
    const weight = screen.getByTestId('exercise-set-logger-weight');
    fireEvent.changeText(weight, '9999.99');
    expect(weight).toHaveProp('value', '9999.99');
    for (const invalid of ['-1', '1e3', '1.2.3']) {
      fireEvent.changeText(weight, invalid);
      expect(weight).toHaveProp('value', '9999.99');
    }
    const reps = screen.getByTestId('exercise-set-logger-reps');
    fireEvent.changeText(reps, '999');
    expect(reps).toHaveProp('value', '999');
    for (const invalid of ['1000', '-1', '1.5', 'abc']) {
      fireEvent.changeText(reps, invalid);
      expect(reps).toHaveProp('value', '999');
    }
    fireEvent.press(screen.getByTestId('exercise-set-logger-commit'));
    expect(screen.getByTestId('exercise-set-3-values')).toHaveTextContent('9999.99 × 999');
    await waitFor(async () => expect((await benchSets())[2]).toMatchObject({ weightValue: '9999.99', repsValue: '999' }));
  });

  it('scrolls Complete exercise with the page, after the set list, instead of pinning it', async () => {
    await openPage();

    // Host testIDs inside the scroll, in render (document) order.
    const scroll = screen.getByTestId('exercise-page-scroll');
    const order = scroll
      .findAll((node) => typeof node.type === 'string' && typeof node.props.testID === 'string')
      .map((node) => node.props.testID as string);
    expect(order).toContain('exercise-set-list');
    expect(order.indexOf('exercise-complete')).toBeGreaterThan(order.indexOf('exercise-set-list'));
  });

  it('animates every rep of a confirmed set above Complete exercise while the timer runs', async () => {
    await seedPage(async () => {
      await saveExerciseCatalogExercise({ id: BENCH_DEF, name: 'Barbell Bench Press', loadInputMode: 'total_load',
        spriteAnimation: 'bench', mappings: [{ muscleGroupId: 'chest', weight: 1, role: 'primary' }] });
    });
    act(() => updatePreferences({ spritesEnabled: true, exerciseSpriteMode: 'default', spritesInTimer: true }));
    await renderPage();
    const hidden = { includeHiddenElements: true };
    // Render order, hidden elements included: the set list, the sprite, then the button.
    const tree = JSON.stringify(screen.toJSON());
    const at = (testID: string) => tree.indexOf(`"testID":"${testID}"`);
    expect(at('exercise-page-sprite-replay')).toBeGreaterThan(at('exercise-set-list'));
    expect(at('exercise-set-list')).toBeGreaterThan(-1);
    expect(at('exercise-complete')).toBeGreaterThan(at('exercise-page-sprite-replay'));

    jest.useFakeTimers();
    fireEvent(screen.getByTestId('exercise-set-logger-header'), 'accessibilityAction', {
      nativeEvent: { actionName: 'confirm' },
    });
    await screen.findByTestId('rest-timer-countdown');
    expect(screen.UNSAFE_getByType(RoutineFrame).props).toMatchObject({ clip: 'bench/rep', repeat: 6 });
    // The overview's Bottom sprite replays this set and the logger's reaction: 82.5 × 6 takes no record, so none.
    expect(lastLoggedSet(SESSION)).toMatchObject({ setId: `${BENCH}_set_3`, outcome: null });
    expect(screen.getByTestId('exercise-page-sprite-replay')).toBeTruthy();
    expect(screen.queryByTestId('rest-timer-sprite', hidden)).toBeNull();

    const repMs = clipById('bench/rep').keyframes.length * 1000 / SPRITE_FPS;
    // The routine player bridges from the waiting bench pose into the first rep.
    const bridgeMs = bridge(clipById('bench/waiting').keyframes[0], clipById('bench/rep').keyframes[0]).length * 1000 / SPRITE_FPS;
    act(() => { jest.advanceTimersByTime(repMs * 5); });
    expect(screen.UNSAFE_getByType(RoutineFrame).props.clip).toBe('bench/rep');
    act(() => { jest.advanceTimersByTime(repMs + bridgeMs); });
    expect(screen.UNSAFE_getByType(RoutineFrame).props.clip).toBe('bench/waiting');

    act(() => updatePreferences({ exerciseSpriteMode: 'off' }));
    expect(screen.queryByTestId('exercise-page-sprite', hidden)).toBeNull();
    expect(screen.getByTestId('rest-timer-sprite', hidden)).toBeTruthy();
  });

  // [[sprites.settings]]: the Reps slider sets how many reps BoGa plays on the
  // Default logger and on Geezer; As logged plays the set's own.
  it.each([[0, 6], [1, 1], [10, 10]])('plays a confirmed 6-rep set on the Default logger as %i reps → %i', async (setting, played) => {
    await seedPage(async () => {
      await saveExerciseCatalogExercise({ id: BENCH_DEF, name: 'Barbell Bench Press', loadInputMode: 'total_load',
        spriteAnimation: 'bench', mappings: [{ muscleGroupId: 'chest', weight: 1, role: 'primary' }] });
    });
    act(() => updatePreferences({ spritesEnabled: true, exerciseSpriteMode: 'default', spriteReps: setting }));
    await renderPage();
    jest.useFakeTimers();
    fireEvent(screen.getByTestId('exercise-set-logger-header'), 'accessibilityAction', { nativeEvent: { actionName: 'confirm' } });
    await screen.findByTestId('rest-timer-countdown');
    expect(screen.UNSAFE_getByType(RoutineFrame).props).toMatchObject({ clip: 'bench/rep', repeat: played });
  });

  it.each([[0, 3], [1, 1], [10, 10]])('plays a confirmed 3-rep set on Geezer as %i reps → %i', async (setting, played) => {
    jest.replaceProperty(AppState, 'currentState', 'active');
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(false);
    await seedMiniBench();
    act(() => updatePreferences({ spritesEnabled: true, exerciseSpriteMode: 'mini', spriteReps: setting }));
    mockPathname = loggerPath();
    jest.useFakeTimers();
    renderWithTheme(<><ExercisePageScreen sessionExerciseId={BENCH} sessionId={SESSION} /><WorkoutMiniHost /></>);
    await screen.findByLabelText('Geezer, Barbell Bench Press');
    await act(async () => {});
    fireEvent.changeText(screen.getByTestId('exercise-set-logger-reps'), '3');
    fireEvent.press(screen.getByTestId('exercise-set-logger-commit'));
    await act(async () => {});
    expect(geezerFrame()).toMatchObject({ clip: 'bench/rep', repeat: played });
  });

  it('sleeps the Idle setting\'s time after the last set whatever the title-bar rest timer does, and wakes when the logger is touched', async () => {
    await seedMiniBench();
    act(() => updatePreferences({ spritesEnabled: true, exerciseSpriteMode: 'default', spritesInTimer: false, timerInTitleBar: true }));
    recordActivity(SESSION, Date.now() - 60_000);
    await renderPage();

    act(() => startRestTimer(SESSION, 90));
    expect(screen.UNSAFE_getByType(RoutineFrame).props.clip).toBe('bench/waiting');
    expect(screen.queryByTestId('rest-timer-countdown')).toBeNull();
    // The default Idle: asleep 5 minutes after the last set, the rest running or not.
    act(() => recordActivity(SESSION, Date.now() - 299_000));
    expect(screen.UNSAFE_getByType(RoutineFrame).props.clip).not.toBe('asleep');
    act(() => recordActivity(SESSION, Date.now() - 300_000));
    expect(screen.UNSAFE_getByType(RoutineFrame).props.clip).toBe('asleep');
    act(() => startRestTimer(SESSION, 90, Date.now() - 181_000));
    expect(screen.UNSAFE_getByType(RoutineFrame).props.clip).toBe('asleep');
    fireEvent(screen.getByTestId('exercise-page-scroll'), 'touchStart');
    // Awake, and up beside the bench until the next rep.
    expect(screen.UNSAFE_getByType(RoutineFrame).props.clip).toBe('standing');
  });

  it('highlights only records: today\'s top set stays plain, a record weight and 1RM take `record`', async () => {
    await openPage();

    const styleOf = (element: ReturnType<typeof screen.getByTestId>) => StyleSheet.flatten(element.props.style);
    const figure = (row: number, column: '1rm' | 'vol', value: string) =>
      styleOf(within(screen.getByTestId(`exercise-set-${row}-${column}`)).getByText(value));

    // 80 × 8 is today's top weight, 1RM and volume, and ties the 1RM record: no emphasis.
    expect(styleOf(screen.getByTestId('exercise-set-2-values'))).toMatchObject({ fontWeight: '500' });
    expect(styleOf(screen.getByTestId('exercise-set-2-values')).color).not.toBe(themeRoles.record);
    expect(figure(2, '1rm', '102.1')).toMatchObject({ fontWeight: '500', color: themeRoles.ink });
    expect(figure(2, 'vol', '640')).toMatchObject({ fontWeight: '500', color: themeRoles.inkMuted });

    // 90 × 6 beats the 82.5 weight and 102.1 1RM records; its volume is never a record.
    fireEvent.changeText(screen.getByTestId('exercise-set-logger-weight'), '90');
    fireEvent.press(screen.getByTestId('exercise-set-logger-commit'));
    await waitFor(() => expect(screen.getByTestId('exercise-set-3-values')).toHaveTextContent('90.0 × 6'));

    expect(styleOf(screen.getByTestId('exercise-set-3-values'))).toMatchObject({
      fontWeight: '700',
      color: themeRoles.record,
    });
    expect(figure(3, '1rm', '108.3')).toMatchObject({ fontWeight: '700', color: themeRoles.record });
    expect(figure(3, 'vol', '540')).toMatchObject({ fontWeight: '500', color: themeRoles.inkMuted });

    // The set list's band reads the session card's words: one set, both records.
    expect(screen.getByTestId('exercise-record-band-1')).toHaveTextContent('New 1RM · 108.3 + top weight90.0 × 6');
  });

  it('keeps each swipe symbol inside the edge the 36pt trigger exposes', async () => {
    await openPage();
    // A typed entry makes the drop available, so both sides are offered.
    fireEvent.changeText(screen.getByTestId('exercise-set-logger-weight'), '90');

    for (const [side, edge] of [['right', 'left'], ['left', 'right']] as const) {
      const underlay = screen.getByTestId(`exercise-set-swipe-3-${side}`);
      expect(StyleSheet.flatten(underlay.props.style)).toMatchObject({ [edge]: 0 });
      const style = StyleSheet.flatten(
        screen.getByTestId(`exercise-set-swipe-3-${side}-symbols`).props.style
      );
      expect(style).toMatchObject({ [edge]: 0, alignItems: 'center' });
      expect(style[edge === 'left' ? 'right' : 'left']).toBeUndefined();
      // The whole glyph must clear the foreground by the trigger, independent
      // of row width — past it the drag only resists.
      expect((style.width - uiIconSize.md) / 2).toBeGreaterThanOrEqual(0);
      expect((style.width + uiIconSize.md) / 2).toBeLessThanOrEqual(36);
    }
    // Each side carries its symbol once per ground, the two cross-fading.
    expect(swipeSymbols(3, 'right')).toEqual(['check', 'check']);
    expect(swipeSymbols(3, 'left')).toEqual(['x', 'x']);
  });

  it('offers each swipe side, and its accessibility action, only when it would change the row', async () => {
    await openPage();
    const actions = () =>
      (screen.getByTestId('exercise-set-logger-header').props.accessibilityActions as { name: string }[])
        .map((action) => action.name);

    // Untouched planned set: its plan confirms, and the row can be dropped, so
    // both sides are mounted.
    expect(swipeSymbols(3, 'right')).toEqual(['check', 'check']);
    expect(swipeSymbols(3, 'left')).toEqual(['x', 'x']);
    expect(actions()).toEqual(['confirm', 'discard']);

    // Invalid reps: droppable, not confirmable.
    fireEvent.changeText(screen.getByTestId('exercise-set-logger-reps'), '0');
    await waitFor(() => expect(swipeSymbols(3, 'left')).toEqual(['x', 'x']));
    expect(screen.queryByTestId('exercise-set-swipe-3-right')).toBeNull();
    expect(actions()).toEqual(['discard']);
  });

  it('confirms the in-progress set from the swipe action, advancing like the tick', async () => {
    await openPage();

    // The logger is the open cursor row; its accessibility actions are the
    // non-gesture path of the swipes (`ux-rules.md` "Swipes on the exercise page"), exposed on its
    // accessible header.
    const header = screen.getByTestId('exercise-set-logger-header');
    expect(header).toHaveProp('accessible', true);
    fireEvent(header, 'accessibilityAction', {
      nativeEvent: { actionName: 'confirm' },
    });

    await waitFor(async () =>
      expect((await benchSets())[2]).toMatchObject({ weightValue: '82.5', repsValue: '6', performanceStatus: null })
    );
    // The cursor moved on: the logger — and with it the confirming swipe —
    // now sits on set 4, while set 3 keeps only its removing swipe.
    await waitFor(() =>
      expect(within(screen.getByTestId('exercise-set-logger-header')).getByText('Set 4')).toBeTruthy()
    );
    expect(swipeSymbols(4, 'right')).toEqual(['check', 'check']);
    expect(screen.queryByTestId('exercise-set-swipe-3-right')).toBeNull();
    expect(swipeSymbols(3, 'left')).toEqual(['x', 'x']);
  });

  it('confirming the last set from the swipe action adds the next one, ready in the logger', async () => {
    await openPage();

    // Confirm sets 3 and 4 through the logger's action; the logger follows the
    // cursor, leaving set 5 the in-progress one.
    fireEvent(screen.getByTestId('exercise-set-logger-header'), 'accessibilityAction', {
      nativeEvent: { actionName: 'confirm' },
    });
    await waitFor(async () => expect((await benchSets())[2]?.performanceStatus).toBeNull());
    fireEvent(screen.getByTestId('exercise-set-logger-header'), 'accessibilityAction', {
      nativeEvent: { actionName: 'confirm' },
    });
    await waitFor(async () => expect((await benchSets())[3]?.performanceStatus).toBeNull());

    fireEvent(screen.getByTestId('exercise-set-logger-header'), 'accessibilityAction', {
      nativeEvent: { actionName: 'confirm' },
    });

    // The deterministic continuation of confirming the last set is Add set:
    // a fresh unperformed row with the copied values, open in the logger.
    await waitFor(async () => expect(await benchSets()).toHaveLength(6));
    expect((await benchSets())[5]).toMatchObject({
      weightValue: '85',
      repsValue: '5',
      performanceStatus: 'unperformed',
    });
    expect(screen.getByTestId('exercise-set-swipe-6')).toBeTruthy();
  });

  it('drops a planned set by removing it, dismissing the keyboard and navigating nowhere', async () => {
    await openPage();
    const dismiss = jest.spyOn(Keyboard, 'dismiss');

    fireEvent.changeText(screen.getByTestId('exercise-set-logger-weight'), '90');
    fireEvent(screen.getByTestId('exercise-set-logger-header'), 'accessibilityAction', {
      nativeEvent: { actionName: 'discard' },
    });

    // The planned row is gone from the draft, the typed entry with it; the
    // logger falls back to the next planned row and nothing navigated.
    expect(dismiss).toHaveBeenCalled();
    await waitFor(async () => expect(await benchSets()).toHaveLength(4));
    await waitFor(() =>
      expect(screen.getByTestId('exercise-set-logger-weight').props.value).toBe('82.5')
    );
    expect(mockRouter.back).not.toHaveBeenCalled();
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it('drops an ad-hoc set by removing it, the logger falling back to the cursor', async () => {
    await openPage();

    // Add set opens Set 6, ad hoc, with the copied values.
    fireEvent.press(screen.getByTestId('exercise-add-set'));
    await waitFor(async () => expect(await benchSets()).toHaveLength(6));
    expect(within(screen.getByTestId('exercise-set-logger-header')).getByText('Set 6')).toBeTruthy();

    fireEvent(screen.getByTestId('exercise-set-logger-header'), 'accessibilityAction', {
      nativeEvent: { actionName: 'discard' },
    });

    await waitFor(async () => expect(await benchSets()).toHaveLength(5));
    expect(screen.queryByTestId('exercise-set-6')).toBeNull();
    expect(within(screen.getByTestId('exercise-set-logger-header')).getByText('Set 3')).toBeTruthy();
    expect(mockRouter.back).not.toHaveBeenCalled();
  });

  it('carries the confirming swipe on the open row only, the removing one on every row', async () => {
    await openPage();

    // Set 3 is the cursor; tapping Set 4's body opens it in the logger.
    fireEvent.press(screen.getByTestId('exercise-set-4-open'));
    await waitFor(() =>
      expect(within(screen.getByTestId('exercise-set-logger-header')).getByText('Set 4')).toBeTruthy()
    );
    expect(swipeSymbols(4, 'right')).toEqual(['check', 'check']);
    // Only the open row confirms by swipe. Every row drops from its own row,
    // the confirmed Set 1 and the planned Set 3 alike.
    expect(screen.queryByTestId('exercise-set-swipe-3-right')).toBeNull();
    expect(swipeSymbols(1, 'left')).toEqual(['x', 'x']);
    expect(rowActionNames(1)).toEqual(['discard']);
    expect(swipeSymbols(3, 'left')).toEqual(['x', 'x']);
    expect(rowActionNames(3)).toEqual(['discard']);

    // Confirming the open row commits Set 4, leaving Set 3 as it was.
    fireEvent(screen.getByTestId('exercise-set-logger-header'), 'accessibilityAction', {
      nativeEvent: { actionName: 'confirm' },
    });
    await waitFor(async () => expect((await benchSets())[3]?.performanceStatus).toBeNull());
    expect((await benchSets())[2]?.performanceStatus).toBe('planned');
    expect(await benchSets()).toHaveLength(5);
  });

  it('removes a confirmed set from its own row, so a finished list stays editable', async () => {
    await openPage();
    // With every set confirmed there is no row open, so no logger: the
    // removing swipe is the only way left to drop a set.
    await confirmEveryPlannedSet();
    expect(screen.queryByTestId('exercise-set-logger')).toBeNull();

    fireEvent(screen.getByTestId('exercise-set-2-open'), 'accessibilityAction', {
      nativeEvent: { actionName: 'discard' },
    });

    await waitFor(async () => expect((await benchSets()).map((set) => set.repsValue)).toEqual(['10', '6', '6', '5']));
    expect(mockRouter.back).not.toHaveBeenCalled();
  });

  it('measures a completed session being edited against the sessions before it only', async () => {
    await seedPage();
    // The older history session is edited; the newer one came after it, so
    // nothing counts yet, as on the session view's record band.
    renderWithTheme(<ExercisePageScreen sessionExerciseId={`${OLDER_HISTORY}_bench`} sessionId={OLDER_HISTORY} />);
    await screen.findByTestId('exercise-page');

    fireEvent.press(screen.getByTestId('exercise-records-toggle'));
    expect(await screen.findByTestId('exercise-records-empty')).toHaveTextContent(
      'No completed sessions with this exercise yet.'
    );
  });

  it('edits an exercise of a completed session, writing it back as completed with its times', async () => {
    await seedPage();
    const before = await readSession(NEWER_HISTORY);
    // The newer completed session is being edited; its own sets are not its
    // records' baseline, so the older one holds every record: 80 × 7 → 1RM 99.2.
    await renderPage({ sessionId: NEWER_HISTORY, sessionExerciseId: `${NEWER_HISTORY}_bench`, record: '1RM99.2' });
    expect(screen.getByTestId('exercise-records-max')).toHaveTextContent('Max80.0');

    fireEvent.press(screen.getByTestId('exercise-add-set'));

    await waitFor(async () => expect(await benchSets(NEWER_HISTORY, `${NEWER_HISTORY}_bench`)).toHaveLength(5));
    const after = await readSession(NEWER_HISTORY);
    expect(after).toMatchObject({
      status: 'completed',
      startedAt: before!.startedAt,
      completedAt: before!.completedAt,
    });
  });

  it('logs the current set with the tick and moves the logger to the next one, saving only its own exercise', async () => {
    await openPage();
    const squatBefore = (await readSession())!.exercises.find((exercise) => exercise.id === SQUAT);

    fireEvent.changeText(screen.getByTestId('exercise-set-logger-reps'), '5');
    fireEvent.press(screen.getByTestId('exercise-set-logger-commit'));

    await waitFor(async () =>
      expect((await benchSets())[2]).toMatchObject({
        weightValue: '82.5',
        repsValue: '5',
        setType: 'rir_1',
        performanceStatus: null,
        // The plan it was logged against stays with the row.
        plannedRepsValue: '6',
      })
    );
    const after = (await readSession())!;
    expect(after.exercises.map((exercise) => exercise.id)).toEqual([BENCH, SQUAT]);
    expect(after.exercises.find((exercise) => exercise.id === SQUAT)).toEqual(squatBefore);
    expect(screen.getByTestId('exercise-set-3-values')).toHaveTextContent('82.5 × 5');
    expect(within(screen.getByTestId('exercise-set-logger')).getByText('Set 4')).toBeTruthy();
  });

  // Typing waits for the 3 s debounce, and leaving the page writes what is still pending.
  it('saves typed values after the debounce, and flushes pending typing when the page goes', async () => {
    await openPage();
    jest.useFakeTimers();
    try {
      fireEvent.changeText(screen.getByTestId('exercise-set-logger-reps'), '4');
      await act(async () => {
        jest.advanceTimersByTime(2_900);
      });
      expect((await benchSets())[2]).toMatchObject({ repsValue: '', performanceStatus: 'planned' });
      await act(async () => {
        jest.advanceTimersByTime(200);
      });
      await waitFor(async () =>
        expect((await benchSets())[2]).toMatchObject({ repsValue: '4', performanceStatus: 'planned' })
      );

      fireEvent.changeText(screen.getByTestId('exercise-set-logger-reps'), '3');
      screen.unmount();
      await act(async () => {
        await Promise.resolve();
      });
      await waitFor(async () =>
        expect((await benchSets())[2]).toMatchObject({ repsValue: '3', performanceStatus: 'planned' })
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps the tick disabled until the values are a valid set', async () => {
    await openPage();
    const before = await setStates();

    fireEvent.changeText(screen.getByTestId('exercise-set-logger-reps'), '');
    const commit = screen.getByTestId('exercise-set-logger-commit');
    expect(commit).toHaveProp('accessibilityState', { disabled: true });
    fireEvent.press(commit);
    expect(await setStates()).toEqual(before);
  });

  // The tick's shape carries the open set's state, like the row glyph: a ring
  // until the set is performed, a filled disc once it is, a faint ring while invalid.
  it('draws the tick as an accent ring, a filled disc once performed, a faint ring while invalid', async () => {
    await openPage();
    const tick = () => StyleSheet.flatten(screen.getByTestId('exercise-set-logger-commit').props.style);
    // The check's stroke: it must stay visible on each ground.
    const checkColour = () =>
      screen.getByTestId('exercise-set-logger-commit-icon', { includeHiddenElements: true }).findAll((node) => node.props.d !== undefined && node.props.stroke !== undefined)[0]?.props.stroke;

    // Set 3 is not performed yet.
    expect(tick()).toMatchObject({ borderColor: themeRoles.accent, borderWidth: 2 });
    expect(tick().backgroundColor).toBeUndefined();
    expect(checkColour()).toBe(themeRoles.accent);

    fireEvent.changeText(screen.getByTestId('exercise-set-logger-reps'), '');
    expect(tick()).toMatchObject({ borderColor: themeRoles.inkFaint, borderWidth: 2 });
    expect(tick().backgroundColor).toBeUndefined();
    expect(checkColour()).toBe(themeRoles.inkFaint);

    // Set 1 is performed: reopening it shows the filled disc.
    fireEvent.press(screen.getByTestId('exercise-set-1-open'));
    expect(within(screen.getByTestId('exercise-set-logger')).getByText('Set 1')).toBeTruthy();
    expect(tick()).toMatchObject({ backgroundColor: themeRoles.accent });
    expect(tick().borderWidth).toBeUndefined();
    expect(checkColour()).toBe(themeRoles.onAccent);
  });

  it('previews the other tick state while the tick is held', async () => {
    await openPage();
    const commit = () => screen.getByTestId('exercise-set-logger-commit');
    const tick = () => StyleSheet.flatten(commit().props.style);
    const checkColour = () =>
      screen.getByTestId('exercise-set-logger-commit-icon', { includeHiddenElements: true }).findAll((node) => node.props.d !== undefined && node.props.stroke !== undefined)[0]?.props.stroke;
    // Drive Pressability's responder: a grant presses in, a terminate releases without committing.
    const responderEvent = () => ({ persist: () => undefined, nativeEvent: { timestamp: Date.now() } });
    const hold = () => fireEvent(commit(), 'responderGrant', responderEvent());
    const release = () => fireEvent(commit(), 'responderTerminate', responderEvent());

    // Set 3 is not performed: held, the ring fills.
    hold();
    expect(tick()).toMatchObject({ backgroundColor: themeRoles.accent });
    expect(checkColour()).toBe(themeRoles.onAccent);
    release();
    // Pressability holds the pressed look for its minimum press duration.
    await waitFor(() => expect(tick().backgroundColor).toBeUndefined());
    expect(checkColour()).toBe(themeRoles.accent);

    // Set 1 is performed: held, the disc empties to a ring.
    fireEvent.press(screen.getByTestId('exercise-set-1-open'));
    hold();
    expect(tick()).toMatchObject({ borderColor: themeRoles.accent, borderWidth: 2 });
    expect(tick().backgroundColor).toBeUndefined();
    expect(checkColour()).toBe(themeRoles.accent);
  });

  it('picks an effort from the sheet', async () => {
    await openPage();

    fireEvent(screen.getByTestId('exercise-set-logger-effort'), 'longPress');
    const sheet = await screen.findByTestId('exercise-effort-sheet');
    expect(within(sheet).getByTestId('exercise-effort-option-rir_1')).toHaveProp('accessibilityState', {
      selected: true,
      disabled: false,
    });
    fireEvent.press(within(sheet).getByTestId('exercise-effort-option-rir_0'));

    await waitFor(async () =>
      expect((await benchSets())[2]).toMatchObject({ setType: 'rir_0', performanceStatus: 'planned' })
    );
    expect(screen.getByTestId('exercise-set-logger-effort')).toHaveTextContent('EffortRIR 0');
  });

  it('preserves hidden prescribed effort while updating the mounted picker and cycle', async () => {
    await openPage();
    const saved = await benchSets();
    expect(saved[2].plannedSetType).toBe('rir_1');
    act(() => updatePreferences({ displayEfforts: ['warm_up', 'unspecified', 'rir_4', 'rir_0'] }));
    expect(screen.getByTestId('exercise-set-logger-effort')).toHaveTextContent('EffortRIR 1');
    expect((await benchSets())[2]).toMatchObject(saved[2]);
    fireEvent(screen.getByTestId('exercise-set-logger-effort'), 'longPress');
    expect(screen.queryByTestId('exercise-effort-option-rir_1')).toBeNull();
    expect(screen.getByTestId('exercise-effort-option-rir_4')).toBeTruthy();
    fireEvent.press(screen.getByTestId('exercise-effort-sheet-backdrop', { includeHiddenElements: true }));
    fireEvent.press(screen.getByTestId('exercise-set-logger-effort'));
    expect(screen.getByLabelText('Change effort, currently W-Up')).toBeTruthy();
    fireEvent.press(screen.getByTestId('exercise-set-logger-effort'));
    fireEvent.press(screen.getByTestId('exercise-set-logger-effort'));
    expect(screen.getByLabelText('Change effort, currently RIR 4')).toBeTruthy();
    // Historical records remain based on every confirmed non-warm-up set.
    fireEvent.press(screen.getByTestId('exercise-records-toggle'));
    expect(screen.getByTestId('exercise-record-vol')).toHaveTextContent(/Vol2080.*4 sets/);
    expect(screen.getByTestId('exercise-record-1rm')).toHaveTextContent(/^1RM102\.1/);
    await waitFor(async () => expect((await benchSets())[2].setType).toBe('rir_4'));
  });

  it.each([
    ['technique', 'Technique', 'Tech', 'Tech'],
    ['cooldown', 'Cooldown', 'CD', 'Cooldown'],
    ['rehab', 'Rehab', 'Rehab', 'Rehab'],
  ])('shows the %s logger and row labels and keeps its full accessible and picker names', async (setType, fullLabel, compactLabel, rowLabel) => {
    await openPage();
    fireEvent(screen.getByTestId('exercise-set-logger-effort'), 'longPress');
    const option = await screen.findByTestId(`exercise-effort-option-${setType}`);
    expect(option).toHaveTextContent(fullLabel);
    fireEvent.press(option);

    expect(screen.getByTestId('exercise-set-logger-effort')).toHaveTextContent(`Effort${compactLabel}`);
    expect(screen.getByLabelText(`Change effort, currently ${fullLabel}`)).toBeTruthy();
    await waitFor(async () => expect((await benchSets())[2].setType).toBe(setType));

    fireEvent.press(screen.getByTestId('exercise-set-1-open'));
    const closedRow = within(screen.getByTestId('exercise-set-3'));
    expect(closedRow.getByText(rowLabel)).toBeTruthy();
    expect(closedRow.getByRole('button', { name: new RegExp(`^Set 3, ${fullLabel},`) })).toBeTruthy();
  });

  it('cycles effort in descending RIR order, including blank, and persists the selection', async () => {
    await openPage();
    for (const label of ['RIR 0', 'Technique', 'Cooldown', 'Rehab', 'W-Up', 'none', 'RIR 4', 'RIR 3', 'RIR 2', 'RIR 1']) {
      fireEvent.press(screen.getByTestId('exercise-set-logger-effort'));
      expect(screen.getByLabelText(`Change effort, currently ${label}`)).toBeTruthy();
    }
    fireEvent(screen.getByTestId('exercise-set-logger-effort'), 'longPress');
    fireEvent.press(await screen.findByTestId('exercise-effort-option-rir_3'));
    await waitFor(async () => expect((await benchSets())[2].setType).toBe('rir_3'));
    fireEvent(screen.getByTestId('exercise-set-logger-effort'), 'longPress');
    fireEvent.press(await screen.findByTestId('exercise-effort-option-none'));
    expect(screen.getByLabelText('Change effort, currently none')).toBeTruthy();
    await waitFor(async () => expect((await benchSets())[2].setType).toBeNull());
  });

  it('shows Records and Last from completed history, the active session excluded', async () => {
    await openPage();

    fireEvent.press(screen.getByTestId('exercise-records-toggle'));
    // The newer session holds the 1RM (80 × 8) and heaviest weight; the older one the
    // volume, working sets only (its 60 × 8 warm-up is left out).
    expect(screen.getByTestId('exercise-record-1rm')).toHaveTextContent(new RegExp(`^1RM102\\.1${DATE} · 80\\.0 × 8$`));
    expect(screen.getByTestId('exercise-record-max')).toHaveTextContent(new RegExp(`^Max82\\.5${DATE} · 6 reps$`));
    expect(screen.getByTestId('exercise-record-vol')).toHaveTextContent(new RegExp(`^Vol2080${DATE} · 4 sets$`));

    fireEvent.press(screen.getByTestId('exercise-records-view-last'));
    const last = screen.getByTestId('exercise-records-last');
    expect(within(last).getByText('1RM 102.1 · VOL 1775')).toBeTruthy();
    // Working sets only in the figures; the warm-up keeps its line (and its 1RM).
    expect(screen.getByTestId('exercise-records-last-set-0')).toHaveTextContent(/^W-Up60\.0 × 10/);
    expect(screen.getByTestId('exercise-records-last-set-3')).toHaveTextContent(/^RIR 082\.5 × 6/);

    fireEvent.press(screen.getByRole('button', { name: 'Open exercise progress' }));
    expect(screen.getByTestId('exercise-records-progress')).toHaveTextContent('Progress');
    expect(mockRouter.push).toHaveBeenCalledWith(`/progress-history?exerciseDefinitionId=${BENCH_DEF}`);
  });

  it('opens Progress on all gyms even when the active session has a gym', async () => {
    await seedPage(() => atGym('gym-downtown', 'Downtown', [SESSION]));
    await renderPage();

    fireEvent.press(screen.getByTestId('exercise-records-progress'));
    expect(mockRouter.push).toHaveBeenCalledWith(`/progress-history?exerciseDefinitionId=${BENCH_DEF}`);
  });

  it('leaves the records panel collapsed or expanded when switching Records and Last', async () => {
    await openPage();

    // Collapsed: the row sums up Records, then Last, and stays collapsed.
    expect(screen.getByTestId('exercise-records-1rm')).toHaveTextContent('1RM102.1');
    expect(screen.getByTestId('exercise-records-max')).toHaveTextContent('Max82.5');
    expect(screen.getByTestId('exercise-records-vol')).toHaveTextContent('Vol2080');
    fireEvent.press(screen.getByTestId('exercise-records-view-last'));
    expect(screen.getByTestId('exercise-records-collapsed')).toBeTruthy();
    expect(screen.getByTestId('exercise-records-1rm')).toHaveTextContent('1RM102.1');
    expect(screen.getByTestId('exercise-records-max')).toHaveTextContent('Max82.5');
    expect(screen.getByTestId('exercise-records-vol')).toHaveTextContent('Vol1775');
    expect(screen.queryByTestId('exercise-records-last')).toBeNull();
    expect(screen.getByTestId('exercise-records-view-last')).toBeSelected();

    // Expanded: switching views keeps it expanded.
    fireEvent.press(screen.getByTestId('exercise-records-toggle'));
    expect(screen.getByTestId('exercise-records-last')).toBeTruthy();
    fireEvent.press(screen.getByTestId('exercise-records-view-records'));
    expect(screen.getByTestId('exercise-records-list')).toBeTruthy();
    fireEvent.press(screen.getByTestId('exercise-records-view-last'));
    expect(screen.getByTestId('exercise-records-last')).toBeTruthy();
    expect(screen.queryByTestId('exercise-records-collapsed')).toBeNull();
  });

  it('performs a planned set from its glyph and un-performs it again', async () => {
    await openPage();

    fireEvent.press(screen.getByTestId('exercise-set-5-toggle'));
    await waitFor(async () =>
      expect((await benchSets())[4]).toMatchObject({ weightValue: '85', performanceStatus: null })
    );
    fireEvent.press(screen.getByTestId('exercise-set-5-toggle'));
    await waitFor(async () => expect((await benchSets())[4]?.performanceStatus).toBe('planned'));
  });

  it('adds a set copying the last one', async () => {
    await openPage();

    fireEvent.press(screen.getByTestId('exercise-add-set'));
    await waitFor(async () => expect(await benchSets()).toHaveLength(6));
    expect((await benchSets())[5]).toMatchObject({
      weightValue: '85',
      repsValue: '5',
      performanceStatus: 'unperformed',
    });
    expect(within(screen.getByTestId('exercise-set-logger')).getByText('Set 6')).toBeTruthy();
  });

  it.each(['add', 'swipe'] as const)('uses visible default effort for a new set through %s', async (action) => {
    await openPage();
    fireEvent.press(screen.getByTestId('exercise-add-set'));
    await waitFor(async () => expect(await benchSets()).toHaveLength(6));
    fireEvent(screen.getByTestId('exercise-set-logger-effort'), 'longPress');
    fireEvent.press(await screen.findByTestId('exercise-effort-option-rir_3'));
    await waitFor(async () => expect((await benchSets())[5].setType).toBe('rir_3'));
    act(() => updatePreferences({ displayEfforts: ['warm_up', 'unspecified', 'rir_4', 'rir_2', 'rir_0'] }));
    if (action === 'add') fireEvent.press(screen.getByTestId('exercise-add-set'));
    else fireEvent(screen.getByTestId('exercise-set-logger-header'), 'accessibilityAction', {
      nativeEvent: { actionName: 'confirm' },
    });
    await waitFor(async () => expect(await benchSets()).toHaveLength(7));
    const saved = await benchSets();
    expect(saved[5].setType).toBe('rir_3');
    expect(saved[6]).toMatchObject({ setType: 'rir_2', performanceStatus: 'unperformed' });
    expect(screen.getByLabelText('Change effort, currently RIR 2')).toBeTruthy();
  });

  it('uses the first visible choice when inherited effort has no harder visible RIR', async () => {
    await openPage();
    act(() => updatePreferences({ displayEfforts: ['rir_4', 'rir_2'] }));
    fireEvent.press(screen.getByTestId('exercise-add-set'));
    await waitFor(async () => expect(await benchSets()).toHaveLength(6));
    expect((await benchSets())[5].setType).toBe('rir_4');
    expect(screen.getByLabelText('Change effort, currently RIR 4')).toBeTruthy();
  });

  it('warns before Complete removes the sets that were not confirmed, then goes back', async () => {
    await openPage();
    const before = await setStates();

    fireEvent.press(screen.getByTestId('exercise-complete'));
    expect(Alert.alert).toHaveBeenCalledWith(
      'Complete exercise?',
      '3 unfinished sets will be removed.',
      expect.any(Array)
    );

    pressAlertButton('Cancel');
    expect(await setStates()).toEqual(before);

    fireEvent.press(screen.getByTestId('exercise-complete'));
    pressAlertButton('Complete');
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    // The exercise keeps exactly the two sets that were performed; the three
    // planned rows the alert named are gone from the draft.
    await waitFor(async () =>
      expect((await benchSets()).map((row) => [row.id, row.repsValue])).toEqual([
        ['maestro_exercise_page_bench_set_1', '10'],
        ['maestro_exercise_page_bench_set_2', '8'],
      ])
    );
  });

  it('completes without asking when nothing unfinished holds a value', async () => {
    await openPage();
    await confirmEveryPlannedSet();

    fireEvent.press(screen.getByTestId('exercise-complete'));
    expect(Alert.alert).not.toHaveBeenCalled();
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    expect(await benchSets()).toHaveLength(5);
  });

  it('goes back without touching set states', async () => {
    await openPage();
    const before = await setStates();

    fireEvent.press(screen.getByTestId('exercise-page-back'));
    expect(mockRouter.back).toHaveBeenCalled();
    expect(await setStates()).toEqual(before);
  });

  it('dismisses the Android keyboard before opening exercise options and keeps the entered reps', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const dismiss = jest.spyOn(Keyboard, 'dismiss');
    await openPage();
    fireEvent.changeText(screen.getByTestId('exercise-set-logger-reps'), '5');

    fireEvent.press(screen.getByTestId('exercise-page-options'));

    expect(dismiss).toHaveBeenCalledTimes(1);
    await screen.findByTestId('exercise-options-sheet');
    expect(screen.getByTestId('exercise-set-logger-reps', { includeHiddenElements: true })).toHaveProp('value', '5');
  });

  it('removes the exercise from the session after confirmation', async () => {
    await openPage();

    fireEvent.press(screen.getByTestId('exercise-page-options'));
    const sheet = await screen.findByTestId('exercise-options-sheet');
    expect(within(sheet).getByText('Edit exercise')).toBeTruthy();
    expect(within(sheet).getByText('Swap exercise')).toBeTruthy();
    fireEvent.press(within(sheet).getByTestId('exercise-options-remove'));

    expect(Alert.alert).toHaveBeenCalledWith(
      'Remove from session?',
      'Barbell Bench Press and its 5 sets will be removed from this session.',
      expect.any(Array)
    );
    pressAlertButton('Remove');
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    await waitFor(async () =>
      expect((await readSession())?.exercises.map((exercise) => exercise.id)).toEqual([SQUAT])
    );
  });

  it('opens the exercise editor page from Edit exercise, and a rename there renames the page', async () => {
    await seedPage();
    mockRouter.push.mockImplementation((href: unknown) => exerciseEditorPage.push(href));
    mockRouter.back.mockImplementation(() => exerciseEditorPage.back());
    renderWithTheme(
      <WithExerciseEditorPage>
        <ExercisePageScreen sessionExerciseId={BENCH} sessionId={SESSION} />
      </WithExerciseEditorPage>
    );
    await waitFor(() => expect(screen.getByTestId('exercise-records-1rm')).toHaveTextContent('1RM102.1'));

    fireEvent.press(screen.getByTestId('exercise-page-options'));
    fireEvent.press(await screen.findByTestId('exercise-options-edit'));
    // The editor opens after the page's pending edits are written.
    await waitFor(() =>
      expect(mockRouter.push).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`^/exercise-edit\\?exerciseDefinitionId=${BENCH_DEF}&request=`)))
    );
    expect(screen.queryByTestId('exercise-options-sheet')).toBeNull();

    fireEvent.changeText(await screen.findByTestId('exercise-editor-name-input'), 'Paused Bench Press');
    await act(async () => fireEvent.press(screen.getByLabelText('Save exercise definition')));

    await waitForGone(() => screen.queryByTestId('exercise-editor'));
    await waitFor(() => expect(screen.getByTestId('exercise-page-title')).toHaveTextContent('Paused Bench Press'));
    expect(localDatabase().select().from(exerciseDefinitions).where(eq(exerciseDefinitions.id, BENCH_DEF)).get()?.name)
      .toBe('Paused Bench Press');
  });

  it('offers Link to group exercise in the ⋮ only when signed in, opening the Link screen', async () => {
    await openPage();

    fireEvent.press(screen.getByTestId('exercise-page-options'));
    const signedOut = await screen.findByTestId('exercise-options-sheet');
    expect(within(signedOut).queryByTestId('exercise-options-link-group')).toBeNull();
    fireEvent.press(screen.getByTestId('exercise-options-sheet-backdrop', { includeHiddenElements: true }));
    screen.unmount();

    mockLinkingUserId = 'user-1';
    await renderPage();
    fireEvent.press(screen.getByTestId('exercise-page-options'));
    const sheet = await screen.findByTestId('exercise-options-sheet');
    fireEvent.press(within(sheet).getByText('Link to group exercise'));

    // The Link screen opens after the page's pending edits are written,
    // so the push resolves through the flush.
    await waitFor(() =>
      expect(mockRouter.push).toHaveBeenCalledWith(`/exercise-link?exerciseDefinitionId=${BENCH_DEF}`)
    );
    expect(screen.queryByTestId('exercise-options-sheet')).toBeNull();
  });

  describe('Exercise history in the ⋮', () => {
    const HISTORY = `/exercise-history?exerciseDefinitionId=${BENCH_DEF}`;
    const splitBench = () => {
      localDatabase().update(exerciseDefinitions).set({ splitByGym: true }).where(eq(exerciseDefinitions.id, BENCH_DEF)).run();
    };
    const openHistory = async () => {
      fireEvent.press(screen.getByTestId('exercise-page-options'));
      fireEvent.press(await screen.findByTestId('exercise-options-history'));
      await waitFor(() => expect(mockRouter.push).toHaveBeenCalledTimes(1));
      expect(screen.queryByTestId('exercise-options-sheet')).toBeNull();
      return mockRouter.push.mock.calls[0]?.[0];
    };

    it('opens on every gym for an exercise not split per gym', async () => {
      await seedPage(() => atGym('gym-metroflex', 'Metroflex', [SESSION]));
      await renderPage();
      expect(await openHistory()).toBe(HISTORY);
    });

    it('opens on the session\'s gym for an exercise split per gym', async () => {
      await seedPage(async () => {
        await atGym('gym-metroflex', 'Metroflex', [SESSION, NEWER_HISTORY, OLDER_HISTORY]);
        splitBench();
      });
      await renderPage();
      expect(await openHistory()).toBe(`${HISTORY}&gymId=gym-metroflex`);
    });

    it('opens on the session\'s gym under Current gym only, split or not', async () => {
      setExerciseListPreferences({ pastRecordsGymScope: 'current-gym' });
      await seedPage(() => atGym('gym-metroflex', 'Metroflex', [SESSION, NEWER_HISTORY]));
      await renderPage();
      expect(await openHistory()).toBe(`${HISTORY}&gymId=gym-metroflex`);
    });

    it('says so, and opens nothing, when the split read fails', async () => {
      jest.spyOn(sessionFacts, 'loadOwnBookGymId').mockRejectedValue(new Error('database is locked'));
      await openPage();
      fireEvent.press(screen.getByTestId('exercise-page-options'));
      fireEvent.press(await screen.findByTestId('exercise-options-history'));
      await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('Could not open history', 'database is locked'));
      expect(mockRouter.push).not.toHaveBeenCalled();
    });

    it('writes pending edits before opening history', async () => {
      await openPage();
      fireEvent.changeText(screen.getByTestId('exercise-set-logger-weight'), '90');
      expect(await openHistory()).toBe(HISTORY);
      expect((await benchSets())[2]).toMatchObject({ weightValue: '90' });
    });

    it('stays on the page when the pending edits fail to save', async () => {
      const failingClient: SessionExerciseDraftClient = {
        ...defaultSessionExerciseDraftClient,
        persistSessionDraftSnapshot: jest.fn().mockRejectedValue(new Error('disk full')),
      };
      await seedPage();
      renderWithTheme(<ExercisePageScreen draftClient={failingClient} sessionExerciseId={BENCH} sessionId={SESSION} />);
      await screen.findByTestId('exercise-page');
      fireEvent.changeText(screen.getByTestId('exercise-set-logger-weight'), '90');
      fireEvent.press(screen.getByTestId('exercise-page-options'));
      fireEvent.press(await screen.findByTestId('exercise-options-history'));
      await waitFor(() => expect(failingClient.persistSessionDraftSnapshot).toHaveBeenCalled());
      await act(async () => { await Promise.resolve(); });
      expect(mockRouter.push).not.toHaveBeenCalled();
    });

    it('opens on every gym when the session has no gym, even split', async () => {
      setExerciseListPreferences({ pastRecordsGymScope: 'current-gym' });
      await seedPage(splitBench);
      await renderPage();
      expect(await openHistory()).toBe(HISTORY);
    });
  });

  it('writes pending edits before opening the Link screen, leaving the session as it reads', async () => {
    mockLinkingUserId = 'user-1';
    await openPage();

    // Typed values ride the autosave debounce; linking must not leave them
    // behind (the Link screen leaves the session untouched).
    fireEvent.changeText(screen.getByTestId('exercise-set-logger-weight'), '90');
    fireEvent.press(screen.getByTestId('exercise-page-options'));
    fireEvent.press(await screen.findByTestId('exercise-options-link-group'));

    await waitFor(() =>
      expect(mockRouter.push).toHaveBeenCalledWith(`/exercise-link?exerciseDefinitionId=${BENCH_DEF}`)
    );
    expect((await benchSets())[2]).toMatchObject({ weightValue: '90' });
  });

  it('lists Notes right after Exercise history and opens this exercise\'s notes, pending edits written first', async () => {
    await openPage();
    fireEvent.changeText(screen.getByTestId('exercise-set-logger-weight'), '90');
    fireEvent.press(screen.getByTestId('exercise-page-options'));
    const sheet = await screen.findByTestId('exercise-options-sheet');
    const rowIds = sheet
      .findAll((node) => typeof node.props.testID === 'string' && /^exercise-options-[a-z-]+$/.test(node.props.testID) && node.props.testID !== 'exercise-options-sheet', { deep: true })
      .map((node) => node.props.testID as string)
      .filter((id, index, ids) => ids.indexOf(id) === index);
    expect(rowIds.indexOf('exercise-options-notes')).toBe(rowIds.indexOf('exercise-options-history') + 1);

    fireEvent.press(within(sheet).getByTestId('exercise-options-notes'));

    await waitFor(() => expect(mockRouter.push).toHaveBeenCalledWith(`/notes?exerciseId=${BENCH_DEF}`));
    expect(screen.queryByTestId('exercise-options-sheet')).toBeNull();
    expect((await benchSets())[2]).toMatchObject({ weightValue: '90' });
  });

  it('adds a note on this exercise in this session from the ⋮ sheet, keeping the text when the save fails', async () => {
    await openPage();
    fireEvent.press(screen.getByTestId('exercise-page-options'));
    fireEvent.press(await screen.findByTestId('exercise-options-add-note'));

    expect(screen.queryByTestId('exercise-options-sheet')).toBeNull();
    expect(screen.getByTestId('attached-note-target')).toHaveTextContent('Attached to Barbell Bench Press in this session');
    fireEvent.press(screen.getByTestId('attached-note-save'));
    expect(await screen.findByTestId('attached-note-error')).toHaveTextContent('Write a note first.');

    const failedSave = jest.spyOn(trainingNotesData, 'addTrainingNote').mockRejectedValueOnce(new Error('disk full'));
    fireEvent.changeText(screen.getByTestId('attached-note-body'), 'Grip slipped on set 3');
    fireEvent.press(screen.getByTestId('attached-note-save'));
    expect(await screen.findByTestId('attached-note-error')).toHaveTextContent('Couldn’t save the note. Try again.');
    expect(screen.getByTestId('attached-note-body').props.value).toBe('Grip slipped on set 3');
    failedSave.mockRestore();

    fireEvent.press(screen.getByTestId('attached-note-save'));
    await waitForGone(() => screen.queryByTestId('attached-note-sheet'));
    expect(await trainingNotesData.listTrainingNotes()).toEqual([expect.objectContaining({
      body: 'Grip slipped on set 3', sessionId: SESSION, exerciseId: BENCH_DEF, targetLabel: 'Barbell Bench Press',
    })]);
  });

  it('opens injury editor sheet from Exercise options with pre-filled exercise context', async () => {
    await openPage();
    fireEvent.press(screen.getByTestId('exercise-page-options'));
    const sheet = await screen.findByTestId('exercise-options-sheet');
    fireEvent.press(within(sheet).getByTestId('exercise-options-report-injury'));

    const injurySheet = await screen.findByTestId('exercise-page-injury-sheet');
    expect(injurySheet).toBeTruthy();
    expect(screen.getByDisplayValue('Barbell Bench Press')).toBeTruthy();
  });

  it('swaps the exercise and keeps its sets', async () => {
    await openPage();

    fireEvent.press(screen.getByTestId('exercise-page-options'));
    fireEvent.press(await screen.findByTestId('exercise-options-swap'));
    const swap = await screen.findByTestId('exercise-swap-sheet');
    // The search keeps focus while a result is tapped: with the default
    // `never`, iOS spends that first tap dismissing the keyboard and the row
    // never fires (fireEvent cannot see the keyboard, so pin the prop).
    expect(within(swap).getByTestId('exercise-swap-list')).toHaveProp('keyboardShouldPersistTaps', 'handled');
    fireEvent.changeText(within(swap).getByLabelText('Search exercises'), 'Incline Barbell');
    fireEvent.press(await within(swap).findByText('Incline Barbell Bench Press'));

    await waitFor(async () =>
      expect((await readSession())?.exercises[0]).toMatchObject({
        exerciseDefinitionId: 'seed_incline_barbell_bench_presses',
        name: 'Incline Barbell Bench Press',
      })
    );
    expect(await benchSets()).toHaveLength(5);
    expect(screen.getByTestId('exercise-page-title')).toHaveTextContent('Incline Barbell Bench Press');
  });

  it('opens swap as a page sheet whose X leaves the exercise unchanged', async () => {
    await openPage();

    fireEvent.press(screen.getByTestId('exercise-page-options'));
    fireEvent.press(await screen.findByTestId('exercise-options-swap'));
    await screen.findByTestId('exercise-swap-sheet');
    expect(screen.getByTestId('exercise-swap-sheet-modal')).toHaveProp('presentationStyle', 'pageSheet');
    fireEvent.press(screen.getByLabelText('Close swap exercise'));

    await waitForGone(() => screen.queryByTestId('exercise-swap-sheet'));
    expect(screen.getByTestId('exercise-page-title')).toHaveTextContent('Barbell Bench Press');
    expect((await readSession())?.exercises[0]).toMatchObject({ exerciseDefinitionId: BENCH_DEF });
  });

  it('says so when the exercise or the session is gone, or the session was deleted', async () => {
    await seedPage(() => setSessionDeletedState(NEWER_HISTORY, true));

    renderWithTheme(<ExercisePageScreen sessionExerciseId="gone" sessionId={SESSION} />);
    expect(await screen.findByText('This exercise is no longer in the session.')).toBeTruthy();
    screen.unmount();
    renderWithTheme(<ExercisePageScreen sessionExerciseId={BENCH} sessionId="gone" />);
    expect(await screen.findByText('This session no longer exists.')).toBeTruthy();
    screen.unmount();
    renderWithTheme(<ExercisePageScreen sessionExerciseId={`${NEWER_HISTORY}_bench`} sessionId={NEWER_HISTORY} />);
    expect(
      await screen.findByText('This session was deleted, so its sets cannot be edited here.')
    ).toBeTruthy();
  });

  it('filters past records to the current gym and names it', async () => {
    setExerciseListPreferences({ pastRecordsGymScope: 'current-gym' });
    await seedPage(async () => {
      await atGym('gym-metroflex', 'Metroflex', [SESSION, NEWER_HISTORY]);
      await atGym('gym-golds', "Gold's Gym", [OLDER_HISTORY]);
    });
    await renderPage();

    // Only the newer session counts: its 1775 volume, not the older one's 2080.
    expect(screen.getByTestId('exercise-records-vol')).toHaveTextContent('Vol1775');
    fireEvent.press(screen.getByTestId('exercise-records-toggle'));
    expect(screen.getByTestId('exercise-record-1rm')).toHaveTextContent(
      new RegExp(`^1RM102\\.1${DATE} · Metroflex · 80\\.0 × 8$`)
    );
    expect(screen.getByTestId('exercise-record-max')).toHaveTextContent(
      new RegExp(`^Max82\\.5${DATE} · Metroflex · 6 reps$`)
    );
    fireEvent.press(screen.getByTestId('exercise-records-view-last'));
    expect(within(screen.getByTestId('exercise-records-last')).getByText(/Metroflex/)).toBeTruthy();
  });

  it('says so when the current gym has no completed sessions for this exercise', async () => {
    setExerciseListPreferences({ pastRecordsGymScope: 'current-gym' });
    await seedPage(async () => {
      await atGym('gym-golds', "Gold's Gym", [OLDER_HISTORY, NEWER_HISTORY]);
      await atGym('gym-new', 'New Gym', [SESSION]);
    });
    renderWithTheme(<ExercisePageScreen sessionExerciseId={BENCH} sessionId={SESSION} />);
    await screen.findByTestId('exercise-page');

    fireEvent.press(screen.getByTestId('exercise-records-toggle'));
    expect(await screen.findByTestId('exercise-records-empty')).toHaveTextContent(
      'No completed sessions for this gym yet.'
    );
  });

  it('auto-starts the rest timer on set confirmation, supports -15s/+15s/Restart/Dismiss and manual toggle, and suppresses it when auto-start is off or on completed edits', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    await openPage();
    expect(screen.queryByTestId('rest-timer-bar')).toBeNull();
    expect(screen.getByTestId('exercise-page-rest-timer-button')).toBeTruthy();

    // Confirming set 3 via the logger tick auto-starts the rest timer at the 90s default (1:30).
    fireEvent(screen.getByTestId('exercise-set-logger-header'), 'accessibilityAction', {
      nativeEvent: { actionName: 'confirm' },
    });
    expect(await screen.findByTestId('rest-timer-bar')).toBeTruthy();
    expect(screen.getByTestId('rest-timer-countdown')).toHaveTextContent('1:30');

    // Adjust -15s and +15s, then Restart and Dismiss.
    fireEvent.press(screen.getByTestId('rest-timer-minus-15'));
    expect(screen.getByTestId('rest-timer-countdown')).toHaveTextContent('1:15');
    fireEvent.press(screen.getByTestId('rest-timer-plus-15'));
    expect(screen.getByTestId('rest-timer-countdown')).toHaveTextContent('1:30');
    fireEvent.press(screen.getByTestId('rest-timer-minus-15'));
    fireEvent.press(screen.getByTestId('rest-timer-restart'));
    expect(screen.getByTestId('rest-timer-countdown')).toHaveTextContent('1:30');
    fireEvent.press(screen.getByTestId('rest-timer-dismiss'));
    expect(screen.queryByTestId('rest-timer-bar')).toBeNull();

    // Toggling an already-performed set back to unperformed does NOT start the timer,
    // and toggling set 4 to performed does NOT auto-start it because dismissal is global for the session.
    fireEvent.press(screen.getByTestId('exercise-set-1-toggle'));
    expect(screen.queryByTestId('rest-timer-bar')).toBeNull();
    fireEvent.press(screen.getByTestId('exercise-set-4-toggle'));
    expect(screen.queryByTestId('rest-timer-bar')).toBeNull();

    // Top-bar timer button manually restarts the timer and clears suppression.
    fireEvent.press(screen.getByTestId('exercise-page-rest-timer-button'));
    expect(await screen.findByTestId('rest-timer-bar')).toBeTruthy();

    // Top-bar timer button toggles the timer off; update preferences to 120s and auto-start off.
    act(() => updatePreferences({ restTimerDurationSec: 120, restTimerAutoStart: false }));
    fireEvent.press(screen.getByTestId('exercise-page-rest-timer-button'));
    expect(screen.queryByTestId('rest-timer-bar')).toBeNull();

    // With auto-start off, confirming set 5 does not start the timer, but manual toggle starts it at 2:00.
    fireEvent.press(screen.getByTestId('exercise-set-5-toggle'));
    expect(screen.queryByTestId('rest-timer-bar')).toBeNull();
    fireEvent.press(screen.getByTestId('exercise-page-rest-timer-button'));
    expect(await screen.findByTestId('rest-timer-countdown')).toHaveTextContent('2:00');

    // Completed-session edit hides both the top-bar timer button and the timer bar.
    act(() => updatePreferences({ restTimerDurationSec: 90, restTimerAutoStart: true }));
    screen.unmount();
    renderWithTheme(<ExercisePageScreen sessionExerciseId={`${NEWER_HISTORY}_bench`} sessionId={NEWER_HISTORY} />);
    await screen.findByTestId('exercise-page');
    expect(screen.queryByTestId('exercise-page-rest-timer-button')).toBeNull();
    expect(screen.queryByTestId('rest-timer-bar')).toBeNull();
  });

  it('runs the timer in the title bar when the experiment is on: tap starts and stops, long press opens the card', async () => {
    __resetRestTimerForTests();
    jest.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    act(() => updatePreferences({ timerInTitleBar: true }));
    await openPage();
    const timerButton = () => screen.getByTestId('exercise-page-rest-timer-button');
    expect(timerButton()).toHaveProp('accessibilityLabel', 'Start timer');
    expect(screen.queryByTestId('exercise-page-rest-timer-button-pill')).toBeNull();

    // Auto-start counts down in the title bar; the card stays closed.
    fireEvent(screen.getByTestId('exercise-set-logger-header'), 'accessibilityAction', {
      nativeEvent: { actionName: 'confirm' },
    });
    expect(await screen.findByTestId('exercise-page-rest-timer-button-countdown')).toHaveTextContent('1:30');
    expect(timerButton()).toHaveProp('accessibilityLabel', 'Rest timer, 1:30 remaining');
    expect(screen.queryByTestId('rest-timer-bar')).toBeNull();

    // Long press opens the card; collapsing it leaves the timer running.
    fireEvent(timerButton(), 'longPress');
    expect(screen.getByTestId('rest-timer-countdown')).toHaveTextContent('1:30');
    fireEvent.press(screen.getByTestId('rest-timer-minus-15'));
    fireEvent.press(screen.getByTestId('rest-timer-collapse'));
    expect(screen.queryByTestId('rest-timer-bar')).toBeNull();
    expect(screen.getByTestId('exercise-page-rest-timer-button-countdown')).toHaveTextContent('1:15');

    // Tap stops it without suppressing auto-start: the next set starts it again.
    fireEvent.press(timerButton());
    expect(screen.queryByTestId('exercise-page-rest-timer-button-pill')).toBeNull();
    fireEvent(screen.getByTestId('exercise-set-logger-header'), 'accessibilityAction', {
      nativeEvent: { actionName: 'confirm' },
    });
    expect(await screen.findByTestId('exercise-page-rest-timer-button-countdown')).toHaveTextContent('1:30');
    expect(screen.queryByTestId('rest-timer-bar')).toBeNull();

    // Switching to Repeating in the card: a tap then pauses and resumes it.
    fireEvent(timerButton(), 'accessibilityAction', { nativeEvent: { actionName: 'longpress' } });
    fireEvent.press(screen.getByTestId('timer-mode-selector-repeating'));
    fireEvent.press(screen.getByTestId('rest-timer-collapse'));
    expect(screen.getByTestId('exercise-page-rest-timer-button-countdown')).toHaveTextContent('0:15');
    fireEvent.press(timerButton());
    expect(timerButton()).toHaveProp('accessibilityLabel', 'Repeating timer preparation, 0:15 remaining, paused');
    fireEvent(timerButton(), 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
    expect(timerButton()).toHaveProp('accessibilityLabel', 'Repeating timer preparation, 0:15 remaining');

    // Dismissed from the card, the card closes; the next tap starts Repeating, the mode last used.
    fireEvent(timerButton(), 'longPress');
    fireEvent.press(screen.getByTestId('rest-timer-dismiss'));
    expect(screen.queryByTestId('rest-timer-bar')).toBeNull();
    expect(timerButton()).toHaveProp('accessibilityLabel', 'Start timer');
    fireEvent.press(timerButton());
    expect(timerButton()).toHaveProp('accessibilityLabel', 'Repeating timer preparation, 0:15 remaining');
    expect(screen.queryByTestId('rest-timer-bar')).toBeNull();

    // Long press on an idle timer starts it and opens the card.
    fireEvent(timerButton(), 'longPress');
    fireEvent.press(screen.getByTestId('rest-timer-dismiss'));
    fireEvent(timerButton(), 'longPress');
    expect(screen.getByTestId('rest-timer-bar')).toBeTruthy();
    expect(screen.getByTestId('repeating-timer-readout')).toBeTruthy();

    // A completed session's page has no timer, as with the setting off.
    screen.unmount();
    renderWithTheme(<ExercisePageScreen sessionExerciseId={`${NEWER_HISTORY}_bench`} sessionId={NEWER_HISTORY} />);
    await screen.findByTestId('exercise-page');
    expect(screen.queryByTestId('exercise-page-rest-timer-button')).toBeNull();
    act(() => updatePreferences({ timerInTitleBar: false }));
    __resetRestTimerForTests();
  });

  it("rests for the exercise's own timer instead of the global one ([[timer.rest-default]])", async () => {
    __resetRestTimerForTests();
    jest.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    await seedPage(async () => {
      await saveExerciseCatalogExercise({ id: BENCH_DEF, name: 'Barbell Bench Press', loadInputMode: 'total_load',
        restTimerSec: 45, mappings: [{ muscleGroupId: 'chest', weight: 1, role: 'primary' }] });
    });
    await renderPage();

    // The global timer is 90s; Bench's own 45s wins on auto-start and on Restart.
    fireEvent(screen.getByTestId('exercise-set-logger-header'), 'accessibilityAction', {
      nativeEvent: { actionName: 'confirm' },
    });
    expect(await screen.findByTestId('rest-timer-countdown')).toHaveTextContent('0:45');
    fireEvent.press(screen.getByTestId('rest-timer-plus-15'));
    fireEvent.press(screen.getByTestId('rest-timer-restart'));
    expect(screen.getByTestId('rest-timer-countdown')).toHaveTextContent('0:45');

    // A changed global timer does not move an exercise that has its own.
    act(() => updatePreferences({ restTimerDurationSec: 120 }));
    fireEvent.press(screen.getByTestId('exercise-page-rest-timer-button'));
    expect(screen.queryByTestId('rest-timer-bar')).toBeNull();
    fireEvent.press(screen.getByTestId('exercise-page-rest-timer-button'));
    expect(await screen.findByTestId('rest-timer-countdown')).toHaveTextContent('0:45');
    act(() => updatePreferences({ restTimerDurationSec: 90 }));
    __resetRestTimerForTests();
  });
});

describe('exercise page title switcher', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetLocalData();
    __resetExerciseListPreferencesForTests();
    mockRouter.canGoBack.mockReturnValue(true);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    closeLocalData();
  });

  const openSwitcher = async () => {
    fireEvent.press(screen.getByTestId('exercise-page-title'));
    return screen.findByTestId('exercise-switcher-sheet');
  };

  it('lists the session exercises in order with done / total sets, the open one marked', async () => {
    await openPage();

    const sheet = await openSwitcher();

    const rowIds = within(sheet)
      .getAllByTestId(/^exercise-switcher-row-/)
      .map((row) => row.props.testID);
    expect(rowIds).toEqual([`exercise-switcher-row-${BENCH}`, `exercise-switcher-row-${SQUAT}`]);
    expect(screen.getByTestId(`exercise-switcher-row-${BENCH}`)).toHaveTextContent('1Barbell Bench Press2/5');
    expect(screen.getByTestId(`exercise-switcher-row-${SQUAT}`)).toHaveTextContent('2Barbell Back Squat1/1');
    expect(screen.getByTestId(`exercise-switcher-row-${BENCH}`)).toBeSelected();
    expect(screen.getByTestId(`exercise-switcher-row-${SQUAT}`)).not.toBeSelected();
    expect(screen.getByTestId('exercise-switcher-session')).toHaveTextContent('All exercises (session)');
    // A tick means finished, not open: Squat's only set is done, Bench has planned ones.
    expect(screen.getByTestId(`exercise-switcher-finished-${SQUAT}`, { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByTestId(`exercise-switcher-finished-${BENCH}`, { includeHiddenElements: true })).toBeNull();
  });

  it('shows the open exercise\'s progress as just confirmed, before it is saved', async () => {
    await openPage();
    fireEvent(screen.getByTestId('exercise-set-logger-header'), 'accessibilityAction', {
      nativeEvent: { actionName: 'confirm' },
    });

    await openSwitcher();

    expect(screen.getByTestId(`exercise-switcher-progress-${BENCH}`)).toHaveTextContent('3/5');
  });

  it('swaps to the chosen exercise in place, never navigating, after saving an unsaved edit', async () => {
    await seedPage();
    const client: SessionExerciseDraftClient = {
      ...defaultSessionExerciseDraftClient,
      persistSessionDraftSnapshot: jest.fn(defaultSessionExerciseDraftClient.persistSessionDraftSnapshot),
    };
    renderWithTheme(<ExercisePageScreen draftClient={client} sessionExerciseId={BENCH} sessionId={SESSION} />);
    await screen.findByTestId('exercise-page');
    // Dirty but inside the autosave debounce: only the switch can save it in time.
    fireEvent.changeText(screen.getByTestId('exercise-set-logger-weight'), '85');
    await openSwitcher();

    fireEvent.press(screen.getByTestId(`exercise-switcher-row-${SQUAT}`));

    // A stack replace or push waits for the sheet's native modal and slides;
    // new route params re-key the page at once, after the edit is written.
    await waitFor(() => expect(mockSetParams).toHaveBeenCalledWith({ sessionExerciseId: SQUAT }));
    expect(client.persistSessionDraftSnapshot).toHaveBeenCalledTimes(1);
    const savedOrder = (client.persistSessionDraftSnapshot as jest.Mock).mock.invocationCallOrder[0];
    expect(savedOrder).toBeLessThan(mockSetParams.mock.invocationCallOrder[0]);
    expect(mockRouter.replace).not.toHaveBeenCalled();
    expect(mockRouter.push).not.toHaveBeenCalled();
    expect(mockRouter.back).not.toHaveBeenCalled();
    await waitForGone(() => screen.queryByTestId('exercise-switcher-sheet'));
  });

  it('swaps without writing when nothing is pending', async () => {
    const client: SessionExerciseDraftClient = {
      ...defaultSessionExerciseDraftClient,
      persistSessionDraftSnapshot: jest.fn(defaultSessionExerciseDraftClient.persistSessionDraftSnapshot),
    };
    await seedPage();
    renderWithTheme(<ExercisePageScreen draftClient={client} sessionExerciseId={BENCH} sessionId={SESSION} />);
    await screen.findByTestId('exercise-page');
    await openSwitcher();

    fireEvent.press(screen.getByTestId(`exercise-switcher-row-${SQUAT}`));

    await waitFor(() => expect(mockSetParams).toHaveBeenCalledWith({ sessionExerciseId: SQUAT }));
    expect(client.persistSessionDraftSnapshot).not.toHaveBeenCalled();
  });

  it('stays on the page, without swapping, when saving the pending edit fails', async () => {
    await seedPage();
    const client: SessionExerciseDraftClient = {
      ...defaultSessionExerciseDraftClient,
      persistSessionDraftSnapshot: jest.fn(async () => {
        throw new Error('database is locked');
      }),
    };
    renderWithTheme(<ExercisePageScreen draftClient={client} sessionExerciseId={BENCH} sessionId={SESSION} />);
    await screen.findByTestId('exercise-page');
    fireEvent.changeText(screen.getByTestId('exercise-set-logger-weight'), '85');
    await openSwitcher();

    fireEvent.press(screen.getByTestId(`exercise-switcher-row-${SQUAT}`));

    await waitFor(() => expect(client.persistSessionDraftSnapshot).toHaveBeenCalled());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(mockSetParams).not.toHaveBeenCalled();
    expect(screen.getByTestId('exercise-page')).toBeOnTheScreen();
  });

  it('ignores a second pick while the first switch is still saving', async () => {
    await seedPage();
    let release: () => void = () => {};
    const client: SessionExerciseDraftClient = {
      ...defaultSessionExerciseDraftClient,
      persistSessionDraftSnapshot: jest.fn(async (...args: Parameters<typeof defaultSessionExerciseDraftClient.persistSessionDraftSnapshot>) => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return defaultSessionExerciseDraftClient.persistSessionDraftSnapshot(...args);
      }),
    };
    renderWithTheme(<ExercisePageScreen draftClient={client} sessionExerciseId={BENCH} sessionId={SESSION} />);
    await screen.findByTestId('exercise-page');
    fireEvent.changeText(screen.getByTestId('exercise-set-logger-weight'), '85');
    await openSwitcher();
    fireEvent.press(screen.getByTestId(`exercise-switcher-row-${SQUAT}`));
    await waitFor(() => expect(client.persistSessionDraftSnapshot).toHaveBeenCalledTimes(1));

    await openSwitcher();
    fireEvent.press(screen.getByTestId(`exercise-switcher-row-${SQUAT}`));
    await act(async () => {
      release();
    });

    await waitFor(() => expect(mockSetParams).toHaveBeenCalledTimes(1));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(mockSetParams).toHaveBeenCalledTimes(1);
  });

  it('closes without navigating when the open exercise is chosen', async () => {
    await openPage();
    await openSwitcher();

    fireEvent.press(screen.getByTestId(`exercise-switcher-row-${BENCH}`));

    await waitForGone(() => screen.queryByTestId('exercise-switcher-sheet'));
    expect(mockSetParams).not.toHaveBeenCalled();
    expect(mockRouter.replace).not.toHaveBeenCalled();
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it('All exercises returns to the session as Back does', async () => {
    await openPage();
    await openSwitcher();

    fireEvent.press(screen.getByTestId('exercise-switcher-session'));

    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it('All exercises falls back to Train with no history, as Back does', async () => {
    mockRouter.canGoBack.mockReturnValue(false);
    await openPage();
    await openSwitcher();

    fireEvent.press(screen.getByTestId('exercise-switcher-session'));

    expect(mockRouter.replace).toHaveBeenCalledWith('/train');
    expect(mockRouter.back).not.toHaveBeenCalled();
  });

  it('offers the switcher when editing a completed session too', async () => {
    await seedPage();
    const completedId = NEWER_HISTORY;
    renderWithTheme(<ExercisePageScreen sessionExerciseId={`${completedId}_bench`} sessionId={completedId} />);
    await screen.findByTestId('exercise-page');

    await openSwitcher();

    expect(screen.getByTestId(`exercise-switcher-row-${completedId}_bench`)).toBeSelected();
  });
});

describe('exercise page route', () => {
  beforeEach(() => resetLocalData());
  afterEach(() => closeLocalData());

  it('opens the page for the route params', async () => {
    await seedPage();
    mockRouteParams = { sessionId: SESSION, sessionExerciseId: BENCH };
    renderWithTheme(<ExercisePageRoute />);
    // Loading draws a plain title; the loaded one is the switcher button.
    await waitFor(() => expect(screen.getByTestId('exercise-page-title')).toHaveTextContent('Barbell Bench Press'));
  });
});


it('opens the newly added target row even when an earlier planned row is unfinished', async () => {
  await seedPage();
  renderWithTheme(<ExercisePageScreen initialSetId={`${BENCH}_set_5`} sessionExerciseId={BENCH} sessionId={SESSION} />);
  await screen.findByTestId('exercise-set-logger');
  expect(within(screen.getByTestId('exercise-set-logger')).getByText('Set 5')).toBeTruthy();
  expect(screen.getByTestId('exercise-set-logger-weight')).toHaveProp('value', '85');
  await screen.findByTestId('exercise-records-1rm');
});
