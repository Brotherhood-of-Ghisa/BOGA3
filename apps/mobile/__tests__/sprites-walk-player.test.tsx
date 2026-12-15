import { act, fireEvent, render } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import * as Reanimated from 'react-native-reanimated';

import { BoGaRoutinePlayer, placeTransform, RoutineFrame, type BoGaCue } from '@/components/sprites/boga-routine-player';
import { pressableSprite } from '@/components/sprites/walk-lane';
import type { BoGaAnimation } from '@/src/sprites/animations';
import { DEFAULT_SPRITE_CHARACTER } from '@/src/sprites/character';
import { SPRITE_FPS } from '@/src/sprites/clips';
import * as Raster from '@/src/sprites/raster';
import { anchorOf } from '@/src/sprites/walk-plan';

// The routine player walking its button ([[sprites.workout-reactions]]): walks
// alternate with idles, the equipment sinks before it leaves, and a set
// raises it wherever it stands, facing right.

const RANGE = { min: -60, max: 10 };
const frames = (count: number) => act(() => { jest.advanceTimersByTime((count * 1000) / SPRITE_FPS); });

function renderPlayer(lift: BoGaAnimation, props: { cue?: BoGaCue; walk?: typeof RANGE | null } = {}) {
  const onPress = jest.fn();
  const player = (next: typeof props) => (
    <BoGaRoutinePlayer
      character={DEFAULT_SPRITE_CHARACTER} lift={lift} onCueEnd={() => {}} wrap={pressableSprite({ onPress, label: 'Play a demo rep', testID: 'button' })}
      rest="waiting" seed="def-bench" size={64} testID="player" walk={RANGE} {...next}
    />
  );
  const view = render(player(props));
  const place = () => {
    const [{ translateX }, { scaleX }] = StyleSheet.flatten(view.getByTestId('button', { includeHiddenElements: true }).props.style)
      .transform as [{ translateX: number }, { scaleX: number }];
    return { translateX, scaleX };
  };
  return { view, place, onPress, update: (next: typeof props) => view.rerender(player(next)) };
}

/** Plays frame by frame until `done`, or fails after `limit` frames. */
const until = (done: () => boolean, limit = 3000) => {
  for (let frame = 0; frame < limit; frame += 1) {
    if (done()) return;
    frames(1);
  }
  throw new Error('never happened');
};

let sinks: number[];
beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(false);
  sinks = [];
  const draw = Raster.drawPose;
  jest.spyOn(Raster, 'drawPose').mockImplementation((pose, fx, look, scale) => {
    if (fx.sink !== undefined) sinks.push(fx.sink);
    return draw(pose, fx, look, scale);
  });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('stands where it rests, then sinks its equipment and walks off along the button between idles', () => {
  const { place } = renderPlayer('bench');
  expect(place()).toEqual({ translateX: 0, scaleX: 1 });
  until(() => place().translateX !== 0);
  // The bench went first, all the way down.
  expect(sinks).toContain(32);
});

it('mirrors about the hip to face left, so turning round leaves it where it stands', () => {
  const [right, left] = [placeTransform({ along: 10, left: false }, 17, 64), placeTransform({ along: 10, left: true }, 17, 64)];
  expect(right).toEqual([{ translateX: 20 }, { scaleX: 1 }]);
  // The hip, 17 units in, lands 17 units from the right edge once mirrored: shift it back.
  expect(left).toEqual([{ translateX: 20 + (2 * 17 - 32) * 2 }, { scaleX: -1 }]);
});

it('raises its equipment where it stands for a set, facing right, then plays the entry and reps there', () => {
  const { view, place, update } = renderPlayer('bench');
  until(() => place().translateX !== 0);
  // Let the walk finish: it stands still for a frame.
  let last = place();
  until(() => {
    const now = place();
    const still = now.translateX === last.translateX;
    last = now;
    return still && view.UNSAFE_getByType(RoutineFrame).props.clip !== 'standing';
  });
  const stoodAt = place().translateX;
  sinks = [];
  update({ cue: { id: 1, reps: 1, reaction: null } });
  // Facing right where it stood: the mirror's turn about the hip is gone, not the place.
  const facingRight = place();
  expect(facingRight.scaleX).toBe(1);
  const along = stoodAt - (last.scaleX === -1 ? (2 * anchorOf('bench') - 32) * 2 : 0);
  expect(facingRight.translateX).toBeCloseTo(along, 5);
  until(() => view.UNSAFE_getByType(RoutineFrame).props.transit === 'entry');
  expect(sinks[0]).toBe(32);
  expect(sinks).toContain(0);
  until(() => !view.UNSAFE_getByType(RoutineFrame).props.bridge);
  expect(view.UNSAFE_getByType(RoutineFrame).props.clip).toBe('bench/rep');
  expect(place().translateX).toBeCloseTo(along, 5);
});

it('takes a tap wherever it walks', () => {
  const { view, place, onPress } = renderPlayer('squat');
  until(() => place().translateX !== 0);
  const button = view.getByTestId('button', { includeHiddenElements: true });
  expect(button.props).toMatchObject({ accessibilityLabel: 'Play a demo rep', accessibilityRole: 'button' });
  fireEvent.press(button);
  expect(onPress).toHaveBeenCalledTimes(1);
});

it.each([
  ['with no span to walk (cards, Geezer)', { walk: null }, false],
  ['under Reduce Motion', {}, true],
])('stays where it rests %s', (_, props, reduced) => {
  jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(reduced);
  const { place } = renderPlayer('bench', props);
  frames(1500);
  expect(place()).toEqual({ translateX: 0, scaleX: 1 });
  expect(sinks).toEqual([]);
});
