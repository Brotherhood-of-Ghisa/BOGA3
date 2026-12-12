import { useEffect, useState } from 'react';
import { View } from 'react-native';

import type { BoGaAnimation } from '@/src/sprites/animations';
import type { SpriteCharacter } from '@/src/sprites/character';
import { cardClipId, STANDING_CLIP_ID, type ClipId } from '@/src/sprites/clips';
import { drawPose, type SpriteFrame, type SpriteLook } from '@/src/sprites/raster';
import type { Keyframe } from '@/src/sprites/rig';
import { clipSegment, routine, withHold, type Routine } from '@/src/sprites/routine';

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
 *   `null` is the character with nothing in hand: it stands and breathes
 *   (`standing`) or sleeps, and ignores cues; a lift given later bridges in.
 * - `rest`: what it settles into with no cue: `'waiting'` (the lift's waiting
 *   loop, or `idle` when given, such as the Phone scroll clip) or `'asleep'`.
 * - `cue`: a set to perform, `{ id, reps, reaction, hold }`: `reps` reps, the
 *   last rep's frame held `hold` frames more, then the `reaction` clip if
 *   any, then `rest`. With `reps` 0 and a reaction, the cue is the reaction
 *   alone. A new `id` starts it from the frame on screen, even mid-clip.
 *   `reaction` is read when the reps end, so it may arrive late (recent form
 *   still loading).
 * - `onCueEnd(id)`: called once the cue's last clip has played, which then
 *   holds until the surface drops the cue (the player bridges into `rest`) or
 *   hands the next one (it bridges into that), from that last frame. Without
 *   `onCueEnd` the player goes on into `rest` by itself.
 *
 * It plays at the shared 12 fps (`useSpriteFrame`), stops its clock while the
 * screen is away (`useSpriteActive`) and, under Reduce Motion, shows the
 * still frame of what it settles into. Decorative: hidden from assistive
 * technology.
 */

export type BoGaRest = 'waiting' | 'asleep';
export type BoGaCue = { id: number; reps: number; reaction: ClipId | null; hold?: number };

type Part = 'reps' | 'reaction' | 'rest';

type Playing = Routine & {
  // Restarts the clock: a new routine starts at its first frame.
  id: number;
  // What the props asked for when it started: `cue:<id>` or `rest:<clip>`.
  key: string;
  part: Part;
  clip: ClipId;
  repeat: number;
  // The cue's end has been reported: hold its last frame, whatever arrives late.
  reported?: boolean;
};

/** What a routine plays: the part of the request, its clip, the reps of a set and the frames held after them. */
type Plan = { key: string; lift: BoGaAnimation | null; part: Part; clip: ClipId; repeat?: number; hold?: number };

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

function play(previous: Playing | null, onScreen: Keyframe | null, { key, lift, part, clip, repeat = 1, hold = 0 }: Plan): Playing {
  const planned = routine(onScreen, [withHold(clipSegment(clip, repeat, lift ?? undefined), hold)]);
  // A one-shot under Reduce Motion shows its last frame, so it ends at once.
  const still = planned.loopFrom === null ? planned.frames.length - 1 : planned.still;
  return { ...planned, still, id: (previous?.id ?? 0) + 1, key, part, clip, repeat };
}

const restClip = (lift: BoGaAnimation | null, rest: BoGaRest, idle: ClipId | null): ClipId => {
  if (rest === 'asleep') return 'asleep';
  if (lift === null) return STANDING_CLIP_ID;
  return idle ?? cardClipId(lift, 'waiting');
};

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
type Request = { key: string; cue: BoGaCue | undefined; lift: BoGaAnimation | null; settle: ClipId; reports: boolean };

/** A cue's first part: its reps, or its reaction when it has no reps. */
function cuePlan(lift: BoGaAnimation, key: string, cue: BoGaCue): Plan {
  if (cue.reps === 0 && cue.reaction) return { key, lift, part: 'reaction', clip: cue.reaction };
  return { key, lift, part: 'reps', clip: cardClipId(lift, 'rep'), repeat: cue.reps, hold: cue.hold };
}

const requestPlan = ({ cue, key, lift, settle }: Request): Plan =>
  (cue && lift ? cuePlan(lift, key, cue) : { key, lift, part: 'rest', clip: settle });

/** The routine for a changed request, from the frame on screen; a rest already playing just takes the new key. */
function follow(playing: Playing, onScreen: Keyframe, request: Request): Playing {
  const plan = requestPlan(request);
  if (plan.part === 'rest' && playing.part === 'rest' && playing.clip === plan.clip) return { ...playing, key: request.key };
  return play(playing, onScreen, plan);
}

/**
 * After a one-shot part, from its last frame: the cue's reaction; else, with
 * nobody to report the end to, the rest. A reported cue holds its last frame
 * until the surface drops it or hands the next one; a reaction that arrives
 * after the end was reported is not played.
 */
function afterPart(playing: Playing, request: Request): Playing {
  if (playing.reported) return playing;
  const onScreen = playing.frames[playing.frames.length - 1];
  const reaction = request.cue?.reaction;
  const { lift } = request;
  if (playing.part === 'reps' && reaction) return play(playing, onScreen, { key: playing.key, lift, part: 'reaction', clip: reaction });
  if (request.reports) return { ...playing, reported: true };
  return play(playing, onScreen, { key: playing.key, lift, part: 'rest', clip: request.settle });
}

export function BoGaRoutinePlayer({ character, cue: given, idle = null, lift, onCueEnd, rest, size, testID }: {
  character: SpriteCharacter;
  cue?: BoGaCue;
  idle?: ClipId | null;
  lift: BoGaAnimation | null;
  onCueEnd?: (id: number) => void;
  rest: BoGaRest;
  size: number;
  testID?: string;
}) {
  const cue = lift ? given : undefined;
  const settle = restClip(lift, rest, idle);
  const key = cue ? `cue:${cue.id}` : `rest:${settle}`;
  const request: Request = { key, cue, lift, settle, reports: onCueEnd !== undefined };
  const [playing, setPlaying] = useState<Playing>(() => play(null, null, requestPlan(request)));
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
