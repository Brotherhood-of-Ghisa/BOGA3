import { useEffect, useState, type ReactNode } from 'react';
import { View, type ViewStyle } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import type { BoGaAnimation } from '@/src/sprites/animations';
import { activeRig, type SpriteCharacter, type UnifiedLook } from '@/src/sprites/character';
import { cardClipId, clipById, SPRITE_FPS, type ClipId } from '@/src/sprites/clips';
import { idleRotation, nextIdleClip, pauseFrames, reseeded, STANDING_CLIP_ID, type IdleRotation } from '@/src/sprites/idle-clips';
import { BORED_CLIP_ID, GETTING_UP_CLIP_ID, SITTING_CLIP_ID } from '@/src/sprites/long-idle';
import type { LongIdleStage } from '@/src/sprites/mood';
import { drawPose, type SpriteFrame, type SpriteLook } from '@/src/sprites/raster';
import type { Keyframe } from '@/src/sprites/rig';
import { clipSegment, routine, withHold, type Routine, type Segment } from '@/src/sprites/routine';
import { DEFAULT_ON_EQUIPMENT_SEC } from '@/src/sprites/routine-settings';
import { unifiedFrame } from '@/src/sprites/unified-art';
import { isUnifiedLift, UNIFIED_FPS, unifiedRep, unifiedRoutine } from '@/src/sprites/unified-motion';
import {
  anchorOf, bareKeyframes, finishFrames, HOME, isBare, nextWalk, riseFrames, sinkFrames, standingBare, walkFrames, walkRotation, withPoofs,
  type Place, type WalkRange, type WalkRotation,
} from '@/src/sprites/walk-plan';

import { SpriteArtwork, useSpriteFrame, type SpriteClock } from './sprite-view';
import { UnifiedArtwork } from './unified-artwork';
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
 * Unified reps play at 24 fps and other clips at 12 fps. The clock
 * (`useSpriteFrame`) stops while the screen is away (`useSpriteActive`) and, under Reduce Motion, shows the
 * still frame of what it settles into. Decorative: hidden from assistive
 * technology.
 *
 * - `walk`: the span of its button it may walk, in rig units from where it
 *   stands at rest (`src/sprites/walk-plan.ts`). Waiting, it then alternates
 *   walks with the idle clips; its equipment sinks away before it leaves and
 *   a set raises it wherever it stands. Left out (cards, Geezer, the
 *   showcase) or under Reduce Motion, it stays where it is.
 * - `wrap`: what holds the frame where it stands (a button that moves with
 *   it, `walk-lane.tsx`); else a plain view.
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
  // A set keeps its renderer and timebase when Settings changes while away.
  rig?: UnifiedLook;
  // The rest stage it plays (a cue's parts: waiting).
  stage: BoGaRest;
  clip: ClipId;
  repeat: number;
  // Where the character is in its idle clips.
  rotation: IdleRotation;
  // The cue's end has been reported: hold its last frame, whatever arrives late.
  reported?: boolean;
  // Where each frame stands along the button, and which way it faces.
  path: Place[];
  // Where it is in its walks, whether a walk comes next in the rotation, and whether this is one.
  walks: WalkRotation;
  walkNext: boolean;
  walking: boolean;
};

/** The frame on screen and where it stands; null before anything is shown. */
type Here = { keyframe: Keyframe; place: Place } | null;

/**
 * What a routine plays: the part of the request, its clip, the reps of a set
 * and the frames held after them. `once` stops a looping clip after one pass;
 * `length` cuts it short.
 */
type Plan = {
  key: string; lift: BoGaAnimation | null; part: Part; clip: ClipId;
  rig?: UnifiedLook; repeat?: number; hold?: number; once?: boolean; length?: number; stage?: BoGaRest;
  // Played walking: bare beside sunk equipment when the frame on screen is, and puffing plates.
  walk?: boolean;
  // Segments before the clip's own (standing up bare, the equipment rising), and where it all plays.
  before?: Segment[]; place?: Place; walkNext?: boolean;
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

const segmentOf = ({ lift, clip, part, rig, repeat = 1, hold = 0, once, length }: Plan, bare: boolean): Segment => {
  if (part === 'reps' && rig && isUnifiedLift(lift)) {
    const rep = unifiedRep(lift);
    const keyframes = Array.from({ length: Math.max(1, repeat) }, () => rep).flat();
    return withHold({ clip, keyframes, loop: false, still: keyframes.length - 1 }, hold * 2);
  }
  const segment = clipSegment(clip, repeat, lift ?? undefined);
  // A standing clip beside sunk equipment plays bare; the lift's own clips keep it.
  const own = lift !== null && clip.startsWith(`${lift}/`);
  const played = bare && !own ? Array.from({ length: Math.max(1, repeat) }, () => bareKeyframes(clipById(clip).keyframes, lift)).flat() : segment.keyframes;
  const keyframes = length === undefined ? played : played.slice(0, length);
  return withHold({ ...segment, keyframes, loop: segment.loop && !once }, hold);
};

/** A one-shot segment of `keyframes` (the equipment rising, a walk). */
const oneShot = (clip: ClipId, keyframes: Keyframe[]): Segment => ({ clip, keyframes, loop: false, still: keyframes.length - 1 });

/** The routine as played: the last segment's start marks its bridge; walking, plates puff. */
function built(previous: Playing | null, rotation: IdleRotation, planned: Routine, walk: boolean, fields: Omit<Playing, keyof Routine | 'id' | 'rotation' | 'walks' | 'walkNext' | 'walking'> & Partial<Pick<Playing, 'walks' | 'walkNext' | 'walking'>>): Playing {
  // A one-shot under Reduce Motion shows its last frame, so it ends at once.
  const still = planned.loopFrom === null ? planned.frames.length - 1 : planned.still;
  const frames = walk ? withPoofs(planned.frames) : planned.frames;
  return {
    ...planned, frames, still, starts: planned.starts.slice(-1), id: (previous?.id ?? 0) + 1, rotation,
    walks: previous?.walks ?? walkRotation(rotation.seed), walkNext: previous?.walkNext ?? false, walking: false, ...fields,
  };
}

function play(previous: Playing | null, here: Here, rotation: IdleRotation, plan: Plan): Playing {
  const { key, part, clip, repeat = 1, stage = 'waiting', walk = false, before = [] } = plan;
  const onScreen = here?.keyframe ?? null;
  const own = plan.lift !== null && clip.startsWith(`${plan.lift}/`);
  // Partway down, the equipment finishes its move first (`finishFrames`), so it never cuts.
  const finish = walk && before.length === 0 ? finishFrames(plan.lift, onScreen, own) : [];
  const first = finish.length ? [oneShot(STANDING_CLIP_ID, finish)] : before;
  const segments = [...first, segmentOf(plan, walk && isBare(plan.lift, onScreen))];
  const planned = plan.rig && isUnifiedLift(plan.lift)
    ? unifiedRoutine(plan.lift, plan.rig, onScreen, segments, part === 'reps')
    : routine(onScreen, segments);
  const place = plan.place ?? here?.place ?? HOME;
  const path = planned.frames.map(() => place);
  const walkNext = plan.walkNext ?? previous?.walkNext ?? false;
  return built(previous, rotation, planned, walk, { key, part, stage, clip, repeat, path, walkNext, rig: plan.rig });
}

/**
 * One frame of the routine. `clip` names what it belongs to (for a bridge,
 * the clip it leads into), `bridge` marks a frame before that clip's own
 * (a bridge, an exit or an entry), `transit` an exit's or entry's frame,
 * `repeat` the reps of a set and `keyframe` the pose and effects drawn: they
 * say what is playing, for tests and the inspector.
 */
export function RoutineFrame({ character, frame, size, testID, unified }: {
  unified?: boolean; bridge: boolean; character: SpriteCharacter; clip: ClipId; frame: SpriteFrame; keyframe: Keyframe;
  paused: boolean; repeat: number; size: number; testID?: string; transit: 'exit' | 'entry' | null;
}) {
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none">
      {unified ? <UnifiedArtwork character={character} frame={frame} size={size} testID={testID} />
        : <SpriteArtwork character={character} frame={frame} size={size} testID={testID} />}
    </View>
  );
}

/** What the props ask for: a cue to perform (a lift's only), else the rest to settle into. */
type Request = {
  key: string; cue: BoGaCue | undefined; lift: BoGaAnimation | null; rest: BoGaRest; seed: string; reduced: boolean;
  rig?: UnifiedLook; reports: boolean; onEquipmentSec: number; walk: WalkRange | null;
};

/** What every plan for a request shares. */
const base = ({ key, lift, walk, rig }: Request) => ({ key, lift, rig, walk: walk !== null });
const lastOf = (playing: Playing): Here => ({ keyframe: playing.frames[playing.frames.length - 1], place: playing.path[playing.path.length - 1] });

// The stages that loop where they are, and the stages a character up and about plays between breaths.
const LOOPS: Partial<Record<BoGaRest, ClipId>> = { sitting: SITTING_CLIP_ID, asleep: 'asleep' };
type Awake = 'waiting' | 'bored';
const awake = (stage: BoGaRest): Awake => (stage === 'bored' ? 'bored' : 'waiting');

/** A standing breath before the next clip of `stage`. */
const pause = (playing: Playing | null, here: Here, rotation: IdleRotation, request: Request, stage: Awake) =>
  play(playing, here, rotation, { ...base(request), part: 'rest', stage, clip: STANDING_CLIP_ID, once: true, length: pauseFrames(rotation) });

/** The lift's waiting loop on its equipment: one pass, or `frames` frames; looping under Reduce Motion. */
function onEquipment(playing: Playing | null, here: Here, rotation: IdleRotation, request: Request, { frames, place }: { frames?: number; place?: Place } = {}): Playing {
  const { lift, reduced } = request;
  const clip = lift ? cardClipId(lift, 'waiting') : STANDING_CLIP_ID;
  const repeat = frames === undefined ? 1 : Math.ceil(frames / clipById(clip).keyframes.length);
  return play(playing, here, rotation, { ...base(request), part: 'rest', clip, once: !reduced, repeat, length: frames, place });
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
function settle(playing: Playing | null, here: Here, request: Request): Playing {
  const { lift, seed, reduced } = request;
  const stage = stageFor(playing, request.rest);
  const rotation = playing ? reseeded(playing.rotation, seed) : idleRotation(seed);
  const loop = LOOPS[stage];
  const rest = { ...base(request), part: 'rest' as const, stage };
  // Sitting and asleep face right wherever it stands, so the Zs read the right way round;
  // under Reduce Motion it is back where it rests.
  const right = reduced ? HOME : here ? { ...here.place, left: false } : undefined;
  if (loop) return play(playing, here, rotation, { ...rest, clip: loop, place: right });
  if (reduced) return onEquipment(playing, here, rotation, request, { place: HOME });
  if (stage === 'bored' && playing?.part !== 'reps') return play(playing, here, rotation, { ...rest, clip: BORED_CLIP_ID });
  if (!playing) return onEquipment(playing, here, rotation, request);
  if (stage === 'getting-up') return play(playing, here, rotation, { ...rest, clip: GETTING_UP_CLIP_ID });
  if (playing.part === 'reps' && lift && request.onEquipmentSec > 0) {
    return onEquipment(playing, here, rotation, request, { frames: Math.round(request.onEquipmentSec * SPRITE_FPS) });
  }
  return pause(playing, here, rotation, request, awake(stage));
}

/**
 * A walk along the button from where it stands, its equipment sinking away
 * first if it is still there; null when the button has no room for one.
 */
function walkOn(playing: Playing, here: NonNullable<Here>, rotation: IdleRotation, request: Request, range: WalkRange): Playing | null {
  const drawn = nextWalk(playing.walks, here.place.along, range);
  if (!drawn) return null;
  const { lift } = request;
  const walk = walkFrames(drawn.walk, here.place, lift);
  const sink = isBare(lift, here.keyframe) ? [] : sinkFrames(lift);
  const planned = routine(here.keyframe, [...(sink.length ? [oneShot(STANDING_CLIP_ID, sink)] : []), oneShot(STANDING_CLIP_ID, walk.map((frame) => frame.keyframe))]);
  const start = planned.starts[planned.starts.length - 1];
  const path = planned.frames.map((_, index) => (index < start ? here.place : { along: walk[index - start].along, left: walk[index - start].left }));
  return built(playing, rotation, planned, true, {
    key: playing.key, part: 'rest', stage: 'waiting', clip: STANDING_CLIP_ID, repeat: 1, path,
    walks: drawn.rotation, walkNext: false, walking: true,
  });
}

/**
 * After waiting on the equipment, a clip, a walk or getting up, a pause; after
 * a pause, the stage's next clip, or a walk when it is the walk's turn.
 */
function nextRest(playing: Playing, request: Request): Playing {
  const here = lastOf(playing);
  if (request.reduced) return settle(playing, here, request);
  const rotation = reseeded(playing.rotation, request.seed);
  const stage = awake(request.rest);
  if (playing.clip !== STANDING_CLIP_ID || playing.walking) return pause(playing, here, rotation, request, stage);
  const rest = { ...base(request), key: playing.key, part: 'rest' as const, stage };
  if (stage === 'bored') return play(playing, here, rotation, { ...rest, clip: BORED_CLIP_ID });
  const walked = request.walk && playing.walkNext && here ? walkOn(playing, here, rotation, request, request.walk) : null;
  if (walked) return walked;
  const drawn = nextIdleClip(rotation);
  return play(playing, here, drawn.rotation, { ...rest, clip: drawn.clip, walkNext: request.walk !== null });
}

/**
 * A cue's first part: its reps, or its reaction when it has no reps. The reps
 * face right wherever it stands; beside sunk equipment it stands up, the
 * equipment rises there, then the entry and the reps.
 */
function startCue(playing: Playing | null, here: Here, lift: BoGaAnimation, cue: BoGaCue, request: Request): Playing {
  const rotation = playing?.rotation ?? idleRotation(request.seed);
  const plan = base(request);
  if (cue.reps === 0 && cue.reaction) return play(playing, here, rotation, { ...plan, part: 'reaction', clip: cue.reaction });
  // Under Reduce Motion it never walks, so a set plays where it rests.
  const place = request.reduced ? HOME : here ? { ...here.place, left: false } : undefined;
  const onScreen = here?.keyframe ?? null;
  const bare = plan.walk && isBare(lift, onScreen);
  // Up off the floor beside where it stood first, unless the equipment is still going down or coming up.
  const stand = onScreen?.fx.scene ? [] : [oneShot(STANDING_CLIP_ID, [standingBare(lift)])];
  const before = bare ? [...stand, oneShot(STANDING_CLIP_ID, riseFrames(lift, onScreen))] : [];
  return play(playing, here, rotation, { ...plan, part: 'reps', clip: cardClipId(lift, 'rep'), repeat: cue.reps, hold: cue.hold, place, before });
}

/**
 * The routine for a changed request, from the frame on screen. A rest already
 * playing that stage just takes the new key; so does getting up when the
 * stage turns to waiting, so it finishes standing.
 */
function follow(playing: Playing, here: NonNullable<Here>, request: Request): Playing {
  const { cue, key, lift } = request;
  if (cue && lift) return startCue(playing, here, lift, cue, request);
  const stage = stageFor(playing, request.rest);
  const same = playing.stage === stage || (playing.stage === 'getting-up' && stage === 'waiting');
  if (playing.part === 'rest' && same) return { ...playing, key };
  return settle(playing, here, request);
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
  const here = lastOf(playing);
  const reaction = request.cue?.reaction;
  if (playing.part === 'reps' && reaction) {
    return play(playing, here, playing.rotation, { ...base(request), key: playing.key, part: 'reaction', clip: reaction });
  }
  if (request.reports) return { ...playing, reported: true };
  return settle(playing, here, request);
}

/** Holds a walking character's frame at its place (`style`): a button that moves with it. */
export type SpriteWrap = (frame: ReactNode, style: ViewStyle) => ReactNode;

export function BoGaRoutinePlayer({
  character, clock, cue: given, lift, onCueEnd, onEquipmentSec = DEFAULT_ON_EQUIPMENT_SEC, onShown, rest, seed, size, testID, walk, wrap,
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
  walk?: WalkRange | null;
  wrap?: SpriteWrap;
}) {
  const reduced = useReducedMotion();
  const cue = lift ? given : undefined;
  const key = cue ? `cue:${cue.id}` : `rest:${rest}`;
  const request: Request = {
    key, cue, lift, rest, seed, reduced, rig: activeRig(character), reports: onCueEnd !== undefined, onEquipmentSec, walk: reduced ? null : walk ?? null,
  };
  const [playing, setPlaying] = useState<Playing>(() => (cue && lift ? startCue(null, null, lift, cue, request) : settle(null, null, request)));
  const active = useSpriteActive();
  const rig = playing.part === 'reps' ? playing.rig : request.rig;
  const unified = !!rig && isUnifiedLift(lift);
  const rate = unified && playing.part === 'reps' ? UNIFIED_FPS / SPRITE_FPS : 1;
  const index = useSpriteFrame(
    playing.frames.length, playing.loopFrom, playing.still, String(playing.id),
    { step: clock?.step ?? 0, speed: (clock?.speed ?? 1) * rate, paused: !!clock?.paused || !active },
  );
  const last = playing.frames.length - 1;
  const atEnd = active && playing.loopFrom === null && index >= last;
  // Derived from the props and the clock: a new request, or the next part once a one-shot ends.
  const here = { keyframe: playing.frames[Math.min(index, last)], place: playing.path[Math.min(index, last)] };
  const next = playing.key !== key ? follow(playing, here, request) : atEnd ? afterPart(playing, request) : playing;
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
  const frame = (
    <RoutineFrame
      bridge={bridge} character={character} clip={playing.clip}
      unified={unified}
      frame={unified && rig ? unifiedFrame(lift, here.keyframe, character, rig) : rasterise(here.keyframe, look)}
      keyframe={playing.frames[shown]} paused={!active} repeat={playing.repeat}
      size={size} testID={testID}
      transit={transit}
    />
  );
  const style = { transform: placeTransform(playing.path[shown], anchorOf(lift), size) };
  if (wrap) return wrap(frame, style);
  return walk ? <View style={style}>{frame}</View> : frame;
}

/**
 * Where a frame stands: `along` its button, mirrored about the hip
 * (`anchor` units across) to face left.
 */
export const placeTransform = ({ along, left }: Place, anchor: number, size: number) => {
  const unit = size / 32;
  return [{ translateX: (along + (left ? 2 * anchor - 32 : 0)) * unit }, { scaleX: left ? -1 : 1 }];
};
