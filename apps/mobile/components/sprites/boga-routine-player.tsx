import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import type { BoGaAnimation } from '@/src/sprites/animations';
import type { SpriteCharacter } from '@/src/sprites/character';
import { cardClipId, type ClipId } from '@/src/sprites/clips';
import { drawPose, type SpriteFrame, type SpriteLook } from '@/src/sprites/raster';
import { idleRotation, nextIdleClip, pauseFrames, reseeded, type IdleRotation } from '@/src/sprites/idle-clips';
import type { Keyframe } from '@/src/sprites/rig';
import { clipSegment, routine, type Routine, type Segment } from '@/src/sprites/routine';

import { SpriteArtwork, useSpriteFrame } from './sprite-view';
import { useSpriteActive } from './use-sprite-active';

/**
 * The BoGa routine player: one BoGa character that always knows the pose on
 * screen, so whatever it plays next starts from there through a bridge
 * (`src/sprites/routine.ts`) instead of a cut. A surface hands it cues; it
 * never swaps components.
 *
 * Props:
 * - `lift`: the BoGa lift; its `waiting` and `rep` clips. Key the player by
 *   lift: another lift is another character. A lift on equipment (bench,
 *   bar, cable, seat) plays standing clips (idle, reactions, asleep) at its
 *   spot beside the equipment, reached through its exit and left through its
 *   entry before the next rep (`src/sprites/exits.ts`, [[sprites.workout-reactions]]).
 * - `rest`: what it settles into with no cue: `'waiting'` or `'asleep'`.
 *   Waiting alternates a standing breath with the idle clips
 *   (`src/sprites/idle-clips.ts`). It starts with one pass of the lift's own
 *   waiting loop when the character is on its equipment (first shown, or just
 *   off its reps), then stands off it until the next rep.
 * - `seed`: the exercise (definition) id, which fixes the order of the idle
 *   clips and how long the first pause lasts.
 * - `cue`: a set to perform, `{ id, reps, reaction }`: `reps` reps, then the
 *   `reaction` clip if any, then `rest`. A new `id` starts it from the frame
 *   on screen, even mid-clip. `reaction` is read when the reps end, so it may
 *   arrive late (recent form still loading).
 * - `onCueEnd(id)`: called once the cue's last clip has played, which then
 *   holds until the surface drops the cue (the player bridges into `rest`) or
 *   hands the next one (it bridges into that), from that last frame. Without
 *   `onCueEnd` the player goes on into `rest` by itself.
 *
 * It plays at the shared 12 fps (`useSpriteFrame`), stops its clock while the
 * screen is away (`useSpriteActive`) and, under Reduce Motion, shows the
 * still frame of the lift's waiting loop (or of sleep), with no idle clips. Decorative: hidden from assistive
 * technology.
 */

export type BoGaRest = 'waiting' | 'asleep';
export type BoGaCue = { id: number; reps: number; reaction: ClipId | null };

type Part = 'reps' | 'reaction' | 'rest';

type Playing = Routine & {
  // Restarts the clock: a new routine starts at its first frame.
  id: number;
  // What the props asked for when it started: `cue:<id>` or `rest:<rest>`.
  key: string;
  part: Part;
  clip: ClipId;
  repeat: number;
  // Where the character is in its idle clips; it carries on across sets.
  rotation: IdleRotation;
  // The cue's end has been reported: hold its last frame, whatever arrives late.
  reported?: boolean;
};

/**
 * What a routine plays: the part of the request, its clip and the reps of a
 * set. `once` stops a looping clip after one pass; `length` cuts it short.
 */
type Plan = { key: string; lift: BoGaAnimation; part: Part; clip: ClipId; repeat?: number; once?: boolean; length?: number };

const rasterCache = new WeakMap<Keyframe, Map<string, SpriteFrame>>();

/** A keyframe's pixels for a look; clip keyframes are shared objects, so each is drawn once. */
function rasterise(keyframe: Keyframe, look: SpriteLook): SpriteFrame {
  const key = `${look.hairStyle}:${look.accessory}`;
  const looks = rasterCache.get(keyframe) ?? new Map<string, SpriteFrame>();
  rasterCache.set(keyframe, looks);
  const cached = looks.get(key);
  if (cached) return cached;
  const frame = drawPose(keyframe.pose, keyframe.fx, look);
  looks.set(key, frame);
  return frame;
}

const segmentOf = ({ lift, clip, repeat = 1, once, length }: Plan): Segment => {
  const segment = clipSegment(clip, repeat, lift);
  const keyframes = length === undefined ? segment.keyframes : segment.keyframes.slice(0, length);
  return { ...segment, keyframes, loop: segment.loop && !once };
};

function play(previous: Playing | null, onScreen: Keyframe | null, rotation: IdleRotation, plan: Plan): Playing {
  const { key, part, clip, repeat = 1 } = plan;
  const planned = routine(onScreen, [segmentOf(plan)]);
  // A one-shot under Reduce Motion shows its last frame, so it ends at once.
  const still = planned.loopFrom === null ? planned.frames.length - 1 : planned.still;
  return { ...planned, still, id: (previous?.id ?? 0) + 1, key, part, clip, repeat, rotation };
}

/**
 * One frame of the routine. `clip` names what it belongs to (for a bridge,
 * the clip it leads into), `bridge` marks a frame before that clip's own
 * (a bridge, an exit or an entry), `transit` an exit's or entry's frame and
 * `repeat` the reps of a set: they say what is playing, for tests and the
 * inspector.
 */
export function RoutineFrame({ character, frame, size, testID }: {
  bridge: boolean; character: SpriteCharacter; clip: ClipId; frame: SpriteFrame;
  paused: boolean; repeat: number; size: number; testID?: string; transit: 'exit' | 'entry' | null;
}) {
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none">
      <SpriteArtwork character={character} frame={frame} size={size} testID={testID} />
    </View>
  );
}

/** What the props ask for: a cue to perform, else the rest to settle into. */
type Request = {
  key: string; cue: BoGaCue | undefined; lift: BoGaAnimation; rest: BoGaRest; seed: string; reduced: boolean; reports: boolean;
};

/** A standing breath before the next idle clip. */
const pause = (playing: Playing | null, onScreen: Keyframe | null, rotation: IdleRotation, { key, lift }: Request) =>
  play(playing, onScreen, rotation, { key, lift, part: 'rest', clip: 'idle/breath', length: pauseFrames(rotation) });

/**
 * The rest, from the frame on screen: asleep; else waiting. A character on its
 * equipment (first shown, or just off its reps) waits there once before it
 * steps off; one already standing stays off and breathes. Under Reduce Motion
 * it only ever waits on the equipment.
 */
function settle(playing: Playing | null, onScreen: Keyframe | null, request: Request): Playing {
  const { key, lift, rest, seed, reduced } = request;
  const rotation = playing ? reseeded(playing.rotation, seed) : idleRotation(seed);
  if (rest === 'asleep') return play(playing, onScreen, rotation, { key, lift, part: 'rest', clip: 'asleep' });
  if (playing && playing.part !== 'reps' && !reduced) return pause(playing, onScreen, rotation, request);
  return play(playing, onScreen, rotation, { key, lift, part: 'rest', clip: cardClipId(lift, 'waiting'), once: !reduced });
}

/** After a pass of waiting or an idle clip, a pause; after a pause, the next clip. */
function nextRest(playing: Playing, request: Request): Playing {
  const onScreen = playing.frames[playing.frames.length - 1];
  if (request.reduced) return settle(playing, onScreen, request);
  const rotation = reseeded(playing.rotation, request.seed);
  if (playing.clip !== 'idle/breath') return pause(playing, onScreen, rotation, request);
  const drawn = nextIdleClip(rotation);
  return play(playing, onScreen, drawn.rotation, { key: playing.key, lift: request.lift, part: 'rest', clip: drawn.clip });
}

const startReps = (playing: Playing | null, onScreen: Keyframe | null, cue: BoGaCue, { key, lift, seed }: Request) =>
  play(playing, onScreen, playing?.rotation ?? idleRotation(seed), { key, lift, part: 'reps', clip: cardClipId(lift, 'rep'), repeat: cue.reps });

/** The routine for a changed request, from the frame on screen; a rest already playing just takes the new key. */
function follow(playing: Playing, onScreen: Keyframe, request: Request): Playing {
  const { cue, key, rest } = request;
  if (cue) return startReps(playing, onScreen, cue, request);
  if (playing.part === 'rest' && (playing.clip === 'asleep') === (rest === 'asleep')) return { ...playing, key };
  return settle(playing, onScreen, request);
}

/**
 * After a one-shot part, from its last frame: the next step of the waiting
 * rotation; or the cue's reaction; else, with nobody to report the end to, the
 * rest. A reported cue holds its last frame until the surface drops it or hands
 * the next one; a reaction that arrives after the end was reported is not played.
 */
function afterPart(playing: Playing, request: Request): Playing {
  if (playing.part === 'rest') return nextRest(playing, request);
  if (playing.reported) return playing;
  const onScreen = playing.frames[playing.frames.length - 1];
  const reaction = request.cue?.reaction;
  const { lift } = request;
  if (playing.part === 'reps' && reaction) {
    return play(playing, onScreen, playing.rotation, { key: playing.key, lift, part: 'reaction', clip: reaction });
  }
  if (request.reports) return { ...playing, reported: true };
  return settle(playing, onScreen, request);
}

export function BoGaRoutinePlayer({ character, cue, lift, onCueEnd, rest, seed, size, testID }: {
  character: SpriteCharacter;
  cue?: BoGaCue;
  lift: BoGaAnimation;
  onCueEnd?: (id: number) => void;
  rest: BoGaRest;
  seed: string;
  size: number;
  testID?: string;
}) {
  const reduced = useReducedMotion();
  const key = cue ? `cue:${cue.id}` : `rest:${rest}`;
  const request: Request = { key, cue, lift, rest, seed, reduced, reports: onCueEnd !== undefined };
  const [playing, setPlaying] = useState<Playing>(() => (cue ? startReps(null, null, cue, request) : settle(null, null, request)));
  const active = useSpriteActive();
  const index = useSpriteFrame(playing.frames.length, playing.loopFrom, playing.still, String(playing.id), !active);
  const last = playing.frames.length - 1;
  const atEnd = active && playing.loopFrom === null && index >= last;
  // Derived from the props and the clock: a new request, or the next part once a one-shot ends.
  const next = playing.key !== key ? follow(playing, playing.frames[index], request) : atEnd ? afterPart(playing, request) : playing;
  if (next !== playing) setPlaying(next);

  // From the state, so a pause and resume (or a new `onCueEnd` identity) never reports it again.
  const ended = playing.reported && cue !== undefined && playing.key === key ? cue.id : null;
  useEffect(() => {
    if (ended !== null) onCueEnd?.(ended);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ended, playing.id]);

  const shown = Math.min(index, last);
  const look = { hairStyle: character.hairStyle, accessory: character.accessory, floor: false };
  return (
    <RoutineFrame
      bridge={shown < playing.starts[0]} character={character} clip={playing.clip}
      frame={rasterise(playing.frames[shown], look)} paused={!active} repeat={playing.repeat} size={size} testID={testID}
      transit={playing.frames[shown].transit ?? null}
    />
  );
}
