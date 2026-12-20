/* eslint-disable import/first */
// The catalogue's exercises, each with its synced animation ([[sprites.settings]]).
let mockCatalogExercises: { id: string; spriteAnimation: string | null }[] = [];
jest.mock('@/src/exercise-catalog/cache', () => ({ useExerciseCatalog: () => ({ exercises: mockCatalogExercises }) }));
const mockPush = jest.fn();
let mockParams: Record<string, string | undefined> = {};
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, replace: jest.fn(), back: jest.fn() }),
  useLocalSearchParams: () => mockParams,
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- a stand-in for the native header.
  Stack: { Screen: ({ options }: { options: { title: string } }) => require('react').createElement('Text', { testID: 'stack-title' }, options.title) },
}));

import { act, fireEvent, renderHook, screen } from '@testing-library/react-native';
import { Storage } from 'expo-sqlite/kv-store';
import * as Reanimated from 'react-native-reanimated';
import { Path } from 'react-native-svg';

import SettingsSpritesRoute from '@/app/settings-sprites';
import SettingsSpritesCharacterRoute from '@/app/settings-sprites-character';
import SettingsSpritesColourRoute from '@/app/settings-sprites-colour';
import { AnimationRow } from '@/components/sprites/animation-picker';
import { __resetCardSpritesForTests, CardSprite, useCardSprites } from '@/components/sprites/card-sprite';
import { CharacterColourScreen, CharacterSettingsScreen } from '@/components/sprites/character-settings';
import { UnifiedArtwork } from '@/components/sprites/unified-artwork';
import { SpriteView, useSpriteFrame } from '@/components/sprites/sprite-view';
import { characterSummary, SpritesSettingsScreen } from '@/components/sprites/sprites-settings';
import { TimerSprite, timerSpriteInput, useRestOverSec } from '@/components/sprites/timer-sprite';
import { UmarellSprite } from '@/components/sprites/umarell-sprite';
import { SessionExerciseCard } from '@/components/session-view/session-exercise-card';
import { SessionPlatform } from '@/components/session-view/session-platform';
import { TechniqueVideoContext } from '@/components/technique-video/playback-context';
import { spritesStatus } from '@/components/settings/statuses';
import {
  __resetAccountLocalPreferencesForTests, ensureAccountLocalPreferencesLoaded, getAccountLocalPreferenceState,
  setAccountLocalPreferenceAccount,
} from '@/src/preferences/account-local';
import { updatePreferences } from '@/src/preferences/hooks';
import { DEFAULT_ACCOUNT_LOCAL_PREFERENCES, isPreferenceValue } from '@/src/preferences/model';
import { preferenceKey, readScopedPreferences, writeScopedPreference } from '@/src/preferences/storage';
import {
  __resetRestTimerForTests, startRestTimer, type RestTimerView,
} from '@/src/session-recorder/rest-timer';
import type { SessionViewExerciseCard } from '@/src/session-recorder/session-view-model';
import { clipById, SPRITE_FPS } from '@/src/sprites/clips';
import { KETTLEBELL_SWING_ANIMATION, SPRITE_ANIMATION_LABELS, SPRITE_ANIMATIONS } from '@/src/sprites/animations';
import { DEFAULT_SPRITE_CHARACTER, rigPreset } from '@/src/sprites/character';
import { DEFAULT_SPRITE_REACTIONS } from '@/src/sprites/reactions';
import { observerFrame, tapFrames } from '@/src/sprites/observer';
import { BoGaRoutinePlayer, RoutineFrame } from '@/components/sprites/boga-routine-player';
import { unifiedFrame } from '@/src/sprites/unified-art';
import { unifiedRep } from '@/src/sprites/unified-motion';
import { renderWithTheme } from './helpers/theme';
import { useState } from 'react';
import { AppState, StyleSheet, Text } from 'react-native';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { SliderRow } from '@/components/ui/slider-row';
import { SWATCH_HIT_SLOP } from '@/components/ui/swatch-row';
import { uiGeometry } from '@/components/ui/tokens';

const values = () => getAccountLocalPreferenceState().values;

const card = (overrides: Partial<SessionViewExerciseCard> = {}): SessionViewExerciseCard => ({
  id: 'se-1', name: 'Barbell Back Squat', doneCount: 0, totalCount: 3, rows: [], record: [],
  exerciseDefinitionId: 'def-squat', oneRepMaxRecord: false, sessionBestE1rmKg: null, recordOneRepMaxKg: 100, ...overrides,
});

const spritesOn = () => updatePreferences({ spritesEnabled: true, sessionSpriteMode: 'cards', spritesInTimer: true });

beforeEach(async () => {
  jest.useRealTimers();
  __resetAccountLocalPreferencesForTests();
  __resetRestTimerForTests();
  __resetCardSpritesForTests();
  setAccountLocalPreferenceAccount('A', true);
  await ensureAccountLocalPreferencesLoaded();
  updatePreferences({
    spritesEnabled: false, sessionSpriteMode: 'cards', spritesInTimer: true, exerciseSpriteMode: 'default',
    spritesInUmarell: false, umarellStyle: 'classic-observer',
    spriteCharacter: DEFAULT_SPRITE_CHARACTER,
  });
  mockCatalogExercises = [];
  mockPush.mockReset();
  mockParams = {};
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

// [[sprites.settings]]
describe('sprite preferences', () => {
  it('are off by default, on this device; which exercise animates is not a preference', () => {
    expect(DEFAULT_ACCOUNT_LOCAL_PREFERENCES).toMatchObject({
      spritesEnabled: false, sessionSpriteMode: 'cards', spritesInTimer: true, exerciseSpriteMode: 'default', workoutMiniSize: 64,
      spritesInUmarell: false, umarellSize: 64, umarellStyle: 'classic-observer',
      spriteCharacter: DEFAULT_SPRITE_CHARACTER,
    });
    expect('spriteAssignments' in DEFAULT_ACCOUNT_LOCAL_PREFERENCES).toBe(false);
    expect(isPreferenceValue('spritesEnabled', 'yes')).toBe(false);
    expect(isPreferenceValue('sessionSpriteMode', 'mini')).toBe(false);
    expect(isPreferenceValue('exerciseSpriteMode', 'platform')).toBe(false);
    expect(isPreferenceValue('workoutMiniSize', 96)).toBe(true);
    expect(isPreferenceValue('workoutMiniSize', 100)).toBe(false);
    expect(isPreferenceValue('umarellSize', 100)).toBe(false);
    expect(isPreferenceValue('umarellStyle', 'unknown')).toBe(false);
    expect(isPreferenceValue('spriteCharacter', { ...DEFAULT_SPRITE_CHARACTER, top: 'blue' })).toBe(false);
  });

  it('summarise as Off, or the places they show', () => {
    const base = DEFAULT_ACCOUNT_LOCAL_PREFERENCES;
    expect(spritesStatus(base)).toBe('Off');
    expect(spritesStatus({ ...base, spritesEnabled: true })).toBe('Cards · Logger · Timer');
    expect(spritesStatus({ ...base, spritesEnabled: true, sessionSpriteMode: 'platform', exerciseSpriteMode: 'mini' })).toBe('Platform · Floating · Timer');
    expect(spritesStatus({
      ...base, spritesEnabled: true, sessionSpriteMode: 'platform', exerciseSpriteMode: 'mini', spritesInUmarell: true,
    })).toBe('Platform · Floating · Timer · Umarell');
    expect(spritesStatus({ ...base, spritesEnabled: true, sessionSpriteMode: 'off', exerciseSpriteMode: 'off' })).toBe('Timer');
    expect(spritesStatus({ ...base, spritesEnabled: true, sessionSpriteMode: 'off', exerciseSpriteMode: 'off', spritesInTimer: false })).toBe('On');
  });

  it.each([
    [true, true, 'cards', 'mini'],
    [false, true, 'off', 'mini'],
    [false, false, 'off', 'off'],
    [true, false, 'cards', 'default'],
  ])('keeps the stored session=%s and Mini=%s choices on upgrade', (session, mini, sessionSpriteMode, exerciseSpriteMode) => {
    const profile = `account:legacy-${session}-${mini}` as const;
    Storage.setItemSync(preferenceKey(profile, 'spritesInSession'), String(session));
    Storage.setItemSync(preferenceKey(profile, 'spritesInMini'), String(mini));
    expect(readScopedPreferences(profile).values).toMatchObject({ sessionSpriteMode, exerciseSpriteMode, spritesInTimer: true });
    writeScopedPreference(profile, 'sessionSpriteMode', 'platform');
    writeScopedPreference(profile, 'exerciseSpriteMode', 'default');
    expect(readScopedPreferences(profile).values).toMatchObject({ sessionSpriteMode: 'platform', exerciseSpriteMode: 'default' });
  });

  it('store Bottom for the session overview beside Off, Cards and Platform, and fall back from an unknown value', () => {
    for (const mode of ['off', 'cards', 'platform', 'bottom'] as const) {
      expect(isPreferenceValue('sessionSpriteMode', mode)).toBe(true);
      const profile = `account:session-${mode}` as const;
      writeScopedPreference(profile, 'sessionSpriteMode', mode);
      expect(readScopedPreferences(profile).values.sessionSpriteMode).toBe(mode);
    }
    expect(isPreferenceValue('sessionSpriteMode', 'Bottom')).toBe(false);
    Storage.setItemSync(preferenceKey('account:session-unknown', 'sessionSpriteMode'), 'floor');
    expect(readScopedPreferences('account:session-unknown').values.sessionSpriteMode).toBe(DEFAULT_ACCOUNT_LOCAL_PREFERENCES.sessionSpriteMode);
    expect(spritesStatus({ ...DEFAULT_ACCOUNT_LOCAL_PREFERENCES, spritesEnabled: true, sessionSpriteMode: 'bottom' })).toBe('Bottom · Logger · Timer');
  });

  it('offer Off, Cards, Platform and Bottom for the overview, with the card size only for Cards', () => {
    spritesOn();
    renderWithTheme(<SpritesSettingsScreen />);
    for (const mode of ['off', 'cards', 'platform', 'bottom']) expect(screen.getByTestId(`settings-sprites-session-${mode}`)).toBeTruthy();
    expect(screen.getByText('Bottom')).toBeTruthy();
    // Four labels outgrow equal shares, so each segment takes its label's width.
    expect(screen.UNSAFE_getAllByType(SegmentedControl).find(control => control.props.testIDPrefix === 'settings-sprites-session')?.props.layout).toBe('fit');
    const sizeDisabled = () => screen.getByTestId('settings-sprites-size-32').props.accessibilityState?.disabled ?? false;
    expect(sizeDisabled()).toBe(false);
    fireEvent.press(screen.getByTestId('settings-sprites-session-bottom'));
    expect(values().sessionSpriteMode).toBe('bottom');
    expect(sizeDisabled()).toBe(true);
  });

  it('validates each reaction by kind', () => {
    const choices = { celebration: 'medal', toughDay: 'seeing-ghosts', idle: 'idle/phone-scroll' };
    expect(isPreferenceValue('spriteReactions', choices)).toBe(true);
    expect(isPreferenceValue('spriteReactions', { ...choices, idle: 'medal' })).toBe(false);
    expect(isPreferenceValue('spriteReactions', { ...choices, toughDay: 'medal' })).toBe(false);
    expect(isPreferenceValue('spriteReactions', null)).toBe(false);
  });

  it.each([
    [{ celebration: 'medal', toughDay: 'deadlift/way-below', idle: 'phone-scroll', exerciseIdle: 'mirror-check' },
      { celebration: 'medal', toughDay: 'wipeout', idle: 'idle/mirror-check' }],
    [{ celebration: 'bench/above', toughDay: 'defeat', idle: null },
      { celebration: 'victory-selfie', toughDay: 'defeat', idle: null }],
    [{ boga: { celebration: 'fist-pump', toughDay: null, idle: 'resting' },
      'exercise-sprites': { celebration: 'medal', toughDay: 'defeat', idle: 'scrolling-phone' } },
    { celebration: 'fist-pump', toughDay: 'defeat', idle: 'idle/phone-scroll' }],
    [{ celebration: null, toughDay: null, idle: null, exerciseIdle: 'mirror-check' },
      { celebration: null, toughDay: null, idle: 'idle/mirror-check' }],
    [{ celebration: null, toughDay: null, idle: null }, DEFAULT_SPRITE_REACTIONS],
  ])('preserves legacy named clips and reads old Default as None (%j)', (legacy, expected) => {
    const profile = 'account:legacy-reactions';
    Storage.setItemSync(preferenceKey(profile, 'spriteReactions'), JSON.stringify(legacy));
    const { spriteReactions } = readScopedPreferences(profile).values;
    expect(spriteReactions).toEqual(expected);
    writeScopedPreference(profile, 'spriteReactions', spriteReactions);
    expect(readScopedPreferences(profile).values.spriteReactions).toEqual(expected);
  });

});

describe('Umarell previews', () => {
  it.each([
    ['classic-observer', 2],
    ['flat-cap', 1],
    ['site-regular', 3],
  ] as const)('loops %s through %i taps and shows the planted pose with Reduce Motion', (variant, taps) => {
    jest.useFakeTimers();
    const reduced = jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(false);
    const view = <UmarellSprite size={64} testID="umarell-preview" variant={variant} />;
    const { rerender } = renderWithTheme(view);
    const drawing = () => screen.UNSAFE_getAllByType(Path).map(path => path.props.d);
    const planted = drawing();
    let lifted = false;
    let count = 0;
    const samples = Array.from({ length: tapFrames(variant) }, (_, i) => observerFrame(variant, i));
    for (const sample of samples) {
      const up = drawing().some((path, index) => path !== planted[index]);
      expect(up).toBe(sample !== samples[0]);
      if (up && !lifted) count++;
      lifted = up;
      act(() => jest.advanceTimersToNextTimer());
    }
    expect(count).toBe(taps);
    expect(drawing()).toEqual(planted);

    const firstLift = samples.findIndex(sample => sample !== samples[0]);
    act(() => jest.advanceTimersToNextTimer(firstLift));
    expect(drawing()).not.toEqual(planted);
    reduced.mockReturnValue(true);
    rerender(<UmarellSprite size={96} testID="umarell-preview" variant={variant} />);
    expect(drawing()).toEqual(planted);
  });
});

describe('SpriteView', () => {
  it('draws the clip\'s frame as pixel rectangles, hidden from assistive technology', () => {
    renderWithTheme(<SpriteView character={DEFAULT_SPRITE_CHARACTER} clip="squat/pr" size={64} testID="sprite" />);
    const svg = screen.getByTestId('sprite', { includeHiddenElements: true });
    expect(svg.props.width).toBe(64);
    expect(screen.queryByTestId('sprite')).toBeNull();
  });

  it('steps at 12 fps: a one-shot stops on its last frame, a loop wraps, a new key restarts', () => {
    jest.useFakeTimers();
    const { result, rerender } = renderHook(({ loop, key }: { loop: boolean; key: string }) => useSpriteFrame(3, loop ? 0 : null, 2, key), { initialProps: { loop: false, key: 'a' } });
    expect(result.current).toBe(0);
    act(() => { jest.advanceTimersByTime(1000); });
    expect(result.current).toBe(2);
    rerender({ loop: false, key: 'b' });
    expect(result.current).toBe(0);
    rerender({ loop: true, key: 'b' });
    act(() => { jest.advanceTimersByTime(250); });
    expect(result.current).toBe(0);
  });

  it('stops re-rendering once a one-shot clip has frozen on its last frame', () => {
    jest.useFakeTimers();
    let renders = 0;
    renderHook(() => {
      renders += 1;
      return useSpriteFrame(3, null, 2, 'a');
    });
    act(() => { jest.advanceTimersByTime(1000); });
    const frozen = renders;
    act(() => { jest.advanceTimersByTime(5000); });
    expect(renders).toBe(frozen);
  });

  it('shows only the still frame when the phone reduces motion', () => {
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
    jest.useFakeTimers();
    const { result } = renderHook(() => useSpriteFrame(10, 0, 7, 'a'));
    act(() => { jest.advanceTimersByTime(1000); });
    expect(result.current).toBe(7);
  });
});

it('replays on tap and hands the kettlebell to the shared celebration routine', () => {
  updatePreferences({ spriteReactions: { ...DEFAULT_SPRITE_REACTIONS, celebration: 'medal' } });
  const sprite = (doneCount: number) => <CardSprite card={card({ doneCount, oneRepMaxRecord: doneCount > 0 })}
    character={DEFAULT_SPRITE_CHARACTER} lift="kettlebell-swing" sessionId="s" size={48} />;
  const view = renderWithTheme(sprite(0));
  const cue = () => view.UNSAFE_getByType(BoGaRoutinePlayer).props.cue;
  expect(cue()).toBeUndefined();
  fireEvent.press(screen.getByTestId('session-view-exercise-se-1-sprite-replay', { includeHiddenElements: true }));
  expect(cue()).toMatchObject({ reps: 1, reaction: null });
  view.rerender(sprite(1));
  expect(cue()).toMatchObject({ reps: 1, reaction: 'medal' });
});

it('offers a live Kettlebell Swing preview in the assignment picker', () => {
  const onChange = jest.fn();
  renderWithTheme(<AnimationRow onChange={onChange} value={null} />);
  fireEvent.press(screen.getByTestId('exercise-editor-animation'));
  expect(screen.getByTestId('exercise-editor-animation-kettlebell-swing-preview', { includeHiddenElements: true })).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Animation Kettlebell Swing'));
  expect(onChange).not.toHaveBeenCalled();
  const preview = () => screen.UNSAFE_getByType(SpriteView).props.character.unified.angle;
  expect(preview()).toBe(0);
  fireEvent(screen.getByTestId('exercise-editor-angle-track'), 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
  expect(preview()).toBe(5);
  expect(screen.getByTestId('exercise-editor-angle-value')).toHaveTextContent('5°');
  fireEvent.press(screen.getByTestId('exercise-editor-angle-done'));
  expect(onChange).toHaveBeenCalledWith('kettlebell-swing@5');
});

it('reopens the saved view directly and discards an unconfirmed angle on dismissal', () => {
  const onChange = jest.fn();
  renderWithTheme(<AnimationRow onChange={onChange} value="squat@37" />);
  const open = () => fireEvent.press(screen.getByTestId('exercise-editor-view-angle'));
  open();
  expect(screen.getByTestId('exercise-editor-angle-value')).toHaveTextContent('37°');
  fireEvent(screen.getByTestId('exercise-editor-angle-track'), 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
  fireEvent.press(screen.getByLabelText('Back to animations'));
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.press(screen.getByTestId('exercise-editor-animation-squat'));
  expect(screen.getByTestId('exercise-editor-angle-value')).toHaveTextContent('37°');
  fireEvent.press(screen.getByTestId('exercise-editor-animation-sheet-backdrop', { includeHiddenElements: true }));
  expect(onChange).not.toHaveBeenCalled();
  open();
  fireEvent.press(screen.getByTestId('exercise-editor-angle-done'));
  expect(onChange).toHaveBeenCalledWith('squat@37');
});

describe('the workout platform', () => {
  const hidden = { includeHiddenElements: true };
  const gym = { x: 16, y: 32, width: 320, height: 72 };
  const exercise = { x: 16, y: 116, width: 320, height: 112 };
  const anchors = new Map([[null, gym], ['se-1', exercise]]);
  const top = () => StyleSheet.flatten(screen.getByTestId('session-platform-position', hidden).props.style).top;

  it('stands on the gym box until the new card is measured, then lands on its bottom edge', () => {
    jest.useFakeTimers();
    jest.replaceProperty(AppState, 'currentState', 'active');
    const gymOnly = new Map([[null, gym]]);
    const render = (cards: SessionViewExerciseCard[], layout: typeof anchors) => (
      <SessionPlatform cards={cards} character={DEFAULT_SPRITE_CHARACTER} anchors={layout} />
    );
    const view = renderWithTheme(render([], gymOnly));
    expect(top()).toBe(gym.y - 30);
    act(() => { jest.advanceTimersByTime(3000); });
    expect(top()).toBe(gym.y - 30);
    view.rerender(render([card()], gymOnly));
    act(() => { jest.advanceTimersByTime(3000); });
    expect(top()).toBe(gym.y - 30);
    view.rerender(render([card()], anchors));
    act(() => { jest.advanceTimersByTime(1000); });
    expect(top()).toBe(exercise.y + exercise.height - 30);
  });

  it('lands, pauses and resumes its two assigned reps under a full-screen cover, then jumps again', () => {
    jest.useFakeTimers();
    jest.replaceProperty(AppState, 'currentState', 'active');
    mockCatalogExercises = [{ id: 'def-squat', spriteAnimation: 'squat' }];
    const cards = [card()];
    const scene = (coversOverlays: boolean) => (
      <TechniqueVideoContext.Provider value={{ play: jest.fn(), cover: () => jest.fn(), coversOverlays }}>
        <SessionPlatform anchors={anchors} cards={cards} character={DEFAULT_SPRITE_CHARACTER} />
      </TechniqueVideoContext.Provider>
    );
    const view = renderWithTheme(scene(false));
    const clip = () => view.UNSAFE_queryByType(SpriteView);
    expect(clip()).toBeNull();
    act(() => { jest.advanceTimersByTime(1000); });
    act(() => { jest.advanceTimersByTime(100); });
    expect(clip()?.props).toMatchObject({ clip: 'squat/rep', repeat: 2 });
    const repMs = 1000 * clipById('squat/rep').keyframes.length / SPRITE_FPS;
    act(() => { jest.advanceTimersByTime(repMs); });
    expect(clip()).toBeTruthy();
    view.rerender(scene(true));
    expect(clip()?.props.paused).toBe(true);
    act(() => { jest.advanceTimersByTime(repMs * 3); });
    expect(clip()).toBeTruthy();
    view.rerender(scene(false));
    act(() => { jest.advanceTimersByTime(repMs); });
    expect(clip()).toBeNull();
    expect(screen.getByTestId('session-platform-character', hidden)).toBeTruthy();
  });

  function landOnCard(spriteAnimation: string | null) {
    jest.useFakeTimers();
    jest.replaceProperty(AppState, 'currentState', 'active');
    mockCatalogExercises = [{ id: 'def-squat', spriteAnimation }];
    const view = renderWithTheme(<SessionPlatform anchors={anchors} cards={[card()]} character={DEFAULT_SPRITE_CHARACTER} />);
    act(() => { jest.advanceTimersByTime(1000); });
    act(() => { jest.advanceTimersByTime(100); });
    return view;
  }

  it.each(SPRITE_ANIMATIONS)('plays the assigned %s on landing', animation => {
    const view = landOnCard(animation);
    expect(view.UNSAFE_getByType(SpriteView).props).toMatchObject({
      clip: `${animation}/rep`, repeat: animation === KETTLEBELL_SWING_ANIMATION ? 5 : 2,
    });
  });

  it.each([null, 'unknown-lift'])('uses the generic move for an unavailable assignment (%s)', animation => {
    const view = landOnCard(animation);
    expect(view.UNSAFE_getByType(SpriteView).props).toMatchObject({ clip: 'round', repeat: 2 });
  });

  it('finishes two face pulls, cartwheels to the next card and plays its assigned swing', () => {
    jest.useFakeTimers();
    jest.replaceProperty(AppState, 'currentState', 'active');
    const second = card({ id: 'se-2', exerciseDefinitionId: 'def-swing' });
    mockCatalogExercises = [
      { id: 'def-squat', spriteAnimation: 'lying-face-pull' },
      { id: 'def-swing', spriteAnimation: 'kettlebell-swing' },
    ];
    const layout = new Map([...anchors, ['se-2', { ...exercise, y: exercise.y + exercise.height + 12 }]]);
    const view = renderWithTheme(<SessionPlatform anchors={layout} cards={[card(), second]} character={DEFAULT_SPRITE_CHARACTER} />);
    act(() => { jest.advanceTimersByTime(1000); });
    act(() => { jest.advanceTimersByTime(100); });
    const repMs = unifiedRep('lying-face-pull').length * 1000 / 24;
    act(() => { jest.advanceTimersByTime(repMs); });
    expect(view.UNSAFE_getByType(SpriteView).props.clip).toBe('lying-face-pull/rep');
    act(() => { jest.advanceTimersByTime(repMs); });
    expect(view.UNSAFE_queryByType(SpriteView)).toBeNull();
    expect(StyleSheet.flatten(screen.getByTestId('session-platform-position', hidden).props.style).transform)
      .toEqual([{ scaleX: -1 }]);
    const start = top();
    act(() => { jest.advanceTimersByTime(1500); });
    expect(top()).toBe(start);
    act(() => { jest.advanceTimersByTime(8000); });
    act(() => { jest.advanceTimersByTime(100); });
    expect(view.UNSAFE_getByType(SpriteView).props).toMatchObject({ size: 32, paused: false });
  });

  it('shows a still scene while Reduce Motion is on', () => {
    jest.useFakeTimers();
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
    const view = renderWithTheme(<SessionPlatform anchors={anchors} cards={[card()]} character={DEFAULT_SPRITE_CHARACTER} />);
    expect(top()).toBe(exercise.y + exercise.height - 30);
    act(() => { jest.advanceTimersByTime(10_000); });
    expect(top()).toBe(exercise.y + exercise.height - 30);
    expect(view.UNSAFE_queryByType(SpriteView)).toBeNull();
  });
});

// The timer's sprite states (`timerClip`).
describe('TimerSprite', () => {
  const running: RestTimerView = { mode: 'rest', status: 'running', sessionId: 's', remainingSec: 40, formatted: '0:40', durationSec: 90 };

  it('shows nothing until sprites are on in the timer, and nothing for an idle timer', () => {
    const { rerender } = renderWithTheme(<TimerSprite size={32} testID="timer-sprite" view={running} />);
    expect(screen.queryByTestId('timer-sprite', { includeHiddenElements: true })).toBeNull();
    act(() => spritesOn());
    rerender(<TimerSprite size={32} testID="timer-sprite" view={running} />);
    expect(screen.getByTestId('timer-sprite', { includeHiddenElements: true })).toBeTruthy();
    act(() => updatePreferences({ exerciseSpriteMode: 'mini', sessionSpriteMode: 'platform' }));
    expect(screen.getByTestId('timer-sprite', { includeHiddenElements: true })).toBeTruthy();
    rerender(<TimerSprite size={32} testID="timer-sprite" view={{ status: 'idle' }} />);
    expect(screen.queryByTestId('timer-sprite', { includeHiddenElements: true })).toBeNull();
    act(() => updatePreferences({ spritesInTimer: false }));
    rerender(<TimerSprite size={32} testID="timer-sprite" view={running} />);
    expect(screen.queryByTestId('timer-sprite', { includeHiddenElements: true })).toBeNull();
  });

  it('maps the timer view to its clip input', () => {
    expect(timerSpriteInput(running, 0)).toEqual({ mode: 'rest', status: 'running', remainingSec: 40, overSec: 0, durationSec: 90 });
    expect(timerSpriteInput({
      mode: 'repeating', status: 'running', sessionId: 's', round: 2, remainingSec: 10, formatted: '0:10', intervalSec: 60, isPaused: false,
    }, 0)).toEqual({ mode: 'repeating', status: 'running', round: 2 });
  });

  it('plays Over until one extra rest duration has passed, then Asleep', () => {
    jest.useFakeTimers({ now: 100_000 });
    act(() => spritesOn());
    const sleepsAfter = (durationSec: number) => {
      startRestTimer('s', durationSec, 100_000);
      act(() => { jest.setSystemTime(100_000 + durationSec * 1000); });
      const completed: RestTimerView = { mode: 'rest', status: 'completed', sessionId: 's', remainingSec: 0, formatted: '0:00', durationSec };
      const view = renderWithTheme(<TimerSprite size={32} testID="timer-sprite" view={completed} />);
      const clip = () => view.UNSAFE_getByType(SpriteView).props.clip;
      expect(clip()).toBe('over');
      act(() => { jest.advanceTimersByTime((durationSec - 1) * 1000); });
      expect(clip()).toBe('over');
      act(() => { jest.advanceTimersByTime(1000); });
      expect(clip()).toBe('asleep');
      view.unmount();
    };
    sleepsAfter(30);
    sleepsAfter(150);
  });

  it('counts the seconds since the rest ran out, ticking while it stays complete', () => {
    jest.useFakeTimers({ now: 100_000 });
    startRestTimer('s', 30, 100_000);
    const completed: RestTimerView = { mode: 'rest', status: 'completed', sessionId: 's', remainingSec: 0, formatted: '0:00', durationSec: 30 };
    const { result, rerender } = renderHook(({ view }: { view: RestTimerView }) => useRestOverSec(view as Exclude<RestTimerView, { status: 'idle' }>), { initialProps: { view: running } });
    expect(result.current).toBe(0);
    act(() => { jest.setSystemTime(100_000 + 45_000); });
    rerender({ view: completed });
    act(() => { jest.advanceTimersByTime(1000); });
    expect(result.current).toBe(16);
  });
});

describe('the session card sprite', () => {
  it('draws in the card only when given, right after the name', () => {
    const { rerender } = renderWithTheme(<SessionExerciseCard card={card()} />);
    expect(screen.queryByTestId('session-view-exercise-se-1-sprite', { includeHiddenElements: true })).toBeNull();
    rerender(<SessionExerciseCard card={card()} sprite={<CardSprite card={card()} character={DEFAULT_SPRITE_CHARACTER} lift="squat" sessionId="s" size={48} />} />);
    expect(screen.getByTestId('session-view-exercise-se-1-sprite', { includeHiddenElements: true })).toBeTruthy();
  });

  it.each(SPRITE_ANIMATIONS)('uses the saved character for %s', lift => {
    const character = { ...DEFAULT_SPRITE_CHARACTER, unified: rigPreset('exercise') };
    const view = renderWithTheme(<CardSprite card={card()} character={character} lift={lift} sessionId="s" size={48} />);
    const shown = view.UNSAFE_getByType(RoutineFrame).props;
    expect(shown.clip).toBe(`${lift}/waiting`);
    expect(shown.frame).toBe(unifiedFrame(lift, shown.keyframe, character, character.unified));
  });

  it('replays on a tap', () => {
    jest.useFakeTimers();
    renderWithTheme(<CardSprite card={card({ doneCount: 1 })} character={DEFAULT_SPRITE_CHARACTER} lift="squat" sessionId="s" size={48} />);
    const frames = clipById('squat/rep').keyframes.length;
    act(() => { jest.advanceTimersByTime((frames * 1000) / 12 + 200); });
    fireEvent.press(screen.getByTestId('session-view-exercise-se-1-sprite-replay', { includeHiddenElements: true }));
    expect(screen.getByTestId('session-view-exercise-se-1-sprite', { includeHiddenElements: true })).toBeTruthy();
  });

  it('keeps the view with the definition when two cards share an animation', () => {
    mockCatalogExercises = [
      { id: 'def-squat', spriteAnimation: 'squat@0' },
      { id: 'def-second', spriteAnimation: 'squat@83' },
    ];
    const cards = [card(), card({ id: 'se-2', exerciseDefinitionId: 'def-second' })];
    act(() => spritesOn());
    const { result } = renderHook(() => useCardSprites());
    expect(cards.map(result.current.liftOf)).toEqual(['squat', 'squat']);
    expect(cards.map(c => result.current.characterOf(c).unified?.angle)).toEqual([0, 83]);
    expect(values().spriteCharacter.unified?.angle).toBeUndefined();
  });

  it('plays each card\'s lift only for exercises whose definition has a listed animation', () => {
    mockCatalogExercises = [
      { id: 'def-squat', spriteAnimation: 'squat' },
      { id: 'def-dead', spriteAnimation: 'deadlift' },
      { id: 'def-bench', spriteAnimation: null },
      // A newer app's animation: this one does not know it, so it plays nothing.
      { id: 'def-later', spriteAnimation: 'a-later-animation' },
    ];
    const squat = card();
    const dead = card({ id: 'se-4', exerciseDefinitionId: 'def-dead' });
    const bench = card({ id: 'se-2', exerciseDefinitionId: 'def-bench' });
    const later = card({ id: 'se-3', exerciseDefinitionId: 'def-later' });
    const cards = [squat, dead, bench, later];
    const { result } = renderHook(() => useCardSprites());
    expect(result.current.liftOf(squat)).toBeNull();
    act(() => spritesOn());
    expect(cards.map(result.current.liftOf)).toEqual(['squat', 'deadlift', null, null]);
    act(() => updatePreferences({ exerciseSpriteMode: 'mini' }));
    expect(result.current.liftOf(squat)).toBe('squat');
    act(() => updatePreferences({ sessionSpriteMode: 'platform' }));
    expect(result.current.liftOf(squat)).toBeNull();
    act(() => updatePreferences({ sessionSpriteMode: 'off' }));
    expect(result.current.liftOf(squat)).toBeNull();
  });
});

describe('Settings → Sprites', () => {
  it('opts into Umarell independently and saves the preferred preview on this device', async () => {
    const { rerender } = renderWithTheme(<SpritesSettingsScreen />);
    const toggle = () => screen.getByRole('switch', { name: 'Umarell' });
    expect(toggle()).toHaveProp('accessibilityState', expect.objectContaining({ checked: false, disabled: true }));
    fireEvent.press(screen.getByRole('switch', { name: 'Show Sprites' }));
    fireEvent.press(toggle());
    expect(values()).toMatchObject({ spritesInUmarell: true, exerciseSpriteMode: 'default' });
    fireEvent.press(screen.getByTestId('settings-sprites-session-platform'));
    fireEvent.press(screen.getByRole('tab', { name: 'Floating' }));
    expect(toggle()).toHaveProp('accessibilityState', expect.objectContaining({ checked: true }));
    expect(spritesStatus(values())).toBe('Platform · Floating · Timer · Umarell');
    rerender(<CharacterSettingsScreen />);

    for (const variant of ['classic-observer', 'flat-cap', 'site-regular']) {
      expect(screen.getByTestId(`settings-umarell-preview-${variant}`, { includeHiddenElements: true })).toBeTruthy();
    }
    const siteRegular = () => screen.getByRole('radio', { name: 'Umarell Site Regular' });
    fireEvent.press(siteRegular());
    expect(siteRegular()).toHaveProp('accessibilityState', expect.objectContaining({ checked: true }));
    expect(values().umarellStyle).toBe('site-regular');

    await act(async () => {
      setAccountLocalPreferenceAccount('umarell-other-account', true);
      await ensureAccountLocalPreferencesLoaded();
    });
    expect(screen.getByRole('radio', { name: 'Umarell Classic Observer' })).toHaveProp(
      'accessibilityState', expect.objectContaining({ checked: true }),
    );
    expect(values().spritesInUmarell).toBe(false);
    await act(async () => {
      setAccountLocalPreferenceAccount('A', true);
      await ensureAccountLocalPreferencesLoaded();
    });
    expect(siteRegular()).toHaveProp('accessibilityState', expect.objectContaining({ checked: true }));
    expect(values().spritesInUmarell).toBe(true);
  });

  it('selects Floating using the previous opt-in and keeps its saved size', async () => {
    const profile = 'account:geezer-upgrade';
    Storage.setItemSync(preferenceKey(profile, 'spritesEnabled'), 'true');
    Storage.setItemSync(preferenceKey(profile, 'spritesInMini'), 'true');
    Storage.setItemSync(preferenceKey(profile, 'workoutMiniSize'), '96');
    setAccountLocalPreferenceAccount('geezer-upgrade', true);
    await ensureAccountLocalPreferencesLoaded();

    renderWithTheme(<SpritesSettingsScreen />);
    expect(screen.getByRole('tab', { name: 'Floating', selected: true })).toBeTruthy();
    expect(values().workoutMiniSize).toBe(96);
    fireEvent.press(screen.getByTestId('settings-sprites-logger-default'));
    expect(readScopedPreferences(profile).values.exerciseSpriteMode).toBe('default');
  });

  it('edits and previews each reaction in Customise for this account', async () => {
    const { rerender } = renderWithTheme(<SettingsSpritesRoute />);
    expect(screen.queryByTestId('settings-sprites-celebration')).toBeNull();
    fireEvent.press(screen.getByTestId('settings-sprites-character-row'));
    expect(mockPush).toHaveBeenLastCalledWith('/settings-sprites-character');
    const showCustomise = () => rerender(<SettingsSpritesCharacterRoute />);
    const row = (kind: string) => screen.getByTestId(`settings-sprites-${kind}`);
    const showPicker = (kind: string) => {
      mockParams = { reaction: kind };
      rerender(<SettingsSpritesRoute />);
    };
    const pick = (kind: string, value: string, other: string) => {
      fireEvent.press(row(kind));
      expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/settings-sprites', params: { reaction: kind } });
      showPicker(kind);
      const id = `settings-sprites-${kind}-${value}`;
      expect(screen.getByTestId(`settings-sprites-${kind}-${other}`)).toBeTruthy();
      expect(screen.queryByText('Default')).toBeNull();
      if (value !== 'none') expect(screen.getByTestId(`${id}-preview`, { includeHiddenElements: true })).toBeTruthy();
      fireEvent.press(screen.getByTestId(id));
      expect(screen.getByTestId(id)).toHaveProp('accessibilityState', expect.objectContaining({ checked: true }));
      showCustomise();
    };

    showCustomise();
    expect(row('celebration')).toHaveProp('accessibilityLabel', 'Celebration: None');
    pick('celebration', 'sunglasses', 'medal');
    pick('toughDay', 'wipeout', 'defeat');
    pick('celebration', 'medal', 'sunglasses');
    pick('toughDay', 'defeat', 'wipeout');
    pick('idle', 'idle/mirror-check', 'idle/phone-scroll');
    expect(row('idle')).toHaveProp('accessibilityLabel', 'Idle: Mirror check');
    expect(row('celebration')).toHaveProp('accessibilityLabel', 'Celebration: Medal');

    const selected = { celebration: 'medal', toughDay: 'defeat', idle: 'idle/mirror-check' };
    expect(readScopedPreferences('account:A').values.spriteReactions).toEqual(selected);

    for (const [account, expected] of [['B', 'None'], ['A', 'Medal']]) {
      await act(async () => {
        setAccountLocalPreferenceAccount(account, true);
        await ensureAccountLocalPreferencesLoaded();
      });
      expect(row('celebration')).toHaveProp('accessibilityLabel', `Celebration: ${expected}`);
    }
    pick('celebration', 'none', 'sunglasses');
    expect(row('celebration')).toHaveProp('accessibilityLabel', 'Celebration: None');
    expect(values().spriteReactions.celebration).toBeNull();

    showPicker('unknown');
    expect(screen.getByTestId('settings-sprites-screen')).toBeTruthy();
  });

  it('saves Platform, the exercise logger and timer independently', () => {
    renderWithTheme(<SpritesSettingsScreen />);
    expect(screen.getByRole('header', { name: 'Sprites settings' })).toBeTruthy();
    const master = screen.getByRole('switch', { name: 'Show Sprites' });
    const platform = () => screen.getByTestId('settings-sprites-session-platform');
    const mini = () => screen.getByTestId('settings-sprites-logger-mini');
    const timer = () => screen.getByTestId('settings-sprites-in-timer');
    expect(platform()).toHaveProp('accessibilityState', expect.objectContaining({ disabled: true }));
    expect(mini()).toHaveProp('accessibilityState', expect.objectContaining({ disabled: true }));
    expect(timer()).toHaveProp('accessibilityState', expect.objectContaining({ disabled: true }));
    fireEvent.press(screen.getByTestId('settings-sprites-enabled'));
    expect(values().spritesEnabled).toBe(true);
    fireEvent.press(platform());
    fireEvent.press(mini());
    expect(values()).toMatchObject({ sessionSpriteMode: 'platform', exerciseSpriteMode: 'mini', spritesInTimer: true });
    expect(timer()).toHaveProp('accessibilityState', expect.objectContaining({ checked: true }));
    fireEvent.press(timer());
    expect(values()).toMatchObject({ sessionSpriteMode: 'platform', exerciseSpriteMode: 'mini', spritesInTimer: false });
    fireEvent.press(master);
    expect(mini()).toHaveProp('accessibilityState', expect.objectContaining({ disabled: true }));
    fireEvent.press(master);
    expect(values()).toMatchObject({ spritesEnabled: true, sessionSpriteMode: 'platform', exerciseSpriteMode: 'mini', spritesInTimer: false });
    fireEvent.press(screen.getByTestId('settings-sprites-session-off'));
    expect(values()).toMatchObject({ sessionSpriteMode: 'off', exerciseSpriteMode: 'mini' });
    fireEvent.press(screen.getByTestId('settings-sprites-character-row'));
    expect(mockPush).toHaveBeenCalledWith('/settings-sprites-character');
    expect(screen.getByText(characterSummary(DEFAULT_SPRITE_CHARACTER))).toBeTruthy();
  });

  it('plays the preview clips in turn without a library control', () => {
    jest.useFakeTimers();
    const view = renderWithTheme(<SpritesSettingsScreen />);
    expect(screen.queryByTestId('settings-sprites-preview-library-boga')).toBeNull();
    expect(view.UNSAFE_getByType(SpriteView).props.clip).toBe('squat/pr');
    act(() => { jest.advanceTimersByTime((clipById('squat/pr').keyframes.length * 1000) / SPRITE_FPS + 1200); });
    expect(view.UNSAFE_getByType(SpriteView).props.clip).toBe('squat/below');
  });

  it('always shows a single editable character and keeps saved settings from a disabled pilot', () => {
    const unified = { ...rigPreset('exercise'), disabled: true as const, proportions: { head: 115 } };
    updatePreferences({ spriteCharacter: { ...DEFAULT_SPRITE_CHARACTER, unified } });
    const view = renderWithTheme(<CharacterSettingsScreen />);
    expect(screen.queryByTestId('settings-sprites-unified')).toBeNull();
    expect(screen.getByTestId('rig-head-value')).toHaveTextContent('115%');
    expect(view.UNSAFE_getAllByType(SpriteView)).toHaveLength(1);
    fireEvent.press(screen.getByTestId('rig-lift-pullup'));
    expect(view.UNSAFE_getByType(SpriteView).props.clip).toBe('pullup/rep');
    fireEvent.press(screen.getByTestId('rig-build-boga'));
    expect(values().spriteCharacter.unified).toEqual(rigPreset('boga'));
  });

  it('previews a saved resolution, keeping the character settings until reset or a preset change', () => {
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
    const initial = { ...rigPreset('boga'), proportions: { head: 120 }, view: 'auto' as const };
    updatePreferences({ spriteCharacter: { ...DEFAULT_SPRITE_CHARACTER, unified: initial } });
    let view = renderWithTheme(<CharacterSettingsScreen />);
    const tap = (id: string) => fireEvent.press(screen.getByTestId(id));
    const check = (resolution: number) => {
      const control = screen.getByTestId(`rig-resolution-${resolution}`);
      expect(control).toBeSelected();
      expect(control).toHaveProp('accessibilityLabel', `${resolution} by ${resolution} pixels`);
      const preview = view.UNSAFE_getByType(UnifiedArtwork).props;
      expect(preview.frame.grid ?? 32).toBe(resolution);
      expect(preview.size).toBe(128);
    };
    check(32);
    tap('rig-resolution-48');
    check(48);
    const stored = () => readScopedPreferences('account:A').values.spriteCharacter.unified;
    expect(stored()).toEqual({ ...initial, resolution: 48 });
    view.unmount();
    view = renderWithTheme(<CharacterSettingsScreen />);
    check(48);
    tap('rig-build-exercise');
    check(64);
    tap('rig-resolution-32');
    check(32);
    tap('rig-reset');
    check(64);
    tap('rig-build-boga');
    check(32);
    tap('rig-resolution-64');
    check(64);
  });

  it('previews individual proportions and saves on release, across remounts', () => {
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
    let view = renderWithTheme(<CharacterSettingsScreen />);
    const tap = (id: string) => fireEvent.press(screen.getByTestId(id));
    const stored = () => readScopedPreferences('account:A').values.spriteCharacter;
    const sample = (id: string) => view.UNSAFE_getAllByType(SpriteView).find(node => node.props.testID === id)!.props.character;
    tap('rig-build-exercise');
    tap('rig-view-side');
    tap('settings-sprites-hair-ponytail');
    tap('settings-sprites-accessory-cap');
    tap('settings-sprites-colour-top-olive');
    const values = { head: 120, torsoWidth: 80, armWidth: 145, legWidth: 115, torsoLength: 90, armLength: 110, legLength: 85 };
    for (const [part, value] of Object.entries(values)) {
      if (part === 'torsoLength') tap('rig-group-length');
      const row = view.UNSAFE_getAllByType(SliderRow).find(s => s.props.testID === `rig-${part}`)!;
      fireEvent(row, 'change', value);
      expect(sample('settings-sprites-character-preview').unified.proportions[part]).toBe(value);
      expect(stored().unified?.proportions ?? {}).not.toHaveProperty(part);
      fireEvent(row, 'changeEnd', value);
    }
    const custom = { build: 'exercise', view: 'side', proportions: values };
    expect(stored().unified).toEqual(custom);
    view.unmount();
    view = renderWithTheme(<CharacterSettingsScreen />);
    tap('rig-lift-pullup');
    expect(sample('settings-sprites-character-preview').unified).toEqual(custom);
    expect(screen.getByTestId('rig-head-value')).toHaveTextContent('120%');
    fireEvent(screen.getByTestId('rig-armWidth-track'), 'accessibilityAction', { nativeEvent: { actionName: 'decrement' } });
    expect(stored().unified?.proportions).toEqual({ ...values, armWidth: 140 });
    tap('rig-reset');
    expect(stored()).toEqual({ ...DEFAULT_SPRITE_CHARACTER, hairStyle: 'ponytail', accessory: 'cap', top: '#5d7d4a',
      unified: { build: 'exercise', view: 'auto' } });
    fireEvent(screen.getByTestId('rig-head-track'), 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
    tap('rig-build-boga');
    expect(stored().unified).toEqual({ build: 'boga', view: 'side' });
  });

  it('picks swatches in place, opens a custom colour, and chooses hair and the extra by segment', () => {
    renderWithTheme(<CharacterSettingsScreen />);
    const chip = (id: string) => screen.getByTestId(id);
    expect(chip('settings-sprites-colour-top-blue')).toHaveProp('accessibilityState', { checked: true });
    fireEvent.press(chip('settings-sprites-colour-top-olive'));
    expect(values().spriteCharacter.top).toBe('#5d7d4a');
    expect(chip('settings-sprites-colour-top-olive')).toHaveProp('accessibilityState', { checked: true });
    expect(chip('settings-sprites-colour-top-custom')).toHaveProp('accessibilityState', { checked: false });
    fireEvent.press(chip('settings-sprites-colour-top-custom'));
    expect(mockPush).toHaveBeenCalledWith('/settings-sprites-colour?part=top');
    fireEvent.press(screen.getByTestId('settings-sprites-hair-ponytail'));
    expect(values().spriteCharacter.hairStyle).toBe('ponytail');
    fireEvent.press(screen.getByTestId('settings-sprites-accessory-cap'));
    expect(values().spriteCharacter.accessory).toBe('cap');
    expect(values().spriteCharacter.hair).toBe(DEFAULT_SPRITE_CHARACTER.hair);
  });

  it('gives every swatch chip a full tap target by hit slop, without overlapping its neighbours', () => {
    renderWithTheme(<CharacterSettingsScreen />);
    const chip = screen.getByTestId('settings-sprites-colour-top-blue');
    const size = StyleSheet.flatten(chip.props.style).width as number;
    expect(size + 2 * SWATCH_HIT_SLOP).toBeGreaterThanOrEqual(uiGeometry.tapTarget);
    const row = StyleSheet.flatten(screen.getByTestId('settings-sprites-colour-top-chips').props.style);
    expect(row.gap).toBeGreaterThanOrEqual(2 * SWATCH_HIT_SLOP);
  });

  it('selects the custom chip, named Custom, for a colour off the list', () => {
    updatePreferences({ spriteCharacter: { ...DEFAULT_SPRITE_CHARACTER, top: '#123456' } });
    renderWithTheme(<CharacterSettingsScreen />);
    expect(screen.getByTestId('settings-sprites-colour-top-custom')).toHaveProp('accessibilityState', { checked: true });
    expect(screen.getAllByText('Custom').length).toBeGreaterThan(0);
  });

  it('sets a custom colour by hue, saturation and lightness, titled by the part', () => {
    renderWithTheme(<CharacterColourScreen part="top" />);
    expect(screen.getByTestId('stack-title')).toHaveTextContent('Top');
    const step = (id: string) => fireEvent(screen.getByTestId(`settings-sprites-colour-${id}-track`), 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
    step('hue');
    const afterHue = values().spriteCharacter.top;
    expect(afterHue).not.toBe(DEFAULT_SPRITE_CHARACTER.top);
    step('saturation');
    step('lightness');
    expect(values().spriteCharacter.top).not.toBe(afterHue);
    expect(values().spriteCharacter.top).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('says so for an unknown part', () => {
    renderWithTheme(<CharacterColourScreen part="cape" />);
    expect(screen.getByTestId('settings-sprites-colour-missing')).toBeTruthy();
  });
});

describe('the exercise editor\'s Animation', () => {
  function Editor({ initial }: { initial: string | null }) {
    const [value, setValue] = useState<string | null>(initial);
    return (
      <>
        <AnimationRow divider onChange={setValue} value={value} />
        <Text testID="held">{String(value)}</Text>
      </>
    );
  }
  const held = () => screen.getByTestId('held').props.children;

  it('picks Squat from the sheet, shown on the row, and None clears it', () => {
    renderWithTheme(<Editor initial={null} />);
    expect(screen.getByTestId('exercise-editor-animation')).toHaveProp('accessibilityLabel', 'Animation: None');
    fireEvent.press(screen.getByTestId('exercise-editor-animation'));
    fireEvent.press(screen.getByTestId('exercise-editor-animation-squat'));
    fireEvent.press(screen.getByTestId('exercise-editor-angle-done'));
    expect(screen.getByTestId('exercise-editor-animation')).toHaveProp('accessibilityLabel', 'Animation: Barbell Back Squat');
    expect(held()).toBe('squat@0');
    fireEvent.press(screen.getByTestId('exercise-editor-animation'));
    fireEvent.press(screen.getByTestId('exercise-editor-animation-none'));
    expect(held()).toBe('null');
  });

  it('offers every lift and picks Bench press', () => {
    renderWithTheme(<Editor initial={null} />);
    fireEvent.press(screen.getByTestId('exercise-editor-animation'));
    expect(screen.queryByText('BoGa Sprites')).toBeNull();
    expect(screen.queryByText('Exercise Sprites')).toBeNull();
    for (const lift of SPRITE_ANIMATIONS) expect(screen.getByTestId(`exercise-editor-animation-${lift}`))
      .toHaveProp('accessibilityLabel', `Animation ${SPRITE_ANIMATION_LABELS[lift]}`);
    fireEvent.press(screen.getByTestId('exercise-editor-animation-bench'));
    fireEvent.press(screen.getByTestId('exercise-editor-angle-done'));
    expect(screen.getByTestId('exercise-editor-animation')).toHaveProp('accessibilityLabel', 'Animation: Bench press');
    expect(held()).toBe('bench@0');
  });

  it.each([['barbell-back-squat', 'squat'], ['pull-up', 'pullup'], ['barbell-deadlift', 'deadlift'],
    ['seated-leg-extension-machine-exercise-sprites', 'seated-leg-extension-machine']] as const)(
    'resolves %s on read without replacing the stored assignment', (initial, lift) => {
      renderWithTheme(<Editor initial={initial} />);
      expect(held()).toBe(initial);
      fireEvent.press(screen.getByTestId('exercise-editor-animation'));
      expect(screen.getByTestId(`exercise-editor-animation-${lift}`)).toHaveProp('accessibilityState', expect.objectContaining({ checked: true }));
      expect(screen.queryByTestId(`exercise-editor-animation-${initial}`)).toBeNull();
      expect(held()).toBe(initial);
    });

  it('shows an animation this app does not list as None and keeps it until one is picked', () => {
    renderWithTheme(<Editor initial="a-later-animation" />);
    expect(screen.getByTestId('exercise-editor-animation')).toHaveProp('accessibilityLabel', 'Animation: None');
    expect(held()).toBe('a-later-animation');
  });
});
