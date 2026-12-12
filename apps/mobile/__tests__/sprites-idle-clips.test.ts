import { SPRITE_LIBRARIES, type BoGaAnimation } from '@/src/sprites/animations';
import { cardClipId, clipById, isClipId, SPRITE_FPS, type ClipId } from '@/src/sprites/clips';
import { ACCESSORIES, HAIR_STYLES } from '@/src/sprites/character';
import { LIFT_EXITS, shiftPose } from '@/src/sprites/exits';
import {
  IDLE_CLIP_IDS, idleRotation, MAX_PAUSE_FRAMES, MIN_PAUSE_FRAMES, nextIdleClip, PAUSE_FRAMES, pauseFrames, reseeded, type IdleRotation,
} from '@/src/sprites/idle-clips';
import { BORED_CLIP_ID, GETTING_UP_CLIP_ID, SITTING_CLIP_ID } from '@/src/sprites/long-idle';
import { drawPose } from '@/src/sprites/raster';
import { MAX_STEP_PX, poseStep, REST_STAND, type Keyframe, type Thought } from '@/src/sprites/rig';
import { clipSegment, routine } from '@/src/sprites/routine';

// BoGa's idle clips and the seeded order it plays them in.

const LIFTS = SPRITE_LIBRARIES[0].animations as readonly BoGaAnimation[];
const keyframes = (id: ClipId) => clipById(id).keyframes;

const order = (seed: string, count: number) => {
  let rotation = idleRotation(seed);
  return Array.from({ length: count }, () => {
    const next = nextIdleClip(rotation);
    rotation = next.rotation;
    return next.clip;
  });
};

describe('the seeded rotation', () => {
  it('gives the same order for the same seed, and another for another exercise', () => {
    expect(order('bench-id', 50)).toEqual(order('bench-id', 50));
    expect(order('bench-id', 50)).not.toEqual(order('squat-id', 50));
  });

  it('never plays a clip twice in a row, and plays every clip', () => {
    for (const seed of ['bench-id', 'squat-id', '']) {
      const clips = order(seed, 1000);
      expect(clips.slice(1).filter((clip, index) => clip === clips[index])).toEqual([]);
      expect([...new Set(clips)].sort()).toEqual([...IDLE_CLIP_IDS].sort());
    }
  });

  it('pauses 3 to 8 s before the first clip, by the seed, then 4 s', () => {
    const firsts = Array.from({ length: 200 }, (_, index) => pauseFrames(idleRotation(`exercise-${index}`)));
    expect(Math.min(...firsts)).toBeGreaterThanOrEqual(MIN_PAUSE_FRAMES);
    expect(Math.max(...firsts)).toBeLessThanOrEqual(MAX_PAUSE_FRAMES);
    expect(new Set(firsts).size).toBeGreaterThan(30);
    expect([MIN_PAUSE_FRAMES, PAUSE_FRAMES, MAX_PAUSE_FRAMES].map(frames => frames / SPRITE_FPS)).toEqual([3, 4, 8]);
    expect(pauseFrames(nextIdleClip(idleRotation('bench-id')).rotation)).toBe(PAUSE_FRAMES);
    expect(keyframes('standing')).toHaveLength(MAX_PAUSE_FRAMES);
  });

  it('takes a new seed\'s order, keeping the clip just played out of the next draw', () => {
    const played: IdleRotation = nextIdleClip(idleRotation('bench-id')).rotation;
    expect(reseeded(played, 'bench-id')).toBe(played);
    expect(reseeded(played, 'squat-id')).toEqual({ ...idleRotation('squat-id'), last: played.last });
  });
});

describe.each(IDLE_CLIP_IDS)('%s', (id) => {
  const clip = keyframes(id);

  it('starts and ends on the standing base pose', () => {
    expect(clip[0].pose).toEqual(REST_STAND);
    expect(clip.at(-1)!.pose).toEqual(REST_STAND);
    expect(isClipId(id)).toBe(true);
  });

  it('lasts 3 to 8 s and moves no joint more than 3 px a frame', () => {
    expect(clip.length / SPRITE_FPS).toBeGreaterThanOrEqual(3);
    expect(clip.length / SPRITE_FPS).toBeLessThanOrEqual(8);
    clip.slice(1).forEach((frame, index) => expect(poseStep(clip[index].pose, frame.pose)).toBeLessThanOrEqual(MAX_STEP_PX));
  });
});

// The long-idle stages: bored and getting up end standing, so the breath and
// the idle clips follow; sitting loops on the floor.
describe('the long-idle clips', () => {
  it('starts bored standing and ends it standing, with a sigh, a watch check and foot taps', () => {
    const clip = keyframes(BORED_CLIP_ID);
    expect([clip[0].pose, clip.at(-1)!.pose]).toEqual([REST_STAND, REST_STAND]);
    expect(clip.some(frame => frame.fx.eyes === 'closed')).toBe(true);
    expect(clipById(BORED_CLIP_ID).loop).toBe(false);
  });

  it('loops sitting from and back to the same floor pose, nodding off with eyes closed', () => {
    const clip = keyframes(SITTING_CLIP_ID);
    expect(clip.at(-1)!.pose).toEqual(clip[0].pose);
    expect(clip[0].pose.hip[1]).toBeGreaterThanOrEqual(27);
    expect(clip.some(frame => frame.fx.eyes === 'closed')).toBe(true);
    expect(clipById(SITTING_CLIP_ID).loop).toBe(true);
  });

  it('gets up from where asleep lies, ending standing', () => {
    const clip = keyframes(GETTING_UP_CLIP_ID);
    expect(clip[0].pose).toEqual(keyframes('asleep')[0].pose);
    expect(clip.at(-1)!.pose).toEqual(REST_STAND);
    expect(clipById(GETTING_UP_CLIP_ID).loop).toBe(false);
  });

  it.each<ClipId>([BORED_CLIP_ID, SITTING_CLIP_ID, GETTING_UP_CLIP_ID])('%s moves no joint more than 3 px a frame', (id) => {
    const clip = keyframes(id);
    clip.slice(1).forEach((frame, index) => expect(poseStep(clip[index].pose, frame.pose)).toBeLessThanOrEqual(MAX_STEP_PX));
  });
});

describe('the thought bubble', () => {
  const look = { hairStyle: 'short', accessory: 'none', floor: false } as const;
  const cells = (pose: Keyframe['pose'], thought?: Thought, scene?: 'cable') =>
    drawPose(pose, { tick: 0, thought, scene }, look);
  const paper = (frame: ReturnType<typeof drawPose>) =>
    frame.pixels.filter(run => run.m === 'paper').flatMap(run => Array.from({ length: run.w }, (_, dx) => `${run.x + dx},${run.y}`));

  it('grows from a puff to a cloud, then fills with dots and a barbell', () => {
    const sizes = ([1, 2, 3] as const).map(size => paper(cells(REST_STAND, { size })).length);
    expect(paper(cells(REST_STAND))).toHaveLength(0);
    expect(sizes[0]).toBeGreaterThan(0);
    expect(sizes[1]).toBeGreaterThan(sizes[0]);
    expect(sizes[2]).toBeGreaterThan(sizes[1]);
    const ink = ([undefined, 1, 2, 3, 'barbell'] as const).map(mark => paper(cells(REST_STAND, { size: 3, mark })).length);
    expect(ink).toEqual([...ink].sort((a, b) => b - a));
    expect(new Set(ink).size).toBe(ink.length);
  });

  it('stays whole when the character stands far forward', () => {
    const forward = { ...REST_STAND, head: [24, 5] as const };
    const columns = paper(cells(forward, { size: 3 })).map(cell => Number(cell.split(',')[0]));
    // The smaller cloud and its outline, held against the sprite's right edge.
    expect([Math.min(...columns), Math.max(...columns)]).toEqual([23, 31]);
  });

  const SPOTS = [...new Set([0, ...Object.values(LIFT_EXITS).map(exit => exit!.spot.dx)])];

  it.each(SPOTS)('never covers the face of BoGa standing %i px from the middle', dx => {
    for (const hairStyle of HAIR_STYLES) {
      for (const accessory of ACCESSORIES) {
        for (const frame of keyframes('idle/thinking').filter(({ fx }) => fx.thought)) {
          const pose = shiftPose(frame.pose, dx);
          const look = { hairStyle, accessory, floor: false };
          const bare = drawPose(pose, { ...frame.fx, thought: undefined, tick: 0 }, look);
          const thinking = new Set(paper(drawPose(pose, { ...frame.fx, tick: 0 }, look)));
          const face = bare.pixels.filter(run => run.m === 'skin' && run.l < 3)
            .flatMap(run => Array.from({ length: run.w }, (_, x) => `${run.x + x},${run.y}`));
          expect(face.filter(cell => thinking.has(cell))).toEqual([]);
        }
      }
    }
  });

  it('is in front of the pushdown\'s cable', () => {
    const handle = { ...REST_STAND, handle: [20, 10] as const };
    const behind = new Set(paper(cells(handle, { size: 3 }, 'cable')));
    expect(behind.size).toBeGreaterThan(0);
    expect(cells(handle, { size: 3 }, 'cable').overlay.filter(pixel => behind.has(`${pixel.x},${pixel.y}`) && pixel.colour === '#9aa0ae')).toEqual([]);
    expect(cells(handle, undefined, 'cable').overlay.some(pixel => behind.has(`${pixel.x},${pixel.y}`))).toBe(true);
  });
});

// Every BoGa lift: from any idle clip, long-idle stage, breath, sleep or rep to
// any other, every bridge, exit and entry keeps the 3 px rule, from the end of
// one or cut short anywhere.
const LONG_IDLE: ClipId[] = [BORED_CLIP_ID, SITTING_CLIP_ID, GETTING_UP_CLIP_ID, 'asleep'];
describe.each(LIFTS)('%s transitions', (lift) => {
  const states: ClipId[] = [...IDLE_CLIP_IDS, ...LONG_IDLE, 'standing', cardClipId(lift, 'waiting'), cardClipId(lift, 'rep')];
  const segments = new Map(states.map(id => [id, clipSegment(id, 1, lift)]));

  /** The largest step from the frame on screen through to the next segment's first frame. */
  const largestStep = (onScreen: Keyframe, to: ClipId) => {
    const played = routine(onScreen, [segments.get(to)!]);
    const path = [onScreen, ...played.frames.slice(0, played.starts[0] + 1)];
    return Math.max(...path.slice(1).map((frame, index) => poseStep(path[index].pose, frame.pose)));
  };

  it('from the end of each state to the start of each other', () => {
    for (const from of states) {
      for (const to of states) {
        if (from !== to) expect([from, to, largestStep(segments.get(from)!.keyframes.at(-1)!, to) <= MAX_STEP_PX]).toEqual([from, to, true]);
      }
    }
  });

  it('cut short at any frame of an idle clip, long-idle stage or the breath', () => {
    const next: ClipId[] = [
      cardClipId(lift, 'rep'), cardClipId(lift, 'waiting'), 'asleep', 'standing', SITTING_CLIP_ID, BORED_CLIP_ID, GETTING_UP_CLIP_ID,
    ];
    for (const from of [...IDLE_CLIP_IDS, ...LONG_IDLE, 'standing' as const]) {
      for (const onScreen of segments.get(from)!.keyframes) {
        for (const to of next) expect(largestStep(onScreen, to)).toBeLessThanOrEqual(MAX_STEP_PX);
      }
    }
  });

  it('keeps a lift on equipment off it for every idle clip and long-idle stage', () => {
    if (!LIFT_EXITS[lift]) return;
    for (const id of [...IDLE_CLIP_IDS, ...LONG_IDLE, 'standing' as const]) {
      expect(segments.get(id)!.keyframes.every(frame => frame.off === 1 && frame.fx.scene === LIFT_EXITS[lift]!.scene)).toBe(true);
    }
  });
});
