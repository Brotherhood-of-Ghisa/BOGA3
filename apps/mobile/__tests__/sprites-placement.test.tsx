/* eslint-disable import/first */
const mockLoadRecent = jest.fn();
jest.mock('@/src/sprites/recent-form', () => ({ loadRecentBestE1rms: (ids: string[]) => mockLoadRecent(ids) }));
let mockCatalogExercises: { id: string; spriteAnimation: string | null }[] = [];
jest.mock('@/src/exercise-catalog/cache', () => ({ useExerciseCatalog: () => ({ exercises: mockCatalogExercises }) }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }) }));

import { act, fireEvent, renderHook, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { AppState, PixelRatio, StyleSheet, type AppStateStatus } from 'react-native';
import { Rect } from 'react-native-svg';
import { NavigationContext } from 'expo-router/react-navigation';

import { RestTimerBar } from '@/components/session-recorder/rest-timer-bar';
import { CardSprite } from '@/components/sprites/card-sprite';
import { ExercisePageSprite, PAGE_SPRITE_SIZE, usePageSpriteLift } from '@/components/sprites/exercise-page-sprite';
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
import { DEFAULT_SPRITE_CHARACTER } from '@/src/sprites/character';
import { renderWithTheme } from './helpers/theme';

const values = () => getAccountLocalPreferenceState().values;
const hidden = { includeHiddenElements: true };

const card = (overrides: Partial<SessionViewExerciseCard> = {}): SessionViewExerciseCard => ({
  id: 'se-1', name: 'Barbell Back Squat', doneCount: 0, totalCount: 3, rows: [], record: [],
  exerciseDefinitionId: 'def-squat', oneRepMaxRecord: false, sessionBestE1rmKg: null, ...overrides,
});
const facts = { doneCount: 1, totalCount: 3, oneRepMaxRecord: false, sessionBestE1rmKg: 100 };
const running: RestTimerView = { mode: 'rest', status: 'running', sessionId: 's', remainingSec: 40, formatted: '0:40', durationSec: 90 };

beforeEach(async () => {
  jest.useRealTimers();
  __resetAccountLocalPreferencesForTests();
  __resetRestTimerForTests();
  setAccountLocalPreferenceAccount('A', true);
  await ensureAccountLocalPreferencesLoaded();
  updatePreferences({ spritesEnabled: true, spritesInSession: true, spritesInTimer: true, spriteSessionSize: 48 });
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
    act(() => updatePreferences({ spritesInSession: false }));
    expect(screen.getByTestId('settings-sprites-size-32')).toHaveProp('accessibilityState', expect.objectContaining({ disabled: true }));
  });

  it('is greyed while Workout Mini is on, keeping its choice', () => {
    renderWithTheme(<SpritesSettingsScreen />);
    fireEvent.press(screen.getByTestId('settings-sprites-size-64'));
    act(() => updatePreferences({ spritesInMini: true }));
    expect(screen.getByTestId('settings-sprites-size-32')).toHaveProp('accessibilityState', expect.objectContaining({ disabled: true }));
    act(() => updatePreferences({ spritesInMini: false }));
    expect(screen.getByTestId('settings-sprites-size-32').props.accessibilityState.disabled).toBeFalsy();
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
    let onAppState: (state: AppStateStatus) => void = () => undefined;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_, handler) => {
      onAppState = handler as (state: AppStateStatus) => void;
      return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
    });
    const listeners: Record<string, () => void> = {};
    const navigation = {
      isFocused: () => true,
      addListener: (event: string, callback: () => void) => { listeners[event] = callback; return () => undefined; },
    };
    const wrapper = ({ children }: { children: ReactNode }) => (
      <NavigationContext.Provider value={navigation as never}>{children}</NavigationContext.Provider>
    );
    const { result } = renderHook(() => useSpriteActive(), { wrapper });
    expect(result.current).toBe(true);
    act(() => listeners.blur());
    expect(result.current).toBe(false);
    act(() => listeners.focus());
    act(() => onAppState('background'));
    expect(result.current).toBe(false);
    act(() => onAppState('active'));
    expect(result.current).toBe(true);
  });

  it('holds a SpriteView\'s frame while its screen is away', () => {
    jest.useFakeTimers();
    const listeners: Record<string, () => void> = {};
    const navigation = {
      isFocused: () => true,
      addListener: (event: string, callback: () => void) => { listeners[event] = callback; return () => undefined; },
    };
    const view = renderWithTheme(
      <NavigationContext.Provider value={navigation as never}>
        <SpriteView character={DEFAULT_SPRITE_CHARACTER} clip="squat/waiting" size={32} testID="sprite" />
      </NavigationContext.Provider>,
    );
    const frame = () => JSON.stringify(view.UNSAFE_getAllByType(Rect).map((rect) => rect.props));
    act(() => listeners.blur());
    const held = frame();
    act(() => { jest.advanceTimersByTime(3000); });
    expect(frame()).toBe(held);
    act(() => listeners.focus());
    act(() => { jest.advanceTimersByTime(3000); });
    expect(frame()).not.toBe(held);
  });

  it('runs outside a navigator', () => {
    expect(renderHook(() => useSpriteActive()).result.current).toBe(true);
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
  it('shows only on an active session, with sprites on in the session, for an exercise given an animation', () => {
    const lift = (id: string | null, active = true) => renderHook(() => usePageSpriteLift(id, active)).result.current;
    expect(lift('def-squat')).toBe('squat');
    expect(lift('def-row')).toBeNull();
    expect(lift(null)).toBeNull();
    expect(lift('def-squat', false)).toBeNull();
    act(() => updatePreferences({ spritesInSession: false }));
    expect(lift('def-squat')).toBeNull();
  });

  it('gives way to Workout Mini, so the page shows one character', () => {
    const lift = () => renderHook(() => usePageSpriteLift('def-squat', true)).result.current;
    act(() => updatePreferences({ spritesInMini: true }));
    expect(lift()).toBeNull();
    act(() => updatePreferences({ spritesInMini: false }));
    expect(lift()).toBe('squat');
  });

  it('plays the exercise\'s mood at 64 pt on its recent form, standing on the button', async () => {
    renderWithTheme(<ExercisePageSprite exerciseDefinitionId="def-squat" facts={() => facts} lift="squat" timer={{ status: 'idle' }} />);
    expect(screen.getByTestId('exercise-page-sprite', hidden).props.width).toBe(PAGE_SPRITE_SIZE);
    await waitFor(() => expect(mockLoadRecent).toHaveBeenCalledWith(['def-squat']));
    const slot = StyleSheet.flatten(screen.getByTestId('exercise-page-sprite-replay', hidden).props.style);
    expect(slot).toMatchObject({ alignSelf: 'flex-end', marginBottom: -16 });
  });

  it('plays the timer\'s clip while the timer runs, and the mood again with sprites off in the timer', () => {
    const view = renderWithTheme(<ExercisePageSprite exerciseDefinitionId="def-squat" facts={() => facts} lift="squat" timer={running} />);
    expect(screen.getByTestId('exercise-page-sprite', hidden)).toBeTruthy();
    expect(screen.queryByTestId('exercise-page-sprite-replay', hidden)).toBeNull();
    expect(mockLoadRecent).not.toHaveBeenCalled();
    act(() => updatePreferences({ spritesInTimer: false }));
    view.rerender(<ExercisePageSprite exerciseDefinitionId="def-squat" facts={() => facts} lift="squat" timer={running} />);
    expect(screen.getByTestId('exercise-page-sprite-replay', hidden)).toBeTruthy();
  });

  it('draws nothing without a lift, and reads no form', () => {
    renderWithTheme(<ExercisePageSprite exerciseDefinitionId="def-row" facts={() => facts} lift={null} timer={{ status: 'idle' }} />);
    expect(screen.queryByTestId('exercise-page-sprite', hidden)).toBeNull();
    expect(mockLoadRecent).not.toHaveBeenCalled();
  });

  it('takes the timer bar\'s sprite away where the page plays the timer', () => {
    const bar = (sprite?: boolean) => (
      <RestTimerBar onAdjust={jest.fn()} onDismiss={jest.fn()} onRestart={jest.fn()} sprite={sprite} view={running} />
    );
    const view = renderWithTheme(bar());
    expect(screen.getByTestId('rest-timer-sprite', hidden)).toBeTruthy();
    view.rerender(bar(false));
    expect(screen.queryByTestId('rest-timer-sprite', hidden)).toBeNull();
  });
});
