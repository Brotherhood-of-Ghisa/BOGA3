/* eslint-disable import/first */
const mockLoadRecent = jest.fn();
jest.mock('@/src/sprites/recent-form', () => ({ loadRecentBestE1rms: (ids: string[]) => mockLoadRecent(ids) }));
let mockCatalogExercises: { id: string; spriteAnimation: string | null }[] = [];
jest.mock('@/src/exercise-catalog/cache', () => ({ useExerciseCatalog: () => ({ exercises: mockCatalogExercises }) }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }) }));

import { act, fireEvent, renderHook, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { AppState, PixelRatio, Pressable, StyleSheet, type AppStateStatus } from 'react-native';
import { Rect } from 'react-native-svg';
import { NavigationContext } from 'expo-router/react-navigation';

import { RestTimerBar } from '@/components/session-recorder/rest-timer-bar';
import { ExerciseRepSprite } from '@/components/sprites/exercise-rep-sprite';
import { KettlebellSwingSprite } from '@/components/sprites/kettlebell-swing-sprite';
import { CardSprite } from '@/components/sprites/card-sprite';
import { ExercisePageSprite, PAGE_SPRITE_SIZE, useExercisePageSpritePlayback, usePageSpriteLift, type SpriteSleepInput } from '@/components/sprites/exercise-page-sprite';
import { PickUpBarSprite, ReactionSprite } from '@/components/sprites/reaction-sprite';
import { SpriteView, useSpriteFrame } from '@/components/sprites/sprite-view';
import { SpritesSettingsScreen } from '@/components/sprites/sprites-settings';
import { useSpriteActive } from '@/components/sprites/use-sprite-active';
import { SessionExerciseCard } from '@/components/session-view/session-exercise-card';
import {
  __resetAccountLocalPreferencesForTests, ensureAccountLocalPreferencesLoaded, getAccountLocalPreferenceState,
  setAccountLocalPreferenceAccount,
} from '@/src/preferences/account-local';
import { updatePreferences } from '@/src/preferences/hooks';
import { DEFAULT_ACCOUNT_LOCAL_PREFERENCES, isPreferenceValue } from '@/src/preferences/model';
import { __resetRestTimerForTests, type RestTimerView } from '@/src/session-recorder/rest-timer';
import type { SessionViewExerciseCard } from '@/src/session-recorder/session-view-model';
import type { SpriteAnimation } from '@/src/sprites/animations';
import { DEFAULT_SPRITE_CHARACTER } from '@/src/sprites/character';
import { clipById, SPRITE_FPS, type ClipId } from '@/src/sprites/clips';
import { REACTION_ARTWORK } from '@/src/sprites/reaction-artwork';
import { __resetLastActivityForTests, recordActivity } from '@/src/sprites/last-activity';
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

const card = (overrides: Partial<SessionViewExerciseCard> = {}): SessionViewExerciseCard => ({
  id: 'se-1', name: 'Barbell Back Squat', doneCount: 0, totalCount: 3, rows: [], record: [],
  exerciseDefinitionId: 'def-squat', oneRepMaxRecord: false, sessionBestE1rmKg: null, ...overrides,
});
const running: RestTimerView = { mode: 'rest', status: 'running', sessionId: 's', remainingSec: 40, formatted: '0:40', durationSec: 90 };

const NO_SLEEP: SpriteSleepInput = { rest: null, sessionId: null };
// A session whose last set was logged at `lastSetMs`, with the given rest.
const sleepInput = (rest: SpriteSleepInput['rest'], lastSetMs: number | null): SpriteSleepInput => {
  if (lastSetMs !== null) recordActivity('s', lastSetMs);
  return { rest, sessionId: 's' };
};
function ExerciseSpriteFixture({ lift = 'squat', sleep = NO_SLEEP, confirmed }: {
  lift?: SpriteAnimation | null;
  sleep?: SpriteSleepInput;
  confirmed?: { reps: number; oneRepMax: number };
}) {
  const playback = useExercisePageSpritePlayback(lift, 'def-squat', sleep);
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
  __resetAccountLocalPreferencesForTests();
  __resetRestTimerForTests();
  setAccountLocalPreferenceAccount('A', true);
  await ensureAccountLocalPreferencesLoaded();
  updatePreferences({ spritesEnabled: true, sessionSpriteMode: 'cards', spritesInTimer: true, spriteSessionSize: 48 });
  mockCatalogExercises = [{ id: 'def-squat', spriteAnimation: 'squat' }, { id: 'def-row', spriteAnimation: null }];
  mockLoadRecent.mockReset();
  mockLoadRecent.mockResolvedValue(new Map([['def-squat', [100]]]));
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

// [[sprites.placement]]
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
    renderWithTheme(<CardSprite card={card()} character={DEFAULT_SPRITE_CHARACTER} lift="squat" recentBestsKg={[100]} size={64} />);
    expect(screen.getByTestId('session-view-exercise-se-1-sprite', hidden).props.width).toBe(64);
    const slot = StyleSheet.flatten(screen.getByTestId('session-view-exercise-se-1-sprite-replay', hidden).props.style);
    expect(slot.marginVertical).toBe(-8);
  });

  it('stands right after the name, the count after it', () => {
    renderWithTheme(<SessionExerciseCard card={card()} sprite={<CardSprite card={card()} character={DEFAULT_SPRITE_CHARACTER} lift="squat" recentBestsKg={[100]} size={48} />} />);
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
        <CardSprite card={card({ doneCount: 1 })} character={DEFAULT_SPRITE_CHARACTER} lift={lift} recentBestsKg={null} size={32} />,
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
    expect(view.UNSAFE_getByType(SpriteView).props.clip).toBe('squat/waiting');
    await waitFor(() => expect(mockLoadRecent).toHaveBeenCalledWith(['def-squat']));
    const slot = StyleSheet.flatten(screen.getByTestId('exercise-page-sprite-replay', hidden).props.style);
    expect(slot).toMatchObject({ alignSelf: 'flex-end', marginBottom: -16 });
  });

  describe('sleep', () => {
    const T = 1_000_000;
    const D = 90;
    const afterRest = (completedAtMs = T): SpriteSleepInput => sleepInput({ status: 'completed', completedAtMs, durationSec: D }, completedAtMs - D * 1000);
    const renderAt = async (now: number, sleep: SpriteSleepInput) => {
      jest.useFakeTimers({ now });
      const view = renderWithTheme(<ExerciseSpriteFixture sleep={sleep} />);
      await act(async () => {});
      return { view, clip: () => view.UNSAFE_getByType(SpriteView).props.clip };
    };
    const advance = (ms: number) => act(() => { jest.advanceTimersByTime(ms); });

    it('stays awake when rest completes and sleeps one rest duration later', async () => {
      const { clip } = await renderAt(T + 1_000, afterRest());
      expect(clip()).toBe('squat/waiting');
      advance(88_000);
      expect(clip()).toBe('squat/waiting');
      advance(1_000);
      expect(clip()).toBe('asleep');
    });

    it('shows a long-finished rest asleep at once', async () => {
      const { clip } = await renderAt(T + D * 1000, afterRest());
      expect(clip()).toBe('asleep');
    });

    it('never sleeps while a countdown runs', async () => {
      const { clip } = await renderAt(T, sleepInput({ status: 'running' }, T - 3_600_000));
      expect(clip()).toBe('squat/waiting');
      advance(3_600_000);
      expect(clip()).toBe('squat/waiting');
    });

    it('sleeps 300 s after the last set with no countdown', async () => {
      const { clip } = await renderAt(T + 1_000, sleepInput(null, T));
      advance(298_000);
      expect(clip()).toBe('squat/waiting');
      advance(1_000);
      expect(clip()).toBe('asleep');
    });

    it('wakes on tap, plays one demo rep, then sleeps 300 s after the tap', async () => {
      const { view, clip } = await renderAt(T + D * 1000, afterRest());
      expect(clip()).toBe('asleep');
      fireEvent.press(screen.getByLabelText('Play a demo rep'));
      expect(view.UNSAFE_getByType(SpriteView).props).toMatchObject({ clip: 'squat/rep', repeat: 1 });
      advanceSpriteClip('squat/rep');
      expect(clip()).toBe('squat/waiting');
      advance(298_000);
      expect(clip()).toBe('squat/waiting');
      advance(2_000);
      expect(clip()).toBe('asleep');
    });

    it('wakes when a set is logged and restarts the clock', async () => {
      jest.useFakeTimers({ now: T + D * 1000 });
      const view = renderWithTheme(<ExerciseSpriteFixture confirmed={{ reps: 1, oneRepMax: 100 }} sleep={afterRest()} />);
      await act(async () => {});
      expect(view.UNSAFE_getByType(SpriteView).props.clip).toBe('asleep');
      fireEvent.press(screen.getByTestId('confirm-fixture-set'));
      expect(view.UNSAFE_getByType(SpriteView).props.clip).toBe('squat/rep');
    });

    it('ignores touches within a few seconds of the last wake, so touching never re-renders the page needlessly', async () => {
      jest.useFakeTimers({ now: T });
      const { result } = renderHook(() => useExercisePageSpritePlayback('squat', 'def-squat', NO_SLEEP));
      await act(async () => {});
      act(() => result.current.wake());
      advance(3_000);
      act(() => result.current.wake());
      advance(296_999);
      expect(result.current.asleep).toBe(false);
      advance(1);
      expect(result.current.asleep).toBe(true);
    });

    it('holds off a finished rest\'s sleep even when the touch follows another within seconds', async () => {
      jest.useFakeTimers({ now: T - 2_000 });
      const sleep = sleepInput({ status: 'completed', completedAtMs: T, durationSec: D }, null);
      const { result } = renderHook(() => useExercisePageSpritePlayback('squat', 'def-squat', sleep));
      await act(async () => {});
      act(() => result.current.wake());
      advance(4_000);
      act(() => result.current.wake());
      advance(D * 1000);
      expect(result.current.asleep).toBe(false);
      advance(300_000);
      expect(result.current.asleep).toBe(true);
    });

    it('remembers a wake after the page remounts, so a visit away does not put it to sleep', async () => {
      jest.useFakeTimers({ now: T + 1_000 });
      const sleep = sleepInput({ status: 'completed', completedAtMs: T, durationSec: D }, T - D * 1000);
      const first = renderHook(() => useExercisePageSpritePlayback('squat', 'def-squat', sleep));
      await act(async () => {});
      act(() => first.result.current.wake());
      first.unmount();
      advance(D * 1000);
      const second = renderHook(() => useExercisePageSpritePlayback('squat', 'def-squat', sleep));
      expect(second.result.current.asleep).toBe(false);
    });

    it('holds off the finished rest\'s sleep after a wake, rather than sleeping again at once', async () => {
      const { view, clip } = await renderAt(T + 1_000, afterRest());
      fireEvent.press(screen.getByLabelText('Play a demo rep'));
      advanceSpriteClip('squat/rep');
      advance(D * 1000);
      expect(view.UNSAFE_getByType(SpriteView).props.clip).toBe('squat/waiting');
      expect(clip()).not.toBe('asleep');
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
    const { result } = renderHook(() => useExercisePageSpritePlayback('squat', 'def-squat', NO_SLEEP));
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
    expect(view.UNSAFE_getByType(SpriteView).props.clip).toBe('squat/rep');
    await act(async () => { loadForm(new Map([['def-squat', [100]]])); });
    advanceSpriteClip('squat/rep');
    expect(view.UNSAFE_getByType(SpriteView).props.clip).toBe('victory-selfie');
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

  it('plays the logged Arnold reps, shows the named Tough Day clip once and returns to BoGa waiting', async () => {
    updatePreferences({ spriteReactions: {
      ...DEFAULT_SPRITE_REACTIONS, boga: { celebration: null, toughDay: 'slump', idle: null },
    } });
    const view = renderWithTheme(<ExerciseSpriteFixture lift="dumbbell-arnold-press" confirmed={{ reps: 2, oneRepMax: 75 }} />);
    await act(async () => {});
    jest.useFakeTimers();
    const sprite = () => view.UNSAFE_getByType(SpriteView).props;
    const rep = 'dumbbell-arnold-press/rep';
    const reaction = 'slump';
    expect(sprite().clip).toBe('dumbbell-arnold-press/waiting');
    fireEvent.press(screen.getByTestId('confirm-fixture-set'));
    expect(sprite()).toMatchObject({ clip: rep, repeat: 2 });
    advanceSpriteClip(rep);
    expect(sprite().clip).toBe(rep);
    advanceSpriteClip(rep);
    expect(sprite()).toMatchObject({ clip: reaction });
    advanceSpriteClip(reaction);
    expect(sprite().clip).toBe('dumbbell-arnold-press/waiting');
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

function advanceSpriteClip(clip: ClipId) {
  act(() => jest.advanceTimersByTime(clipById(clip).keyframes.length * 1000 / SPRITE_FPS));
}
