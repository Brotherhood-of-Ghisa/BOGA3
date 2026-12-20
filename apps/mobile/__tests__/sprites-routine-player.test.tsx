import { act, render } from '@testing-library/react-native';
import { useState } from 'react';
import * as Reanimated from 'react-native-reanimated';
import { AppState } from 'react-native';

import { BoGaRoutinePlayer, RoutineFrame, type BoGaCue, type BoGaRest } from '@/components/sprites/boga-routine-player';
import { DEFAULT_SPRITE_CHARACTER, DEFAULT_UNIFIED_LOOK } from '@/src/sprites/character';
import { clipById, SPRITE_FPS, type ClipId } from '@/src/sprites/clips';
import { IDLE_CLIP_IDS, idleRotation, nextIdleClip, type IdleClipId } from '@/src/sprites/idle-clips';
import { unifiedFrame } from '@/src/sprites/unified-art';
import { unifiedRoutine } from '@/src/sprites/unified-motion';
import type { Keyframe } from '@/src/sprites/rig';
import { bridge, clipSegment } from '@/src/sprites/routine';

// The BoGa routine player on its own: whatever the surface hands it next
// starts from the frame on screen.

const drawn = (keyframe: Keyframe) => unifiedFrame('squat', keyframe, DEFAULT_SPRITE_CHARACTER, DEFAULT_UNIFIED_LOOK);
const bridgeIntoRep = (from: Keyframe) =>
  unifiedRoutine('squat', DEFAULT_UNIFIED_LOOK, from, [clipSegment('squat/rep')], true).frames[0];
const keyframes = (id: ClipId) => clipById(id).keyframes;
const frames = (count: number) => act(() => { jest.advanceTimersByTime((count * 1000) / SPRITE_FPS); });

function renderPlayer(props: { cue?: BoGaCue; rest?: BoGaRest; onCueEnd?: (id: number) => void }) {
  const player = (next: typeof props) => (
    <BoGaRoutinePlayer character={DEFAULT_SPRITE_CHARACTER} lift="squat" rest="waiting" seed="exercise-1" size={64} testID="player" {...next} />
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
  expect(shown().frame).toEqual(drawn(bridgeIntoRep(onScreen)));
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
  expect(shown()).toMatchObject({ clip: 'standing', bridge: true });
  expect(shown().frame).toEqual(drawn(bridge(onScreen, keyframes('standing')[0])[0]));
});

it('wakes into a standing breath through a bridge when no set follows', () => {
  const { shown, update } = renderPlayer({ rest: 'asleep' });
  expect(shown()).toMatchObject({ clip: 'asleep', bridge: false });
  update({ rest: 'waiting' });
  expect(shown()).toMatchObject({ clip: 'standing', bridge: true });
  frames(bridge(keyframes('asleep')[0], keyframes('standing')[0]).length);
  expect(shown()).toMatchObject({ clip: 'standing', bridge: false });
});

// A surface as the logger and Bottom sprite are: it drops a cue when told it ended.
function Surface({ cue: first, ended }: { cue: BoGaCue; ended: (id: number) => void }) {
  const [cue, setCue] = useState<BoGaCue | undefined>(first);
  const onCueEnd = (id: number) => {
    ended(id);
    setCue(current => (current?.id === id ? undefined : current));
  };
  return <BoGaRoutinePlayer character={DEFAULT_SPRITE_CHARACTER} cue={cue} lift="squat" onCueEnd={onCueEnd} rest="waiting" seed="exercise-1" size={64} />;
}

it('reports a cue\'s end once, from its last frame, and settles when the surface drops it', () => {
  const ended = jest.fn();
  const view = render(<Surface cue={{ id: 1, reps: 2, reaction: null }} ended={ended} />);
  const shown = () => view.UNSAFE_getByType(RoutineFrame).props;
  frames(keyframes('squat/rep').length * 2);
  expect(ended).toHaveBeenCalledTimes(1);
  expect(ended).toHaveBeenCalledWith(1);
  frames(10);
  expect(shown().clip).toBe('squat/waiting');
  frames(60);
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

// Waiting: one pass on the equipment, then a standing breath and an idle clip in turn.
describe('the idle rotation', () => {
  /** The clips the next `count` changes of clip lead to, each with the pause before it left out. */
  const drawnClips = (shown: ReturnType<typeof renderPlayer>['shown'], count: number) => {
    const clips: ClipId[] = [];
    let previous = shown().clip;
    for (let frame = 0; clips.length < count && frame < 3000; frame += 1) {
      frames(1);
      const { clip } = shown();
      if (clip !== previous && clip !== 'standing') clips.push(clip);
      previous = clip;
    }
    return clips;
  };
  const expected = (seed: string, count: number) => {
    let rotation = idleRotation(seed);
    return Array.from({ length: count }, () => {
      const next = nextIdleClip(rotation);
      rotation = next.rotation;
      return next.clip;
    });
  };

  it('waits once on the bar, then pauses and plays the seed\'s clips, a standing breath between them', () => {
    const { shown } = renderPlayer({});
    expect(shown()).toMatchObject({ clip: 'squat/waiting', bridge: false });
    frames(keyframes('squat/waiting').length);
    expect(shown().clip).toBe('standing');
    expect(drawnClips(shown, 5)).toEqual(expected('exercise-1', 5));
  });

  it('carries on where it was after a set, instead of starting over', () => {
    const { shown, update } = renderPlayer({});
    const [first, second] = expected('exercise-1', 2);
    expect(drawnClips(shown, 1)).toEqual([first]);
    update({ cue: { id: 1, reps: 1, reaction: null } });
    frames(1);
    expect(shown().clip).toBe('squat/rep');
    update({});
    expect(shown().clip).toBe('squat/waiting');
    expect(drawnClips(shown, 1)).toEqual([second]);
  });

  it('takes another exercise\'s order when the seed changes, never the same clip twice', () => {
    const view = render(<Seeded seed="exercise-1" />);
    const shown = () => view.UNSAFE_getByType(RoutineFrame).props;
    const [first] = drawnClips(shown, 1);
    view.rerender(<Seeded seed="exercise-2" />);
    frames(keyframes(first).length);
    const [next] = drawnClips(shown, 1);
    expect(next).toBe(nextIdleClip({ ...idleRotation('exercise-2'), last: IDLE_CLIP_IDS.indexOf(first as IdleClipId) }).clip);
    expect(next).not.toBe(first);
  });

  it('under Reduce Motion never leaves the lift\'s still frame', () => {
    jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
    const { shown } = renderPlayer({});
    const still = shown().frame;
    frames(600);
    expect(shown()).toMatchObject({ clip: 'squat/waiting', frame: still });
  });
});

function Seeded({ seed }: { seed: string }) {
  return <BoGaRoutinePlayer character={DEFAULT_SPRITE_CHARACTER} lift="squat" rest="waiting" seed={seed} size={64} />;
}
