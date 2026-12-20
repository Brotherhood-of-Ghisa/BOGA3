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

import { act, fireEvent, renderHook, screen, within } from '@testing-library/react-native';
import { Storage } from 'expo-sqlite/kv-store';
import * as Reanimated from 'react-native-reanimated';
import { Path, Rect } from 'react-native-svg';

import SettingsSpritesRoute from '@/app/settings-sprites';
import SettingsSpritesCharacterRoute from '@/app/settings-sprites-character';
import SettingsSpritesColourRoute from '@/app/settings-sprites-colour';
import { AnimationRow } from '@/components/sprites/animation-picker';
import { ExerciseRepSprite, ImportedSpriteArtwork } from '@/components/sprites/exercise-rep-sprite';
import { KettlebellSwingSprite } from '@/components/sprites/kettlebell-swing-sprite';
import { __resetCardSpritesForTests, CardSprite, useCardSprites } from '@/components/sprites/card-sprite';
import { CharacterColourScreen, CharacterSettingsScreen } from '@/components/sprites/character-settings';
import { ReactionSprite, WorkoutReactionSprite } from '@/components/sprites/reaction-sprite';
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
import { clipById, clipFrames, SPRITE_FPS } from '@/src/sprites/clips';
import { KETTLEBELL_SWING_ANIMATION, SPRITE_ANIMATION_LABELS, SPRITE_LIBRARIES } from '@/src/sprites/animations';
import backSquat from '@/src/sprites/barbell-back-squat.preview.json';
import facePull from '@/src/sprites/lying-face-pull.preview.json';
import { DEFAULT_SPRITE_CHARACTER } from '@/src/sprites/character';
import { buildRamps, hexToHsl, hslToHex } from '@/src/sprites/palette';
import { DEFAULT_SPRITE_REACTIONS } from '@/src/sprites/reactions';
import umarellArtwork from '@/src/sprites/umarell-artwork.json';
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
    expect(spritesStatus({ ...base, spritesEnabled: true, sessionSpriteMode: 'platform', exerciseSpriteMode: 'mini' })).toBe('Platform · Geezer · Timer');
    expect(spritesStatus({
      ...base, spritesEnabled: true, sessionSpriteMode: 'platform', exerciseSpriteMode: 'mini', spritesInUmarell: true,
    })).toBe('Platform · Geezer · Timer · Umarell');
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

  it('validates the library and kind of each named reaction', () => {
    const choices = { ...DEFAULT_SPRITE_REACTIONS, boga: { celebration: 'sunglasses', toughDay: 'seeing-ghosts', idle: 'resting' } };
    expect(isPreferenceValue('spriteReactions', choices)).toBe(true);
    expect(isPreferenceValue('spriteReactions', DEFAULT_SPRITE_REACTIONS)).toBe(true);
    expect(isPreferenceValue('spriteReactions', { ...choices, boga: { ...choices.boga, celebration: 'medal' } })).toBe(false);
    expect(isPreferenceValue('spriteReactions', { ...choices, boga: { ...choices.boga, idle: 'seeing-ghosts' } })).toBe(false);
    expect(isPreferenceValue('spriteReactions', { boga: choices.boga })).toBe(false);
    expect(isPreferenceValue('spriteReactions', null)).toBe(false);
  });

  it.each([
    [
      { celebration: 'medal', toughDay: 'deadlift/way-below', idle: 'phone-scroll', exerciseIdle: 'mirror-check' },
      { boga: { celebration: null, toughDay: 'wipeout', idle: 'resting' }, 'exercise-sprites': { celebration: 'medal', toughDay: null, idle: 'mirror-check' } },
    ],
    [
      { celebration: 'bench/above', toughDay: 'defeat', idle: null },
      { boga: { celebration: 'victory-selfie', toughDay: null, idle: null }, 'exercise-sprites': { celebration: null, toughDay: 'defeat', idle: null } },
    ],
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
    for (const at of umarellArtwork[variant].frames) {
      const up = drawing().some((path, index) => path !== planted[index]);
      expect(up).toBe(at !== 0);
      if (up && !lifted) count++;
      lifted = up;
      act(() => jest.advanceTimersToNextTimer());
    }
    expect(count).toBe(taps);
    expect(drawing()).toEqual(planted);

    const firstLift = umarellArtwork[variant].frames.findIndex(at => at !== 0);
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

it('replays kettlebell swings on tap and celebrates a card record', () => {
  updatePreferences({ spriteReactions: {
    ...DEFAULT_SPRITE_REACTIONS, 'exercise-sprites': { ...DEFAULT_SPRITE_REACTIONS['exercise-sprites'], celebration: 'medal' },
  } });
  const sprite = (record: boolean, doneCount = 0) => <CardSprite card={card({ oneRepMaxRecord: record, doneCount })} lift="kettlebell-swing"
    character={DEFAULT_SPRITE_CHARACTER} sessionId="s" size={48} />;
  const view = renderWithTheme(sprite(false));
  expect(view.UNSAFE_getByType(KettlebellSwingSprite).props.standing).toBe(true);
  fireEvent.press(screen.getByTestId('session-view-exercise-se-1-sprite-replay', { includeHiddenElements: true }));
  expect(view.UNSAFE_getByType(KettlebellSwingSprite).props.standing).toBe(false);
  view.rerender(sprite(false, 1));
  expect(view.UNSAFE_getByType(KettlebellSwingSprite).props).toMatchObject({ repeat: 1, standing: false });
  fireEvent.press(screen.getByTestId('session-view-exercise-se-1-sprite-replay', { includeHiddenElements: true }));
  view.rerender(sprite(false, 0));
  view.rerender(sprite(false, 1));
  expect(view.UNSAFE_getByType(KettlebellSwingSprite).props.repeat).toBe(1);
  view.rerender(sprite(true, 1));
  expect(view.UNSAFE_getByType(ReactionSprite).props.clip).toBe('medal');
  expect(screen.getByTestId('session-view-exercise-se-1-sprite', { includeHiddenElements: true })).toBeTruthy();
});

it('offers a live Kettlebell Swing preview in the assignment picker', () => {
  const onChange = jest.fn();
  renderWithTheme(<AnimationRow onChange={onChange} value={null} />);
  fireEvent.press(screen.getByTestId('exercise-editor-animation'));
  expect(screen.getByTestId('exercise-editor-animation-kettlebell-swing-preview', { includeHiddenElements: true })).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Animation Kettlebell Swing'));
  expect(onChange).toHaveBeenCalledWith('kettlebell-swing');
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

  it.each(SPRITE_LIBRARIES[0].animations)('plays two BoGa reps of %s on landing', animation => {
    const view = landOnCard(animation);
    expect(view.UNSAFE_getByType(SpriteView).props).toMatchObject({ clip: `${animation}/rep`, repeat: 2 });
  });

  it.each(SPRITE_LIBRARIES[1].animations.filter(id => id !== KETTLEBELL_SWING_ANIMATION))(
    'plays two Exercise Sprites reps of %s on landing', animation => {
      const view = landOnCard(animation);
      expect(view.UNSAFE_getByType(ExerciseRepSprite).props).toMatchObject({ animation, repeat: 2, paused: false, size: 32 });
    },
  );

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
    const repMs = facePull.frames.at(-1)!.atMs;
    act(() => { jest.advanceTimersByTime(repMs); });
    expect(view.UNSAFE_getByType(ExerciseRepSprite).props.animation).toBe('lying-face-pull');
    act(() => { jest.advanceTimersByTime(repMs); });
    expect(view.UNSAFE_queryByType(ExerciseRepSprite)).toBeNull();
    expect(StyleSheet.flatten(screen.getByTestId('session-platform-position', hidden).props.style).transform)
      .toEqual([{ scaleX: 1 }]);
    act(() => { jest.advanceTimersByTime(8000); });
    act(() => { jest.advanceTimersByTime(100); });
    expect(view.UNSAFE_getByType(KettlebellSwingSprite).props).toMatchObject({ size: 32, paused: false });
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

  it('plays the clips of the lift the exercise is given', () => {
    const rects = (lift: 'squat' | 'bench') => {
      const view = renderWithTheme(<CardSprite card={card()} character={DEFAULT_SPRITE_CHARACTER} lift={lift} sessionId="s" size={48} />);
      const count = view.UNSAFE_getAllByType(Rect).length;
      view.unmount();
      return count;
    };
    const look = { hairStyle: DEFAULT_SPRITE_CHARACTER.hairStyle, accessory: DEFAULT_SPRITE_CHARACTER.accessory, floor: false };
    const expected = (id: 'squat/waiting' | 'bench/waiting') => {
      const frame = clipFrames(id, look)[0];
      return frame.pixels.length + frame.overlay.length;
    };
    expect(rects('squat')).toBe(expected('squat/waiting'));
    expect(rects('bench')).toBe(expected('bench/waiting'));
    expect(expected('bench/waiting')).not.toBe(expected('squat/waiting'));
  });

  it('replays on a tap', () => {
    jest.useFakeTimers();
    renderWithTheme(<CardSprite card={card({ doneCount: 1 })} character={DEFAULT_SPRITE_CHARACTER} lift="squat" sessionId="s" size={48} />);
    const frames = clipById('squat/rep').keyframes.length;
    act(() => { jest.advanceTimersByTime((frames * 1000) / 12 + 200); });
    fireEvent.press(screen.getByTestId('session-view-exercise-se-1-sprite-replay', { includeHiddenElements: true }));
    expect(screen.getByTestId('session-view-exercise-se-1-sprite', { includeHiddenElements: true })).toBeTruthy();
  });

  // A BoGa card plays through the routine player (`sprites-card-routine.test.tsx`).
  it.each([
    ['barbell-back-squat', 'mirror-check', backSquat.frames.at(-1)!.atMs],
  ] as const)('plays a %s rep before its named idle even when a PR has no Celebration', (lift, idle, repMs) => {
    jest.useFakeTimers();
    updatePreferences({ spriteReactions: {
      boga: { celebration: null, toughDay: null, idle: 'resting' },
      'exercise-sprites': { celebration: null, toughDay: null, idle: 'mirror-check' },
    } });
    const renderCard = (doneCount: number) => (
      <CardSprite card={card({ doneCount, oneRepMaxRecord: true })} character={DEFAULT_SPRITE_CHARACTER}
        lift={lift} sessionId="s" size={32} />
    );
    const view = renderWithTheme(renderCard(1));
    const reaction = () => view.UNSAFE_queryByType(WorkoutReactionSprite);
    expect(reaction()).toBeNull();
    act(() => jest.advanceTimersByTime(repMs));
    expect(reaction()?.props.clip ?? null).toBe(idle);
    view.rerender(renderCard(2));
    expect(reaction()).toBeNull();
    act(() => jest.advanceTimersByTime(repMs));
    expect(reaction()?.props.clip ?? null).toBe(idle);
    fireEvent.press(screen.getByTestId('session-view-exercise-se-1-sprite-replay', { includeHiddenElements: true }));
    expect(reaction()).toBeNull();
  });

  it('uses the saved look for the imported rep and keeps each card in its library', () => {
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
    const character = {
      ...DEFAULT_SPRITE_CHARACTER, top: '#556677', hairStyle: 'ponytail', accessory: 'cap',
    } as const;
    const renderCard = (lift: 'squat' | 'barbell-back-squat', overrides: Partial<SessionViewExerciseCard>) =>
      <CardSprite card={card({ doneCount: 1, ...overrides })} character={character} lift={lift} sessionId="s" size={32} />;
    const { rerender } = renderWithTheme(renderCard('barbell-back-squat', {}));
    const sprite = screen.getByTestId('session-view-exercise-se-1-sprite', { includeHiddenElements: true });
    expect(sprite).toHaveProp('width', 32);
    const paths = within(sprite).UNSAFE_getAllByType(Path).map(({ props }) => props);
    expect(paths.some((path) => path.fill === character.top)).toBe(true);
    expect(paths.some((path) => path.d === backSquat.heads.ponytail[0][1])).toBe(true);
    expect(paths.some((path) => path.d === backSquat.hats.cap[0][1])).toBe(true);

    rerender(renderCard('squat', {}));
    expect(screen.UNSAFE_queryAllByType(Path)).toHaveLength(0);
    expect(screen.UNSAFE_getAllByType(Rect).length).toBeGreaterThan(0);

    for (const next of [
      renderCard('barbell-back-squat', { oneRepMaxRecord: true }),
      renderCard('barbell-back-squat', { doneCount: 3, sessionBestE1rmKg: 90 }),
    ]) {
      rerender(next);
      expect(screen.UNSAFE_getAllByType(Path).length).toBeGreaterThan(0);
      expect(screen.UNSAFE_queryAllByType(Rect)).toHaveLength(0);
    }
  });

  it.each([
    ['barbell-back-squat', backSquat], ['lying-face-pull', facePull],
  ] as const)('plays one %s rep per set or tap, then the lifter waits', (animation, asset) => {
    jest.useFakeTimers();
    const renderCard = (doneCount: number) => (
      <CardSprite card={card({ doneCount })} character={DEFAULT_SPRITE_CHARACTER} lift={animation} sessionId="s" size={32} />
    );
    const { rerender } = renderWithTheme(renderCard(1));
    const posePaths = () => screen.UNSAFE_getAllByType(Path).map(path => path.props.d);
    const waiting = posePaths();
    const tick = (ms: number) => { act(() => { jest.advanceTimersByTime(ms); }); };
    tick(asset.frames.at(-1)!.atMs / 2);
    expect(posePaths()).not.toEqual(waiting);

    rerender(renderCard(2));
    expect(posePaths()).toEqual(waiting);
    tick(4200);
    // The last frame keeps the same stance and bar as the start of the rep.
    expect(posePaths()).toEqual(waiting);
    expect(screen.UNSAFE_queryAllByType(Rect)).toHaveLength(0);
    tick(1000);
    expect(posePaths()).toEqual(waiting);

    fireEvent.press(screen.getByTestId('session-view-exercise-se-1-sprite-replay', { includeHiddenElements: true }));
    tick(asset.frames.at(-1)!.atMs / 2);
    expect(posePaths()).not.toEqual(waiting);
  });

  it('plays the same-library card reaction and waits if that library has None', () => {
    const reactions = {
      boga: { celebration: 'sunglasses', toughDay: 'wipeout', idle: null },
      'exercise-sprites': { celebration: 'medal', toughDay: null, idle: 'mirror-check' },
    } as const;
    updatePreferences({ spriteReactions: reactions });
    // A BoGa card plays its reaction after the completing set's reps (`sprites-card-routine.test.tsx`).
    const renderCard = (score: number) => (
      <CardSprite card={card({ doneCount: 3, sessionBestE1rmKg: score })} character={DEFAULT_SPRITE_CHARACTER}
        lift="seated-leg-extension-machine-exercise-sprites" sessionId="s" size={48} />
    );
    const { rerender } = renderWithTheme(renderCard(110));
    expect(screen.UNSAFE_getByType(ReactionSprite).props.clip).toBe('medal');
    rerender(renderCard(70));
    expect(screen.UNSAFE_getByType(ReactionSprite).props.clip).toBe('mirror-check');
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
    fireEvent.press(screen.getByRole('switch', { name: 'Sprites' }));
    fireEvent.press(toggle());
    expect(values()).toMatchObject({ spritesInUmarell: true, exerciseSpriteMode: 'default' });
    fireEvent.press(screen.getByTestId('settings-sprites-session-platform'));
    fireEvent.press(screen.getByRole('tab', { name: 'Geezer' }));
    expect(toggle()).toHaveProp('accessibilityState', expect.objectContaining({ checked: true }));
    expect(spritesStatus(values())).toBe('Platform · Geezer · Timer · Umarell');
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

  it('selects Geezer using the previous opt-in and keeps its saved size', async () => {
    const profile = 'account:geezer-upgrade';
    Storage.setItemSync(preferenceKey(profile, 'spritesEnabled'), 'true');
    Storage.setItemSync(preferenceKey(profile, 'spritesInMini'), 'true');
    Storage.setItemSync(preferenceKey(profile, 'workoutMiniSize'), '96');
    setAccountLocalPreferenceAccount('geezer-upgrade', true);
    await ensureAccountLocalPreferencesLoaded();

    renderWithTheme(<SpritesSettingsScreen />);
    expect(screen.getByRole('tab', { name: 'Geezer', selected: true })).toBeTruthy();
    expect(values().workoutMiniSize).toBe(96);
    fireEvent.press(screen.getByTestId('settings-sprites-logger-default'));
    expect(readScopedPreferences(profile).values.exerciseSpriteMode).toBe('default');
  });

  it('edits and previews each reaction in Customise for the selected library and account', async () => {
    const { rerender } = renderWithTheme(<SettingsSpritesRoute />);
    expect(screen.queryByTestId('settings-sprites-celebration')).toBeNull();
    fireEvent.press(screen.getByTestId('settings-sprites-character-row'));
    expect(mockPush).toHaveBeenLastCalledWith('/settings-sprites-character');
    const showCustomise = () => rerender(<SettingsSpritesCharacterRoute />);
    const library = (name: string) => fireEvent.press(screen.getByTestId(`settings-sprites-character-preview-library-${name}`));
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
      expect(screen.queryByTestId(`settings-sprites-${kind}-${other}`)).toBeNull();
      expect(screen.queryByText('Default')).toBeNull();
      if (value !== 'none') expect(screen.getByTestId(`${id}-preview`, { includeHiddenElements: true })).toBeTruthy();
      fireEvent.press(screen.getByTestId(id));
      expect(screen.getByTestId(id)).toHaveProp('accessibilityState', expect.objectContaining({ checked: true }));
      showCustomise();
    };

    showCustomise();
    library('boga');
    expect(row('celebration')).toHaveProp('accessibilityLabel', 'Celebration: None');
    pick('celebration', 'sunglasses', 'medal');
    pick('toughDay', 'wipeout', 'defeat');
    expect(screen.queryByTestId('settings-sprites-idle')).toBeNull();
    showPicker('idle');
    expect(screen.queryByTestId('settings-sprite-reaction-screen')).toBeNull();
    showCustomise();

    library('exercise-sprites');
    expect(row('celebration')).toHaveProp('accessibilityLabel', 'Celebration: None');
    pick('celebration', 'medal', 'sunglasses');
    pick('toughDay', 'defeat', 'wipeout');
    pick('idle', 'mirror-check', 'resting');
    expect(row('idle')).toHaveProp('accessibilityLabel', 'Idle: Mirror check');
    expect(row('celebration')).toHaveProp('accessibilityLabel', 'Celebration: Medal');

    const selected = {
      boga: { celebration: 'sunglasses', toughDay: 'wipeout', idle: null },
      'exercise-sprites': { celebration: 'medal', toughDay: 'defeat', idle: 'mirror-check' },
    };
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
    library('boga');
    expect(row('celebration')).toHaveProp('accessibilityLabel', 'Celebration: Sunglasses');
    expect(values().spriteReactions.boga).toEqual(selected.boga);

    showPicker('unknown');
    expect(screen.getByTestId('settings-sprites-screen')).toBeTruthy();
  });

  it('saves Platform, the exercise logger and timer independently', () => {
    renderWithTheme(<SpritesSettingsScreen />);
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
    fireEvent.press(screen.getByTestId('settings-sprites-session-off'));
    expect(values()).toMatchObject({ sessionSpriteMode: 'off', exerciseSpriteMode: 'mini' });
    fireEvent.press(screen.getByTestId('settings-sprites-character-row'));
    expect(mockPush).toHaveBeenCalledWith('/settings-sprites-character');
    expect(screen.getByText(characterSummary(DEFAULT_SPRITE_CHARACTER))).toBeTruthy();
  });

  it('plays the BoGa clips in turn after switching the preview library', () => {
    jest.useFakeTimers();
    const view = renderWithTheme(<SpritesSettingsScreen />);
    const preview = 'settings-sprites-preview';
    fireEvent.press(screen.getByTestId(`${preview}-library-boga`));
    expect(view.UNSAFE_getByType(SpriteView).props.clip).toBe('squat/pr');
    act(() => { jest.advanceTimersByTime((clipById('squat/pr').keyframes.length * 1000) / SPRITE_FPS + 1200); });
    expect(view.UNSAFE_getByType(SpriteView).props.clip).toBe('squat/below');
    fireEvent.press(screen.getByTestId(`${preview}-library-exercise-sprites`));
    expect(view.UNSAFE_getByType(ExerciseRepSprite).props.loop).toBe(true);
  });

  it('carries the library across Settings, Customise and custom colour, and previews unsaved edits', () => {
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
    jest.useFakeTimers();
    const view = renderWithTheme(<SettingsSpritesRoute />);
    const selected = (preview: string, library: string) =>
      expect(screen.getByTestId(`${preview}-library-${library}`)).toHaveProp('accessibilityState', { selected: true });
    const paths = (preview: string) =>
      within(screen.getByTestId(preview, { includeHiddenElements: true })).UNSAFE_getAllByType(Path).map(node => node.props);

    selected('settings-sprites-preview', 'exercise-sprites');
    fireEvent.press(screen.getByTestId('settings-sprites-preview-library-boga'));
    fireEvent.press(screen.getByTestId('settings-sprites-character-row'));
    view.rerender(<SettingsSpritesCharacterRoute />);
    selected('settings-sprites-character-preview', 'boga');
    fireEvent.press(screen.getByTestId('settings-sprites-character-preview-library-exercise-sprites'));
    fireEvent.press(screen.getByTestId('settings-sprites-colour-top-olive'));
    fireEvent.press(screen.getByTestId('settings-sprites-hair-ponytail'));
    fireEvent.press(screen.getByTestId('settings-sprites-accessory-cap'));
    const customised = paths('settings-sprites-character-preview');
    expect(customised).toEqual(expect.arrayContaining([
      expect.objectContaining({ fill: '#5d7d4a' }),
      expect.objectContaining({ d: backSquat.heads.ponytail[0][1] }),
      expect.objectContaining({ d: backSquat.hats.cap[0][1] }),
    ]));

    fireEvent.press(screen.getByTestId('settings-sprites-colour-top-custom'));
    mockParams = { part: 'top' };
    view.rerender(<SettingsSpritesColourRoute />);
    const preview = 'settings-sprites-colour-preview';
    selected(preview, 'exercise-sprites');
    const { s, l } = hexToHsl('#5d7d4a');
    const colour = hslToHex({ h: 200, s: Math.round(s * 100) / 100, l: Math.round(l * 100) / 100 });
    const hue = view.UNSAFE_getAllByType(SliderRow).find(slider => slider.props.label === 'Hue')!;
    fireEvent(hue, 'change', 200);
    expect(paths(preview)).toContainEqual(expect.objectContaining({ fill: colour }));
    expect(values().spriteCharacter.top).toBe('#5d7d4a');

    fireEvent.press(screen.getByTestId(`${preview}-library-boga`));
    const rects = () => within(screen.getByTestId(preview, { includeHiddenElements: true })).UNSAFE_getAllByType(Rect).map(node => node.props);
    expect(rects()).toContainEqual(expect.objectContaining({ fill: colour }));
    const still = rects();
    act(() => { jest.advanceTimersByTime(30_000); });
    expect(rects()).toEqual(still);
    view.rerender(<SettingsSpritesCharacterRoute />);
    selected('settings-sprites-character-preview', 'boga');
    fireEvent.press(screen.getByTestId('settings-sprites-character-preview-library-exercise-sprites'));
  });

  it('opts into a three-way comparison, saves each look and leaves both originals available', () => {
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
    const view = renderWithTheme(<CharacterSettingsScreen />);
    const tap = (id: string) => fireEvent.press(screen.getByTestId(id));
    const stored = () => readScopedPreferences('account:A').values.spriteCharacter;
    expect(screen.queryByTestId('rig-build-exercise')).toBeNull();
    tap('settings-sprites-unified');
    expect(stored().unified).toEqual({ build: 'boga', view: 'side' });
    expect(screen.getByLabelText('Bogus')).toBeSelected();
    expect(screen.getByLabelText('Geezer')).not.toBeSelected();
    for (const [lift, reference] of [
      ['deadlift', 'barbell-deadlift'], ['pullup', 'pull-up'],
      ['seated-leg-extension-machine', 'seated-leg-extension-machine-exercise-sprites'],
    ]) {
      tap(`rig-lift-${lift}`);
      const samples = view.UNSAFE_getAllByType(SpriteView);
      const find = (id: string) => samples.find(sample => sample.props.testID === id)!.props;
      expect(find('rig-original').character.unified).toBeUndefined();
      expect(find('rig-original').clip).toBe(`${lift}/rep`);
      expect(find('rig-unified').clip).toBe(`${lift}/rep`);
      expect(find('rig-unified').character.unified).toEqual(stored().unified);
      const original = view.UNSAFE_getAllByType(ExerciseRepSprite).find(node => node.props.testID === 'rig-exercise');
      expect(original!.props.animation).toBe(reference);
      expect(original!.props.character.unified).toBeUndefined();
    }
    tap('rig-build-exercise');
    expect(stored().unified).toEqual({ build: 'exercise', view: 'auto' });
    tap('rig-build-boga');
    expect(stored().unified).toEqual({ build: 'boga', view: 'side' });
    tap('rig-view-auto');
    tap('settings-sprites-hair-buzz');
    expect(stored()).toMatchObject({ hairStyle: 'buzz', unified: { build: 'boga', view: 'auto' } });
    tap('rig-build-exercise');
    expect(stored().unified).toEqual({ build: 'exercise', view: 'auto' });
    tap('settings-sprites-unified');
    expect(stored()).toEqual({ ...DEFAULT_SPRITE_CHARACTER, hairStyle: 'buzz', unified: { build: 'exercise', view: 'auto', disabled: true } });
    expect(screen.queryByTestId('rig-unified')).toBeNull();
  });

  it('previews individual proportions and saves on release, across toggles and remounts', () => {
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
    let view = renderWithTheme(<CharacterSettingsScreen />);
    const tap = (id: string) => fireEvent.press(screen.getByTestId(id));
    const stored = () => readScopedPreferences('account:A').values.spriteCharacter;
    const sample = (id: string) => view.UNSAFE_getAllByType(SpriteView).find(node => node.props.testID === id)!.props.character;
    tap('settings-sprites-unified');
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
      expect(sample('rig-original').unified).toBeUndefined();
      expect(sample('rig-unified').unified.proportions[part]).toBe(value);
      expect(stored().unified?.proportions ?? {}).not.toHaveProperty(part);
      fireEvent(row, 'changeEnd', value);
    }
    const custom = { build: 'exercise', view: 'side', proportions: values };
    expect(stored().unified).toEqual(custom);
    tap('settings-sprites-unified');
    view.unmount();
    view = renderWithTheme(<CharacterSettingsScreen />);
    expect(screen.queryByTestId('rig-head')).toBeNull();
    tap('settings-sprites-unified');
    tap('rig-lift-pullup');
    expect(sample('rig-unified').unified).toEqual(custom);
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
    expect(screen.getByTestId('exercise-editor-animation')).toHaveProp('accessibilityLabel', 'Animation: Squat');
    expect(held()).toBe('squat');
    fireEvent.press(screen.getByTestId('exercise-editor-animation'));
    fireEvent.press(screen.getByTestId('exercise-editor-animation-none'));
    expect(held()).toBe('null');
  });

  it('offers every lift and picks Bench press', () => {
    renderWithTheme(<Editor initial={null} />);
    fireEvent.press(screen.getByTestId('exercise-editor-animation'));
    expect(screen.getByRole('header', { name: 'BoGa Sprites' })).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Exercise Sprites' })).toBeTruthy();
    const options = ['none', 'squat', 'barbell-back-squat', 'deadlift', 'bench', 'pullup', 'curl', 'pushdown'];
    for (const option of options) expect(screen.getByTestId(`exercise-editor-animation-${option}`)).toBeTruthy();
    expect(screen.getByTestId('exercise-editor-animation-deadlift')).toHaveProp('accessibilityLabel', 'Animation BoGa Sprites · Barbell Deadlift');
    expect(screen.getByTestId('exercise-editor-animation-pullup')).toHaveProp('accessibilityLabel', 'Animation BoGa Sprites · Pull-up');
    expect(screen.getByTestId('exercise-editor-animation-curl')).toHaveProp('accessibilityLabel', 'Animation Bicep curl');
    expect(screen.getByTestId('exercise-editor-animation-pushdown')).toHaveProp('accessibilityLabel', 'Animation Tricep pushdown');
    fireEvent.press(screen.getByTestId('exercise-editor-animation-bench'));
    expect(screen.getByTestId('exercise-editor-animation')).toHaveProp('accessibilityLabel', 'Animation: Bench press');
    expect(held()).toBe('bench');
  });

  it('shows each of the six lifts in both libraries and keeps the Smith incline angle readable', () => {
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
    renderWithTheme(<Editor initial={null} />);
    fireEvent.press(screen.getByTestId('exercise-editor-animation'));
    const pairs = [
      ['deadlift', 'barbell-deadlift', 'Barbell Deadlift'],
      ['dumbbell-bench-press', 'dumbbell-bench-press-exercise-sprites', 'Dumbbell Bench Press'],
      ['dumbbell-preacher-curl', 'dumbbell-preacher-curl-exercise-sprites', 'Dumbbell Preacher Curl'],
      ['smith-incline-bench-press-60', 'smith-incline-bench-press-60-exercise-sprites', 'Smith Machine Incline Bench Press (60°)'],
      ['pullup', 'pull-up', 'Pull-up'],
      ['triceps-pushdown-v-bar', 'triceps-pushdown-v-bar-exercise-sprites', 'Triceps Pushdown (V-Bar)'],
    ] as const;
    for (const [boga, imported, label] of pairs) {
      const bogaRow = screen.getByTestId(`exercise-editor-animation-${boga}`);
      const importedRow = screen.getByTestId(`exercise-editor-animation-${imported}`);
      expect(bogaRow).toHaveProp('accessibilityLabel', `Animation BoGa Sprites · ${label}`);
      expect(importedRow).toHaveProp('accessibilityLabel', `Animation Exercise Sprites · ${label}`);
      expect(within(bogaRow).UNSAFE_getByType(SpriteView).props.clip).toBe(`${boga}/rep`);
      expect(within(importedRow).UNSAFE_getByType(ExerciseRepSprite).props.animation).toBe(imported);
      expect(within(importedRow).getByText(label)).toHaveProp('numberOfLines', 2);
    }
    fireEvent.press(screen.getByTestId('exercise-editor-animation-smith-incline-bench-press-60-exercise-sprites'));
    expect(held()).toBe('smith-incline-bench-press-60-exercise-sprites');
  });

  it('paints the imported squat with the saved colours, ponytail and cap', () => {
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
    const character = {
      ...DEFAULT_SPRITE_CHARACTER, hair: '#112233', skin: '#334455', top: '#556677',
      bottoms: '#778899', acc: '#99aabb', hairStyle: 'ponytail', accessory: 'cap',
    } as const;
    updatePreferences({ spriteCharacter: character });
    renderWithTheme(<Editor initial={null} />);
    fireEvent.press(screen.getByTestId('exercise-editor-animation'));

    const preview = screen.getByTestId('back-squat-preview', { includeHiddenElements: true });
    const paths = within(preview).UNSAFE_getAllByType(Path).map(({ props }) => props);
    for (const fill of [character.hair, character.skin, character.top, character.bottoms, character.acc]) {
      expect(paths.some((path) => path.fill === fill)).toBe(true);
    }
    expect(paths.some((path) => path.d === backSquat.heads.ponytail[0][1])).toBe(true);
    expect(paths.some((path) => path.d === backSquat.hats.cap[0][1])).toBe(true);
    fireEvent.press(screen.getByTestId('exercise-editor-animation-barbell-back-squat'));
    expect(held()).toBe('barbell-back-squat');
  });

  it('selects Lying Face Pull and paints the saved character in the 60-degree still', () => {
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
    const character = { ...DEFAULT_SPRITE_CHARACTER, top: '#123456', acc: '#abc123', hairStyle: 'ponytail', accessory: 'wraps' } as const;
    updatePreferences({ spriteCharacter: character });
    renderWithTheme(<Editor initial={null} />);
    fireEvent.press(screen.getByTestId('exercise-editor-animation'));
    const option = screen.getByTestId('exercise-editor-animation-lying-face-pull');
    const preview = within(option).getByTestId('exercise-editor-animation-lying-face-pull-preview', { includeHiddenElements: true });
    expect(within(option).UNSAFE_getByType(ImportedSpriteArtwork).props.viewBox).toBe(facePull.viewBox);
    const fills = within(preview).UNSAFE_getAllByType(Path).map(path => path.props.fill);
    expect(fills).toEqual(expect.arrayContaining([character.top, character.acc]));
    fireEvent.press(option);
    expect(held()).toBe('lying-face-pull');
    expect(screen.getByTestId('exercise-editor-animation')).toHaveProp('accessibilityLabel', 'Animation: Lying Face Pull');
  });

  it.each([
    'preacher-curl', 'seated-leg-curl-machine', 'seated-leg-extension-machine', 'dumbbell-arnold-press',
  ] as const)('opens the saved %s assignment with shared colours and a still preview', (lift) => {
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
    const character = { ...DEFAULT_SPRITE_CHARACTER, top: '#123456', acc: '#abc123', hairStyle: 'ponytail', accessory: 'cap' } as const;
    updatePreferences({ spriteCharacter: character });
    renderWithTheme(<Editor initial={lift} />);
    fireEvent.press(screen.getByTestId('exercise-editor-animation'));
    const option = screen.getByTestId(`exercise-editor-animation-${lift}`);
    expect(option).toHaveProp('accessibilityLabel', `Animation BoGa Sprites · ${SPRITE_ANIMATION_LABELS[lift]}`);
    expect(option).toHaveProp('accessibilityState', expect.objectContaining({ checked: true }));
    const preview = within(option).UNSAFE_getByType(SpriteView);
    expect(preview.props).toMatchObject({ character, clip: `${lift}/rep`, size: 64 });
    const fills = within(option).UNSAFE_getAllByType(Rect).map(({ props }) => props.fill);
    const { top, acc } = buildRamps(character);
    expect(top.some((shade) => fills.includes(shade))).toBe(true);
    expect(acc.some((shade) => fills.includes(shade))).toBe(true);
  });

  it.each([
    ['dumbbell-biceps-curl', 'Dumbbell Biceps Curl'],
    ['incline-dumbbell-bench-press', 'Incline Dumbbell Bench Press'],
    ['preacher-curl-exercise-sprites', 'Exercise Sprites · Preacher Curl'],
    ['seated-leg-curl-machine-exercise-sprites', 'Exercise Sprites · Seated Leg Curl Machine'],
    ['seated-leg-extension-machine-exercise-sprites', 'Exercise Sprites · Seated Leg Extension Machine'],
    ['dumbbell-arnold-press-exercise-sprites', 'Exercise Sprites · Dumbbell Arnold Press'],
    ['lu-raise', 'Lu Raise'],
    ['plank', 'Plank'],
    ['side-plank', 'Side Plank'],
    ['landmine-press', 'Landmine Press'],
  ] as const)('previews, selects and reopens %s', (lift, choice) => {
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
    const character = { ...DEFAULT_SPRITE_CHARACTER, top: '#123456', acc: '#abc123', hairStyle: 'ponytail', accessory: 'cap' } as const;
    updatePreferences({ spriteCharacter: character });
    renderWithTheme(<Editor initial={null} />);
    const open = () => fireEvent.press(screen.getByTestId('exercise-editor-animation'));
    const option = () => screen.getByTestId(`exercise-editor-animation-${lift}`);
    open();
    expect(option()).toHaveProp('accessibilityLabel', `Animation ${choice}`);
    expect(within(option()).UNSAFE_getByType(ExerciseRepSprite).props).toMatchObject({ animation: lift, character, loop: true });
    const fills = within(option()).UNSAFE_getAllByType(Path).map(({ props }) => props.fill);
    expect(fills).toEqual(expect.arrayContaining([character.top, character.acc]));
    fireEvent.press(option());
    expect(held()).toBe(lift);
    const row = screen.getByTestId('exercise-editor-animation');
    expect(row).toHaveProp('accessibilityLabel', `Animation: ${choice}`);
    expect(within(row).getByText(SPRITE_ANIMATION_LABELS[lift])).toBeTruthy();
    if (lift.endsWith('-exercise-sprites')) expect(within(row).getByText('Exercise Sprites')).toBeTruthy();
    open();
    expect(option()).toHaveProp('accessibilityState', expect.objectContaining({ checked: true }));
  });

  it('follows the authored frame times and holds the starting pose for reduced motion', () => {
    jest.useFakeTimers();
    const reducedMotion = jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(false);
    const preview = <ExerciseRepSprite animation="barbell-back-squat" character={DEFAULT_SPRITE_CHARACTER} loop size={64} />;
    const { rerender } = renderWithTheme(preview);
    const bodyOutline = () => screen.UNSAFE_getAllByType(Path)[1].props.d;
    const start = bodyOutline();
    act(() => { jest.advanceTimersByTime(1400); });
    expect(bodyOutline()).not.toBe(start);
    act(() => { jest.advanceTimersByTime(1400); });
    expect(bodyOutline()).toBe(start);

    reducedMotion.mockReturnValue(true);
    rerender(<ExerciseRepSprite animation="barbell-back-squat" character={DEFAULT_SPRITE_CHARACTER} loop size={64} />);
    act(() => { jest.advanceTimersByTime(1400); });
    expect(bodyOutline()).toBe(start);
  });

  it('shows an animation this app does not list as None and keeps it until one is picked', () => {
    renderWithTheme(<Editor initial="a-later-animation" />);
    expect(screen.getByTestId('exercise-editor-animation')).toHaveProp('accessibilityLabel', 'Animation: None');
    expect(held()).toBe('a-later-animation');
  });
});
