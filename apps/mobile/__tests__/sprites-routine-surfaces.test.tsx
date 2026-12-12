/* eslint-disable import/first */
jest.mock('@/src/sprites/recent-form', () => ({
  loadRecentBestE1rms: () => Promise.resolve(new Map([['def-squat', [100]], ['def-bench', [100]]])),
}));
jest.mock('@/src/exercise-catalog/cache', () => ({
  useExerciseCatalog: () => ({ exercises: [{ id: 'def-squat', spriteAnimation: 'squat' }, { id: 'def-bench', spriteAnimation: 'bench' }] }),
}));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }) }));
// The real routine, each call handed to the check below as it plays: what each surface actually played, from the frame on screen.
const mockPlayed: { check: (onScreen: unknown, segments: unknown, result: unknown) => void } = { check: () => {} };
jest.mock('@/src/sprites/routine', () => {
  const actual = jest.requireActual('@/src/sprites/routine');
  return {
    ...actual,
    routine: (onScreen: unknown, segments: unknown) => {
      const result = actual.routine(onScreen, segments);
      mockPlayed.check(onScreen, segments, result);
      return result;
    },
  };
});

import { act, fireEvent, screen } from '@testing-library/react-native';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import * as Reanimated from 'react-native-reanimated';

import { RoutineFrame } from '@/components/sprites/boga-routine-player';
import { __resetCardSpritesForTests, CardSprite } from '@/components/sprites/card-sprite';
import { ExercisePageSprite, useExercisePageSpritePlayback } from '@/components/sprites/exercise-page-sprite';
import { __resetBottomSpriteForTests, SessionBottomSprite } from '@/components/sprites/session-bottom-sprite';
import { WorkoutMiniOverlay } from '@/components/sprites/workout-mini-overlay';
import type { WorkoutMiniCue } from '@/components/sprites/workout-mini-selection';
import {
  __resetAccountLocalPreferencesForTests, ensureAccountLocalPreferencesLoaded, setAccountLocalPreferenceAccount,
} from '@/src/preferences/account-local';
import { updatePreferences } from '@/src/preferences/hooks';
import type { SessionViewExerciseCard } from '@/src/session-recorder/session-view-model';
import type { BoGaAnimation } from '@/src/sprites/animations';
import { DEFAULT_SPRITE_CHARACTER } from '@/src/sprites/character';
import { SPRITE_FPS, type ClipId } from '@/src/sprites/clips';
import { __resetLastActivityForTests, recordActivity, recordLoggedSet, steppedOffAtMs } from '@/src/sprites/last-activity';
import { BORED_CLIP_ID, GETTING_UP_CLIP_ID, SITTING_CLIP_ID } from '@/src/sprites/long-idle';
import { MAX_STEP_PX, poseStep, type Keyframe } from '@/src/sprites/rig';
import type { Routine, Segment } from '@/src/sprites/routine';
import { renderWithTheme } from './helpers/theme';

// The routine's promise on each surface that plays BoGa ([[sprites.workout-reactions]],
// [[sprites.sleep]]): a session's sets, taps, cues and long-idle stages
// arrive at every frame of what is playing (reps, bridges, exits, entries,
// reactions, idle clips, getting up), and every routine the surface starts
// from the frame on screen moves no joint more than MAX_STEP_PX a frame into
// its first part, in the lift's own scene.

const MIN = 60_000;
// Frames a single act advances: each act holds on to its renders until the file ends.
const CHUNK = 12;
// Idle 3 min, Sleep 1 min: each stage, when it is cut short and how many frames in.
const STAGES = [[1.1, 5, BORED_CLIP_ID], [2.1, 11, SITTING_CLIP_ID], [3.1, 17, 'asleep'], [4, 7, GETTING_UP_CLIP_ID]] as const;
const T0 = 10_000_000;
const hidden = { includeHiddenElements: true };
const frames = (count: number) => act(() => { jest.advanceTimersByTime((count * 1000) / SPRITE_FPS); });
const advanceTo = (atMs: number) => act(() => { jest.advanceTimersByTime(atMs - Date.now()); });

const DEFINITION: Record<'squat' | 'bench', string> = { squat: 'def-squat', bench: 'def-bench' };
const row = (id: string) => ({
  id, typeLabel: '—', weightReps: '100 × 5', oneRepMax: '—', volume: '—', done: true, oneRepMaxRecord: false, weightRecord: false,
});
const card = (lift: 'squat' | 'bench', doneCount: number): SessionViewExerciseCard => ({
  id: 'se-1', name: lift, doneCount, totalCount: 40, rows: Array.from({ length: doneCount }, (_, index) => row(`set-${index + 1}`)), record: [],
  exerciseDefinitionId: DEFINITION[lift], oneRepMaxRecord: false, sessionBestE1rmKg: null,
});

/** One surface for a lift: what it shows for the sets done so far, and how a set or a tap reaches it. */
type Surface = {
  render: (lift: 'squat' | 'bench', done: number) => React.JSX.Element;
  // A logged set: the surface re-rendered with it, or handed to the logger.
  set: (lift: 'squat' | 'bench', done: number, rerender: (element: React.JSX.Element) => void) => void;
  tap?: () => void;
  // What the surface does once a play ends, before the long idle.
  settle?: (lift: 'squat' | 'bench', rerender: (element: React.JSX.Element) => void) => void;
};
const logger: { confirm?: (set: { reps: number; oneRepMax: number | null }) => void } = {};
function Logger({ lift }: { lift: BoGaAnimation }) {
  const playback = useExercisePageSpritePlayback(lift, DEFINITION[lift as 'squat' | 'bench'], 's');
  useEffect(() => { logger.confirm = playback.confirm; });
  return <ExercisePageSprite lift={lift} playback={playback} />;
}
const geezer = (lift: BoGaAnimation, cue: WorkoutMiniCue | null) => (
  <WorkoutMiniOverlay
    animation={lift} character={DEFAULT_SPRITE_CHARACTER} cue={cue} exerciseName={lift} kind="geezer"
    seed={DEFINITION[lift as 'squat' | 'bench']} sessionId="s" size={64} visible
  />
);
const SURFACES: Record<string, Surface> = {
  card: {
    render: (lift, done) => <CardSprite card={card(lift, done)} character={DEFAULT_SPRITE_CHARACTER} lift={lift} recentBestsKg={[100]} sessionId="s" size={48} />,
    set: (lift, done, rerender) => rerender(SURFACES.card.render(lift, done)),
    tap: () => fireEvent.press(screen.getByTestId('session-view-exercise-se-1-sprite-replay', hidden)),
  },
  logger: {
    render: lift => <Logger lift={lift} />,
    set: () => act(() => logger.confirm!({ reps: 2, oneRepMax: 120 })),
    tap: () => fireEvent.press(screen.getByLabelText('Play a demo rep')),
  },
  geezer: {
    render: lift => geezer(lift, null),
    // Reps, then a reaction: a new cue id cuts short whatever plays.
    set: (lift, done, rerender) => rerender(geezer(lift, { kind: 'rep', animation: lift, id: done, reps: 2, clip: 'fist-pump' as never })),
    // The logger hands Geezer no cue once it ends.
    settle: (lift, rerender) => rerender(geezer(lift, null)),
  },
  bottom: {
    render: (lift, done) => <SessionBottomSprite cards={[card(lift, done)]} sessionId="s" />,
    set: (lift, done, rerender) => {
      act(() => recordLoggedSet('s', { setId: `set-${done}`, oneRepMaxKg: 120 }));
      rerender(SURFACES.bottom.render(lift, done));
    },
    tap: () => fireEvent.press(screen.getByLabelText('Replay last exercise')),
  },
};

/** The largest step and any scene change from the frame on screen into the routine's first part. */
const broken = (onScreen: Keyframe, segments: readonly Segment[], result: Routine): string | null => {
  const path = [onScreen, ...result.frames.slice(0, result.starts[0]), segments[0].keyframes[0]];
  for (let index = 1; index < path.length; index += 1) {
    const step = poseStep(path[index - 1].pose, path[index].pose);
    if (step > MAX_STEP_PX) return `${segments[0].clip}, frame ${index}: ${step.toFixed(2)} px`;
    if (path[index].fx.scene !== onScreen.fx.scene) return `${segments[0].clip}, frame ${index}: scene cut`;
  }
  return null;
};

beforeEach(async () => {
  __resetLastActivityForTests();
  __resetCardSpritesForTests();
  __resetBottomSpriteForTests();
  __resetAccountLocalPreferencesForTests();
  setAccountLocalPreferenceAccount('A', true);
  await ensureAccountLocalPreferencesLoaded();
  jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(false);
  jest.replaceProperty(AppState, 'currentState', 'active');
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe.each(Object.keys(SURFACES))('the %s', (name) => {
  it.each(['squat', 'bench'] as const)('starts every %s routine from the frame on screen within 3 px a frame', async (lift) => {
    const surface = SURFACES[name];
    jest.useFakeTimers({ now: T0 });
    updatePreferences({ spritesEnabled: true, spriteIdleMin: 3, spriteSleepMin: 1, spriteOnEquipmentSec: 0 });
    recordActivity('s', T0);
    const faults: string[] = [];
    const into = new Set<ClipId>();
    let bridged = 0;
    let fresh = 0;
    mockPlayed.check = (onScreen, segments, result) => {
      // Only the first mount starts with nothing on screen; every later part bridges from its frame.
      if (onScreen === null) {
        fresh += 1;
        return;
      }
      bridged += 1;
      const [first] = segments as Segment[];
      into.add(first.clip);
      const fault = broken(onScreen as Keyframe, segments as Segment[], result as Routine);
      if (fault && faults.length < 5) faults.push(fault);
    };
    let done = 1;
    const view = renderWithTheme(surface.render(lift, done));
    await act(async () => {});
    const shown = () => view.UNSAFE_getByType(RoutineFrame).props as { clip: ClipId; transit: string | null; bridge: boolean };
    const seen = new Set<string>();
    const note = () => seen.add(`${shown().clip}${shown().bridge ? ' bridge' : ''}${shown().transit ? ` ${shown().transit}` : ''}`);
    // A set, or a tap, 0 to 119 frames after the last: it lands on the reps, bridges, exits, entries and reactions.
    for (let play = 0; play < 40; play += 1) {
      done += 1;
      if (play % 3 === 2 && surface.tap) surface.tap();
      else surface.set(lift, done, view.rerender);
      for (let left = play * 3 + (play % 3); left > 0; left -= CHUNK) {
        frames(Math.min(CHUNK, left));
        note();
      }
    }
    // Then the long idle: once the play ends, each stage cut short by a set at another frame.
    for (const [minutes, offset, stage] of STAGES) {
      surface.settle?.(lift, view.rerender);
      frames(400);
      const off = steppedOffAtMs('s', 0)!;
      // Getting up follows asleep only: the surface sees it asleep first.
      if (stage === GETTING_UP_CLIP_ID) advanceTo(off + 3.5 * MIN);
      advanceTo(off + minutes * MIN);
      frames(offset);
      expect([name, shown().clip]).toEqual([name, stage]);
      done += 1;
      surface.set(lift, done, view.rerender);
      frames(offset);
      note();
    }
    mockPlayed.check = () => {};
    expect(faults).toEqual([]);
    expect(fresh).toBe(1);
    // It really was cut short all over: many routines, from many frames, into the long-idle stages too.
    expect(bridged).toBeGreaterThan(30);
    expect([...into]).toEqual(expect.arrayContaining([`${lift}/rep`, BORED_CLIP_ID, SITTING_CLIP_ID, 'asleep', GETTING_UP_CLIP_ID]));
    if (lift === 'bench') expect(['exit', 'entry'].every(transit => [...seen].some(entry => entry.endsWith(transit)))).toBe(true);
  });
});

// [[sprites.placement]]: under Reduce Motion each surface shows still frames
// only. Cards, the logger and Bottom keep one through sets and taps; Geezer
// shows a set's reaction as its still, as it shows a completion's.
describe.each(Object.keys(SURFACES))('the %s under Reduce Motion', (name) => {
  it.each(['squat', 'bench'] as const)('never moves the %s frame on screen', async (lift) => {
    const surface = SURFACES[name];
    jest.useFakeTimers({ now: T0 });
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
    updatePreferences({ spritesEnabled: true });
    recordActivity('s', T0);
    const view = renderWithTheme(surface.render(lift, 1));
    await act(async () => {});
    const drawn = () => JSON.stringify(view.UNSAFE_getByType(RoutineFrame).props.frame);
    const first = drawn();
    const stills = new Set([first]);
    for (let done = 2; done < 5; done += 1) {
      surface.set(lift, done, view.rerender);
      surface.tap?.();
      const still = drawn();
      stills.add(still);
      frames(CHUNK * 4);
      expect([name, drawn() === still]).toEqual([name, true]);
    }
    expect([name, stills.size]).toEqual([name, name === 'geezer' ? 2 : 1]);
  });
});
