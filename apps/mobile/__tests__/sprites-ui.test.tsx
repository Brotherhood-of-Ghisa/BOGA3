/* eslint-disable import/first */
const mockLoadRecent = jest.fn();
jest.mock('@/src/sprites/recent-form', () => ({ loadRecentBestE1rms: (ids: string[]) => mockLoadRecent(ids) }));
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

import { act, fireEvent, renderHook, screen, waitFor } from '@testing-library/react-native';
import * as Reanimated from 'react-native-reanimated';
import { Rect } from 'react-native-svg';

import { AnimationRow } from '@/components/sprites/animation-picker';
import { CardSprite, useCardSpriteForm } from '@/components/sprites/card-sprite';
import { CharacterColourScreen, CharacterSettingsScreen } from '@/components/sprites/character-settings';
import { SpriteView, useSpriteFrame } from '@/components/sprites/sprite-view';
import { characterSummary, SpritesSettingsScreen } from '@/components/sprites/sprites-settings';
import { TimerSprite, timerSpriteInput, useRestOverSec } from '@/components/sprites/timer-sprite';
import { SessionExerciseCard } from '@/components/session-view/session-exercise-card';
import { spritesStatus } from '@/components/settings/statuses';
import {
  __resetAccountLocalPreferencesForTests, ensureAccountLocalPreferencesLoaded, getAccountLocalPreferenceState,
  setAccountLocalPreferenceAccount,
} from '@/src/preferences/account-local';
import { updatePreferences } from '@/src/preferences/hooks';
import { DEFAULT_ACCOUNT_LOCAL_PREFERENCES, isPreferenceValue } from '@/src/preferences/model';
import {
  __resetRestTimerForTests, startRestTimer, type RestTimerView,
} from '@/src/session-recorder/rest-timer';
import type { SessionViewExerciseCard } from '@/src/session-recorder/session-view-model';
import { clipById, clipFrames } from '@/src/sprites/clips';
import { DEFAULT_SPRITE_CHARACTER } from '@/src/sprites/character';
import { renderWithTheme } from './helpers/theme';
import { useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { SWATCH_HIT_SLOP } from '@/components/ui/swatch-row';
import { uiGeometry } from '@/components/ui/tokens';

const values = () => getAccountLocalPreferenceState().values;

const card = (overrides: Partial<SessionViewExerciseCard> = {}): SessionViewExerciseCard => ({
  id: 'se-1', name: 'Barbell Back Squat', doneCount: 0, totalCount: 3, rows: [], record: [],
  exerciseDefinitionId: 'def-squat', oneRepMaxRecord: false, sessionBestE1rmKg: null, ...overrides,
});

const spritesOn = () => updatePreferences({ spritesEnabled: true, spritesInSession: true, spritesInTimer: true });

beforeEach(async () => {
  jest.useRealTimers();
  __resetAccountLocalPreferencesForTests();
  __resetRestTimerForTests();
  setAccountLocalPreferenceAccount('A', true);
  await ensureAccountLocalPreferencesLoaded();
  updatePreferences({
    spritesEnabled: false, spritesInSession: true, spritesInTimer: true, spritesInMini: false,
    spriteCharacter: DEFAULT_SPRITE_CHARACTER,
  });
  mockCatalogExercises = [];
  mockPush.mockReset();
  mockLoadRecent.mockReset();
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
      spritesEnabled: false, spritesInSession: true, spritesInTimer: true, spritesInMini: false,
      spriteCharacter: DEFAULT_SPRITE_CHARACTER,
    });
    expect('spriteAssignments' in DEFAULT_ACCOUNT_LOCAL_PREFERENCES).toBe(false);
    expect(isPreferenceValue('spritesEnabled', 'yes')).toBe(false);
    expect(isPreferenceValue('spritesInMini', 'yes')).toBe(false);
    expect(isPreferenceValue('spriteCharacter', { ...DEFAULT_SPRITE_CHARACTER, top: 'blue' })).toBe(false);
  });

  it('summarise as Off, or the places they show', () => {
    const base = DEFAULT_ACCOUNT_LOCAL_PREFERENCES;
    expect(spritesStatus(base)).toBe('Off');
    expect(spritesStatus({ ...base, spritesEnabled: true })).toBe('Session · Timer');
    expect(spritesStatus({ ...base, spritesEnabled: true, spritesInTimer: false })).toBe('Session');
    expect(spritesStatus({ ...base, spritesEnabled: true, spritesInSession: false })).toBe('Timer');
    expect(spritesStatus({ ...base, spritesEnabled: true, spritesInSession: false, spritesInTimer: false })).toBe('On');
    expect(spritesStatus({ ...base, spritesEnabled: true, spritesInMini: true })).toBe('Session · Timer · Mini');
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
    const { result, rerender } = renderHook(({ loop, key }: { loop: boolean; key: string }) => useSpriteFrame(3, loop, 2, key), { initialProps: { loop: false, key: 'a' } });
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
      return useSpriteFrame(3, false, 2, 'a');
    });
    act(() => { jest.advanceTimersByTime(1000); });
    const frozen = renders;
    act(() => { jest.advanceTimersByTime(5000); });
    expect(renders).toBe(frozen);
  });

  it('shows only the still frame when the phone reduces motion', () => {
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
    jest.useFakeTimers();
    const { result } = renderHook(() => useSpriteFrame(10, true, 7, 'a'));
    act(() => { jest.advanceTimersByTime(1000); });
    expect(result.current).toBe(7);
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
    rerender(<TimerSprite size={32} testID="timer-sprite" view={{ status: 'idle' }} />);
    expect(screen.queryByTestId('timer-sprite', { includeHiddenElements: true })).toBeNull();
    act(() => updatePreferences({ spritesInTimer: false }));
    rerender(<TimerSprite size={32} testID="timer-sprite" view={running} />);
    expect(screen.queryByTestId('timer-sprite', { includeHiddenElements: true })).toBeNull();
  });

  it('maps the timer view to its clip input', () => {
    expect(timerSpriteInput(running, 0)).toEqual({ mode: 'rest', status: 'running', remainingSec: 40, overSec: 0 });
    expect(timerSpriteInput({
      mode: 'repeating', status: 'running', sessionId: 's', round: 2, remainingSec: 10, formatted: '0:10', intervalSec: 60, isPaused: false,
    }, 0)).toEqual({ mode: 'repeating', status: 'running', round: 2 });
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
  it('draws in the card only when given, before the count', () => {
    const { rerender } = renderWithTheme(<SessionExerciseCard card={card()} />);
    expect(screen.queryByTestId('session-view-exercise-se-1-sprite', { includeHiddenElements: true })).toBeNull();
    rerender(<SessionExerciseCard card={card()} sprite={<CardSprite card={card()} character={DEFAULT_SPRITE_CHARACTER} lift="squat" recentBestsKg={[100]} />} />);
    expect(screen.getByTestId('session-view-exercise-se-1-sprite', { includeHiddenElements: true })).toBeTruthy();
  });

  it('plays the clips of the lift the exercise is given', () => {
    const rects = (lift: 'squat' | 'bench') => {
      const view = renderWithTheme(<CardSprite card={card()} character={DEFAULT_SPRITE_CHARACTER} lift={lift} recentBestsKg={[100]} />);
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
    renderWithTheme(<CardSprite card={card({ doneCount: 1 })} character={DEFAULT_SPRITE_CHARACTER} lift="squat" recentBestsKg={[100]} />);
    const frames = clipById('squat/rep').keyframes.length;
    act(() => { jest.advanceTimersByTime((frames * 1000) / 12 + 200); });
    fireEvent.press(screen.getByTestId('session-view-exercise-se-1-sprite-replay', { includeHiddenElements: true }));
    expect(screen.getByTestId('session-view-exercise-se-1-sprite', { includeHiddenElements: true })).toBeTruthy();
  });

  it('plays each card\'s lift, and loads recent form, only for exercises whose definition has a listed animation', async () => {
    mockLoadRecent.mockResolvedValue(new Map([['def-squat', [100, 90]], ['def-dead', [140]]]));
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
    const { result, rerender } = renderHook(({ list }: { list: SessionViewExerciseCard[] }) => useCardSpriteForm(list), { initialProps: { list: cards } });
    expect(result.current.form).toBeNull();
    expect(result.current.liftOf(squat)).toBeNull();
    expect(mockLoadRecent).not.toHaveBeenCalled();
    act(() => spritesOn());
    rerender({ list: [...cards] });
    await waitFor(() => expect(result.current.form?.get('def-squat')).toEqual([100, 90]));
    expect(mockLoadRecent).toHaveBeenCalledWith(['def-dead', 'def-squat']);
    expect(cards.map(result.current.liftOf)).toEqual(['squat', 'deadlift', null, null]);
    act(() => updatePreferences({ spritesInSession: false }));
    expect(result.current.liftOf(squat)).toBeNull();
  });

  it('treats a failed history read as no history', async () => {
    mockLoadRecent.mockRejectedValue(new Error('db'));
    mockCatalogExercises = [{ id: 'def-squat', spriteAnimation: 'squat' }];
    act(() => spritesOn());
    const { result } = renderHook(() => useCardSpriteForm([card()]));
    await waitFor(() => expect(result.current.form).toEqual(new Map()));
  });
});

describe('Settings → Sprites', () => {
  it('switches sprites on, and greys the places while the master is off', () => {
    renderWithTheme(<SpritesSettingsScreen />);
    expect(screen.getByTestId('settings-sprites-in-session')).toHaveProp('accessibilityState', expect.objectContaining({ disabled: true }));
    expect(screen.getByTestId('settings-sprites-in-mini')).toHaveProp('accessibilityState', expect.objectContaining({ checked: false, disabled: true }));
    fireEvent.press(screen.getByTestId('settings-sprites-enabled'));
    expect(values().spritesEnabled).toBe(true);
    fireEvent.press(screen.getByTestId('settings-sprites-in-mini'));
    expect(values()).toMatchObject({ spritesInMini: true, spritesInTimer: true, spritesInSession: true });
    expect(screen.getByTestId('settings-sprites-in-session')).not.toHaveProp('accessibilityState', expect.objectContaining({ disabled: true }));
    fireEvent.press(screen.getByTestId('settings-sprites-in-timer'));
    expect(values().spritesInTimer).toBe(false);
    fireEvent.press(screen.getByTestId('settings-sprites-in-session'));
    expect(values().spritesInSession).toBe(false);
    fireEvent.press(screen.getByTestId('settings-sprites-character-row'));
    expect(mockPush).toHaveBeenCalledWith('/settings-sprites-character');
    expect(screen.getByText(characterSummary(DEFAULT_SPRITE_CHARACTER))).toBeTruthy();
  });

  it('cycles the preview through its clips', () => {
    jest.useFakeTimers();
    renderWithTheme(<SpritesSettingsScreen />);
    act(() => { jest.advanceTimersByTime(30_000); });
    expect(screen.getByTestId('settings-sprites-preview', { includeHiddenElements: true })).toBeTruthy();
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
    const options = ['none', 'squat', 'deadlift', 'bench', 'pullup', 'curl', 'pushdown'];
    for (const option of options) expect(screen.getByTestId(`exercise-editor-animation-${option}`)).toBeTruthy();
    expect(screen.getByTestId('exercise-editor-animation-deadlift')).toHaveProp('accessibilityLabel', 'Animation Deadlift');
    expect(screen.getByTestId('exercise-editor-animation-pullup')).toHaveProp('accessibilityLabel', 'Animation Pull-up');
    expect(screen.getByTestId('exercise-editor-animation-curl')).toHaveProp('accessibilityLabel', 'Animation Bicep curl');
    expect(screen.getByTestId('exercise-editor-animation-pushdown')).toHaveProp('accessibilityLabel', 'Animation Tricep pushdown');
    fireEvent.press(screen.getByTestId('exercise-editor-animation-bench'));
    expect(screen.getByTestId('exercise-editor-animation')).toHaveProp('accessibilityLabel', 'Animation: Bench press');
    expect(held()).toBe('bench');
  });

  it('shows an animation this app does not list as None and keeps it until one is picked', () => {
    renderWithTheme(<Editor initial="a-later-animation" />);
    expect(screen.getByTestId('exercise-editor-animation')).toHaveProp('accessibilityLabel', 'Animation: None');
    expect(held()).toBe('a-later-animation');
  });
});
