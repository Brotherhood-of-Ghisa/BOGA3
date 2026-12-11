import { act, render } from '@testing-library/react-native';
import { useState } from 'react';
import * as Reanimated from 'react-native-reanimated';
import { AppState } from 'react-native';

import { BoGaRoutinePlayer, RoutineFrame, type BoGaCue, type BoGaRest } from '@/components/sprites/boga-routine-player';
import { DEFAULT_SPRITE_CHARACTER } from '@/src/sprites/character';
import { clipById, SPRITE_FPS, type ClipId } from '@/src/sprites/clips';
import { drawPose } from '@/src/sprites/raster';
import type { Keyframe } from '@/src/sprites/rig';
import { bridge } from '@/src/sprites/routine';

// The BoGa routine player on its own: whatever the surface hands it next
// starts from the frame on screen.

const LOOK = { hairStyle: DEFAULT_SPRITE_CHARACTER.hairStyle, accessory: DEFAULT_SPRITE_CHARACTER.accessory, floor: false };
const drawn = (keyframe: Keyframe) => drawPose(keyframe.pose, keyframe.fx, LOOK);
const keyframes = (id: ClipId) => clipById(id).keyframes;
const frames = (count: number) => act(() => { jest.advanceTimersByTime((count * 1000) / SPRITE_FPS); });

function renderPlayer(props: { cue?: BoGaCue; rest?: BoGaRest; onCueEnd?: (id: number) => void }) {
  const player = (next: typeof props) => (
    <BoGaRoutinePlayer character={DEFAULT_SPRITE_CHARACTER} lift="squat" rest="waiting" size={64} testID="player" {...next} />
  );
  const view = render(player(props));
  return {
    shown: () => view.UNSAFE_getByType(RoutineFrame).props,
    update: (next: typeof props) => view.rerender(player(next)),
  };
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(false);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('starts a new cue mid-rep from the frame on screen', () => {
  const cue = { id: 1, reps: 3, reaction: null };
  const { shown, update } = renderPlayer({ cue });
  frames(8);
  const onScreen = keyframes('squat/rep')[8];
  expect(shown().frame).toEqual(drawn(onScreen));
  update({ cue: { ...cue, id: 2 } });
  expect(shown()).toMatchObject({ clip: 'squat/rep', bridge: true, repeat: 3 });
  expect(shown().frame).toEqual(drawn(bridge(onScreen, keyframes('squat/rep')[0])[0]));
});

it('bridges into waiting from mid-reaction when the surface drops the cue', () => {
  const cue = { id: 1, reps: 1, reaction: 'fist-pump' as const };
  const { shown, update } = renderPlayer({ cue });
  frames(keyframes('squat/rep').length);
  expect(shown().clip).toBe('fist-pump');
  frames(6);
  expect(shown()).toMatchObject({ clip: 'fist-pump', bridge: false });
  const onScreen = keyframes('fist-pump')[6];
  expect(shown().frame).toEqual(drawn(onScreen));
  update({});
  expect(shown()).toMatchObject({ clip: 'squat/waiting', bridge: true });
  expect(shown().frame).toEqual(drawn(bridge(onScreen, keyframes('squat/waiting')[0])[0]));
});

it('wakes into waiting through a bridge when no set follows', () => {
  const { shown, update } = renderPlayer({ rest: 'asleep' });
  expect(shown()).toMatchObject({ clip: 'asleep', bridge: false });
  update({ rest: 'waiting' });
  expect(shown()).toMatchObject({ clip: 'squat/waiting', bridge: true });
  frames(bridge(keyframes('asleep')[0], keyframes('squat/waiting')[0]).length);
  expect(shown()).toMatchObject({ clip: 'squat/waiting', bridge: false });
});

// A surface as the logger and Bottom sprite are: it drops a cue when told it ended.
function Surface({ cue: first, ended }: { cue: BoGaCue; ended: (id: number) => void }) {
  const [cue, setCue] = useState<BoGaCue | undefined>(first);
  const onCueEnd = (id: number) => {
    ended(id);
    setCue(current => (current?.id === id ? undefined : current));
  };
  return <BoGaRoutinePlayer character={DEFAULT_SPRITE_CHARACTER} cue={cue} lift="squat" onCueEnd={onCueEnd} rest="waiting" size={64} />;
}

it('reports a cue\'s end once, from its last frame, and settles when the surface drops it', () => {
  const ended = jest.fn();
  const view = render(<Surface cue={{ id: 1, reps: 2, reaction: null }} ended={ended} />);
  const shown = () => view.UNSAFE_getByType(RoutineFrame).props;
  frames(keyframes('squat/rep').length * 2);
  expect(ended).toHaveBeenCalledTimes(1);
  expect(ended).toHaveBeenCalledWith(1);
  frames(60);
  expect(shown().clip).toBe('squat/waiting');
  expect(ended).toHaveBeenCalledTimes(1);
});

it('holds a reported cue\'s last frame while the surface keeps it, and goes on alone without onCueEnd', () => {
  const ended = jest.fn();
  const cue = { id: 1, reps: 1, reaction: null };
  const kept = renderPlayer({ cue, onCueEnd: ended });
  frames(keyframes('squat/rep').length + 30);
  expect(kept.shown()).toMatchObject({ clip: 'squat/rep', frame: drawn(keyframes('squat/rep').at(-1)!) });
  expect(ended).toHaveBeenCalledTimes(1);
  const alone = renderPlayer({ cue });
  frames(keyframes('squat/rep').length + 1);
  expect(alone.shown().clip).toBe('squat/waiting');
});

it('does not play a reaction that arrives after the cue\'s end was reported', () => {
  const ended = jest.fn();
  const cue = { id: 1, reps: 1, reaction: null };
  const { shown, update } = renderPlayer({ cue, onCueEnd: ended });
  frames(keyframes('squat/rep').length);
  expect(ended).toHaveBeenCalledTimes(1);
  update({ cue: { ...cue, reaction: 'sunglasses' }, onCueEnd: ended });
  frames(10);
  expect(shown().clip).toBe('squat/rep');
  expect(ended).toHaveBeenCalledTimes(1);
});

it('holds its frame while the app is in the background', () => {
  jest.replaceProperty(AppState, 'currentState', 'background');
  const { shown } = renderPlayer({ cue: { id: 1, reps: 1, reaction: null } });
  frames(10);
  expect(shown()).toMatchObject({ paused: true, frame: drawn(keyframes('squat/rep')[0]) });
});

it('under Reduce Motion ends a cue at once and shows the still frame of what it settles into', () => {
  jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
  const ended = jest.fn();
  const view = render(<Surface cue={{ id: 1, reps: 3, reaction: 'sunglasses' }} ended={ended} />);
  const shown = () => view.UNSAFE_getByType(RoutineFrame).props;
  expect(ended).toHaveBeenCalledWith(1);
  const waiting = clipById('squat/waiting');
  expect(shown()).toMatchObject({ clip: 'squat/waiting', frame: drawn(waiting.keyframes[waiting.still]) });
  frames(60);
  expect(shown().frame).toEqual(drawn(waiting.keyframes[waiting.still]));
});
