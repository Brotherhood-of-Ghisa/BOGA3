import { SPRITE_LIBRARIES, type BoGaAnimation } from '@/src/sprites/animations';
import { cardClipId, type ClipId } from '@/src/sprites/clips';
import { COMPLETION_CLIPS } from '@/src/sprites/completion-clips';
import { entryFrames, exitFrames, LIFT_EXITS } from '@/src/sprites/exits';
import { IDLE_CLIP_IDS, STANDING_CLIP_ID } from '@/src/sprites/idle-clips';
import { LONG_IDLE_CLIPS } from '@/src/sprites/long-idle';
import { MAX_STEP_PX, poseStep, type Keyframe } from '@/src/sprites/rig';
import { clipSegment, routine, type Segment } from '@/src/sprites/routine';

// The property the BoGa routine promises every surface that plays it
// ([[sprites.workout-reactions]], [[sprites.sleep]]). Session cards, the
// Default logger, Geezer and the Bottom sprite all play BoGa through one
// routine player, which starts every part, whenever a set, tap, cue or stage
// arrives, with `routine(frame on screen, [the part's segment])`. So for each
// BoGa lift, every state it can play (waiting, rep, each reaction, each idle
// clip, the breath between them, bored, sitting, asleep and getting up):
//
// - from every frame of every state, of its exit and entry, and of every
//   bridge between two states (a cue cutting a bridge short), into the first
//   frame of every state, no joint, plate or cable handle moves more than
//   MAX_STEP_PX between consecutive frames, and the scene never changes;
// - a lift on equipment reaches its standing spot only through its exit and
//   leaves it only through its entry, never a cut or a plain tween.
//
// A surface's own segments (three reps, a held last rep, a cut-short breath)
// start on the same first frame as these, so the check covers them too.

const REACTIONS = Object.keys(COMPLETION_CLIPS) as ClipId[];
// The long-idle stages: bored, sitting and getting up, and asleep (the timer's clip).
const LONG_IDLE: ClipId[] = [...(Object.keys(LONG_IDLE_CLIPS) as ClipId[]), 'asleep'];
const STANDING_STATES: ClipId[] = [...IDLE_CLIP_IDS, STANDING_CLIP_ID, ...LONG_IDLE];
const LIFTS = SPRITE_LIBRARIES[0].animations as readonly BoGaAnimation[];

const statesOf = (lift: BoGaAnimation | null): ClipId[] => (lift
  ? [cardClipId(lift, 'waiting'), cardClipId(lift, 'rep'), ...REACTIONS, ...STANDING_STATES]
  // The Bottom sprite with no lift: standing and sleeping only.
  : STANDING_STATES);

/** What the routine reads of a frame: two frames alike in this start every routine alike. */
const keyOf = ({ pose, fx, off, transit }: Keyframe) => JSON.stringify([pose, fx.scene, off, transit]);
const offOf = (frame: Keyframe) => frame.off ?? 0;

/** Why the path from the frame on screen into the next state's first frame breaks the routine's rules, or null. */
const violation = (path: readonly Keyframe[]): string | null => {
  for (let index = 1; index < path.length; index += 1) {
    const [before, after] = [path[index - 1], path[index]];
    const step = poseStep(before.pose, after.pose);
    if (step > MAX_STEP_PX) return `frame ${index}: ${step.toFixed(2)} px`;
    if (after.fx.scene !== before.fx.scene) return `frame ${index}: scene ${before.fx.scene} → ${after.fx.scene}`;
    // On the equipment, it gets to its spot only by its exit; one already on its way (an entry cut short) may step back.
    const onEquipment = offOf(before) < 1 && before.transit === undefined;
    if (onEquipment && offOf(after) === 1 && after.transit !== 'exit') return `frame ${index}: at the spot without the exit`;
    if (offOf(before) === 1 && offOf(after) < 1 && after.transit !== 'entry') return `frame ${index}: off the spot without the entry`;
  }
  return null;
};

/** Plays every state from `frame`; returns the bridge frames it played and the first break found. */
const playAll = (frame: Keyframe, segments: readonly Segment[]): { bridges: Keyframe[]; broken: string | null } => {
  const bridges: Keyframe[] = [];
  for (const segment of segments) {
    const played = routine(frame, [segment]);
    const lead = played.frames.slice(0, played.starts[0]);
    const broken = violation([frame, ...lead, segment.keyframes[0]]);
    if (broken) return { bridges, broken: `→ ${segment.clip}, ${broken}` };
    bridges.push(...lead);
  }
  return { bridges, broken: null };
};

const distinct = (frames: Iterable<readonly [string, Keyframe]>) => {
  const seen = new Map<string, readonly [string, Keyframe]>();
  for (const entry of frames) if (!seen.has(keyOf(entry[1]))) seen.set(keyOf(entry[1]), entry);
  return [...seen.values()];
};

describe.each([...LIFTS, null])('the BoGa routine for %s', (lift) => {
  const states = statesOf(lift);
  const segments = states.map(id => clipSegment(id, 1, lift ?? undefined));
  const exit = lift ? LIFT_EXITS[lift] : undefined;

  it('plays every state into every other within 3 px a frame, from any frame, mid-bridge included', () => {
    const onScreen = distinct([
      ...segments.flatMap(segment => segment.keyframes.map(frame => [segment.clip, frame] as const)),
      ...(exit ? [...exitFrames(exit).map(frame => ['exit', frame] as const), ...entryFrames(exit).map(frame => ['entry', frame] as const)] : []),
    ]);
    for (const [from, frame] of onScreen) {
      const { broken } = playAll(frame, segments);
      if (broken) throw new Error(`${lift} ${from} ${broken}`);
    }
    // A cue cutting short the bridge one state's end plays into another.
    const bridges = distinct(segments.flatMap(segment => playAll(segment.keyframes.at(-1)!, segments).bridges
      .map(frame => [`bridge from ${segment.clip}`, frame] as const)));
    expect(bridges.length).toBeGreaterThan(0);
    for (const [from, frame] of bridges) {
      const { broken } = playAll(frame, segments);
      if (broken) throw new Error(`${lift} ${from} ${broken}`);
    }
  });

  if (exit) {
    it('reaches every standing state through its exit, and every rep through its entry', () => {
      const rep = segments[states.indexOf(cardClipId(lift!, 'rep'))];
      const repStart = rep.keyframes[0];
      for (const segment of segments) {
        if (offOf(segment.keyframes[0]) !== 1) continue;
        const out = routine(repStart, [segment]);
        expect([segment.clip, out.frames.slice(0, out.starts[0]).some(frame => frame.transit === 'exit')]).toEqual([segment.clip, true]);
        const back = routine(segment.keyframes.at(-1)!, [rep]);
        expect([segment.clip, back.frames.slice(0, back.starts[0]).some(frame => frame.transit === 'entry')]).toEqual([segment.clip, true]);
      }
    });
  }
});

it('walks the ten original BoGa lifts and the newer ones, six reactions, seven idle clips and four long-idle stages', () => {
  expect(LIFTS).toEqual(expect.arrayContaining([
    'squat', 'deadlift', 'bench', 'pullup', 'curl', 'pushdown', 'preacher-curl',
    'seated-leg-curl-machine', 'seated-leg-extension-machine', 'dumbbell-arnold-press',
  ]));
  expect(REACTIONS).toHaveLength(6);
  expect(IDLE_CLIP_IDS).toHaveLength(7);
  expect(LONG_IDLE).toHaveLength(4);
});
