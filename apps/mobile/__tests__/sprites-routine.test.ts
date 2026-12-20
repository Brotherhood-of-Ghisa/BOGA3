import { SPRITE_ANIMATIONS, type SpriteAnimation } from '@/src/sprites/animations';
import { cardClipId, clipById, type ClipId } from '@/src/sprites/clips';
import { COMPLETION_CLIPS } from '@/src/sprites/completion-clips';
import { CROUCH, FLOOR_SIT, poseStep, REST_ASLEEP, REST_STAND, STAND, type Keyframe, type Pose } from '@/src/sprites/rig';
import { entryFrames, exitFrames, LIFT_EXITS } from '@/src/sprites/exits';
import { bridge, clipSegment, MAX_STEP_PX, MIN_BRIDGE_FRAMES, routine, tweenFrames, withHold, type Segment } from '@/src/sprites/routine';

// The BoGa routine: bridges between segments keep every joint, plate and
// cable handle within MAX_STEP_PX a frame, from whatever frame is on screen.

const keyframe = (pose: Pose, fx: Keyframe['fx'] = { tick: 0 }): Keyframe => ({ pose, fx });
const first = (id: ClipId) => clipById(id).keyframes[0];
const last = (id: ClipId) => clipById(id).keyframes.at(-1)!;

/** The largest step from the frame on screen, through the bridge, onto the next segment's first frame. */
const largestStep = (onScreen: Keyframe, next: Keyframe) => {
  const frames = [onScreen, ...bridge(onScreen, next), next];
  return Math.max(...frames.slice(1).map((frame, index) => poseStep(frames[index].pose, frame.pose)));
};

const REACTIONS = Object.keys(COMPLETION_CLIPS) as ClipId[];
const STANDING_LIFTS: readonly SpriteAnimation[] = ['squat', 'deadlift', 'curl', 'kettlebell-swing', 'lying-face-pull', 'plank', 'side-plank', 'lu-raise', 'landmine-press', 'dumbbell-biceps-curl'];
const OTHER_LIFTS = SPRITE_ANIMATIONS.filter(lift => !STANDING_LIFTS.includes(lift));
// Every state the logger's routine plays for a lift: waiting (its own loop or
// the Phone scroll idle), rep, each BoGa reaction and asleep.
const states = (lift: SpriteAnimation): ClipId[] => [cardClipId(lift, 'waiting'), cardClipId(lift, 'rep'), ...REACTIONS, 'resting', 'asleep'];

describe('the step check', () => {
  it('measures the farthest joint, plate or cable handle move', () => {
    expect(poseStep(STAND, STAND)).toBe(0);
    expect(poseStep(STAND, { ...STAND, knee: [18, 27] })).toBe(5);
    expect(poseStep(STAND, { ...STAND, plate: [11, 6, 3.5] })).toBe(4);
    expect(poseStep({ ...REST_STAND, handle: [20, 10] }, { ...REST_STAND, handle: [20, 16] })).toBe(6);
  });

  it('does not measure a plate or handle only one pose has: it is set down or picked up', () => {
    expect(poseStep(STAND, REST_STAND)).toBe(0);
    expect(poseStep({ ...REST_STAND, handle: [20, 10] }, REST_STAND)).toBe(0);
  });
});

describe('a bridge', () => {
  it('starts at the frame on screen and ends on the next segment\'s first pose', () => {
    const from = first('squat/waiting');
    const to = first('asleep');
    const frames = bridge(from, to);
    expect(frames.length).toBeGreaterThan(0);
    expect(poseStep(from.pose, frames[0].pose)).toBeLessThanOrEqual(MAX_STEP_PX);
    expect(poseStep(frames.at(-1)!.pose, to.pose)).toBe(0);
  });

  it('is none when the poses already match, else at least two frames, longer the farther it goes', () => {
    const reach = (dx: number) => bridge(keyframe(REST_STAND), keyframe({ ...REST_STAND, hand: [REST_STAND.hand[0] + dx, REST_STAND.hand[1]] })).length;
    const lengths = [0, 1, 4, 8, 12, 18, 26].map(reach);
    expect(lengths[0]).toBe(0);
    expect(lengths[1]).toBe(MIN_BRIDGE_FRAMES);
    lengths.slice(1).forEach((length, index) => expect(length).toBeGreaterThanOrEqual(lengths[index]));
    expect(lengths.at(-1)!).toBeGreaterThan(lengths[1]);
    expect(tweenFrames(REST_STAND, REST_STAND)).toBe(0);
  });

  it('keeps every joint within 3 px a frame, however far apart the poses', () => {
    expect(poseStep(REST_STAND, REST_ASLEEP)).toBeGreaterThan(6 * MAX_STEP_PX);
    expect(largestStep(keyframe(REST_STAND), keyframe(REST_ASLEEP))).toBeLessThanOrEqual(MAX_STEP_PX);
  });

  it('sits down then lies back to sleep, and gets up the same way', () => {
    // Where the bridge passes through each waypoint pose.
    const stops = (from: ClipId, to: ClipId) => {
      const poses = bridge(last(from), first(to)).map(frame => frame.pose);
      return [CROUCH, FLOOR_SIT].map(waypoint => poses.findIndex(pose => poseStep(pose, waypoint) === 0));
    };
    const [crouchDown, sitDown] = stops('squat/waiting', 'asleep');
    expect(crouchDown).toBeGreaterThanOrEqual(0);
    expect(sitDown).toBeGreaterThan(crouchDown);
    const [crouchUp, sitUp] = stops('asleep', 'squat/rep');
    expect(sitUp).toBeGreaterThanOrEqual(0);
    expect(crouchUp).toBeGreaterThan(sitUp);
  });

  it('sets a plate down at once rather than floating it to a pose without one, and tweens one both poses hold', () => {
    const putDown = bridge(last('curl/rep'), first('fist-pump'));
    expect(putDown.length).toBeGreaterThan(0);
    expect(putDown.every(frame => frame.pose.plate === undefined)).toBe(true);
    const unrack = bridge(first('bench/waiting'), first('bench/rep'));
    expect(unrack.every(frame => frame.pose.plate !== undefined)).toBe(true);
    expect(largestStep(first('bench/waiting'), first('bench/rep'))).toBeLessThanOrEqual(MAX_STEP_PX);
  });

  it('never tweens across a change of scene: a lift on equipment plays standing clips in its own scene', () => {
    expect(bridge(last('bench/rep'), first('sunglasses'))).toEqual([]);
    expect(bridge(last('pushdown/waiting'), first('asleep'))).toEqual([]);
    expect(clipSegment('sunglasses', 1, 'bench').keyframes.every(frame => frame.fx.scene === 'bench')).toBe(true);
    expect(clipSegment('sunglasses', 1, 'squat').keyframes).toEqual(clipById('sunglasses').keyframes);
  });

  it('keeps the scenery, switches the face halfway and leaves the Zzz to sleep', () => {
    const frames = bridge(first('asleep'), first('squat/waiting'));
    expect(frames.some(frame => frame.fx.zzz)).toBe(false);
    expect(frames[0].fx.eyes).toBe('closed');
    expect(frames.at(-1)!.fx.eyes).toBe('flat');
    expect(bridge(first('bench/waiting'), first('bench/rep')).every(frame => frame.fx.scene === 'bench')).toBe(true);
  });
});

describe('a routine', () => {
  it('plays each segment after its bridge, loops the last and stills on its still frame', () => {
    const segments = [clipSegment('curl/rep', 2), clipSegment('fist-pump'), clipSegment('resting')];
    const played = routine(first('asleep'), segments);
    const rep = clipById('curl/rep').keyframes;
    expect(played.frames[played.starts[0]]).toBe(rep[0]);
    expect(played.starts[0]).toBe(bridge(first('asleep'), rep[0]).length);
    expect(played.frames.slice(played.starts[0], played.starts[0] + rep.length * 2)).toEqual([...rep, ...rep]);
    expect(played.starts[1]).toBe(played.starts[0] + rep.length * 2 + bridge(rep.at(-1)!, first('fist-pump')).length);
    expect(played.loopFrom).toBe(played.starts[2]);
    expect(played.still).toBe(played.starts[2] + clipById('resting').still);
    expect(played.frames).toHaveLength(played.starts[2] + clipById('resting').keyframes.length);
  });

  it('holds a one-shot\'s last frame for the frames asked, and adds nothing for none', () => {
    const rep = clipSegment('bench/rep', 2);
    const held = withHold(rep, 12);
    expect(held.keyframes).toHaveLength(rep.keyframes.length + 12);
    expect(held.keyframes.slice(-13).every(frame => frame === rep.keyframes.at(-1))).toBe(true);
    expect(withHold(rep, 0)).toBe(rep);
  });

  it('plays a segment\'s clip at least once', () => {
    expect(clipSegment('squat/rep', 0).keyframes).toEqual(clipById('squat/rep').keyframes);
  });

  it('starts without a bridge when nothing is on screen yet, and stops on a one-shot', () => {
    const played = routine(null, [clipSegment('squat/rep')]);
    expect(played.starts).toEqual([0]);
    expect(played.loopFrom).toBeNull();
  });

  it.each([['squat/rep'], ['wipeout'], ['squat/waiting'], ['resting'], ['asleep']] as const)(
    'bridges from every frame of %s when the queue is interrupted there', (from) => {
      for (const onScreen of clipById(from).keyframes) {
        for (const next of ['squat/rep', 'fist-pump', 'squat/waiting', 'asleep'] as const) {
          const played = routine(onScreen, [clipSegment(next)]);
          const frames = [onScreen, ...played.frames.slice(0, played.starts[0] + 1)];
          frames.slice(1).forEach((frame, index) => expect(poseStep(frames[index].pose, frame.pose)).toBeLessThanOrEqual(MAX_STEP_PX));
        }
      }
    },
  );
});

// For every state the logger plays: from any frame of one state into another,
// consecutive frames pass the step check. Authored clips move faster
// inside themselves (a rep, a fall); the pinned rep keyframes stay as they are.
describe('every state change the logger plays', () => {
  it.each(STANDING_LIFTS)('passes the step check for every %s state pair, from every frame', (lift) => {
    for (const from of states(lift)) {
      for (const onScreen of clipById(from).keyframes) {
        for (const to of states(lift)) {
          const step = largestStep(onScreen, first(to));
          if (step > MAX_STEP_PX) throw new Error(`${from} → ${to}: ${step.toFixed(2)} px`);
        }
      }
    }
  });

  // A lift on equipment: standing states play beside it, reached by its exit
  // and left by its entry, so no pair cuts; exit and entry frames are states too.
  it.each(OTHER_LIFTS)('passes for every %s state pair, through its exit and entry, from every frame', (lift) => {
    const exit = LIFT_EXITS[lift]!;
    const onScreen = [
      ...states(lift).flatMap(from => clipSegment(from, 1, lift).keyframes.map(frame => [from, frame] as const)),
      ...exitFrames(exit).map(frame => ['exit', frame] as const), ...entryFrames(exit).map(frame => ['entry', frame] as const),
    ];
    for (const [from, frame] of onScreen) {
      for (const to of states(lift)) {
        const played = routine(frame, [clipSegment(to, 1, lift)]);
        const frames = [frame, ...played.frames.slice(0, played.starts[0] + 1)];
        const step = Math.max(...frames.slice(1).map((next, index) => poseStep(frames[index].pose, next.pose)));
        if (step > MAX_STEP_PX) throw new Error(`${from} → ${to}: ${step.toFixed(2)} px`);
        expect(frames.every(next => next.fx.scene === frame.fx.scene)).toBe(true);
      }
    }
  });
});

// Each surface's cue sequences as its routine player chains them: every part
// starts from the frame on screen, wherever a set, a tap, a completion or a
// new rest arrives, and a part that ends hands its last frame to the next.
// From every frame a surface can show, into every part it can play next,
// consecutive frames pass the step check and the scene never changes.
describe('every cue sequence the session cards, Floating and the Bottom sprite play', () => {
  const HOLD = 12;
  type Parts = { rests: Segment[]; reactions: Segment[]; asleep: Segment; reps: (count: number, hold?: number) => Segment };
  const built = new Map<SpriteAnimation, Parts>();
  // Built once per lift, so the surfaces share keyframe objects and each pair is walked once.
  const parts = (lift: SpriteAnimation): Parts => {
    const cached = built.get(lift);
    if (cached) return cached;
    const rep = clipSegment(cardClipId(lift, 'rep'), 1, lift);
    const made: Parts = {
      rests: [clipSegment(cardClipId(lift, 'waiting'), 1, lift), clipSegment('resting', 1, lift)],
      reactions: REACTIONS.map(id => clipSegment(id, 1, lift)),
      asleep: clipSegment('asleep', 1, lift),
      reps: (count, hold = 0) => withHold({ ...rep, keyframes: Array.from({ length: count }, () => rep.keyframes).flat() }, hold),
    };
    built.set(lift, made);
    return made;
  };
  type Surface = { shows: (lift: Parts) => Segment[]; next: (lift: Parts) => Segment[] };
  const SURFACES: Record<string, Surface> = {
    // One rep per set or tap, three and a reaction on completion; idles between.
    cards: {
      shows: ({ rests, reactions, reps }) => [...rests, reps(3), ...reactions],
      next: ({ rests, reactions, reps }) => [reps(1), reps(3), ...reactions, ...rests],
    },
    // A set's reps held a second before its reaction, or a completion's reaction alone.
    floating: {
      shows: ({ rests, reactions, reps }) => [...rests, reps(2, HOLD), ...reactions],
      next: ({ rests, reactions, reps }) => [reps(2, HOLD), ...reactions, ...rests],
    },
    // Three reps and a reaction for a log or a tap; asleep and awake.
    bottom: {
      shows: ({ rests, reactions, reps, asleep }) => [...rests, reps(3), ...reactions, asleep],
      next: ({ rests, reactions, reps, asleep }) => [reps(3), ...reactions, ...rests, asleep],
    },
  };
  const LIFTS = SPRITE_ANIMATIONS;

  // Pairs already walked: from a frame into a part's first frame (all a check reads of the part).
  const walked = new WeakMap<Keyframe, WeakSet<Keyframe>>();
  const check = (onScreen: Keyframe, next: Segment, label: string) => {
    const into = walked.get(onScreen) ?? new WeakSet<Keyframe>();
    walked.set(onScreen, into);
    if (into.has(next.keyframes[0])) return;
    into.add(next.keyframes[0]);
    const played = routine(onScreen, [next]);
    const frames = [onScreen, ...played.frames.slice(0, played.starts[0] + 1)];
    const step = Math.max(...frames.slice(1).map((frame, index) => poseStep(frames[index].pose, frame.pose)));
    if (step > MAX_STEP_PX) throw new Error(`${label} → ${next.clip}: ${step.toFixed(2)} px`);
    if (frames.some(frame => frame.fx.scene !== onScreen.fx.scene)) throw new Error(`${label} → ${next.clip}: scene cut`);
  };

  it.each(Object.keys(SURFACES))('%s: from every frame of every part, into every part it plays next', (name) => {
    const surface = SURFACES[name];
    for (const lift of LIFTS) {
      const exit = LIFT_EXITS[lift];
      const transits = exit ? [...exitFrames(exit), ...entryFrames(exit)] : [];
      const onScreen = new Set([...surface.shows(parts(lift)).flatMap(part => part.keyframes), ...transits]);
      for (const frame of onScreen) for (const next of surface.next(parts(lift))) check(frame, next, `${name} ${lift}`);
    }
  });

  it('bottom with no lift: standing and asleep bridge both ways from every frame', () => {
    const both = [clipSegment('standing'), clipSegment('asleep')];
    for (const part of both) for (const frame of part.keyframes) for (const next of both) check(frame, next, `bottom ${part.clip}`);
    expect(bridge(first('standing'), first('asleep')).length).toBeGreaterThan(0);
  });
});
