/* eslint-disable import/first */
jest.mock('@/src/sprites/recent-form', () => ({ loadRecentBestE1rms: () => Promise.resolve(new Map([['def-squat', [100]]])) }));
jest.mock('@/src/exercise-catalog/cache', () => ({ useExerciseCatalog: () => ({ exercises: [{ id: 'def-squat', spriteAnimation: 'squat' }] }) }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }) }));

import { act, fireEvent, render, renderHook, screen } from '@testing-library/react-native';
import { NavigationContext } from 'expo-router/react-navigation';
import { AppState, View } from 'react-native';
import * as Reanimated from 'react-native-reanimated';

import { BoGaRoutinePlayer, RoutineFrame, type BoGaCue, type BoGaRest } from '@/components/sprites/boga-routine-player';
import { __resetCardSpritesForTests, CardSprite } from '@/components/sprites/card-sprite';
import { ExercisePageSprite, useExercisePageSpritePlayback } from '@/components/sprites/exercise-page-sprite';
import { __resetBottomSpriteForTests, SessionBottomSprite } from '@/components/sprites/session-bottom-sprite';
import { useLongIdle } from '@/components/sprites/sprite-set-playback';
import { SpritesSettingsScreen } from '@/components/sprites/sprites-settings';
import { WorkoutMiniOverlay } from '@/components/sprites/workout-mini-overlay';
import type { WorkoutMiniCue } from '@/components/sprites/workout-mini-selection';
import {
  __resetAccountLocalPreferencesForTests, ensureAccountLocalPreferencesLoaded, getAccountLocalPreferenceState,
  setAccountLocalPreferenceAccount,
} from '@/src/preferences/account-local';
import { updatePreferences } from '@/src/preferences/hooks';
import { DEFAULT_ACCOUNT_LOCAL_PREFERENCES, isPreferenceValue, type AccountLocalPreferences } from '@/src/preferences/model';
import type { SessionViewExerciseCard } from '@/src/session-recorder/session-view-model';
import { DEFAULT_SPRITE_CHARACTER } from '@/src/sprites/character';
import { clipById, SPRITE_FPS, type ClipId } from '@/src/sprites/clips';
import {
  __resetLastActivityForTests, lastActivityLoggedMs, recordActivity, recordCueEnd, recordLoggedSet, recordSpritesShown,
  steppedOffAtMs, subscribeToSpriteActivity,
} from '@/src/sprites/last-activity';
import { BORED_CLIP_ID, GETTING_UP_CLIP_ID, GETTING_UP_FRAMES, SITTING_CLIP_ID } from '@/src/sprites/long-idle';
import { GETTING_UP_MS, longIdleAt, timerClip } from '@/src/sprites/mood';
import type { SpriteFrame } from '@/src/sprites/raster';
import { bridge } from '@/src/sprites/routine';
import {
  DEFAULT_IDLE_MIN, DEFAULT_ON_EQUIPMENT_SEC, DEFAULT_SLEEP_MIN, DEFAULT_SPRITE_REPS, playedReps, sleepMinutes, SLEEP_UNTIL_WOKEN,
} from '@/src/sprites/routine-settings';
import { renderWithTheme } from './helpers/theme';

// BoGa's long idle ([[sprites.sleep]]) and the four routine sliders
// ([[sprites.settings]]): stages from the session's clock, the same on every
// surface, and what each slider changes.

const MIN = 60_000;
const T0 = 10_000_000;
const hidden = { includeHiddenElements: true };
const values = () => getAccountLocalPreferenceState().values;
const keyframes = (id: ClipId) => clipById(id).keyframes;
const frames = (count: number) => act(() => { jest.advanceTimersByTime((count * 1000) / SPRITE_FPS); });
const advanceTo = (atMs: number) => act(() => { jest.advanceTimersByTime(atMs - Date.now()); });
const card = (overrides: Partial<SessionViewExerciseCard> = {}): SessionViewExerciseCard => ({
  id: 'se-1', name: 'Barbell Back Squat', doneCount: 1, totalCount: 3, rows: [], record: [],
  exerciseDefinitionId: 'def-squat', oneRepMaxRecord: false, sessionBestE1rmKg: null, ...overrides,
});

beforeEach(async () => {
  jest.useRealTimers();
  __resetLastActivityForTests();
  __resetCardSpritesForTests();
  __resetBottomSpriteForTests();
  __resetAccountLocalPreferencesForTests();
  setAccountLocalPreferenceAccount('A', true);
  await ensureAccountLocalPreferencesLoaded();
  updatePreferences({ spritesEnabled: true });
  jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(false);
  jest.replaceProperty(AppState, 'currentState', 'active');
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('the long-idle clock', () => {
  const at = (minutes: number, timing = { idleMin: 6, sleepMin: null as number | null }) => longIdleAt(T0, T0 + minutes * MIN, timing);

  it('waits, is bored from a third of the Idle time, sits from two thirds and sleeps at it', () => {
    expect(at(0)).toEqual({ stage: 'waiting', nextAtMs: T0 + 2 * MIN });
    expect(at(1.99).stage).toBe('waiting');
    expect(at(2)).toEqual({ stage: 'bored', nextAtMs: T0 + 4 * MIN });
    expect(at(4)).toEqual({ stage: 'sitting', nextAtMs: T0 + 6 * MIN });
    expect(at(6)).toEqual({ stage: 'asleep', nextAtMs: null });
  });

  it('stays asleep Until woken', () => {
    expect(at(24 * 60)).toEqual({ stage: 'asleep', nextAtMs: null });
  });

  it.each([1, 15])('scales every stage with an Idle time of %i min', (idleMin) => {
    const timing = { idleMin, sleepMin: null };
    expect(at(idleMin / 3 - 0.001, timing).stage).toBe('waiting');
    expect(at(idleMin / 3, timing).stage).toBe('bored');
    expect(at((idleMin * 2) / 3, timing).stage).toBe('sitting');
    expect(at(idleMin - 0.001, timing).stage).toBe('sitting');
    expect(at(idleMin, timing).stage).toBe('asleep');
  });

  it.each([1, 30])('gets up %i min after falling asleep, then starts the cycle again', (sleepMin) => {
    const timing = { idleMin: 6, sleepMin };
    const upAt = T0 + (6 + sleepMin) * MIN;
    expect(at(6, timing)).toEqual({ stage: 'asleep', nextAtMs: upAt });
    expect(longIdleAt(T0, upAt - 1, timing).stage).toBe('asleep');
    expect(longIdleAt(T0, upAt, timing)).toEqual({ stage: 'getting-up', nextAtMs: upAt + GETTING_UP_MS });
    const again = upAt + GETTING_UP_MS;
    expect(longIdleAt(T0, again, timing)).toEqual({ stage: 'waiting', nextAtMs: again + 2 * MIN });
    expect(longIdleAt(T0, again + 2 * MIN, timing).stage).toBe('bored');
    expect(longIdleAt(T0, again + 6 * MIN, timing).stage).toBe('asleep');
  });

  it('getting up lasts as long as its clip', () => {
    expect(GETTING_UP_MS).toBe(Math.ceil((keyframes(GETTING_UP_CLIP_ID).length * 1000) / SPRITE_FPS));
    expect(GETTING_UP_FRAMES).toBe(keyframes(GETTING_UP_CLIP_ID).length);
  });

  it('waits with no clock, and before the step-off', () => {
    expect(longIdleAt(null, T0, { idleMin: 5, sleepMin: 1 })).toEqual({ stage: 'waiting', nextAtMs: null });
    expect(longIdleAt(T0 + MIN, T0, { idleMin: 3, sleepMin: null })).toEqual({ stage: 'waiting', nextAtMs: T0 + 2 * MIN });
  });

  // The timer's sprite keeps its own rule (`timerClip`), whatever Idle and Sleep say.
  it('leaves the timer\'s sprite asleep one rest length after the rest ends', () => {
    const over = (overSec: number) => timerClip({ mode: 'rest', status: 'completed', remainingSec: 0, overSec, durationSec: 90 }).clip;
    expect([over(89), over(90)]).toEqual(['over', 'asleep']);
    expect(timerClip({ mode: 'rest', status: 'running', remainingSec: 60, overSec: 0, durationSec: 90 }).clip).toBe('resting');
  });
});

describe('the session\'s step-off clock', () => {
  it('runs from the latest of a set or wake, a cue\'s end plus the time on equipment, and first shown', () => {
    expect(steppedOffAtMs('s', 10)).toBeNull();
    recordSpritesShown('s', T0);
    expect(steppedOffAtMs('s', 10)).toBe(T0);
    // Only the first showing counts.
    recordSpritesShown('s', T0 + 5 * MIN);
    expect(steppedOffAtMs('s', 10)).toBe(T0);
    recordActivity('s', T0 + MIN);
    expect(steppedOffAtMs('s', 10)).toBe(T0 + MIN);
    recordCueEnd('s', true, T0 + MIN + 5_000);
    expect(steppedOffAtMs('s', 10)).toBe(T0 + MIN + 15_000);
    expect(steppedOffAtMs('s', 0)).toBe(T0 + MIN + 5_000);
    expect(steppedOffAtMs('s', 60)).toBe(T0 + MIN + 65_000);
    recordActivity('s', T0 + 2 * MIN);
    expect(steppedOffAtMs('s', 10)).toBe(T0 + 2 * MIN);
    // After a reaction it stepped off for it: no time on the equipment follows.
    recordCueEnd('s', false, T0 + 3 * MIN);
    expect(steppedOffAtMs('s', 60)).toBe(T0 + 3 * MIN);
    // A reacted end soon after another surface's unreacted one does not cut that surface's hold short.
    recordCueEnd('s', true, T0 + 4 * MIN);
    recordCueEnd('s', false, T0 + 4 * MIN + 3_000);
    expect(steppedOffAtMs('s', 60)).toBe(T0 + 5 * MIN);
    // Another session keeps its own.
    expect(steppedOffAtMs('t', 10)).toBeNull();
    expect(steppedOffAtMs(null, 10)).toBeNull();
  });

  it('tells its listeners of a set, a wake and a cue\'s end, not of a first showing', () => {
    const listener = jest.fn();
    const stop = subscribeToSpriteActivity(listener);
    recordSpritesShown('s', T0);
    expect(listener).not.toHaveBeenCalled();
    recordLoggedSet('s', { setId: 'set-1', oneRepMaxKg: null }, T0);
    recordActivity('s', T0);
    recordCueEnd('s', false, T0);
    expect(listener).toHaveBeenCalledTimes(3);
    stop();
    recordActivity('s', T0);
    expect(listener).toHaveBeenCalledTimes(3);
    expect(lastActivityLoggedMs('s')).toBe(T0);
  });

  it('reads waiting while this surface shows no sprite, and its wake still moves the session\'s clock', () => {
    jest.useFakeTimers({ now: T0 });
    recordActivity('s', T0 - 60 * MIN);
    const { result } = renderHook(() => useLongIdle('s', false));
    expect(result.current.stage).toBe('waiting');
    act(() => result.current.wake());
    expect(lastActivityLoggedMs('s')).toBe(T0);
  });
});

describe('the routine settings', () => {
  const ranges: [keyof AccountLocalPreferences, unknown[], unknown[]][] = [
    ['spriteReps', [0, 1, 5, 10], [-1, 11, 2.5, '3', null]],
    ['spriteOnEquipmentSec', [0, 5, 10, 60], [-5, 7, 65, 2.5, '10']],
    ['spriteIdleMin', [1, 5, 15], [0, 16, 1.5, '5']],
    ['spriteSleepMin', [1, 30, SLEEP_UNTIL_WOKEN], [0, 32, 1.5, null]],
  ];

  it('default to As logged, 10 s, 5 min and Until woken', () => {
    expect(DEFAULT_ACCOUNT_LOCAL_PREFERENCES).toMatchObject({
      spriteReps: DEFAULT_SPRITE_REPS, spriteOnEquipmentSec: DEFAULT_ON_EQUIPMENT_SEC, spriteIdleMin: DEFAULT_IDLE_MIN, spriteSleepMin: DEFAULT_SLEEP_MIN,
    });
    expect([DEFAULT_SPRITE_REPS, DEFAULT_ON_EQUIPMENT_SEC, DEFAULT_IDLE_MIN, sleepMinutes(DEFAULT_SLEEP_MIN)]).toEqual([0, 10, 5, null]);
  });

  it.each(ranges)('%s accepts its range and rejects the rest', (field, good, bad) => {
    for (const value of good) expect([value, isPreferenceValue(field, value)]).toEqual([value, true]);
    for (const value of bad) expect([value, isPreferenceValue(field, value)]).toEqual([value, false]);
  });

  it('plays the logged reps As logged, else the setting\'s', () => {
    expect([playedReps(6, 0), playedReps(6, 1), playedReps(6, 10)]).toEqual([6, 1, 10]);
    expect([sleepMinutes(1), sleepMinutes(30), sleepMinutes(SLEEP_UNTIL_WOKEN)]).toEqual([1, 30, null]);
  });

  it('are kept per account on this device', async () => {
    updatePreferences({ spriteReps: 3, spriteOnEquipmentSec: 60, spriteIdleMin: 15, spriteSleepMin: 1 });
    await act(async () => { setAccountLocalPreferenceAccount('B', true); await ensureAccountLocalPreferencesLoaded(); });
    expect(values()).toMatchObject({ spriteReps: 0, spriteOnEquipmentSec: 10, spriteIdleMin: 5, spriteSleepMin: SLEEP_UNTIL_WOKEN });
    await act(async () => { setAccountLocalPreferenceAccount('A', true); await ensureAccountLocalPreferencesLoaded(); });
    expect(values()).toMatchObject({ spriteReps: 3, spriteOnEquipmentSec: 60, spriteIdleMin: 15, spriteSleepMin: 1 });
  });

  it('show as four sliders while Sprites is on, and hide while it is off', () => {
    renderWithTheme(<SpritesSettingsScreen />);
    const slider = (name: string) => screen.getByRole('adjustable', { name });
    const shown = (id: string) => screen.getByTestId(`settings-sprites-${id}-value`);
    expect(['reps', 'on-equipment', 'idle', 'sleep'].map(id => shown(id).props.children)).toEqual(['As logged', '10 s', '5 min', 'Until woken']);
    // VoiceOver hears the units in full.
    expect(slider('Reps').props.accessibilityValue).toEqual({ text: 'As logged' });
    expect(slider('On equipment').props.accessibilityValue).toEqual({ text: '10 seconds' });
    expect(slider('Idle').props.accessibilityValue).toEqual({ text: '5 minutes' });
    expect(slider('Sleep').props.accessibilityValue).toEqual({ text: 'Until woken' });
    const step = (name: string, actionName: 'increment' | 'decrement') =>
      fireEvent(slider(name), 'accessibilityAction', { nativeEvent: { actionName } });
    step('Reps', 'increment');
    step('On equipment', 'increment');
    step('Idle', 'increment');
    step('Sleep', 'decrement');
    // VoiceOver steps the 31-stop Sleep slider two at a time.
    expect(values()).toMatchObject({ spriteReps: 1, spriteOnEquipmentSec: 15, spriteIdleMin: 6, spriteSleepMin: 29 });
    expect(slider('Reps').props.accessibilityValue).toEqual({ text: '1 rep' });
    expect(slider('Sleep').props.accessibilityValue).toEqual({ text: '29 minutes' });
    expect(shown('sleep').props.children).toBe('29 min');
    act(() => updatePreferences({ spritesEnabled: false }));
    for (const id of ['reps', 'on-equipment', 'idle', 'sleep']) expect(screen.queryByTestId(`settings-sprites-${id}`, hidden)).toBeNull();
  });
});

// The routine player, handed each stage.
describe('the routine player through the stages', () => {
  function renderPlayer(props: { cue?: BoGaCue; rest?: BoGaRest; onEquipmentSec?: number; onCueEnd?: (id: number) => void }) {
    const player = (next: typeof props) => (
      <BoGaRoutinePlayer character={DEFAULT_SPRITE_CHARACTER} lift="squat" rest="waiting" seed="def-squat" size={64} testID="player" {...next} />
    );
    const view = render(player(props));
    return { shown: () => view.UNSAFE_getByType(RoutineFrame).props, update: (next: typeof props) => view.rerender(player(next)) };
  }
  beforeEach(() => jest.useFakeTimers());

  it('bridges from the idle clips into bored, then sitting, then asleep, each looping or repeating where it is', () => {
    const { shown, update } = renderPlayer({});
    frames(keyframes('squat/waiting').length + 4);
    update({ rest: 'bored' });
    expect(shown()).toMatchObject({ clip: BORED_CLIP_ID });
    frames(keyframes(BORED_CLIP_ID).length + 120);
    // A breath, then bored again.
    expect([BORED_CLIP_ID, 'standing']).toContain(shown().clip);
    update({ rest: 'sitting' });
    expect(shown()).toMatchObject({ clip: SITTING_CLIP_ID, bridge: true });
    frames(200);
    expect(shown()).toMatchObject({ clip: SITTING_CLIP_ID, bridge: false });
    update({ rest: 'asleep' });
    expect(shown()).toMatchObject({ clip: 'asleep', bridge: true });
    frames(200);
    expect(shown()).toMatchObject({ clip: 'asleep', bridge: false });
  });

  it('gets up from asleep through its clip, then waits on with the idle clips', () => {
    const { shown, update } = renderPlayer({ rest: 'asleep' });
    update({ rest: 'getting-up' });
    expect(shown()).toMatchObject({ clip: GETTING_UP_CLIP_ID });
    // The stage turns to waiting as the clip ends: it plays on, then breathes.
    update({ rest: 'waiting' });
    expect(shown().clip).toBe(GETTING_UP_CLIP_ID);
    frames(GETTING_UP_FRAMES);
    expect(shown().clip).toBe('standing');
  });

  it('does not get up when it was not asleep', () => {
    const { shown, update } = renderPlayer({ rest: 'sitting' });
    update({ rest: 'getting-up' });
    expect(shown().clip).not.toBe(GETTING_UP_CLIP_ID);
  });

  it('wakes from asleep into a rep through a bridge, then the entry and the rep', () => {
    const { shown, update } = renderPlayer({ rest: 'asleep' });
    update({ rest: 'waiting', cue: { id: 1, reps: 1, reaction: null } });
    expect(shown()).toMatchObject({ clip: 'squat/rep', bridge: true });
    frames(bridge(keyframes('asleep')[0], keyframes('squat/rep')[0]).length);
    expect(shown()).toMatchObject({ clip: 'squat/rep', bridge: false });
  });

  it.each([[0, 0], [10, 120], [60, 720]])('waits %i s on the equipment after unreacted reps before stepping off', (onEquipmentSec, waitFrames) => {
    const { shown, update } = renderPlayer({ cue: { id: 1, reps: 1, reaction: null }, onEquipmentSec });
    frames(keyframes('squat/rep').length);
    update({ onEquipmentSec });
    // The fake clock runs the 12 fps interval every whole 83 ms.
    const ticks = (count: number) => act(() => { jest.advanceTimersByTime(Math.floor(1000 / SPRITE_FPS) * count); });
    if (waitFrames > 0) {
      expect(shown().clip).toBe('squat/waiting');
      ticks(waitFrames - 2);
      expect(shown().clip).toBe('squat/waiting');
    }
    ticks(4);
    expect(shown().clip).not.toBe('squat/waiting');
  });

  it('under Reduce Motion stays on the equipment through bored, and still sits and sleeps', () => {
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
    const { shown, update } = renderPlayer({});
    update({ rest: 'bored' });
    expect(shown().clip).toBe('squat/waiting');
    update({ rest: 'sitting' });
    expect(shown().clip).toBe(SITTING_CLIP_ID);
    update({ rest: 'asleep' });
    expect(shown().clip).toBe('asleep');
  });
});

// Each surface, its sprite on the session's shared clock. With Idle at 3 min:
// bored from 1, sitting from 2, asleep at 3.
const STAGES: [number, ClipId][] = [[0.5, 'squat/waiting'], [1, BORED_CLIP_ID], [2, SITTING_CLIP_ID], [3, 'asleep']];

const row = (id: string) => ({
  id, typeLabel: '—', weightReps: '100 × 5', oneRepMax: '—', volume: '—', done: true, oneRepMaxRecord: false, weightRecord: false,
});
function Logger() {
  const playback = useExercisePageSpritePlayback('squat', 'def-squat', 's');
  return <ExercisePageSprite lift="squat" playback={playback} />;
}
const geezer = (cue: WorkoutMiniCue | null) => (
  <WorkoutMiniOverlay
    animation="squat" character={DEFAULT_SPRITE_CHARACTER} cue={cue} exerciseName="Squat" kind="geezer"
    seed="def-squat" sessionId="s" size={64} visible
  />
);
const SURFACES = {
  card: () => <CardSprite card={card()} character={DEFAULT_SPRITE_CHARACTER} lift="squat" recentBestsKg={[100]} sessionId="s" size={48} />,
  logger: () => <Logger />,
  geezer: () => geezer(null),
  // A set done before this run: the lift stands there without playing it.
  bottom: () => <SessionBottomSprite cards={[card({ rows: [row('set-1')] })]} sessionId="s" />,
};
type Surface = keyof typeof SURFACES;
const TAPS: Partial<Record<Surface, () => void>> = {
  card: () => fireEvent.press(screen.getByTestId('session-view-exercise-se-1-sprite-replay', hidden)),
  logger: () => fireEvent.press(screen.getByLabelText('Play a demo rep')),
  bottom: () => fireEvent.press(screen.getByLabelText('Replay last exercise')),
};

describe.each(Object.keys(SURFACES) as Surface[])('long idle on the %s', (surface) => {
  const renderSurface = async (sleepMin = SLEEP_UNTIL_WOKEN) => {
    jest.useFakeTimers({ now: T0 });
    updatePreferences({ spriteIdleMin: 3, spriteSleepMin: sleepMin });
    recordActivity('s', T0);
    const view = renderWithTheme(SURFACES[surface]());
    await act(async () => {});
    return { view, shown: () => view.UNSAFE_getByType(RoutineFrame).props };
  };

  it('plays the idle clips, then bored, sitting and asleep, and stays asleep Until woken', async () => {
    const { shown } = await renderSurface();
    for (const [minutes, clip] of STAGES) {
      advanceTo(T0 + minutes * MIN);
      frames(1);
      if (clip === 'squat/waiting') expect(shown().clip).not.toBe(BORED_CLIP_ID);
      else expect(shown().clip).toBe(clip);
    }
    advanceTo(T0 + 24 * 60 * MIN);
    expect(shown().clip).toBe('asleep');
  });

  it.each([1, 30])('gets up %i min after falling asleep, and starts over', async (sleepMin) => {
    const { shown } = await renderSurface(sleepMin);
    const upAt = T0 + (3 + sleepMin) * MIN;
    advanceTo(upAt - 1);
    expect(shown().clip).toBe('asleep');
    advanceTo(upAt);
    expect(shown().clip).toBe(GETTING_UP_CLIP_ID);
    advanceTo(upAt + GETTING_UP_MS + MIN - 1);
    expect(shown().clip).not.toBe(BORED_CLIP_ID);
    advanceTo(upAt + GETTING_UP_MS + MIN);
    expect(shown().clip).toBe(BORED_CLIP_ID);
  });

  it('shows the stage at once on a return, with nothing ticking while away', async () => {
    const { view } = await renderSurface();
    view.unmount();
    advanceTo(T0 + 2.5 * MIN);
    const back = renderWithTheme(SURFACES[surface]());
    expect(back.UNSAFE_getByType(RoutineFrame).props.clip).toBe(SITTING_CLIP_ID);
  });

  it('shows bored at once on a return during it, not the wait on the equipment', async () => {
    const { view } = await renderSurface();
    view.unmount();
    advanceTo(T0 + 1.5 * MIN);
    const back = renderWithTheme(SURFACES[surface]());
    expect(back.UNSAFE_getByType(RoutineFrame).props.clip).toBe(BORED_CLIP_ID);
  });

  it('wakes on a logged set and plays it from the floor through a bridge', async () => {
    const { view, shown } = await renderSurface();
    advanceTo(T0 + 3 * MIN);
    expect(shown().clip).toBe('asleep');
    act(() => recordLoggedSet('s', { setId: 'set-2', oneRepMaxKg: 100 }));
    if (surface === 'card') view.rerender(<CardSprite card={card({ doneCount: 2 })} character={DEFAULT_SPRITE_CHARACTER} lift="squat" recentBestsKg={[100]} sessionId="s" size={48} />);
    if (surface === 'geezer') view.rerender(geezer({ kind: 'rep', animation: 'squat', id: 1, reps: 2, clip: null }));
    if (surface === 'bottom') view.rerender(<SessionBottomSprite cards={[card({ rows: [row('set-1'), row('set-2')] })]} sessionId="s" />);
    if (surface === 'logger') {
      // The logger plays a set it is handed; the clock alone wakes it to standing.
      expect(shown()).toMatchObject({ clip: 'standing', bridge: true });
      return;
    }
    expect(shown()).toMatchObject({ clip: 'squat/rep', bridge: true });
  });

  if (TAPS[surface]) {
    it('wakes on a tap through a bridge into a rep, and sleeps the Idle time after it steps off', async () => {
      const { shown } = await renderSurface();
      advanceTo(T0 + 3 * MIN);
      TAPS[surface]!();
      expect(shown()).toMatchObject({ clip: 'squat/rep', bridge: true });
      frames(400);
      const steppedOff = steppedOffAtMs('s', DEFAULT_ON_EQUIPMENT_SEC)!;
      expect(steppedOff).toBeGreaterThan(T0 + 3 * MIN);
      advanceTo(steppedOff + 3 * MIN - 1);
      expect(shown().clip).not.toBe('asleep');
      advanceTo(steppedOff + 3 * MIN);
      expect(shown().clip).toBe('asleep');
    });
  }
});

// A lift off its equipment while asleep wakes up, walks back on, then lifts.
it('wakes a bench card from asleep through its entry before the rep', async () => {
  jest.useFakeTimers({ now: T0 });
  updatePreferences({ spriteIdleMin: 3 });
  recordActivity('s', T0);
  const view = renderWithTheme(
    <CardSprite card={card()} character={DEFAULT_SPRITE_CHARACTER} lift="bench" recentBestsKg={[100]} sessionId="s" size={48} />,
  );
  await act(async () => {});
  advanceTo(T0 + 3 * MIN);
  frames(200);
  const shown = () => view.UNSAFE_getByType(RoutineFrame).props;
  expect(shown()).toMatchObject({ clip: 'asleep', bridge: false });
  fireEvent.press(screen.getByTestId('session-view-exercise-se-1-sprite-replay', hidden));
  // The top of the character's head in each frame before the rep's own: it plays as the bench's entry.
  const tops: number[] = [];
  for (let frame = 0; frame < 200 && !(shown().clip === 'bench/rep' && !shown().bridge); frame += 1) {
    expect(shown()).toMatchObject({ clip: 'bench/rep', transit: 'entry' });
    tops.push(Math.min(...(shown().frame as SpriteFrame).pixels.filter(pixel => pixel.m === 'skin' || pixel.m === 'hair').map(pixel => pixel.y)));
    frames(1);
  }
  expect(shown()).toMatchObject({ clip: 'bench/rep', bridge: false });
  // Up from lying to standing beside the bench (well above lying on it), then
  // down onto it, the head never jumping more than the 3 px rule allows.
  const standing = tops.indexOf(Math.min(...tops));
  expect(standing).toBeGreaterThan(0);
  expect(standing).toBeLessThan(tops.length - 1);
  expect(tops[standing]).toBeLessThanOrEqual(tops.at(-1)! - 8);
  expect(tops[0] - tops[standing]).toBeGreaterThanOrEqual(15);
  tops.slice(1).forEach((top, index) => expect(Math.abs(top - tops[index])).toBeLessThanOrEqual(3));
});

// [[sprites.settings]]: Reps is the Default logger's and Geezer's; a card plays
// one rep a set and three on completion, the Bottom sprite three, whatever it says.
it('ignores the Reps setting on cards and the Bottom sprite', async () => {
  jest.useFakeTimers({ now: T0 });
  updatePreferences({ spriteReps: 10 });
  const cardAt = (doneCount: number) => (
    <CardSprite card={card({ doneCount })} character={DEFAULT_SPRITE_CHARACTER} lift="squat" recentBestsKg={[100]} sessionId="s" size={48} />
  );
  const cards = renderWithTheme(cardAt(1));
  await act(async () => {});
  cards.rerender(cardAt(2));
  expect(cards.UNSAFE_getByType(RoutineFrame).props).toMatchObject({ clip: 'squat/rep', repeat: 1 });
  frames(200);
  cards.rerender(cardAt(3));
  expect(cards.UNSAFE_getByType(RoutineFrame).props).toMatchObject({ clip: 'squat/rep', repeat: 3 });
  cards.unmount();

  const bottom = renderWithTheme(SURFACES.bottom());
  await act(async () => {});
  fireEvent.press(screen.getByLabelText('Replay last exercise'));
  expect(bottom.UNSAFE_getByType(RoutineFrame).props).toMatchObject({ clip: 'squat/rep', repeat: 3 });
  act(() => recordLoggedSet('s', { setId: 'set-2', oneRepMaxKg: null }));
  frames(400);
  bottom.rerender(<SessionBottomSprite cards={[card({ rows: [row('set-1'), row('set-2')] })]} sessionId="s" />);
  expect(bottom.UNSAFE_getByType(RoutineFrame).props).toMatchObject({ clip: 'squat/rep', repeat: 3 });
});

// [[sprites.settings]]: On equipment, on every surface, from the end of unreacted reps.
const PLAYS: Record<Surface, (view: ReturnType<typeof renderWithTheme>) => void> = {
  card: () => fireEvent.press(screen.getByTestId('session-view-exercise-se-1-sprite-replay', hidden)),
  logger: () => fireEvent.press(screen.getByLabelText('Play a demo rep')),
  geezer: (view) => view.rerender(geezer({ kind: 'rep', animation: 'squat', id: 1, reps: 1, clip: null })),
  bottom: () => fireEvent.press(screen.getByLabelText('Replay last exercise')),
};
describe.each(Object.keys(SURFACES) as Surface[])('On equipment on the %s', (surface) => {
  it.each([0, 60])('waits %i s on the equipment after a rep, and the clock runs from its step-off', async (onEquipmentSec) => {
    jest.useFakeTimers({ now: T0 });
    updatePreferences({ spriteOnEquipmentSec: onEquipmentSec, spriteIdleMin: 3 });
    const view = renderWithTheme(SURFACES[surface]());
    await act(async () => {});
    const shown = () => view.UNSAFE_getByType(RoutineFrame).props;
    PLAYS[surface](view);
    expect(shown().clip).toBe('squat/rep');
    // Until the surface records the rep's end on the clock.
    let ended = false;
    const stop = subscribeToSpriteActivity(() => { ended = true; });
    for (let guard = 0; !ended && guard < 400; guard += 1) frames(1);
    stop();
    expect(ended).toBe(true);
    const repEnd = Date.now();
    // The logger hands Geezer no cue once it ends.
    if (surface === 'geezer') view.rerender(geezer(null));
    frames(onEquipmentSec === 0 ? 3 : 12 * 50);
    expect(shown().clip === 'squat/waiting').toBe(onEquipmentSec > 0);
    // The clock starts its Idle time when it steps off.
    expect(steppedOffAtMs('s', onEquipmentSec)! - repEnd).toBeGreaterThanOrEqual(onEquipmentSec * 1000 - 200);
    expect(steppedOffAtMs('s', onEquipmentSec)! - repEnd).toBeLessThanOrEqual(onEquipmentSec * 1000 + 200);
  });
});

// Geezer has no tap to play: a touch on it, or on the logger page under it, wakes it.
it.each([
  ['Geezer', () => fireEvent(screen.getByTestId('workout-mini-wake'), 'touchStart')],
  ['the logger page, whose own sprite is off in Geezer mode', () => fireEvent(screen.getByTestId('page'), 'touchStart')],
])('wakes Geezer on a touch on %s', async (_, touch) => {
  jest.useFakeTimers({ now: T0 });
  updatePreferences({ spriteIdleMin: 3 });
  recordActivity('s', T0);
  function Page() {
    // The page's own sprite is off in Geezer mode (no lift), as on the logger.
    const playback = useExercisePageSpritePlayback(null, 'def-squat', 's');
    return <View onTouchStart={playback.wake} testID="page">{geezer(null)}</View>;
  }
  const view = renderWithTheme(<Page />);
  await act(async () => {});
  advanceTo(T0 + 3 * MIN);
  expect(view.UNSAFE_getByType(RoutineFrame).props.clip).toBe('asleep');
  touch();
  expect(view.UNSAFE_getByType(RoutineFrame).props).toMatchObject({ clip: 'standing', bridge: true });
});

// A set or wake on one surface moves the clock for every surface of the session.
it('wakes every surface of the session when one is touched, and shows them the same stage', async () => {
  jest.useFakeTimers({ now: T0 });
  updatePreferences({ spriteIdleMin: 3 });
  recordActivity('s', T0);
  const view = renderWithTheme(<>{SURFACES.card()}{SURFACES.logger()}{geezer(null)}</>);
  await act(async () => {});
  const clips = () => view.UNSAFE_getAllByType(RoutineFrame).map(frame => frame.props.clip);
  advanceTo(T0 + 3 * MIN);
  expect(clips()).toEqual(['asleep', 'asleep', 'asleep']);
  fireEvent.press(screen.getByLabelText('Play a demo rep'));
  expect(clips().filter(clip => clip === 'asleep')).toEqual([]);
});

// Away from the screen (blurred) nothing ticks; back, it shows the stage at once.
it('shows a blurred card its stage at once when it regains focus', async () => {
  jest.useFakeTimers({ now: T0 });
  updatePreferences({ spriteIdleMin: 3 });
  recordActivity('s', T0);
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
  const view = renderWithTheme(<NavigationContext.Provider value={navigation as never}>{SURFACES.card()}</NavigationContext.Provider>);
  await act(async () => {});
  const focusedTimers = jest.getTimerCount();
  act(() => { focused = false; emit('blur'); });
  // The frame interval and the stage's timer both stop.
  expect(jest.getTimerCount()).toBe(focusedTimers - 2);
  advanceTo(T0 + 3 * MIN);
  act(() => { focused = true; emit('focus'); });
  expect(view.UNSAFE_getByType(RoutineFrame).props.clip).toBe('asleep');
});
