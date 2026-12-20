import { act, fireEvent, render } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import * as Reanimated from 'react-native-reanimated';

import { BoGaRoutinePlayer, placeTransform, RoutineFrame, type BoGaCue, type BoGaRest } from '@/components/sprites/boga-routine-player';
import { pressableSprite } from '@/components/sprites/walk-lane';
import type { SpriteAnimation } from '@/src/sprites/animations';
import { DEFAULT_SPRITE_CHARACTER } from '@/src/sprites/character';
import { SPRITE_FPS } from '@/src/sprites/clips';
import type { Keyframe } from '@/src/sprites/rig';
import { anchorOf } from '@/src/sprites/walk-plan';

// The routine player walking its button ([[sprites.bottom-replay]]): walks
// alternate with idles, the equipment sinks before it leaves, and a set
// raises it wherever it stands, facing right.

const RANGE = { min: -60, max: 10 };
const frames = (count: number) => act(() => { jest.advanceTimersByTime((count * 1000) / SPRITE_FPS); });
// How far a mirrored frame shifts so the hip stays put, in points at 64 pt.
const mirrorShift = (lift: SpriteAnimation) => (2 * anchorOf(lift) - 32) * 2;

type Props = { cue?: BoGaCue; rest?: BoGaRest; walk?: typeof RANGE | null };

function renderPlayer(lift: SpriteAnimation, props: Props = {}) {
  const onPress = jest.fn();
  const player = (next: Props) => (
    <BoGaRoutinePlayer
      character={DEFAULT_SPRITE_CHARACTER} lift={lift} onCueEnd={() => {}} rest="waiting" seed="def-bench" size={64} testID="player"
      walk={RANGE} wrap={pressableSprite({ onPress, label: 'Play a demo rep', testID: 'button' })} {...next}
    />
  );
  const view = render(player(props));
  const button = () => view.getByTestId('button', { includeHiddenElements: true });
  const place = () => {
    const [{ translateX }, { scaleX }] = StyleSheet.flatten(button().props.style).transform as [{ translateX: number }, { scaleX: number }];
    return { translateX, scaleX };
  };
  // Where the hip stands along the button, whichever way it faces.
  const along = () => place().translateX - (place().scaleX === -1 ? mirrorShift(lift) : 0);
  const shown = () => view.UNSAFE_getByType(RoutineFrame).props as { clip: string; bridge: boolean; transit: string | null; keyframe: Keyframe };
  return { button, place, along, shown, onPress, update: (next: Props) => view.rerender(player(next)) };
}

/** Plays frame by frame until `done`, or fails after `limit` frames. */
const until = (done: () => boolean, limit = 3000) => {
  for (let frame = 0; frame < limit; frame += 1) {
    if (done()) return;
    frames(1);
  }
  throw new Error('never happened');
};

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(false);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('stands where it rests, then sinks its equipment all the way and walks off along the button', () => {
  const { place, along, shown } = renderPlayer('bench');
  expect(place()).toEqual({ translateX: 0, scaleX: 1 });
  until(() => shown().keyframe.fx.sink === 32);
  expect(along()).toBe(0);
  until(() => along() !== 0);
  expect(shown().keyframe.fx.scene).toBeUndefined();
});

it('plays its idles bare where it walked to, the equipment still gone', () => {
  const { along, shown } = renderPlayer('bench');
  until(() => along() !== 0);
  until(() => !shown().bridge && shown().clip.startsWith('idle/'));
  expect(along()).not.toBe(0);
  expect(shown().keyframe.fx.scene).toBeUndefined();
});

it('mirrors about the hip to face left, so turning round leaves it where it stands', () => {
  const [right, left] = [placeTransform({ along: 10, left: false }, 17, 64), placeTransform({ along: 10, left: true }, 17, 64)];
  expect(right).toEqual([{ translateX: 20 }, { scaleX: 1 }]);
  // The hip, 17 units in, lands 17 units from the right edge once mirrored: shift it back.
  expect(left).toEqual([{ translateX: 20 + (2 * 17 - 32) * 2 }, { scaleX: -1 }]);
});

it('raises its equipment where it stands for a set, facing right, then plays the entry and reps there', () => {
  const { along, place, shown, update } = renderPlayer('bench');
  until(() => along() !== 0);
  until(() => shown().clip.startsWith('idle/'));
  const stood = along();
  update({ cue: { id: 1, reps: 1, reaction: null } });
  expect(place().scaleX).toBe(1);
  expect(along()).toBeCloseTo(stood, 5);
  until(() => shown().keyframe.fx.sink !== undefined);
  expect(shown().keyframe.fx.sink).toBe(32);
  until(() => shown().transit === 'entry');
  until(() => !shown().bridge);
  expect(shown().clip).toBe('bench/rep');
  expect(along()).toBeCloseTo(stood, 5);
});

it('takes a set mid-walk facing left: it turns right where it is', () => {
  const { along, place, shown, update } = renderPlayer('bench');
  until(() => place().scaleX === -1 && shown().keyframe.fx.scene === undefined && along() < -4);
  const stood = along();
  update({ cue: { id: 1, reps: 1, reaction: null } });
  expect(place().scaleX).toBe(1);
  expect(along()).toBeCloseTo(stood, 5);
  until(() => !shown().bridge);
  expect(shown().clip).toBe('bench/rep');
  expect(along()).toBeCloseTo(stood, 5);
});

it('takes a set mid-sink: the equipment comes back up from where it was, never cut away', () => {
  const { shown, update } = renderPlayer('bench');
  until(() => (shown().keyframe.fx.sink ?? 0) > 8);
  const depth = shown().keyframe.fx.sink!;
  update({ cue: { id: 1, reps: 1, reaction: null } });
  const seen: Keyframe[] = [];
  until(() => {
    seen.push(shown().keyframe);
    return !shown().bridge;
  });
  expect(seen.every((keyframe) => keyframe.fx.scene === 'bench')).toBe(true);
  const sinks = seen.map((keyframe) => keyframe.fx.sink).filter((sink): sink is number => sink !== undefined);
  expect(sinks[0]).toBeLessThan(depth);
});

it('goes bored mid-walk where it is, not back where it rests', () => {
  const { along, shown, update } = renderPlayer('bench');
  until(() => shown().keyframe.fx.scene === undefined && along() < -10);
  const at = along();
  update({ rest: 'bored' });
  until(() => shown().clip === 'long-idle/bored' && !shown().bridge);
  expect(along()).toBeCloseTo(at, 5);
});

it('goes bored mid-sink: the equipment carries on down out of sight, never cut away', () => {
  const { shown, update } = renderPlayer('bench');
  until(() => (shown().keyframe.fx.sink ?? 0) > 8);
  const depth = shown().keyframe.fx.sink!;
  update({ rest: 'bored' });
  const seen: Keyframe[] = [];
  until(() => {
    seen.push(shown().keyframe);
    return shown().clip === 'long-idle/bored' && !shown().bridge;
  });
  const gone = seen.findIndex((keyframe) => keyframe.fx.scene === undefined);
  expect(gone).toBeGreaterThan(0);
  expect(seen.slice(0, gone).every((keyframe) => keyframe.fx.scene === 'bench' && keyframe.fx.sink! >= depth)).toBe(true);
  expect(seen[gone - 1].fx.sink).toBe(32);
});

it('takes a reaction alone mid-sink: the equipment carries on down, then the reaction plays bare', () => {
  const { shown, update } = renderPlayer('bench');
  until(() => (shown().keyframe.fx.sink ?? 0) > 8);
  const depth = shown().keyframe.fx.sink!;
  update({ cue: { id: 1, reps: 0, reaction: 'fist-pump' } });
  const seen: Keyframe[] = [];
  until(() => {
    seen.push(shown().keyframe);
    return shown().clip === 'fist-pump' && !shown().bridge;
  });
  const gone = seen.findIndex((keyframe) => keyframe.fx.scene === undefined);
  expect(seen.slice(0, gone).every((keyframe) => keyframe.fx.scene === 'bench' && keyframe.fx.sink! >= depth)).toBe(true);
  expect(seen[gone - 1].fx.sink).toBe(32);
});

it('plays a set where it rests once Reduce Motion is on, even while it is away', () => {
  const { along, place, shown, update } = renderPlayer('bench');
  until(() => place().scaleX === -1 && shown().keyframe.fx.scene === undefined && along() < -4);
  jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
  update({ cue: { id: 1, reps: 1, reaction: null } });
  expect(place()).toEqual({ translateX: 0, scaleX: 1 });
});

it('goes back where it rests, facing right, when Reduce Motion turns on while it is away', () => {
  const { along, place, shown, update } = renderPlayer('bench');
  until(() => place().scaleX === -1 && shown().keyframe.fx.scene === undefined && along() < -4);
  jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
  update({});
  until(() => along() === 0 && place().scaleX === 1 && shown().keyframe.fx.scene === 'bench');
});

it('falls asleep facing right where it is, so its Zs read the right way round', () => {
  const { along, place, shown, update } = renderPlayer('bench');
  until(() => place().scaleX === -1 && shown().keyframe.fx.scene === undefined && along() < -4);
  const at = along();
  update({ rest: 'asleep' });
  until(() => shown().clip === 'asleep' && !shown().bridge);
  expect(place().scaleX).toBe(1);
  expect(along()).toBeCloseTo(at, 5);
});

it('takes a tap wherever it walks', () => {
  const { button, along, onPress } = renderPlayer('squat');
  until(() => along() !== 0);
  expect(button().props).toMatchObject({ accessibilityLabel: 'Play a demo rep', accessibilityRole: 'button' });
  fireEvent.press(button());
  expect(onPress).toHaveBeenCalledTimes(1);
});

it.each([
  ['with no span to walk (cards, Floating)', { walk: null }, false],
  ['under Reduce Motion', {}, true],
])('stays where it rests %s', (_, props, reduced) => {
  jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(reduced);
  const { place, shown } = renderPlayer('bench', props);
  for (let frame = 0; frame < 1500; frame += 1) {
    frames(1);
    expect(shown().keyframe.fx.sink).toBeUndefined();
  }
  expect(place()).toEqual({ translateX: 0, scaleX: 1 });
});
