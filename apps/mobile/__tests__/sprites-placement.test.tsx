/* eslint-disable import/first */
const mockLoadRecent = jest.fn();
jest.mock('@/src/sprites/recent-form', () => ({ loadRecentBestE1rms: (ids: string[]) => mockLoadRecent(ids) }));
let mockCatalogExercises: { id: string; spriteAnimation: string | null }[] = [];
jest.mock('@/src/exercise-catalog/cache', () => ({ useExerciseCatalog: () => ({ exercises: mockCatalogExercises }) }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }) }));

import { act, fireEvent, renderHook, screen, waitFor, within } from '@testing-library/react-native';
import * as Reanimated from 'react-native-reanimated';
import type { ReactNode } from 'react';
import { AppState, PixelRatio, Pressable, StyleSheet, type AppStateStatus } from 'react-native';
import { Rect } from 'react-native-svg';
import { NavigationContext } from 'expo-router/react-navigation';

import { RestTimerBar } from '@/components/session-recorder/rest-timer-bar';
import { ExerciseRepSprite } from '@/components/sprites/exercise-rep-sprite';
import { KettlebellSwingSprite } from '@/components/sprites/kettlebell-swing-sprite';
import { CardSprite } from '@/components/sprites/card-sprite';
import { ExercisePageSprite, PAGE_SPRITE_SIZE, useExercisePageSpritePlayback, usePageSpriteLift } from '@/components/sprites/exercise-page-sprite';
import { PickUpBarSprite, ReactionSprite } from '@/components/sprites/reaction-sprite';
import { __resetBottomSpriteForTests, bottomSpriteSet, BOTTOM_SPRITE_REPS, SessionBottomSprite } from '@/components/sprites/session-bottom-sprite';
import { BoGaRoutinePlayer, RoutineFrame } from '@/components/sprites/boga-routine-player';
import { SpriteView, useSpriteFrame } from '@/components/sprites/sprite-view';
import { SpritesSettingsScreen } from '@/components/sprites/sprites-settings';
import { TimerSprite } from '@/components/sprites/timer-sprite';
import { useSpriteActive } from '@/components/sprites/use-sprite-active';
import { SessionExerciseCard } from '@/components/session-view/session-exercise-card';
import {
  __resetAccountLocalPreferencesForTests, ensureAccountLocalPreferencesLoaded, getAccountLocalPreferenceState,
  setAccountLocalPreferenceAccount,
} from '@/src/preferences/account-local';
import { updatePreferences } from '@/src/preferences/hooks';
import { DEFAULT_ACCOUNT_LOCAL_PREFERENCES, isPreferenceValue } from '@/src/preferences/model';
import {
  __resetRestTimerForTests, adjustRestTimer, startRestTimer, useSessionRestTimer, type RestTimerView,
} from '@/src/session-recorder/rest-timer';
import type { SessionViewExerciseCard } from '@/src/session-recorder/session-view-model';
import type { SpriteAnimation } from '@/src/sprites/animations';
import { DEFAULT_SPRITE_CHARACTER } from '@/src/sprites/character';
import { clipById, SPRITE_FPS, type ClipId } from '@/src/sprites/clips';
import { idleRotation, nextIdleClip } from '@/src/sprites/idle-clips';
import { drawPose } from '@/src/sprites/raster';
import type { Keyframe } from '@/src/sprites/rig';
import { bridge } from '@/src/sprites/routine';
import { REACTION_ARTWORK } from '@/src/sprites/reaction-artwork';
import { __resetLastActivityForTests, recordActivity, recordLoggedSet, steppedOffAtMs } from '@/src/sprites/last-activity';
import { DEFAULT_SPRITE_REACTIONS } from '@/src/sprites/reactions';
import inclineBench from '@/src/sprites/incline-dumbbell-bench-press.preview.json';
import swing from '@/src/sprites/kettlebell-swing.preview.json';
import squatRack from '@/src/sprites/back-squat-rack.reaction.json';
import backSquat from '@/src/sprites/barbell-back-squat.preview.json';
import facePull from '@/src/sprites/lying-face-pull.preview.json';
import preacherCurl from '@/src/sprites/preacher-curl-exercise-sprites.preview.json';
import { renderWithTheme } from './helpers/theme';

const values = () => getAccountLocalPreferenceState().values;
const hidden = { includeHiddenElements: true };
// The walk lane laid out `width` points across, as the screen lays out its button.
const layOut = (width: number) =>
  fireEvent(screen.getByTestId('walk-lane', hidden), 'layout', { nativeEvent: { layout: { width, height: 64, x: 0, y: 0 } } });

const card = (overrides: Partial<SessionViewExerciseCard> = {}): SessionViewExerciseCard => ({
  id: 'se-1', name: 'Barbell Back Squat', doneCount: 0, totalCount: 3, rows: [], record: [],
  exerciseDefinitionId: 'def-squat', oneRepMaxRecord: false, sessionBestE1rmKg: null, ...overrides,
});
const running: RestTimerView = { mode: 'rest', status: 'running', sessionId: 's', remainingSec: 40, formatted: '0:40', durationSec: 90 };

// Session 's', its last set logged at `lastSetMs`.
const loggedAt = (lastSetMs: number): string => {
  recordActivity('s', lastSetMs);
  return 's';
};
function ExerciseSpriteFixture({ lift = 'squat', sessionId = null, confirmed }: {
  lift?: SpriteAnimation | null;
  sessionId?: string | null;
  confirmed?: { reps: number; oneRepMax: number };
}) {
  const playback = useExercisePageSpritePlayback(lift, 'def-squat', sessionId);
  return (
    <>
      <ExercisePageSprite lift={lift} playback={playback} />
      {confirmed && <Pressable onPress={() => playback.confirm(confirmed)} testID="confirm-fixture-set" />}
    </>
  );
}

beforeEach(async () => {
  jest.useRealTimers();
  __resetLastActivityForTests();
  __resetBottomSpriteForTests();
  __resetAccountLocalPreferencesForTests();
  __resetRestTimerForTests();
  setAccountLocalPreferenceAccount('A', true);
  await ensureAccountLocalPreferencesLoaded();
  updatePreferences({ spritesEnabled: true, sessionSpriteMode: 'cards', spritesInTimer: true, spriteSessionSize: 48 });
  mockCatalogExercises = [
    { id: 'def-squat', spriteAnimation: 'squat' }, { id: 'def-row', spriteAnimation: null },
    { id: 'def-swing', spriteAnimation: 'kettlebell-swing' },
  ];
  mockLoadRecent.mockReset();
  mockLoadRecent.mockResolvedValue(new Map([['def-squat', [100]]]));
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

// [[sprites.placement]]
/** The first `count` idle clips the rotation draws for an exercise. */
const seededIdles = (seed: string, count: number) => {
  let rotation = idleRotation(seed);
  return Array.from({ length: count }, () => {
    const next = nextIdleClip(rotation);
    rotation = next.rotation;
    return next.clip;
  });
};

describe('the session sprite size', () => {
  it('is Medium (48 pt) by default and only Small, Medium or Large', () => {
    expect(DEFAULT_ACCOUNT_LOCAL_PREFERENCES.spriteSessionSize).toBe(48);
    expect(isPreferenceValue('spriteSessionSize', 64)).toBe(true);
    expect(isPreferenceValue('spriteSessionSize', 40)).toBe(false);
    expect(isPreferenceValue('spriteSessionSize', '48')).toBe(false);
  });

  it('is chosen under the session switch, and greyed while sprites are off there', () => {
    renderWithTheme(<SpritesSettingsScreen />);
    fireEvent.press(screen.getByTestId('settings-sprites-size-64'));
    expect(values().spriteSessionSize).toBe(64);
    act(() => updatePreferences({ sessionSpriteMode: 'off' }));
    expect(screen.getByTestId('settings-sprites-size-32')).toHaveProp('accessibilityState', expect.objectContaining({ disabled: true }));
  });

  it('keeps the card size available with Geezer and saves it while Platform is selected', () => {
    renderWithTheme(<SpritesSettingsScreen />);
    fireEvent.press(screen.getByTestId('settings-sprites-size-64'));
    act(() => updatePreferences({ exerciseSpriteMode: 'mini' }));
    expect(screen.getByTestId('settings-sprites-size-32').props.accessibilityState.disabled).toBeFalsy();
    act(() => updatePreferences({ sessionSpriteMode: 'platform' }));
    expect(screen.getByTestId('settings-sprites-size-32')).toHaveProp('accessibilityState', expect.objectContaining({ disabled: true }));
    expect(values().spriteSessionSize).toBe(64);
  });

  it('sizes the card sprite, which overhangs the header by an eighth of its size', () => {
    renderWithTheme(<CardSprite card={card()} character={DEFAULT_SPRITE_CHARACTER} lift="squat" recentBestsKg={[100]} sessionId="s" size={64} />);
    expect(screen.getByTestId('session-view-exercise-se-1-sprite', hidden).props.width).toBe(64);
    const slot = StyleSheet.flatten(screen.getByTestId('session-view-exercise-se-1-sprite-replay', hidden).props.style);
    expect(slot.marginVertical).toBe(-8);
  });

  it('stands right after the name, the count after it', () => {
    renderWithTheme(<SessionExerciseCard card={card()} sprite={<CardSprite card={card()} character={DEFAULT_SPRITE_CHARACTER} lift="squat" recentBestsKg={[100]} sessionId="s" size={48} />} />);
    const tree = JSON.stringify(screen.toJSON());
    const name = tree.indexOf('Barbell Back Squat');
    const sprite = tree.indexOf('session-view-exercise-se-1-sprite-replay');
    const count = tree.indexOf('session-view-exercise-se-1-count');
    expect(name).toBeGreaterThan(-1);
    expect(sprite).toBeGreaterThan(name);
    expect(count).toBeGreaterThan(sprite);
  });

  it.each(['incline-dumbbell-bench-press', 'preacher-curl-exercise-sprites'] as const)(
    'plays %s on a Small card after a confirmed set',
    (lift) => {
      const { UNSAFE_getByType } = renderWithTheme(
        <CardSprite card={card({ doneCount: 1 })} character={DEFAULT_SPRITE_CHARACTER} lift={lift} recentBestsKg={null} sessionId="s" size={32} />,
      );
      expect(UNSAFE_getByType(ExerciseRepSprite).props).toMatchObject({ animation: lift, size: 32, still: false });
    },
  );
});

describe('a sprite that never freezes', () => {
  it('plays to the end, then loops from its tail\'s start', () => {
    jest.useFakeTimers();
    const { result } = renderHook(() => useSpriteFrame(5, 3, 0, 'a'));
    act(() => { jest.advanceTimersByTime((4 * 1000) / 12 + 10); });
    expect(result.current).toBe(4);
    act(() => { jest.advanceTimersByTime(1000 / 12); });
    expect(result.current).toBe(3);
  });

  it('holds its frame while paused and goes on from it', () => {
    jest.useFakeTimers();
    const { result, rerender } = renderHook(({ paused }: { paused: boolean }) => useSpriteFrame(10, 0, 0, 'a', paused), { initialProps: { paused: false } });
    act(() => { jest.advanceTimersByTime((2 * 1000) / 12 + 10); });
    expect(result.current).toBe(2);
    rerender({ paused: true });
    act(() => { jest.advanceTimersByTime(2000); });
    expect(result.current).toBe(2);
    rerender({ paused: false });
    act(() => { jest.advanceTimersByTime(1000 / 12); });
    expect(result.current).toBe(3);
  });

  it('runs only while its screen is focused and the app is not in the background', () => {
    jest.replaceProperty(AppState, 'currentState', 'active');
    let onAppState: (state: AppStateStatus) => void = () => undefined;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_, handler) => {
      onAppState = handler as (state: AppStateStatus) => void;
      return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
    });
    let focused = true;
    const listeners: Record<string, () => void> = {};
    const navigation = {
      isFocused: () => focused,
      addListener: (event: string, callback: () => void) => { listeners[event] = callback; return () => undefined; },
    };
    const wrapper = ({ children }: { children: ReactNode }) => (
      <NavigationContext.Provider value={navigation as never}>{children}</NavigationContext.Provider>
    );
    const { result } = renderHook(() => useSpriteActive(), { wrapper });
    expect(result.current).toBe(true);
    act(() => { focused = false; listeners.blur(); });
    expect(result.current).toBe(false);
    act(() => { focused = true; listeners.focus(); });
    act(() => { AppState.currentState = 'background'; onAppState('background'); });
    expect(result.current).toBe(false);
    act(() => { AppState.currentState = 'active'; onAppState('active'); });
    expect(result.current).toBe(true);
  });

  it('holds a SpriteView\'s frame while its screen is away', () => {
    jest.useFakeTimers();
    let focused = true;
    const listeners: Record<string, () => void> = {};
    const navigation = {
      isFocused: () => focused,
      addListener: (event: string, callback: () => void) => { listeners[event] = callback; return () => undefined; },
    };
    const view = renderWithTheme(
      <NavigationContext.Provider value={navigation as never}>
        <SpriteView character={DEFAULT_SPRITE_CHARACTER} clip="squat/waiting" size={32} testID="sprite" />
      </NavigationContext.Provider>,
    );
    const frame = () => JSON.stringify(view.UNSAFE_getAllByType(Rect).map((rect) => rect.props));
    act(() => { focused = false; listeners.blur(); });
    const held = frame();
    act(() => { jest.advanceTimersByTime(3000); });
    expect(frame()).toBe(held);
    act(() => { focused = true; listeners.focus(); });
    act(() => { jest.advanceTimersByTime(3000); });
    expect(frame()).not.toBe(held);
  });

  it('runs outside a navigator', () => {
    expect(renderHook(() => useSpriteActive()).result.current).toBe(true);
  });

  it('starts when focus changes before the sprite subscribes', () => {
    let focused = false;
    const navigation = {
      isFocused: () => focused,
      addListener: () => {
        focused = true;
        return () => undefined;
      },
    };
    const wrapper = ({ children }: { children: ReactNode }) => (
      <NavigationContext.Provider value={navigation as never}>{children}</NavigationContext.Provider>
    );
    expect(renderHook(() => useSpriteActive(), { wrapper }).result.current).toBe(true);
  });

  it('lands every pixel edge on a device pixel at 48 pt, with no gap or overlap', () => {
    jest.spyOn(PixelRatio, 'get').mockReturnValue(3);
    const view = renderWithTheme(<SpriteView character={DEFAULT_SPRITE_CHARACTER} clip="squat/waiting" size={48} testID="sprite" />);
    const rects = view.UNSAFE_getAllByType(Rect).map((rect) => rect.props as { x: number; width: number; height: number });
    const onDevicePixel = (value: number) => Math.abs(value * 3 - Math.round(value * 3)) < 1e-9;
    expect(rects.every((rect) => onDevicePixel(rect.x) && onDevicePixel(rect.width) && rect.width > 0)).toBe(true);
    expect(new Set(rects.map((rect) => Math.round(rect.height * 3)))).toEqual(new Set([4, 5]));
  });
});

describe('the exercise page sprite', () => {
  it('shows on the active default logger even with the overview off, for an exercise given an animation', () => {
    const lift = (id: string | null, active = true) => renderHook(() => usePageSpriteLift(id, active)).result.current;
    expect(lift('def-squat')).toBe('squat');
    expect(lift('def-row')).toBeNull();
    expect(lift(null)).toBeNull();
    expect(lift('def-squat', false)).toBeNull();
    act(() => updatePreferences({ sessionSpriteMode: 'off' }));
    expect(lift('def-squat')).toBe('squat');
    act(() => updatePreferences({ exerciseSpriteMode: 'off' }));
    expect(lift('def-squat')).toBeNull();
  });

  it('gives way to Geezer, so the page shows one character', () => {
    const lift = () => renderHook(() => usePageSpriteLift('def-squat', true)).result.current;
    act(() => updatePreferences({ exerciseSpriteMode: 'mini' }));
    expect(lift()).toBeNull();
    act(() => updatePreferences({ exerciseSpriteMode: 'default' }));
    expect(lift()).toBe('squat');
  });

  it('idles at 64 pt above Complete exercise', async () => {
    const view = renderWithTheme(<ExerciseSpriteFixture />);
    expect(screen.getByTestId('exercise-page-sprite', hidden).props.width).toBe(PAGE_SPRITE_SIZE);
    expect(view.UNSAFE_getByType(RoutineFrame).props.clip).toBe('squat/waiting');
    await waitFor(() => expect(mockLoadRecent).toHaveBeenCalledWith(['def-squat']));
    // It rests at the right of the strip it walks along, its feet on the button.
    const lane = StyleSheet.flatten(screen.getByTestId('walk-lane', hidden).props.style);
    expect(lane).toMatchObject({ alignSelf: 'stretch', alignItems: 'flex-end', paddingRight: 12, marginBottom: -16 });
    expect(within(screen.getByTestId('walk-lane', hidden)).getByTestId('exercise-page-sprite-replay', hidden)).toBeTruthy();
    // Once laid out, it may walk the whole button from there, less the edges, never past its right end.
    expect(view.UNSAFE_getByType(BoGaRoutinePlayer).props.walk).toBeNull();
    layOut(390);
    expect(view.UNSAFE_getByType(BoGaRoutinePlayer).props.walk).toEqual({ min: -(390 - 12 - 64) / 2 + 4, max: 12 / 2 - 4 });
  });

  // [[sprites.sleep]]: the logger follows the session's clock and the Idle
  // setting (5 minutes by default), not the rest timer.
  describe('sleep', () => {
    const T = 1_000_000;
    const IDLE_MS = 300_000;
    const renderAt = async (now: number, sessionId: string | null) => {
      jest.useFakeTimers({ now });
      const view = renderWithTheme(<ExerciseSpriteFixture sessionId={sessionId} />);
      await act(async () => {});
      return { view, clip: () => view.UNSAFE_getByType(RoutineFrame).props.clip };
    };
    const advance = (ms: number) => act(() => { jest.advanceTimersByTime(ms); });
    const advanceTo = (atMs: number) => advance(atMs - Date.now());

    it('sleeps the Idle setting\'s time after the last set, bored from a third of it and sitting from two thirds', async () => {
      const { clip } = await renderAt(T + 1_000, loggedAt(T));
      expect(clip()).toBe('squat/waiting');
      advanceTo(T + IDLE_MS / 3 - 1);
      expect(clip()).not.toBe('long-idle/bored');
      advanceTo(T + IDLE_MS / 3);
      expect(clip()).toBe('long-idle/bored');
      advanceTo(T + (IDLE_MS * 2) / 3);
      expect(clip()).toBe('long-idle/sitting');
      advanceTo(T + IDLE_MS - 1);
      expect(clip()).toBe('long-idle/sitting');
      advanceTo(T + IDLE_MS);
      expect(clip()).toBe('asleep');
    });

    it('shows a long-past set asleep at once', async () => {
      const { clip } = await renderAt(T + IDLE_MS, loggedAt(T));
      expect(clip()).toBe('asleep');
    });

    it('wakes on tap, plays one demo rep, then sleeps the Idle time after it steps off', async () => {
      const { view, clip } = await renderAt(T + IDLE_MS, loggedAt(T));
      expect(clip()).toBe('asleep');
      fireEvent.press(screen.getByLabelText('Play a demo rep'));
      expect(view.UNSAFE_getByType(RoutineFrame).props).toMatchObject({ clip: 'squat/rep', repeat: 1, bridge: true });
      advanceBridge('asleep', 'squat/rep');
      advanceSpriteClip('squat/rep');
      expect(clip()).toBe('squat/waiting');
      // It steps off after the default 10 s on the equipment.
      const steppedOff = steppedOffAtMs('s', 10)!;
      expect(steppedOff).toBeGreaterThan(Date.now());
      advanceTo(steppedOff + IDLE_MS - 1);
      expect(clip()).not.toBe('asleep');
      advance(1);
      expect(clip()).toBe('asleep');
    });

    it('wakes when a set is logged and restarts the clock', async () => {
      jest.useFakeTimers({ now: T + IDLE_MS });
      const view = renderWithTheme(<ExerciseSpriteFixture confirmed={{ reps: 1, oneRepMax: 100 }} sessionId={loggedAt(T)} />);
      await act(async () => {});
      expect(view.UNSAFE_getByType(RoutineFrame).props.clip).toBe('asleep');
      fireEvent.press(screen.getByTestId('confirm-fixture-set'));
      expect(view.UNSAFE_getByType(RoutineFrame).props.clip).toBe('squat/rep');
    });

    it('ignores touches within a few seconds of the last wake, so touching never re-renders the page needlessly', async () => {
      jest.useFakeTimers({ now: T });
      const { result } = renderHook(() => useExercisePageSpritePlayback('squat', 'def-squat', 's'));
      await act(async () => {});
      act(() => result.current.wake());
      advance(3_000);
      act(() => result.current.wake());
      advance(IDLE_MS - 3_001);
      expect(result.current.rest).toBe('sitting');
      advance(1);
      expect(result.current.rest).toBe('asleep');
    });

    it('remembers a wake after the page remounts, so a visit away does not put it to sleep', async () => {
      jest.useFakeTimers({ now: T + IDLE_MS - 1_000 });
      const sessionId = loggedAt(T);
      const first = renderHook(() => useExercisePageSpritePlayback('squat', 'def-squat', sessionId));
      await act(async () => {});
      act(() => first.result.current.wake());
      first.unmount();
      advance(60_000);
      const second = renderHook(() => useExercisePageSpritePlayback('squat', 'def-squat', sessionId));
      expect(second.result.current.rest).toBe('waiting');
    });
  });

  it('demos five kettlebell swings and uses the rep count of a confirmed set', async () => {
    updatePreferences({ spriteReactions: {
      ...DEFAULT_SPRITE_REACTIONS, 'exercise-sprites': { celebration: 'medal', toughDay: null, idle: null },
    } });
    const view = renderWithTheme(<ExerciseSpriteFixture lift="kettlebell-swing" confirmed={{ reps: 2, oneRepMax: 106 }} />);
    await act(async () => {});
    jest.useFakeTimers();
    const sprite = () => view.UNSAFE_getByType(KettlebellSwingSprite).props;
    const span = (reps: number) => (swing.frames.length - 1 + (reps - 1) * swing.rep) * 1000 / SPRITE_FPS;

    expect(swing.previewReps).toBe(5);
    fireEvent.press(screen.getByLabelText('Play five demo swings'));
    act(() => { jest.advanceTimersByTime(span(4)); });
    expect(sprite().standing).toBeUndefined();
    act(() => { jest.advanceTimersByTime(1000 * swing.rep / SPRITE_FPS + 100); });
    expect(sprite().standing).toBe(true);

    fireEvent.press(screen.getByTestId('confirm-fixture-set'));
    expect(sprite().repeat).toBe(2);
    act(() => { jest.advanceTimersByTime(span(2) + 100); });
    expect(view.UNSAFE_queryByType(KettlebellSwingSprite)).toBeNull();
    expect(view.UNSAFE_getByType(ReactionSprite).props.clip).toBe('medal');
  });

  it('queues each confirmed set with its own reps and estimated 1RM', async () => {
    const { result } = renderHook(() => useExercisePageSpritePlayback('squat', 'def-squat', null));
    await act(async () => {});
    act(() => {
      result.current.confirm({ reps: 8, oneRepMax: 107 });
      result.current.confirm({ reps: 5, oneRepMax: 93 });
    });
    expect(result.current.cue).toMatchObject({ reps: 8, result: 107 });
    act(() => result.current.end(result.current.cue!.id));
    expect(result.current.cue).toMatchObject({ reps: 5, result: 93 });
  });

  it('uses recent form that loads after confirmation and before the reps finish', async () => {
    updatePreferences({ spriteReactions: {
      ...DEFAULT_SPRITE_REACTIONS, boga: { celebration: 'victory-selfie', toughDay: null, idle: null },
    } });
    let loadForm!: (data: Map<string, number[]>) => void;
    mockLoadRecent.mockReturnValueOnce(new Promise(resolve => { loadForm = resolve; }));
    const view = renderWithTheme(<ExerciseSpriteFixture confirmed={{ reps: 2, oneRepMax: 107 }} />);
    jest.useFakeTimers();
    fireEvent.press(screen.getByTestId('confirm-fixture-set'));
    advanceSpriteClip('squat/rep');
    expect(view.UNSAFE_getByType(RoutineFrame).props.clip).toBe('squat/rep');
    await act(async () => { loadForm(new Map([['def-squat', [100]]])); });
    advanceSpriteClip('squat/rep');
    expect(view.UNSAFE_getByType(RoutineFrame).props.clip).toBe('victory-selfie');
  });

  it('uses None for an imported squat set even when BoGa has a Celebration', async () => {
    updatePreferences({ spriteReactions: {
      ...DEFAULT_SPRITE_REACTIONS, boga: { celebration: 'victory-selfie', toughDay: null, idle: null },
    } });
    const view = renderWithTheme(<ExerciseSpriteFixture lift="barbell-back-squat" confirmed={{ reps: 1, oneRepMax: 107 }} />);
    await act(async () => {});
    jest.useFakeTimers();
    expect(view.UNSAFE_getByType(ExerciseRepSprite).props.still).toBe(true);
    fireEvent.press(screen.getByTestId('confirm-fixture-set'));
    expect(view.UNSAFE_getByType(ExerciseRepSprite).props.still).toBeUndefined();
    act(() => jest.advanceTimersByTime(backSquat.frames.at(-1)!.atMs));
    expect(view.UNSAFE_queryByType(ReactionSprite)).toBeNull();
    expect(view.UNSAFE_getByType(ExerciseRepSprite).props.still).toBe(true);
  });

  it('picks the squat bar up again after Medal when the imported idle is None', async () => {
    updatePreferences({ spriteReactions: {
      ...DEFAULT_SPRITE_REACTIONS, 'exercise-sprites': { celebration: 'medal', toughDay: null, idle: null },
    } });
    const view = renderWithTheme(<ExerciseSpriteFixture lift="barbell-back-squat" confirmed={{ reps: 1, oneRepMax: 107 }} />);
    await act(async () => {});
    jest.useFakeTimers();
    fireEvent.press(screen.getByTestId('confirm-fixture-set'));
    act(() => jest.advanceTimersByTime(backSquat.frames.at(-1)!.atMs));
    expect(view.UNSAFE_getByType(ReactionSprite).props).toMatchObject({ clip: 'medal', afterSquat: true });
    act(() => jest.advanceTimersByTime((squatRack.frames.length + REACTION_ARTWORK.medal.frames.length) * 1000 / SPRITE_FPS));
    expect(view.UNSAFE_getByType(PickUpBarSprite).props.bar.position).toBe(squatRack.frames.length - 1);
    act(() => jest.advanceTimersByTime(squatRack.frames.length * 1000 / SPRITE_FPS));
    expect(view.UNSAFE_getByType(ExerciseRepSprite).props.still).toBe(true);
  });

  it.each([
    ['lying-face-pull', facePull], ['incline-dumbbell-bench-press', inclineBench], ['preacher-curl-exercise-sprites', preacherCurl],
  ] as const)('plays %s on the default logger and returns to its starting pose', async (animation, art) => {
    const view = renderWithTheme(<ExerciseSpriteFixture lift={animation} />);
    await act(async () => {});
    jest.useFakeTimers();
    const playback = () => view.UNSAFE_getByType(ExerciseRepSprite).props;
    expect(playback()).toMatchObject({ animation, still: true });
    fireEvent.press(screen.getByLabelText('Play a demo rep'));
    expect(playback()).toMatchObject({ animation, repeat: 1 });
    act(() => jest.advanceTimersByTime(art.frames.at(-1)!.atMs));
    expect(playback()).toMatchObject({ animation, still: true });
  });

  it('plays the logged Arnold reps, gets up for the named Tough Day clip once and stays up to wait', async () => {
    updatePreferences({ spriteReactions: {
      ...DEFAULT_SPRITE_REACTIONS, boga: { celebration: null, toughDay: 'slump', idle: null },
    } });
    const view = renderWithTheme(<ExerciseSpriteFixture lift="dumbbell-arnold-press" confirmed={{ reps: 2, oneRepMax: 75 }} />);
    await act(async () => {});
    jest.useFakeTimers();
    const sprite = () => view.UNSAFE_getByType(RoutineFrame).props;
    const rep = 'dumbbell-arnold-press/rep';
    const reaction = 'slump';
    expect(sprite().clip).toBe('dumbbell-arnold-press/waiting');
    fireEvent.press(screen.getByTestId('confirm-fixture-set'));
    expect(sprite()).toMatchObject({ clip: rep, repeat: 2 });
    advanceSpriteClip(rep);
    expect(sprite().clip).toBe(rep);
    advanceSpriteClip(rep);
    // Off the seat first: the slump is a standing clip. `leadIn` plays a clip's
    // lead-in frames and says which were an exit's or entry's.
    const leadIn = () => {
      const transits = new Set<string | null>();
      for (let frame = 0; sprite().bridge && frame < 200; frame += 1) {
        transits.add(sprite().transit);
        act(() => jest.advanceTimersByTime(1000 / SPRITE_FPS));
      }
      return transits;
    };
    expect(sprite()).toMatchObject({ clip: reaction, bridge: true });
    expect(leadIn()).toContain('exit');
    expect(sprite()).toMatchObject({ clip: reaction, bridge: false });
    advanceSpriteClip(reaction);
    expect(sprite()).toMatchObject({ clip: 'standing', transit: null });
    fireEvent.press(screen.getByTestId('confirm-fixture-set'));
    expect(leadIn()).toContain('entry');
    expect(sprite()).toMatchObject({ clip: rep, bridge: false });
  });

  it('holds imported squat reps while blurred and finishes both reps after focus returns', () => {
    jest.useFakeTimers();
    const listeners: Record<string, () => void> = {};
    const navigation = {
      isFocused: () => true,
      addListener: (event: string, callback: () => void) => { listeners[event] = callback; return () => undefined; },
    };
    const finished = jest.fn();
    const repMs = backSquat.frames.at(-1)!.atMs;
    renderWithTheme(
      <NavigationContext.Provider value={navigation as never}>
        <ExerciseRepSprite animation="barbell-back-squat" character={DEFAULT_SPRITE_CHARACTER} onEnd={finished} repeat={2} size={64} />
      </NavigationContext.Provider>,
    );
    act(() => { jest.advanceTimersByTime(repMs / 2); listeners.blur(); });
    act(() => { jest.advanceTimersByTime(repMs * 2); });
    expect(finished).not.toHaveBeenCalled();
    act(() => listeners.focus());
    act(() => { jest.advanceTimersByTime(repMs); });
    expect(finished).not.toHaveBeenCalled();
    act(() => { jest.advanceTimersByTime(repMs); });
    expect(finished).toHaveBeenCalledTimes(1);
  });

  it('draws nothing without a lift, and reads no form', () => {
    renderWithTheme(<ExerciseSpriteFixture lift={null} />);
    expect(screen.queryByTestId('exercise-page-sprite', hidden)).toBeNull();
    expect(mockLoadRecent).not.toHaveBeenCalled();
  });

  it('hides the timer bar sprite when the exercise page shows its own sprite', () => {
    const bar = (sprite?: boolean) => (
      <RestTimerBar onAdjust={jest.fn()} onDismiss={jest.fn()} onRestart={jest.fn()} sprite={sprite} view={running} />
    );
    const view = renderWithTheme(bar());
    expect(screen.getByTestId('rest-timer-sprite', hidden)).toBeTruthy();
    view.rerender(bar(false));
    expect(screen.queryByTestId('rest-timer-sprite', hidden)).toBeNull();
  });
});

// The logger plays BoGa through one routine player: every state change is a
// bridge from the frame on screen, never a cut.
describe('the logger\'s BoGa routine', () => {
  const LOOK = { hairStyle: DEFAULT_SPRITE_CHARACTER.hairStyle, accessory: DEFAULT_SPRITE_CHARACTER.accessory, floor: false };
  const T = 1_000_000;
  const frameOf = (view: ReturnType<typeof renderWithTheme>) => view.UNSAFE_getByType(RoutineFrame).props;
  const tick = () => act(() => { jest.advanceTimersByTime(1000 / SPRITE_FPS); });
  const drawn = (keyframe: Keyframe) => drawPose(keyframe.pose, keyframe.fx, LOOK);
  /** Steps a frame at a time until `done` holds for the frame shown; fails after `limit` frames. */
  const tickUntil = (view: ReturnType<typeof renderWithTheme>, done: (frame: ReturnType<typeof frameOf>) => boolean, limit = 400) => {
    for (let frame = 0; frame < limit; frame += 1) {
      if (done(frameOf(view))) return frame;
      tick();
    }
    throw new Error(`still ${JSON.stringify(frameOf(view).clip)} after ${limit} frames`);
  };
  /** What plays as runs of [clip, bridge], until `until` plays its own frames. */
  const playRuns = (view: ReturnType<typeof renderWithTheme>, until: ClipId) => {
    const runs: [ClipId, boolean][] = [];
    tickUntil(view, ({ clip, bridge: bridging }) => {
      const previous = runs.at(-1);
      if (!previous || previous[0] !== clip || previous[1] !== bridging) runs.push([clip, bridging]);
      return runs.length > 1 && clip === until && !bridging;
    });
    return runs;
  };
  const choose = (boga: { celebration: 'fist-pump' | null; idle: 'resting' | null }) =>
    updatePreferences({ spriteReactions: { ...DEFAULT_SPRITE_REACTIONS, boga: { ...boga, toughDay: null } } });
  /** Waits until it is standing and breathing. */
  const standUp = (view: ReturnType<typeof renderWithTheme>) =>
    tickUntil(view, ({ clip, bridge: bridging }) => clip === 'standing' && !bridging);

  it('plays a confirmed set as bridge, reps, bridge, reaction, bridge, standing breath', async () => {
    choose({ celebration: 'fist-pump', idle: null });
    jest.useFakeTimers();
    const view = renderWithTheme(<ExerciseSpriteFixture lift="curl" confirmed={{ reps: 2, oneRepMax: 107 }} />);
    await act(async () => {});
    standUp(view);
    fireEvent.press(screen.getByTestId('confirm-fixture-set'));
    expect(frameOf(view)).toMatchObject({ clip: 'curl/rep', repeat: 2 });
    expect(playRuns(view, 'standing')).toEqual([
      ['curl/rep', true], ['curl/rep', false], ['fist-pump', true], ['fist-pump', false], ['standing', true], ['standing', false],
    ]);
  });

  it('rotates the idle clips while waiting, standing still between them, whatever Idle choice is stored', async () => {
    const played = async (idle: 'resting' | null) => {
      choose({ celebration: null, idle });
      jest.useFakeTimers();
      const view = renderWithTheme(<ExerciseSpriteFixture />);
      await act(async () => {});
      const clips: ClipId[] = [];
      for (let frame = 0; frame < 1200; frame += 1) {
        if (frameOf(view).clip !== clips.at(-1)) clips.push(frameOf(view).clip);
        tick();
      }
      view.unmount();
      jest.useRealTimers();
      return clips;
    };
    const clips = await played(null);
    expect(clips[0]).toBe('squat/waiting');
    const after = clips.slice(1);
    expect(after.filter((_, index) => index % 2 === 0)).toEqual(after.filter((_, index) => index % 2 === 0).map(() => 'standing'));
    const idles = after.filter((_, index) => index % 2 === 1);
    expect(idles.length).toBeGreaterThan(5);
    expect(idles).toEqual(seededIdles('def-squat', idles.length));
    expect(await played('resting')).toEqual(clips);
  });

  // A lift on equipment: what plays as runs of [clip, exit | entry | bridge | own frames].
  const playParts = (view: ReturnType<typeof renderWithTheme>, until: ClipId) => {
    const runs: [ClipId, string][] = [];
    tickUntil(view, ({ clip, bridge: bridging, transit }) => {
      const part = transit ?? (bridging ? 'bridge' : 'own');
      const previous = runs.at(-1);
      if (!previous || previous[0] !== clip || previous[1] !== part) runs.push([clip, part]);
      return runs.length > 1 && clip === until && part === 'own';
    });
    return runs.filter(([, part]) => part !== 'bridge');
  };

  it('gets off the bench before a standing clip and back on it before the next rep', async () => {
    choose({ celebration: 'fist-pump', idle: null });
    jest.useFakeTimers();
    const view = renderWithTheme(<ExerciseSpriteFixture lift="bench" confirmed={{ reps: 1, oneRepMax: 107 }} />);
    await act(async () => {});
    // On the bench at first, then up beside it.
    expect(frameOf(view)).toMatchObject({ clip: 'bench/waiting', bridge: false, transit: null });
    expect(playParts(view, 'standing')).toEqual([['bench/waiting', 'own'], ['standing', 'exit'], ['standing', 'own']]);
    fireEvent.press(screen.getByTestId('confirm-fixture-set'));
    expect(playParts(view, 'standing')).toEqual([
      ['bench/rep', 'entry'], ['bench/rep', 'own'], ['fist-pump', 'exit'], ['fist-pump', 'own'], ['standing', 'own'],
    ]);
    // A new set while idling: back onto the bench first.
    fireEvent.press(screen.getByTestId('confirm-fixture-set'));
    expect(playParts(view, 'bench/rep')).toEqual([['bench/rep', 'entry'], ['bench/rep', 'own']]);
  });

  it('without a reaction, waits once on the bench after the reps, then gets up beside it', async () => {
    choose({ celebration: null, idle: null });
    jest.useFakeTimers();
    const view = renderWithTheme(<ExerciseSpriteFixture lift="bench" confirmed={{ reps: 1, oneRepMax: 107 }} />);
    await act(async () => {});
    fireEvent.press(screen.getByTestId('confirm-fixture-set'));
    expect(playParts(view, 'standing')).toEqual([
      ['bench/rep', 'own'], ['bench/waiting', 'own'], ['standing', 'exit'], ['standing', 'own'],
    ]);
  });

  it.each([
    ['a demo tap mid-rep', (): void => { fireEvent.press(screen.getByLabelText('Play a demo rep')); }, 'curl/rep' as const],
    ['a set confirmed mid-reaction', (): void => { fireEvent.press(screen.getByTestId('confirm-fixture-set')); }, 'fist-pump' as const],
  ])('plays %s next, its bridge starting from the frame on screen', async (_, press, during) => {
    choose({ celebration: 'fist-pump', idle: null });
    const view = renderWithTheme(<ExerciseSpriteFixture lift="curl" confirmed={{ reps: 1, oneRepMax: 107 }} />);
    await act(async () => {});
    jest.useFakeTimers();
    fireEvent.press(screen.getByTestId('confirm-fixture-set'));
    tickUntil(view, ({ clip, bridge: bridging }) => clip === during && !bridging);
    tick();
    tick();
    press();
    // The queued cue waits for the set's reaction, then starts from its last frame.
    tickUntil(view, ({ clip, bridge: bridging }) => clip === 'fist-pump' && !bridging);
    tickUntil(view, ({ clip }) => clip !== 'fist-pump');
    const reaction = clipById('fist-pump').keyframes;
    expect(frameOf(view)).toMatchObject({ clip: 'curl/rep', bridge: true, repeat: 1 });
    expect(frameOf(view).frame).toEqual(drawn(bridge(reaction.at(-1)!, clipById('curl/rep').keyframes[0])[0]));
  });

  it('sits down, falls asleep and wakes on a tap through bridges', async () => {
    jest.useFakeTimers({ now: T });
    const view = renderWithTheme(<ExerciseSpriteFixture sessionId={loggedAt(T)} />);
    await act(async () => {});
    act(() => { jest.advanceTimersByTime(200_000 - Date.now() + T); });
    expect(frameOf(view)).toMatchObject({ clip: 'long-idle/sitting', bridge: true });
    // Crouch, sit: 3 px a frame at most.
    expect(tickUntil(view, ({ bridge: bridging }) => !bridging)).toBeGreaterThan(2);
    act(() => { jest.advanceTimersByTime(300_000 - Date.now() + T); });
    expect(frameOf(view)).toMatchObject({ clip: 'asleep', bridge: true });
    tickUntil(view, ({ bridge: bridging }) => !bridging);
    expect(frameOf(view).clip).toBe('asleep');
    fireEvent.press(screen.getByLabelText('Play a demo rep'));
    expect(frameOf(view)).toMatchObject({ clip: 'squat/rep', bridge: true });
    expect(frameOf(view).frame).toEqual(drawn(bridge(clipById('asleep').keyframes[0], clipById('squat/rep').keyframes[0])[0]));
    tickUntil(view, ({ clip, bridge: bridging }) => clip === 'squat/waiting' && !bridging);
  });

  it('shows one still frame with Reduce Motion, and a tap plays nothing', async () => {
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
    const view = renderWithTheme(<ExerciseSpriteFixture />);
    await act(async () => {});
    jest.useFakeTimers();
    const waiting = clipById('squat/waiting');
    const still = drawn(waiting.keyframes[waiting.still]);
    expect(frameOf(view).frame).toEqual(still);
    act(() => { jest.advanceTimersByTime(5_000); });
    fireEvent.press(screen.getByLabelText('Play a demo rep'));
    act(() => { jest.advanceTimersByTime(5_000); });
    expect(frameOf(view)).toMatchObject({ clip: 'squat/waiting', frame: still });
  });

  it('leaves the Exercise Sprites lifts on their own players', async () => {
    const view = renderWithTheme(<ExerciseSpriteFixture lift="barbell-back-squat" />);
    await act(async () => {});
    expect(view.UNSAFE_queryByType(RoutineFrame)).toBeNull();
    expect(screen.queryByTestId('walk-lane', hidden)).toBeNull();
    expect(view.UNSAFE_getByType(ExerciseRepSprite).props).toMatchObject({ animation: 'barbell-back-squat', still: true });
  });
});

// [[sprites.bottom-replay]]: the overview's Bottom sprite.
describe('the Bottom session sprite', () => {
  const T = 1_000_000;
  const row = (id: string, done = true) => ({
    id, typeLabel: '—', weightReps: '100 × 5', oneRepMax: '—', volume: '—', done, oneRepMaxRecord: false, weightRecord: false,
  });
  const squatCard = (rows = [row('set-1')]) => card({ id: 'se-squat', exerciseDefinitionId: 'def-squat', rows });
  const bottom = (cards: SessionViewExerciseCard[]) => <SessionBottomSprite cards={cards} sessionId="s" />;
  // Fake timers before the render: a logged set starts playing as the sprite mounts.
  const renderBottom = async (cards: SessionViewExerciseCard[]) => {
    jest.useFakeTimers();
    const view = renderWithTheme(bottom(cards));
    await act(async () => {});
    return view;
  };
  const clip = (view: ReturnType<typeof renderWithTheme>) => view.UNSAFE_getByType(RoutineFrame).props.clip;
  const replay = () => fireEvent.press(screen.getByLabelText('Replay last exercise'));
  const celebrate = () => updatePreferences({ spriteReactions: {
    ...DEFAULT_SPRITE_REACTIONS, boga: { celebration: 'sunglasses', toughDay: null, idle: null },
  } });

  it('picks the last logged set once the overview shows it done, else the last done set, which only a tap plays', () => {
    const cards = [squatCard([row('set-1'), row('set-2', false)]), card({ id: 'se-row', exerciseDefinitionId: 'def-row', rows: [row('set-3', false)] })];
    expect(bottomSpriteSet(cards, null)).toEqual({ exerciseDefinitionId: 'def-squat', oneRepMaxKg: null, logKey: null });
    expect(bottomSpriteSet(cards, { setId: 'set-2', oneRepMaxKg: 110, atMs: T })).toMatchObject({ logKey: null });
    expect(bottomSpriteSet([cards[0], card({ ...cards[1], rows: [row('set-3')] })], { setId: 'set-1', oneRepMaxKg: 110, atMs: T }))
      .toEqual({ exerciseDefinitionId: 'def-squat', oneRepMaxKg: 110, logKey: `set-1@${T}` });
    expect(bottomSpriteSet([squatCard([row('set-1', false)])], null)).toBeNull();
  });

  it('stands 64 pt on + Add exercise, centred, with its feet on the button', async () => {
    const view = await renderBottom([squatCard()]);
    expect(screen.getByTestId('session-bottom-sprite', hidden).props.width).toBe(64);
    // It rests centred on the strip it walks along, its feet on the button.
    const lane = StyleSheet.flatten(screen.getByTestId('walk-lane', hidden).props.style);
    expect(lane).toMatchObject({ alignSelf: 'stretch', alignItems: 'center', marginBottom: -16 });
    expect(within(screen.getByTestId('walk-lane', hidden)).getByTestId('session-bottom-sprite-replay', hidden)).toBeTruthy();
    // Once laid out, it may walk either way from the centre, less the edges; a button too narrow for a walk keeps it still.
    const walk = () => view.UNSAFE_getByType(BoGaRoutinePlayer).props.walk;
    layOut(390);
    expect(walk()).toEqual({ min: -(390 - 64) / 4 + 4, max: (390 - 64) / 4 - 4 });
    layOut(100);
    expect(walk()).toBeNull();
  });

  it('walks short of a button beside + Add exercise, still resting centred on the row', async () => {
    jest.useFakeTimers();
    const view = renderWithTheme(<SessionBottomSprite cards={[squatCard()]} endInset={56} sessionId="s" />);
    await act(async () => {});
    layOut(390);
    expect(view.UNSAFE_getByType(BoGaRoutinePlayer).props.walk).toEqual({ min: -(390 - 64) / 4 + 4, max: (390 - 56 - 64 - (390 - 64) / 2) / 2 - 4 });
  });

  it('plays 3 reps of a newer logged set, whatever its reps, then the recent-form reaction, then idles', async () => {
    celebrate();
    recordLoggedSet('s', { setId: 'set-1', oneRepMaxKg: 120 });
    const view = await renderBottom([squatCard()]);
    expect(BOTTOM_SPRITE_REPS).toBe(3);
    expect(view.UNSAFE_getByType(RoutineFrame).props).toMatchObject({ clip: 'squat/rep', repeat: 3 });
    advanceSpriteClip('squat/rep');
    advanceSpriteClip('squat/rep');
    expect(clip(view)).toBe('squat/rep');
    advanceSpriteClip('squat/rep');
    expect(clip(view)).toBe('sunglasses');
    advanceSpriteClip('sunglasses');
    // Up after its reaction: it breathes where it stands.
    expect(clip(view)).toBe('standing');
  });

  it.each([
    ['after its play', 'def-squat'],
    ['with nothing in hand', 'def-row'],
  ])('rotates the idle clips while waiting %s', async (_, exerciseDefinitionId) => {
    recordLoggedSet('s', { setId: 'set-1', oneRepMaxKg: null });
    const view = await renderBottom([card({ id: 'se-squat', exerciseDefinitionId, rows: [row('set-1')] })]);
    const played = new Set<string>();
    // 100 s, well inside the 300 s before it sleeps.
    for (let frame = 0; frame < 1200; frame += 1) {
      act(() => { jest.advanceTimersByTime(Math.ceil(1000 / SPRITE_FPS)); });
      played.add(clip(view));
    }
    const idles = seededIdles(exerciseDefinitionId, 5);
    expect([...played]).toEqual(expect.arrayContaining(['standing', ...idles]));
  });

  it('skips the reaction when the set has no estimated 1RM, as the logger does', async () => {
    celebrate();
    recordLoggedSet('s', { setId: 'set-1', oneRepMaxKg: null });
    const view = await renderBottom([squatCard()]);
    for (let rep = 0; rep < 3; rep += 1) advanceSpriteClip('squat/rep');
    expect(clip(view)).toBe('squat/waiting');
  });

  it('plays 3 kettlebell swings too', async () => {
    recordLoggedSet('s', { setId: 'set-1', oneRepMaxKg: null });
    const view = await renderBottom([card({ id: 'se-swing', exerciseDefinitionId: 'def-swing', rows: [row('set-1')] })]);
    expect(view.UNSAFE_getByType(KettlebellSwingSprite).props.repeat).toBe(3);
  });

  it('plays several sets logged while away once, and never again on a remount', async () => {
    recordLoggedSet('s', { setId: 'set-1', oneRepMaxKg: 100 });
    recordLoggedSet('s', { setId: 'set-2', oneRepMaxKg: 100 });
    const first = await renderBottom([squatCard([row('set-1'), row('set-2')])]);
    expect(clip(first)).toBe('squat/rep');
    for (let rep = 0; rep < 3; rep += 1) advanceSpriteClip('squat/rep');
    expect(clip(first)).toBe('squat/waiting');
    advanceSpriteClip('squat/rep');
    expect(clip(first)).toBe('squat/waiting');
    first.unmount();
    const second = renderWithTheme(bottom([squatCard([row('set-1'), row('set-2')])]));
    expect(clip(second)).toBe('squat/waiting');
  });

  it('waits for the overview to show the logged set done, then plays it', async () => {
    recordLoggedSet('s', { setId: 'set-2', oneRepMaxKg: 100 });
    const view = await renderBottom([squatCard([row('set-1'), row('set-2', false)])]);
    expect(clip(view)).toBe('squat/waiting');
    view.rerender(bottom([squatCard([row('set-1'), row('set-2')])]));
    expect(view.UNSAFE_getByType(RoutineFrame).props).toMatchObject({ clip: 'squat/rep', repeat: 3 });
  });

  it('sleeps the Idle setting\'s time after the last set, and again after a tap that replays and wakes it', async () => {
    jest.useFakeTimers({ now: T + 1_000 });
    recordActivity('s', T);
    const view = renderWithTheme(bottom([squatCard()]));
    expect(clip(view)).toBe('squat/waiting');
    act(() => { jest.advanceTimersByTime(298_999); });
    expect(clip(view)).not.toBe('asleep');
    act(() => { jest.advanceTimersByTime(1); });
    expect(clip(view)).toBe('asleep');
    replay();
    expect(view.UNSAFE_getByType(RoutineFrame).props).toMatchObject({ clip: 'squat/rep', repeat: 3, bridge: true });
    advanceBridge('asleep', 'squat/rep');
    for (let rep = 0; rep < 3; rep += 1) advanceSpriteClip('squat/rep');
    expect(clip(view)).toBe('squat/waiting');
    // From the end of its play and 10 s on the equipment.
    const steppedOff = steppedOffAtMs('s', 10)!;
    act(() => { jest.advanceTimersByTime(steppedOff + 299_999 - Date.now()); });
    expect(clip(view)).not.toBe('asleep');
    act(() => { jest.advanceTimersByTime(1); });
    expect(clip(view)).toBe('asleep');
  });

  it('replays the logged set\'s whole play on a tap, reaction included', async () => {
    celebrate();
    recordLoggedSet('s', { setId: 'set-1', oneRepMaxKg: 120 });
    const view = await renderBottom([squatCard()]);
    for (let rep = 0; rep < 3; rep += 1) advanceSpriteClip('squat/rep');
    advanceSpriteClip('sunglasses');
    expect(clip(view)).toBe('standing');
    replay();
    expect(view.UNSAFE_getByType(RoutineFrame).props).toMatchObject({ clip: 'squat/rep', repeat: 3 });
    for (let rep = 0; rep < 3; rep += 1) advanceSpriteClip('squat/rep');
    expect(clip(view)).toBe('sunglasses');
  });

  it('only wakes on a tap before any set is logged, standing without a lift', async () => {
    jest.useFakeTimers({ now: T });
    recordActivity('s', T - 300_000);
    const view = renderWithTheme(bottom([squatCard([row('set-1', false)])]));
    expect(view.UNSAFE_getByType(RoutineFrame).props).toMatchObject({ clip: 'asleep', bridge: false });
    replay();
    // Gets up through a bridge to stand with nothing in hand.
    expect(view.UNSAFE_getByType(RoutineFrame).props).toMatchObject({ clip: 'standing', bridge: true, repeat: 1 });
    advanceBridge('asleep', 'standing');
    expect(view.UNSAFE_getByType(RoutineFrame).props).toMatchObject({ clip: 'standing', bridge: false });
  });

  it('idles without playing when the logged exercise has no animation', async () => {
    recordLoggedSet('s', { setId: 'set-1', oneRepMaxKg: 100 });
    const view = await renderBottom([card({ id: 'se-row', exerciseDefinitionId: 'def-row', rows: [row('set-1')] })]);
    expect(clip(view)).toBe('standing');
    replay();
    act(() => { jest.advanceTimersByTime(5_000); });
    expect(clip(view)).toBe('standing');
  });

  it('with no lift, falls asleep through a bridge too', async () => {
    jest.useFakeTimers({ now: T });
    recordActivity('s', T);
    const view = renderWithTheme(bottom([squatCard([row('set-1', false)])]));
    expect(clip(view)).toBe('standing');
    act(() => { jest.advanceTimersByTime(300_000); });
    expect(view.UNSAFE_getByType(RoutineFrame).props).toMatchObject({ clip: 'asleep', bridge: true });
  });

  it('drops a play its set\'s undo cut short, so the lift\'s return does not replay it', async () => {
    recordLoggedSet('s', { setId: 'set-1', oneRepMaxKg: null });
    const view = await renderBottom([squatCard()]);
    expect(clip(view)).toBe('squat/rep');
    view.rerender(bottom([squatCard([row('set-1', false)])]));
    expect(clip(view)).toBe('standing');
    view.rerender(bottom([squatCard()]));
    expect(clip(view)).toBe('squat/waiting');
  });

  it('shows a still frame with Reduce Motion, playing nothing', async () => {
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
    recordLoggedSet('s', { setId: 'set-1', oneRepMaxKg: 100 });
    const view = await renderBottom([squatCard()]);
    expect(clip(view)).toBe('squat/waiting');
    replay();
    expect(clip(view)).toBe('squat/waiting');
  });
});

// [[sprites.sleep]]: the timer keeps its rule, asleep one rest length after
// the rest ends; the Default logger's and the Bottom sprites share the
// session's clock and fall asleep by the Idle setting, whatever the rest.
describe('the timer\'s sleep beside the logger and Bottom sprites\' long idle', () => {
  const T = 1_000_000;
  const D = 90;
  const row = (id: string, done = true) => ({
    id, typeLabel: '—', weightReps: '100 × 5', oneRepMax: '—', volume: '—', done, oneRepMaxRecord: false, weightRecord: false,
  });
  const squatCard = (rows: ReturnType<typeof row>[]) => card({ id: 'se-squat', exerciseDefinitionId: 'def-squat', rows });

  // The exercise page's sprites, wired as the page wires them: confirming a set
  // restarts the rest, records the set for the overview, then plays it.
  function ExercisePage({ autoStart }: { autoStart: boolean }) {
    const restTimer = useSessionRestTimer('s', { defaultDurationSec: D, autoStart });
    const playback = useExercisePageSpritePlayback('squat', 'def-squat', 's');
    const logSet = () => {
      restTimer.onSetConfirmed();
      recordLoggedSet('s', { setId: 'set-2', oneRepMaxKg: null });
      playback.confirm({ reps: 1, oneRepMax: null });
    };
    return (
      <>
        <TimerSprite size={32} testID="timer-sprite" view={restTimer.view} />
        <ExercisePageSprite lift="squat" playback={playback} />
        <Pressable onPress={logSet} testID="log-set-2" />
      </>
    );
  }
  // The overview's Bottom sprite, on the same session.
  function Overview({ cards }: { cards: SessionViewExerciseCard[] }) {
    return <SessionBottomSprite cards={cards} sessionId="s" />;
  }
  const clipOf = (view: ReturnType<typeof renderWithTheme>, testID: string) =>
    [...view.UNSAFE_queryAllByType(SpriteView), ...view.UNSAFE_queryAllByType(RoutineFrame)]
      .find(sprite => sprite.props.testID === testID)?.props.clip;
  // The logger and Bottom sprites are awake in any waiting, idle or long-idle clip short of asleep.
  const awake = (clip: string | undefined) => (clip === undefined || clip === 'asleep' ? clip : 'awake');
  const clips = (view: ReturnType<typeof renderWithTheme>) => [
    clipOf(view, 'timer-sprite'), awake(clipOf(view, 'exercise-page-sprite')), awake(clipOf(view, 'session-bottom-sprite')),
  ];
  const advanceTo = (atMs: number) => act(() => { jest.advanceTimersByTime(atMs - Date.now()); });
  // The Bottom sprite plays the newer logged set as it mounts: its clock runs
  // from that play's end and 10 s on the equipment.
  const afterBottomPlay = () => {
    for (let rep = 0; rep < BOTTOM_SPRITE_REPS; rep += 1) advanceSpriteClip('squat/rep');
    return steppedOffAtMs('s', 10)!;
  };

  it.each([['as set', 0], ['lengthened by 30 s', 30]])(
    'sleeps the timer one set rest length after a rest %s ends, and the logger and Bottom sprites the Idle time after the set, rest or not',
    async (_, extraSec) => {
      jest.useFakeTimers({ now: T });
      updatePreferences({ spriteIdleMin: 1 });
      // The set that started the rest, already shown done on the overview.
      recordLoggedSet('s', { setId: 'set-1', oneRepMaxKg: null });
      startRestTimer('s', D, T);
      if (extraSec) adjustRestTimer('s', extraSec, T);
      const view = renderWithTheme(<><ExercisePage autoStart /><Overview cards={[squatCard([row('set-1')])]} /></>);
      await act(async () => {});
      const endsAtMs = T + (D + extraSec) * 1000;
      const asleepAtMs = endsAtMs + D * 1000;

      const steppedOff = afterBottomPlay();
      expect(steppedOff + 60_000).toBeLessThan(endsAtMs - 10_000);
      advanceTo(steppedOff + 59_999);
      expect(clips(view)).toEqual(['resting', 'awake', 'awake']);
      advanceTo(steppedOff + 60_000);
      expect(clips(view)).toEqual(['resting', 'asleep', 'asleep']);
      advanceTo(endsAtMs - 1);
      expect(clips(view)).toEqual(['ready', 'asleep', 'asleep']);
      advanceTo(endsAtMs);
      expect(clips(view)).toEqual(['over', 'asleep', 'asleep']);
      advanceTo(asleepAtMs - 1);
      expect(clips(view)).toEqual(['over', 'asleep', 'asleep']);
      advanceTo(asleepAtMs);
      expect(clips(view)).toEqual(['asleep', 'asleep', 'asleep']);
    },
  );

  it('sleeps the logger and Bottom sprites the Idle time after the last set, and a set logged on the exercise page wakes both until the Idle time after they step off', async () => {
    jest.useFakeTimers({ now: T });
    recordLoggedSet('s', { setId: 'set-1', oneRepMaxKg: null });
    const page = <ExercisePage autoStart={false} />;
    const view = renderWithTheme(<>{page}<Overview cards={[squatCard([row('set-1'), row('set-2', false)])]} /></>);
    await act(async () => {});
    const firstOff = afterBottomPlay();
    advanceTo(firstOff + 299_999);
    expect(clips(view)).toEqual([undefined, 'awake', 'awake']);
    advanceTo(firstOff + 300_000);
    expect(clips(view)).toEqual([undefined, 'asleep', 'asleep']);

    fireEvent.press(screen.getByTestId('log-set-2'));
    expect(clipOf(view, 'exercise-page-sprite')).toBe('squat/rep');
    // Back on the overview, which now shows the set done: it plays its 3 reps.
    view.rerender(<>{page}<Overview cards={[squatCard([row('set-1'), row('set-2')])]} /></>);
    expect(view.UNSAFE_getAllByType(RoutineFrame).find(sprite => sprite.props.testID === 'session-bottom-sprite')?.props)
      .toMatchObject({ clip: 'squat/rep', repeat: BOTTOM_SPRITE_REPS });
    for (let rep = 0; rep <= BOTTOM_SPRITE_REPS; rep += 1) advanceSpriteClip('squat/rep');
    // The later of the two plays' ends, and 10 s on the equipment.
    const steppedOff = steppedOffAtMs('s', 10)!;
    advanceTo(steppedOff + 299_999);
    expect(clips(view)).toEqual([undefined, 'awake', 'awake']);
    advanceTo(steppedOff + 300_000);
    expect(clips(view)).toEqual([undefined, 'asleep', 'asleep']);
  });

  it('wakes the Bottom sprite when the overview regains focus after a touch on the logger, before its cards change', async () => {
    jest.useFakeTimers({ now: T });
    recordLoggedSet('s', { setId: 'set-1', oneRepMaxKg: null });
    // Every sprite on the overview listens for focus, as in the app.
    let focused = true;
    const listeners: { event: string; callback: () => void }[] = [];
    const navigation = {
      isFocused: () => focused,
      addListener: (event: string, callback: () => void) => {
        const entry = { event, callback };
        listeners.push(entry);
        return () => { listeners.splice(listeners.indexOf(entry), 1); };
      },
    };
    const emit = (event: string) => listeners.filter(entry => entry.event === event).forEach(entry => entry.callback());
    const cards = [squatCard([row('set-1')])];
    const view = renderWithTheme(
      <>
        <ExercisePage autoStart={false} />
        <NavigationContext.Provider value={navigation as never}><Overview cards={cards} /></NavigationContext.Provider>
      </>,
    );
    await act(async () => {});
    const firstOff = afterBottomPlay();
    advanceTo(firstOff + 300_000);
    expect(clipOf(view, 'session-bottom-sprite')).toBe('asleep');
    act(() => { focused = false; emit('blur'); });

    advanceTo(firstOff + 400_000);
    fireEvent.press(screen.getByLabelText('Play a demo rep'));
    // Up from the floor, then the rep.
    advanceBridge('asleep', 'squat/rep');
    advanceSpriteClip('squat/rep');
    expect(clipOf(view, 'exercise-page-sprite')).toBe('squat/waiting');
    act(() => { focused = true; emit('focus'); });
    expect(awake(clipOf(view, 'session-bottom-sprite'))).toBe('awake');
    // The demo's end, and 10 s on the equipment.
    const steppedOff = steppedOffAtMs('s', 10)!;
    advanceTo(steppedOff + 299_999);
    expect(awake(clipOf(view, 'session-bottom-sprite'))).toBe('awake');
    advanceTo(steppedOff + 300_000);
    expect(clipOf(view, 'session-bottom-sprite')).toBe('asleep');
  });

  it('after an app restart plays nothing on its own, and a tap replays 3 reps of the last done set in card order without a reaction', async () => {
    updatePreferences({ spriteReactions: {
      ...DEFAULT_SPRITE_REACTIONS, boga: { celebration: 'sunglasses', toughDay: 'wipeout', idle: null },
    } });
    jest.useFakeTimers({ now: T });
    const cards = [
      card({ id: 'se-row', exerciseDefinitionId: 'def-row', rows: [row('set-0')] }),
      // A session best above the recent 100 kg: a replay that used it would celebrate.
      card({ ...squatCard([row('set-1'), row('set-2', false)]), sessionBestE1rmKg: 120 }),
      card({ id: 'se-swing', exerciseDefinitionId: 'def-swing', rows: [row('set-3', false)] }),
    ];
    const view = renderWithTheme(<Overview cards={cards} />);
    await act(async () => {});
    expect(clipOf(view, 'session-bottom-sprite')).toBe('squat/waiting');
    fireEvent.press(screen.getByLabelText('Replay last exercise'));
    expect(view.UNSAFE_getByType(RoutineFrame).props).toMatchObject({ clip: 'squat/rep', repeat: BOTTOM_SPRITE_REPS });
    for (let rep = 0; rep < BOTTOM_SPRITE_REPS; rep += 1) advanceSpriteClip('squat/rep');
    expect(clipOf(view, 'session-bottom-sprite')).toBe('squat/waiting');
  });
});

function advanceSpriteClip(clip: ClipId) {
  act(() => jest.advanceTimersByTime(clipById(clip).keyframes.length * 1000 / SPRITE_FPS));
}

// The routine player's bridge from one clip's pose into the next.
function advanceBridge(from: ClipId, to: ClipId) {
  act(() => jest.advanceTimersByTime(bridge(clipById(from).keyframes[0], clipById(to).keyframes[0]).length * 1000 / SPRITE_FPS));
}
