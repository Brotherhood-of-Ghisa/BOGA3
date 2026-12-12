/* eslint-disable import/first */
const mockPush = jest.fn();
const mockBack = jest.fn();
let mockParams: Record<string, string | undefined> = {};
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, replace: jest.fn(), back: mockBack }),
  useLocalSearchParams: () => mockParams,
  Stack: { Screen: () => null },
}));

import { act, fireEvent, renderHook, screen } from '@testing-library/react-native';
import * as Reanimated from 'react-native-reanimated';

import SettingsSpritesShowcaseRoute from '@/app/settings-sprites-showcase';
import {
  __resetShowcaseLiftForTests, AnimationShowcaseScreen, SHOWCASE_LIFT_PICKER, ShowcaseLiftPickerScreen,
} from '@/components/sprites/animation-showcase';
import { BoGaRoutinePlayer, RoutineFrame, type BoGaShown } from '@/components/sprites/boga-routine-player';
import { SpritesSettingsScreen } from '@/components/sprites/sprites-settings';
import { useSpriteFrame, type SpriteClock } from '@/components/sprites/sprite-view';
import { SETTINGS_SUB_PAGES } from '@/src/navigation/routes';
import {
  __resetAccountLocalPreferencesForTests, ensureAccountLocalPreferencesLoaded, setAccountLocalPreferenceAccount,
} from '@/src/preferences/account-local';
import { updatePreferences } from '@/src/preferences/hooks';
import { SPRITE_ANIMATION_LABELS, SPRITE_LIBRARIES } from '@/src/sprites/animations';
import { DEFAULT_SPRITE_CHARACTER } from '@/src/sprites/character';
import { clipById, isClipId, SPRITE_FPS } from '@/src/sprites/clips';
import { COMPLETION_CLIPS } from '@/src/sprites/completion-clips';
import { IDLE_CLIP_IDS } from '@/src/sprites/idle-clips';
import {
  describeShown, INITIAL_SHOWCASE, SHOWCASE_GROUPS, SHOWCASE_LIFTS, triggerShowcase, type ShowcaseState,
} from '@/src/sprites/showcase';

import { renderWithTheme } from './helpers/theme';

// The animation showcase ([[sprites.settings]]): every BoGa Sprites state,
// triggered through the real routine player, with pause, step and speed.

const frames = (count: number, fps = SPRITE_FPS) => act(() => { jest.advanceTimersByTime((count * 1000) / fps); });
const shown = () => screen.UNSAFE_getByType(RoutineFrame).props;
const optionsOf = (key: string) => SHOWCASE_GROUPS.find(group => group.key === key)!.options;

beforeEach(async () => {
  jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(false);
  __resetAccountLocalPreferencesForTests();
  setAccountLocalPreferenceAccount('A', true);
  await ensureAccountLocalPreferencesLoaded();
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  mockPush.mockReset();
  mockBack.mockReset();
  mockParams = {};
  __resetShowcaseLiftForTests();
});

// The showcase with its lift picker pushed over it, as the stack holds them.
const renderStack = () => renderWithTheme(<><AnimationShowcaseScreen /><ShowcaseLiftPickerScreen /></>);

describe('the showcase model', () => {
  it('lists the 14 BoGa Sprites lifts and every idle, completion, set reaction and rest state', () => {
    expect(SHOWCASE_LIFTS).toEqual(SPRITE_LIBRARIES[0].animations);
    expect(SHOWCASE_LIFTS).toHaveLength(14);
    expect(optionsOf('idle').map(option => option.state)).toEqual(IDLE_CLIP_IDS.map(clip => ({ kind: 'idle', clip })));
    expect(optionsOf('completion').map(option => option.state)).toEqual(
      Object.keys(COMPLETION_CLIPS).map(clip => ({ kind: 'completion', clip })),
    );
    expect(optionsOf('set-reaction').map(option => option.label)).toEqual(['First', 'PR', 'Above usual', 'Usual', 'Below usual', 'Way below']);
    expect(optionsOf('rest').map(option => option.label)).toEqual(['Waiting', 'Bored', 'Sitting', 'Asleep', 'Getting up']);
    const values = SHOWCASE_GROUPS.flatMap(group => group.options.map(option => option.value));
    expect(new Set(values).size).toBe(values.length);
  });

  it('turns every non-rest state into a cue whose clip exists for every lift', () => {
    const cueStates = SHOWCASE_GROUPS.filter(group => group.key !== 'rest').flatMap(group => group.options);
    for (const lift of SHOWCASE_LIFTS) {
      for (const { state } of cueStates) {
        const { cue, rest } = triggerShowcase(INITIAL_SHOWCASE, lift, state, 3);
        expect(rest).toBe('waiting');
        expect(cue?.reps).toBe(0);
        expect(isClipId(cue!.reaction!)).toBe(true);
        expect(clipById(cue!.reaction!).keyframes.length).toBeGreaterThan(0);
      }
    }
    expect(triggerShowcase(INITIAL_SHOWCASE, 'bench', { kind: 'set-reaction', mood: 'pr' }, 3).cue?.reaction).toBe('bench/pr');
  });

  it('gives each cue a fresh id, so the same state plays again, and drops the cue for a rest stage', () => {
    const reps: ShowcaseState = { kind: 'reps' };
    const first = triggerShowcase(INITIAL_SHOWCASE, 'squat', reps, 5);
    expect(first).toEqual({ rest: 'waiting', cue: { id: 1, reps: 5, reaction: null } });
    expect(triggerShowcase(first, 'squat', reps, 5).cue?.id).toBe(2);
    expect(triggerShowcase(first, 'squat', { kind: 'rest', stage: 'asleep' }, 5)).toEqual({ rest: 'asleep' });
  });

  it('describes the frame on screen: its lead-in, clip, reps and index', () => {
    const at = { clip: 'idle/juggling' as const, bridge: true, transit: null, repeat: 1, frame: 2, frames: 40 };
    expect(describeShown(at)).toBe('bridge → idle/juggling · 3/40');
    expect(describeShown({ ...at, transit: 'exit' })).toBe('exit → idle/juggling · 3/40');
    expect(describeShown({ ...at, clip: 'squat/rep', bridge: false, repeat: 3 })).toBe('squat/rep × 3 · 3/40');
  });
});

describe('the sprite clock', () => {
  it('steps one frame per step while paused, wraps to loopFrom, and ignores steps while running', () => {
    const { result, rerender } = renderHook(
      ({ clock }: { clock: SpriteClock }) => useSpriteFrame(3, 1, 0, 'a', clock),
      { initialProps: { clock: { paused: true, step: 0, speed: 1 } } },
    );
    frames(5);
    expect(result.current).toBe(0);
    rerender({ clock: { paused: true, step: 1, speed: 1 } });
    rerender({ clock: { paused: true, step: 2, speed: 1 } });
    expect(result.current).toBe(2);
    rerender({ clock: { paused: true, step: 3, speed: 1 } });
    expect(result.current).toBe(1);
    rerender({ clock: { paused: false, step: 4, speed: 1 } });
    expect(result.current).toBe(1);
  });

  it('plays at a quarter speed', () => {
    const { result } = renderHook(() => useSpriteFrame(10, 0, 0, 'a', { paused: false, step: 0, speed: 0.25 }));
    frames(3);
    expect(result.current).toBe(0);
    frames(1);
    expect(result.current).toBe(1);
    frames(4, SPRITE_FPS / 4);
    expect(result.current).toBe(5);
  });
});

it('the player reports each frame it shows', () => {
  const heard: BoGaShown[] = [];
  renderWithTheme(
    <BoGaRoutinePlayer
      character={DEFAULT_SPRITE_CHARACTER} cue={{ id: 1, reps: 2, reaction: null }} lift="squat" onShown={(at) => heard.push(at)}
      rest="waiting" seed="s" size={64}
    />,
  );
  frames(3);
  expect(heard.at(-1)).toMatchObject({ clip: 'squat/rep', repeat: 2, frame: 3, bridge: false, transit: null });
  expect(heard.at(-1)?.frames).toBe(clipById('squat/rep').keyframes.length * 2);
});

describe('the showcase screen', () => {
  it('opens from Settings → Sprites for everyone, with Sprites off', () => {
    updatePreferences({ spritesEnabled: false });
    renderWithTheme(<SpritesSettingsScreen />);
    fireEvent.press(screen.getByTestId('settings-sprites-showcase-row'));
    expect(mockPush).toHaveBeenCalledWith(SETTINGS_SUB_PAGES.spritesShowcase);
  });

  it('routes `?pick=lift` to the lift picker, with the chosen lift checked', () => {
    mockParams = { pick: 'lift' };
    renderWithTheme(<SettingsSpritesShowcaseRoute />);
    expect(screen.getByTestId('sprites-showcase-lift-picker')).toBeTruthy();
    expect(screen.getByTestId('sprites-showcase-lift-squat')).toHaveProp('accessibilityState', expect.objectContaining({ checked: true }));
    expect(screen.queryByTestId('sprites-showcase-shown')).toBeNull();
  });

  it('starts each lift choice waiting, even back on a lift picked before', () => {
    renderStack();
    fireEvent.press(screen.getByTestId('sprites-showcase-completion-completion:wipeout'));
    expect(shown().clip).toBe('wipeout');
    fireEvent.press(screen.getByTestId('sprites-showcase-lift-bench'));
    fireEvent.press(screen.getByTestId('sprites-showcase-lift-squat'));
    expect(shown().clip).toBe('squat/waiting');
  });

  it('triggers each kind of state on the chosen lift, bridging from the frame on screen', () => {
    renderStack();
    expect(shown().clip).toBe('squat/waiting');
    frames(2);
    fireEvent.press(screen.getByTestId('sprites-showcase-completion-completion:wipeout'));
    expect(shown().clip).toBe('wipeout');
    fireEvent.press(screen.getByTestId('sprites-showcase-lift-bench'));
    expect(mockBack).toHaveBeenCalled();
    expect(screen.getByTestId('sprites-showcase-lift')).toHaveTextContent(`Lift${SPRITE_ANIMATION_LABELS.bench}`);
    expect(shown().clip).toBe('bench/waiting');
    fireEvent.press(screen.getByTestId('sprites-showcase-set-reaction-set:pr'));
    expect(shown().clip).toBe('bench/pr');
    // A standing clip on a bench lift: off the bench through its exit first.
    fireEvent.press(screen.getByTestId('sprites-showcase-idle-idle/juggling'));
    expect(shown()).toMatchObject({ clip: 'idle/juggling', bridge: true });
    frames(1);
    expect(screen.getByTestId('sprites-showcase-shown')).toHaveTextContent(/→ idle\/juggling · 2\//);
    fireEvent.press(screen.getByTestId('sprites-showcase-rest-rest:asleep'));
    frames(200);
    expect(shown().clip).toBe('asleep');
    fireEvent.press(screen.getByTestId('sprites-showcase-play-reps'));
    expect(shown()).toMatchObject({ clip: 'bench/rep', repeat: 3 });
    fireEvent.press(screen.getByTestId('sprites-showcase-lift'));
    expect(mockPush).toHaveBeenCalledWith(SHOWCASE_LIFT_PICKER);
    for (const lift of SHOWCASE_LIFTS) {
      expect(screen.getByTestId(`sprites-showcase-lift-${lift}`)).toHaveTextContent(SPRITE_ANIMATION_LABELS[lift]);
    }
  });

  it('pauses, steps one frame, slows down, and replays a state from the frame on screen', () => {
    renderWithTheme(<SettingsSpritesShowcaseRoute />);
    fireEvent.press(screen.getByTestId('sprites-showcase-completion-completion:fist-pump'));
    const text = () => screen.getByTestId('sprites-showcase-shown');
    expect(screen.getByTestId('sprites-showcase-step')).toBeDisabled();
    fireEvent.press(screen.getByTestId('sprites-showcase-speed-0'));
    const before = JSON.stringify(shown().frame);
    frames(10);
    expect(JSON.stringify(shown().frame)).toBe(before);
    fireEvent.press(screen.getByTestId('sprites-showcase-step'));
    expect(text()).toHaveTextContent(/fist-pump · 2\//);
    fireEvent.press(screen.getByTestId('sprites-showcase-speed-0.5'));
    expect(screen.getByTestId('sprites-showcase-step')).toBeDisabled();
    frames(1);
    expect(text()).toHaveTextContent(/fist-pump · 2\//);
    frames(1);
    expect(text()).toHaveTextContent(/fist-pump · 3\//);
    fireEvent.press(screen.getByTestId('sprites-showcase-completion-completion:fist-pump'));
    expect(shown().clip).toBe('fist-pump');
    frames(2);
    expect(text()).toHaveTextContent(/fist-pump · 2\//);
  });

  it('shows still frames with a status line under Reduce Motion', () => {
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
    renderWithTheme(<SettingsSpritesShowcaseRoute />);
    expect(screen.getByText('Reduce Motion is on: still frames only')).toBeTruthy();
    fireEvent.press(screen.getByTestId('sprites-showcase-rest-rest:asleep'));
    const still = JSON.stringify(shown().frame);
    frames(10);
    expect(JSON.stringify(shown().frame)).toBe(still);
  });

  it('plays every row of every group on its own clip, from the frame on screen; Getting up from Asleep', () => {
    renderStack();
    fireEvent.press(screen.getByTestId('sprites-showcase-lift-pushdown'));
    const expected: Record<string, string> = {
      'rest:bored': 'long-idle/bored', 'rest:sitting': 'long-idle/sitting', 'rest:asleep': 'asleep',
      'rest:getting-up': 'long-idle/getting-up', 'rest:waiting': 'pushdown/waiting',
    };
    for (const { key, options } of SHOWCASE_GROUPS) {
      for (const { value, state } of options) {
        fireEvent.press(screen.getByTestId(`sprites-showcase-${key}-${value}`));
        const clip = state.kind === 'set-reaction' ? `pushdown/${state.mood}`
          : state.kind === 'completion' || state.kind === 'idle' ? state.clip : expected[value];
        // The frame after the press already belongs to the new state (its bridge leads into it).
        // Getting up plays only from Asleep, the row pressed just before it.
        expect([value, shown().clip]).toEqual([value, clip]);
      }
    }
  });
});
