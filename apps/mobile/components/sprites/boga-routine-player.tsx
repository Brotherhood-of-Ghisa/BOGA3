import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import type { BoGaAnimation } from '@/src/sprites/animations';
import type { SpriteCharacter } from '@/src/sprites/character';
import { cardClipId, clipById, SPRITE_FPS, type ClipId } from '@/src/sprites/clips';
import { idleRotation, nextIdleClip, pauseFrames, reseeded, STANDING_CLIP_ID, type IdleRotation } from '@/src/sprites/idle-clips';
import { BORED_CLIP_ID, GETTING_UP_CLIP_ID, SITTING_CLIP_ID } from '@/src/sprites/long-idle';
import type { LongIdleStage } from '@/src/sprites/mood';
import { drawPose, type SpriteFrame, type SpriteLook } from '@/src/sprites/raster';
import type { Keyframe } from '@/src/sprites/rig';
import { clipSegment, routine, withHold, type Routine, type Segment } from '@/src/sprites/routine';
import { DEFAULT_ON_EQUIPMENT_SEC } from '@/src/sprites/routine-settings';

import { SpriteArtwork, useSpriteFrame, type SpriteClock } from './sprite-view';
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
 *   `null` is the character with nothing in hand: it waits standing, or
 *   sleeps, and ignores cues.
 * - `rest`: the long-idle stage it settles into with no cue
 *   (`longIdleAt` in `src/sprites/mood.ts`, [[sprites.sleep]]), played at once
 *   from the frame on screen whenever it changes. Waiting alternates a
 *   standing breath (`standing`) with the idle clips
 *   (`src/sprites/idle-clips.ts`); bored alternates it with the bored clip;
 *   sitting and asleep loop (`src/sprites/long-idle.ts`). Getting up plays
 *   once, from asleep only, then waits. First shown, the character waits one
 *   pass of the lift's own waiting loop on its equipment before it steps off.
 * - `onEquipmentSec`: after a cue's reps with no reaction, how long it waits
 *   on its equipment (the lift's waiting loop) before it steps off.
 * - `seed`: the exercise (definition) id, which fixes the order of the idle
 *   clips and how long the first pause lasts.
 * - `cue`: a set to perform, `{ id, reps, reaction, hold }`: `reps` reps, the
 *   last rep's frame held `hold` frames more, then the `reaction` clip if
 *   any, then `rest`. With `reps` 0 and a reaction, the cue is the reaction
 *   alone. A new `id` starts it from the frame on screen, even mid-clip.
 *   `reaction` is read when the reps end, so it may arrive late (recent form
 *   still loading).
 * - `onCueEnd(id, onEquipment)`: called once the cue's last clip has played
 *   (`onEquipment`: its reps, unreacted, so it waits on the equipment next), which then
 *   holds until the surface drops the cue (the player bridges into `rest`) or
 *   hands the next one (it bridges into that), from that last frame. Without
 *   `onCueEnd` the player goes on into `rest` by itself.
 *
 * It plays at the shared 12 fps (`useSpriteFrame`), stops its clock while the
 * screen is away (`useSpriteActive`) and, under Reduce Motion, shows the
 * still frame of what it settles into. Decorative: hidden from assistive
 * technology.
 *
 * For the animation showcase only: `clock` pauses, steps and slows it, and
 * `onShown` hears what each frame shown belongs to.
 */

export type BoGaRest = LongIdleStage;
export type BoGaCue = { id: number; reps: number; reaction: ClipId | null; hold?: number };
/** The frame on screen: its clip, its place in the routine (`RoutineFrame`) and its index. */
export type BoGaShown = {
  clip: ClipId; bridge: boolean; transit: 'exit' | 'entry' | null; repeat: number; frame: number; frames: number;
};

type Part = 'reps' | 'reaction' | 'rest';

type Playing = Routine & {
  // Restarts the clock: a new routine starts at its first frame.
  id: number;
  // What the props asked for when it started: `cue:<id>` or `rest:<rest>`.
  key: string;
  part: Part;
  // The rest stage it plays (a cue's parts: waiting).
  stage: BoGaRest;
  clip: ClipId;
  repeat: number;
  // Where the character is in its idle clips.
  rotation: IdleRotation;
  // The cue's end has been reported: hold its last frame, whatever arrives late.
  reported?: boolean;
};

/**
 * What a routine plays: the part of the request, its clip, the reps of a set
 * and the frames held after them. `once` stops a looping clip after one pass;
 * `length` cuts it short.
 */
type Plan = {
  key: string; lift: BoGaAnimation | null; part: Part; clip: ClipId;
  repeat?: number; hold?: number; once?: boolean; length?: number; stage?: BoGaRest;
};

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

const segmentOf = ({ lift, clip, repeat = 1, hold = 0, once, length }: Plan): Segment => {
  const segment = clipSegment(clip, repeat, lift ?? undefined);
  const keyframes = length === undefined ? segment.keyframes : segment.keyframes.slice(0, length);
  return withHold({ ...segment, keyframes, loop: segment.loop && !once }, hold);
};

function play(previous: Playing | null, onScreen: Keyframe | null, rotation: IdleRotation, plan: Plan): Playing {
  const { key, part, clip, repeat = 1, stage = 'waiting' } = plan;
  const planned = routine(onScreen, [segmentOf(plan)]);
  // A one-shot under Reduce Motion shows its last frame, so it ends at once.
  const still = planned.loopFrom === null ? planned.frames.length - 1 : planned.still;
  return { ...planned, still, id: (previous?.id ?? 0) + 1, key, part, stage, clip, repeat, rotation };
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

/** What the props ask for: a cue to perform (a lift's only), else the rest to settle into. */
type Request = {
  key: string; cue: BoGaCue | undefined; lift: BoGaAnimation | null; rest: BoGaRest; seed: string; reduced: boolean;
  reports: boolean; onEquipmentSec: number;
};

// The stages that loop where they are, and the stages a character up and about plays between breaths.
const LOOPS: Partial<Record<BoGaRest, ClipId>> = { sitting: SITTING_CLIP_ID, asleep: 'asleep' };
type Awake = 'waiting' | 'bored';
const awake = (stage: BoGaRest): Awake => (stage === 'bored' ? 'bored' : 'waiting');

/** A standing breath before the next clip of `stage`. */
const pause = (playing: Playing | null, onScreen: Keyframe | null, rotation: IdleRotation, { key, lift }: Request, stage: Awake) =>
  play(playing, onScreen, rotation, { key, lift, part: 'rest', stage, clip: STANDING_CLIP_ID, once: true, length: pauseFrames(rotation) });

/** The lift's waiting loop on its equipment: one pass, or `frames` frames; looping under Reduce Motion. */
function onEquipment(playing: Playing | null, onScreen: Keyframe | null, rotation: IdleRotation, request: Request, frames?: number): Playing {
  const { key, lift, reduced } = request;
  const clip = lift ? cardClipId(lift, 'waiting') : STANDING_CLIP_ID;
  const repeat = frames === undefined ? 1 : Math.ceil(frames / clipById(clip).keyframes.length);
  return play(playing, onScreen, rotation, { key, lift, part: 'rest', clip, once: !reduced, repeat, length: frames });
}

/** The stage to play: getting up only from asleep (else it is up already, and waits). */
const stageFor = (playing: Playing | null, rest: BoGaRest): BoGaRest =>
  (rest === 'getting-up' && playing?.stage !== 'asleep' && playing?.stage !== 'getting-up' ? 'waiting' : rest);

/**
 * The rest, from the frame on screen. Sitting and asleep loop; getting up
 * plays once; bored goes straight to its clip, even when first shown, unless
 * just off its reps. Waiting: a character on its equipment first shown waits
 * there one pass, and one just off its reps for `onEquipmentSec`, before it
 * steps off; else it breathes, standing.
 * Under Reduce Motion it waits on the equipment unless it sits or sleeps.
 */
function settle(playing: Playing | null, onScreen: Keyframe | null, request: Request): Playing {
  const { key, lift, seed, reduced } = request;
  const stage = stageFor(playing, request.rest);
  const rotation = playing ? reseeded(playing.rotation, seed) : idleRotation(seed);
  const loop = LOOPS[stage];
  if (loop) return play(playing, onScreen, rotation, { key, lift, part: 'rest', stage, clip: loop });
  if (reduced) return onEquipment(playing, onScreen, rotation, request);
  if (stage === 'bored' && playing?.part !== 'reps') return play(playing, onScreen, rotation, { key, lift, part: 'rest', stage, clip: BORED_CLIP_ID });
  if (!playing) return onEquipment(playing, onScreen, rotation, request);
  if (stage === 'getting-up') return play(playing, onScreen, rotation, { key, lift, part: 'rest', stage, clip: GETTING_UP_CLIP_ID });
  if (playing.part === 'reps' && lift && request.onEquipmentSec > 0) {
    return onEquipment(playing, onScreen, rotation, request, Math.round(request.onEquipmentSec * SPRITE_FPS));
  }
  return pause(playing, onScreen, rotation, request, awake(stage));
}

/** After waiting on the equipment, a clip or getting up, a pause; after a pause, the stage's next clip. */
function nextRest(playing: Playing, request: Request): Playing {
  const onScreen = playing.frames[playing.frames.length - 1];
  if (request.reduced) return settle(playing, onScreen, request);
  const rotation = reseeded(playing.rotation, request.seed);
  const stage = awake(request.rest);
  if (playing.clip !== STANDING_CLIP_ID) return pause(playing, onScreen, rotation, request, stage);
  const { key, lift } = { key: playing.key, lift: request.lift };
  if (stage === 'bored') return play(playing, onScreen, rotation, { key, lift, part: 'rest', stage, clip: BORED_CLIP_ID });
  const drawn = nextIdleClip(rotation);
  return play(playing, onScreen, drawn.rotation, { key, lift, part: 'rest', stage, clip: drawn.clip });
}

/** A cue's first part: its reps, or its reaction when it has no reps. */
function startCue(playing: Playing | null, onScreen: Keyframe | null, lift: BoGaAnimation, cue: BoGaCue, { key, seed }: Request): Playing {
  const rotation = playing?.rotation ?? idleRotation(seed);
  if (cue.reps === 0 && cue.reaction) return play(playing, onScreen, rotation, { key, lift, part: 'reaction', clip: cue.reaction });
  return play(playing, onScreen, rotation, { key, lift, part: 'reps', clip: cardClipId(lift, 'rep'), repeat: cue.reps, hold: cue.hold });
}

/**
 * The routine for a changed request, from the frame on screen. A rest already
 * playing that stage just takes the new key; so does getting up when the
 * stage turns to waiting, so it finishes standing.
 */
function follow(playing: Playing, onScreen: Keyframe, request: Request): Playing {
  const { cue, key, lift } = request;
  if (cue && lift) return startCue(playing, onScreen, lift, cue, request);
  const stage = stageFor(playing, request.rest);
  const same = playing.stage === stage || (playing.stage === 'getting-up' && stage === 'waiting');
  if (playing.part === 'rest' && same) return { ...playing, key };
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

export function BoGaRoutinePlayer({
  character, clock, cue: given, lift, onCueEnd, onEquipmentSec = DEFAULT_ON_EQUIPMENT_SEC, onShown, rest, seed, size, testID,
}: {
  character: SpriteCharacter;
  clock?: SpriteClock;
  cue?: BoGaCue;
  lift: BoGaAnimation | null;
  onCueEnd?: (id: number, onEquipment: boolean) => void;
  onEquipmentSec?: number;
  onShown?: (shown: BoGaShown) => void;
  rest: BoGaRest;
  seed: string;
  size: number;
  testID?: string;
}) {
  const reduced = useReducedMotion();
  const cue = lift ? given : undefined;
  const key = cue ? `cue:${cue.id}` : `rest:${rest}`;
  const request: Request = { key, cue, lift, rest, seed, reduced, reports: onCueEnd !== undefined, onEquipmentSec };
  const [playing, setPlaying] = useState<Playing>(() => (cue && lift ? startCue(null, null, lift, cue, request) : settle(null, null, request)));
  const active = useSpriteActive();
  const index = useSpriteFrame(
    playing.frames.length, playing.loopFrom, playing.still, String(playing.id), clock ? { ...clock, paused: clock.paused || !active } : !active,
  );
  const last = playing.frames.length - 1;
  const atEnd = active && playing.loopFrom === null && index >= last;
  // Derived from the props and the clock: a new request, or the next part once a one-shot ends.
  const next = playing.key !== key ? follow(playing, playing.frames[index], request) : atEnd ? afterPart(playing, request) : playing;
  if (next !== playing) setPlaying(next);

  // From the state, so a pause and resume (or a new `onCueEnd` identity) never reports it again.
  const ended = playing.reported && cue !== undefined && playing.key === key ? cue.id : null;
  useEffect(() => {
    if (ended !== null) onCueEnd?.(ended, playing.part === 'reps' && lift !== null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ended, playing.id]);

  const shown = Math.min(index, last);
  const bridge = shown < playing.starts[0];
  const transit = playing.frames[shown].transit ?? null;
  useEffect(() => {
    onShown?.({ clip: playing.clip, bridge, transit, repeat: playing.repeat, frame: shown, frames: playing.frames.length });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing.id, shown]);
  const look = { hairStyle: character.hairStyle, accessory: character.accessory, floor: false };
  return (
    <RoutineFrame
      bridge={bridge} character={character} clip={playing.clip}
      frame={rasterise(playing.frames[shown], look)} paused={!active} repeat={playing.repeat} size={size} testID={testID}
      transit={transit}
    />
  );
}
