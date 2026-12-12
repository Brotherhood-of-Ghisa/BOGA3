/* eslint-disable import/first */
jest.mock('@/src/exercise-catalog/cache', () => ({ useExerciseCatalog: () => ({ exercises: [] }) }));

import { act, fireEvent, screen } from '@testing-library/react-native';
import * as Reanimated from 'react-native-reanimated';

import { RoutineFrame } from '@/components/sprites/boga-routine-player';
import { __resetCardSpritesForTests, CARD_COMPLETION_REPS, CardSprite } from '@/components/sprites/card-sprite';
import {
  __resetAccountLocalPreferencesForTests, ensureAccountLocalPreferencesLoaded, setAccountLocalPreferenceAccount,
} from '@/src/preferences/account-local';
import { updatePreferences } from '@/src/preferences/hooks';
import type { SessionViewExerciseCard } from '@/src/session-recorder/session-view-model';
import type { BoGaAnimation } from '@/src/sprites/animations';
import { DEFAULT_SPRITE_CHARACTER } from '@/src/sprites/character';
import { clipById, SPRITE_FPS, type ClipId } from '@/src/sprites/clips';
import { idleRotation, nextIdleClip } from '@/src/sprites/idle-clips';
import { drawPose } from '@/src/sprites/raster';
import { DEFAULT_SPRITE_REACTIONS } from '@/src/sprites/reactions';
import type { Keyframe } from '@/src/sprites/rig';
import { bridge } from '@/src/sprites/routine';
import { renderWithTheme } from './helpers/theme';

// A BoGa session card ([[sprites.placement]], [[mood.card-mood]]): reps at key
// moments and on a tap, through the routine player, so nothing cuts.

const LOOK = { hairStyle: DEFAULT_SPRITE_CHARACTER.hairStyle, accessory: DEFAULT_SPRITE_CHARACTER.accessory, floor: false };
const drawn = (keyframe: Keyframe) => drawPose(keyframe.pose, keyframe.fx, LOOK);
const keyframes = (id: ClipId) => clipById(id).keyframes;
const hidden = { includeHiddenElements: true };

const card = (overrides: Partial<SessionViewExerciseCard> = {}): SessionViewExerciseCard => ({
  id: 'se-1', name: 'Barbell Back Squat', doneCount: 0, totalCount: 3, rows: [], record: [],
  exerciseDefinitionId: 'def-squat', oneRepMaxRecord: false, sessionBestE1rmKg: null, ...overrides,
});
const sprite = (overrides: Partial<SessionViewExerciseCard> = {}, {
  lift = 'squat', recentBestsKg = [100], size = 48,
}: { lift?: BoGaAnimation; recentBestsKg?: number[] | null; size?: number } = {}) => (
  <CardSprite card={card(overrides)} character={DEFAULT_SPRITE_CHARACTER} lift={lift} recentBestsKg={recentBestsKg} sessionId="s" size={size} />
);
const choose = (boga: { celebration?: 'sunglasses' | null; idle?: 'resting' | null }) =>
  updatePreferences({ spriteReactions: { ...DEFAULT_SPRITE_REACTIONS, boga: { celebration: null, toughDay: null, idle: null, ...boga } } });

const shown = () => screen.UNSAFE_getByType(RoutineFrame).props;
const tick = (count = 1) => act(() => { jest.advanceTimersByTime((count * 1000) / SPRITE_FPS); });
const tap = () => fireEvent.press(screen.getByTestId('session-view-exercise-se-1-sprite-replay', hidden));

/** What plays as runs of [clip, exit | entry | bridge | own], until `until` plays its own frames. */
const playRuns = (until: ClipId, limit = 400) => {
  const runs: [ClipId, string][] = [];
  for (let frame = 0; frame < limit; frame += 1) {
    const { clip, bridge: bridging, transit } = shown();
    const part = transit ?? (bridging ? 'bridge' : 'own');
    const previous = runs.at(-1);
    if (!previous || previous[0] !== clip || previous[1] !== part) runs.push([clip, part]);
    if (runs.length > 1 && clip === until && part === 'own') return runs;
    tick();
  }
  throw new Error(`still ${shown().clip} after ${limit} frames`);
};

// The first idle clip this card's exercise draws.
const FIRST_IDLE: ClipId = nextIdleClip(idleRotation('def-squat')).clip;

beforeEach(async () => {
  jest.useRealTimers();
  __resetCardSpritesForTests();
  __resetAccountLocalPreferencesForTests();
  setAccountLocalPreferenceAccount('A', true);
  await ensureAccountLocalPreferencesLoaded();
  updatePreferences({ spritesEnabled: true, sessionSpriteMode: 'cards' });
  jest.useFakeTimers();
  jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(false);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('plays one rep for a done set, bridged from the idle on screen, then idles again', () => {
  choose({ idle: 'resting' });
  const view = renderWithTheme(sprite());
  // The stored BoGa idle is ignored: it waits, then plays the clips in turn.
  expect(shown()).toMatchObject({ clip: 'squat/waiting', bridge: false });
  playRuns(FIRST_IDLE);
  tick(9);
  view.rerender(sprite({ doneCount: 1 }));
  expect(shown()).toMatchObject({ clip: 'squat/rep', repeat: 1, bridge: true });
  expect(shown().frame).toEqual(drawn(bridge(keyframes(FIRST_IDLE)[9], keyframes('squat/rep')[0])[0]));
  expect(playRuns('squat/waiting').filter(([, part]) => part === 'own').map(([clip]) => clip)).toEqual(['squat/rep', 'squat/waiting']);
});

it('plays three reps when the exercise completes, then its reaction, then idles', () => {
  choose({ celebration: 'sunglasses' });
  const view = renderWithTheme(sprite({ doneCount: 2 }));
  view.rerender(sprite({ doneCount: 3, sessionBestE1rmKg: 110 }));
  expect(CARD_COMPLETION_REPS).toBe(3);
  expect(shown()).toMatchObject({ clip: 'squat/rep', repeat: 3 });
  const own = (runs: [ClipId, string][]) => runs.filter(([, part]) => part === 'own').map(([clip]) => clip);
  expect(own(playRuns('sunglasses'))).toEqual(['squat/rep', 'sunglasses']);
  // A tap during the reaction is ignored like one during the reps; idling, it plays one rep.
  tap();
  expect(shown().clip).toBe('sunglasses');
  expect(own(playRuns('standing'))).toEqual(['sunglasses', 'standing']);
  tap();
  expect(shown()).toMatchObject({ clip: 'squat/rep', repeat: 1 });
});

it('plays Tough Day after the completion\'s reps when the best is below your usual', () => {
  updatePreferences({ spriteReactions: { ...DEFAULT_SPRITE_REACTIONS, boga: { celebration: 'sunglasses', toughDay: 'wipeout', idle: null } } });
  const view = renderWithTheme(sprite({ doneCount: 2 }));
  view.rerender(sprite({ doneCount: 3, sessionBestE1rmKg: 70 }));
  expect(playRuns('wipeout').filter(([, part]) => part === 'own').map(([clip]) => clip)).toEqual(['squat/rep', 'wipeout']);
});

it('takes the completion\'s reaction once recent form loads during the reps', () => {
  choose({ celebration: 'sunglasses' });
  const view = renderWithTheme(sprite({ doneCount: 2 }, { recentBestsKg: null }));
  view.rerender(sprite({ doneCount: 3, sessionBestE1rmKg: 110 }, { recentBestsKg: null }));
  tick(4);
  view.rerender(sprite({ doneCount: 3, sessionBestE1rmKg: 110 }));
  expect(playRuns('sunglasses').filter(([, part]) => part === 'own').map(([clip]) => clip)).toEqual(['squat/rep', 'sunglasses']);
});

it('follows a set that takes a 1RM record with its rep, then Celebration', () => {
  choose({ celebration: 'sunglasses' });
  const view = renderWithTheme(sprite({ doneCount: 1 }));
  view.rerender(sprite({ doneCount: 2, oneRepMaxRecord: true }));
  expect(shown()).toMatchObject({ clip: 'squat/rep', repeat: 1 });
  expect(playRuns('standing').filter(([, part]) => part === 'own').map(([clip]) => clip))
    .toEqual(['squat/rep', 'sunglasses', 'standing']);
  // A later set and a tap on the record card play the rep alone.
  view.rerender(sprite({ doneCount: 3, totalCount: 4, oneRepMaxRecord: true }));
  expect(playRuns('squat/waiting').filter(([, part]) => part === 'own').map(([clip]) => clip)).toEqual(['squat/rep', 'squat/waiting']);
  tap();
  expect(playRuns('squat/waiting').filter(([, part]) => part === 'own').map(([clip]) => clip)).toEqual(['squat/rep', 'squat/waiting']);
});

it('plays one rep from a bridge on a tap while idling, and ignores a tap during the rep', () => {
  choose({ idle: 'resting' });
  renderWithTheme(sprite());
  playRuns(FIRST_IDLE);
  tick(9);
  tap();
  expect(shown()).toMatchObject({ clip: 'squat/rep', repeat: 1, bridge: true });
  expect(shown().frame).toEqual(drawn(bridge(keyframes(FIRST_IDLE)[9], keyframes('squat/rep')[0])[0]));
  tick(8);
  const before = shown();
  tap();
  expect(shown()).toEqual(before);
  expect(playRuns('squat/waiting').filter(([, part]) => part === 'own').map(([clip]) => clip)).toEqual(['squat/rep', 'squat/waiting']);
});

it('idles on its first mount, whatever is done, and a remount plays nothing it already played', () => {
  const first = renderWithTheme(sprite({ doneCount: 1 }));
  expect(shown()).toMatchObject({ clip: 'squat/waiting', bridge: false });
  first.rerender(sprite({ doneCount: 2 }));
  expect(shown().clip).toBe('squat/rep');
  first.unmount();
  const second = renderWithTheme(sprite({ doneCount: 2 }));
  expect(shown().clip).toBe('squat/waiting');
  tick(60);
  expect(shown().clip).not.toBe('squat/rep');
  second.unmount();
  // A set done while the card was away plays once on its return.
  renderWithTheme(sprite({ doneCount: 3, totalCount: 4 }));
  expect(shown()).toMatchObject({ clip: 'squat/rep', repeat: 1 });
});

it('steps onto the bench for each rep and off it to idle beside it', () => {
  choose({ idle: 'resting' });
  const view = renderWithTheme(sprite({}, { lift: 'bench' }));
  expect(shown()).toMatchObject({ clip: 'bench/waiting', transit: null });
  playRuns('standing');
  view.rerender(sprite({ doneCount: 1 }, { lift: 'bench' }));
  expect(playRuns('standing').filter(([, part]) => part !== 'bridge')).toEqual([
    ['bench/rep', 'entry'], ['bench/rep', 'own'], ['bench/waiting', 'own'], ['standing', 'exit'], ['standing', 'own'],
  ]);
});

it('rotates the idle clips while it waits, never one twice running', () => {
  renderWithTheme(sprite());
  const clips: ClipId[] = [];
  for (let frame = 0; frame < 1200; frame += 1) {
    if (shown().clip !== clips.at(-1)) clips.push(shown().clip);
    tick();
  }
  const idles = clips.filter(clip => clip !== 'standing' && clip !== 'squat/waiting');
  let rotation = idleRotation('def-squat');
  expect(idles.length).toBeGreaterThan(5);
  expect(idles).toEqual(idles.map(() => {
    const next = nextIdleClip(rotation);
    rotation = next.rotation;
    return next.clip;
  }));
  idles.forEach((clip, index) => { expect(clip).not.toBe(idles[index - 1]); });
});

// [[sprites.workout-reactions]]: two cards on one screen, two exercises, two orders.
it('keeps two cards on one screen out of step, each in its own exercise\'s order', () => {
  renderWithTheme(<>
    {sprite()}
    <CardSprite card={card({ id: 'se-2', exerciseDefinitionId: 'def-squat-2' })} character={DEFAULT_SPRITE_CHARACTER} lift="squat" recentBestsKg={[100]} sessionId="s" size={48} />
  </>);
  const both = () => screen.UNSAFE_getAllByType(RoutineFrame).map(frame => frame.props.clip as ClipId);
  const changes: [number[], number[]] = [[], []];
  const idles: [ClipId[], ClipId[]] = [[], []];
  let previous = both();
  // 50 s: the first wait, then four or five clips each.
  for (let frame = 0; frame < 600; frame += 1) {
    tick();
    const now = both();
    now.forEach((clip, index) => {
      if (clip === previous[index]) return;
      changes[index].push(frame);
      if (clip.startsWith('idle/')) idles[index].push(clip);
    });
    previous = now;
  }
  // Both step off their first wait on the lift together; from then on neither changes clip
  // on the same frame as the other, and each draws its own exercise's order.
  expect(changes[0][0]).toBe(changes[1][0]);
  expect(changes[0].slice(1).filter(frame => changes[1].includes(frame))).toEqual([]);
  const order = (seed: string) => {
    let rotation = idleRotation(seed);
    return idles[0].map(() => {
      const next = nextIdleClip(rotation);
      rotation = next.rotation;
      return next.clip;
    });
  };
  expect(idles[0].length).toBeGreaterThan(3);
  expect(idles[0]).toEqual(order('def-squat'));
  expect(idles[1]).toEqual(order('def-squat-2').slice(0, idles[1].length));
  // Two exercises' seeds give two different orders.
  expect(order('def-squat')).not.toEqual(order('def-squat-2'));
});

it.each([32, 48, 64])('draws at %i pt', (size) => {
  renderWithTheme(sprite({}, { size }));
  expect(screen.getByTestId('session-view-exercise-se-1-sprite', hidden).props.width).toBe(size);
  expect(shown().clip).toBe('squat/waiting');
});

it('shows one still frame with Reduce Motion, playing nothing for a set or a tap', () => {
  jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
  const view = renderWithTheme(sprite());
  const waiting = clipById('squat/waiting');
  const still = drawn(waiting.keyframes[waiting.still]);
  view.rerender(sprite({ doneCount: 1 }));
  tap();
  tick(60);
  expect(shown()).toMatchObject({ clip: 'squat/waiting', frame: still });
});
