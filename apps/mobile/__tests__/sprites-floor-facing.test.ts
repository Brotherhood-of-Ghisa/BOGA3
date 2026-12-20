import { CARD_CLIP_IDS, clipById, type ClipId } from '@/src/sprites/clips';
import { COMPLETION_CLIPS } from '@/src/sprites/completion-clips';
import { STANDING_CLIPS } from '@/src/sprites/idle-clips';
import { drawPose } from './helpers/sprite-primitive-pose';
import { FLOOR_SIT, PINNED, REST_ASLEEP, type Pose } from '@/src/sprites/rig';
import { FLOOR_HIP_Y, LYING_HEAD_Y } from '@/src/sprites/routine';
import { paintedFrames } from './helpers/sprite-frames';

// The head is always drawn facing right, so a body on the floor must face
// right too: sitting, the feet reach out in front of the hips; lying, it has
// fallen back, the head behind the hips. A floor pose drawn the other way
// round reads as a body turned away from its own face. The pose rule is in the
// rig's units; the drawn frames are checked at each scale.

const SCALES = [1, 2, 4];
const ALL_CLIPS: readonly ClipId[] = [
  ...CARD_CLIP_IDS,
  'resting', 'ready', 'over', 'asleep', 'round',
  ...(Object.keys(COMPLETION_CLIPS) as ClipId[]),
  ...(Object.keys(STANDING_CLIPS) as ClipId[]),
];

const facingProblem = (pose: Pose): string | null => {
  if (pose.hip[1] < FLOOR_HIP_Y) return null;
  if (pose.toe[0] <= pose.hip[0]) return `feet behind the hips (toe ${pose.toe[0]}, hip ${pose.hip[0]})`;
  if (pose.head[1] >= LYING_HEAD_Y && pose.head[0] >= pose.hip[0]) return `lying head in front of the hips (head ${pose.head[0]}, hip ${pose.hip[0]})`;
  return null;
};

describe('floor poses face the way the head does', () => {
  it.each([['FLOOR_SIT', FLOOR_SIT], ['PINNED', PINNED], ['REST_ASLEEP', REST_ASLEEP]] as const)('%s', (_, pose) => {
    expect(pose.hip[1]).toBeGreaterThanOrEqual(FLOOR_HIP_Y);
    expect(facingProblem(pose)).toBeNull();
  });

  it('lies face up when lying on the floor', () => {
    expect(PINNED.face).toBe('up');
    expect(REST_ASLEEP.face).toBe('up');
  });

  it('holds in every frame of every BoGa clip', () => {
    const problems = ALL_CLIPS.flatMap((id) => {
      const clip = clipById(id);
      return [...clip.keyframes, ...clip.tail].flatMap((frame, index) => {
        const problem = facingProblem(frame.pose);
        return problem ? [`${id} frame ${index}: ${problem}`] : [];
      });
    });
    expect(problems).toEqual([]);
  });

  it('catches a floor pose drawn facing away from the head', () => {
    const mirrored: Pose = { ...FLOOR_SIT, knee: [9, 24], ankle: [6, 29], toe: [4, 29] };
    expect(facingProblem(mirrored)).toMatch(/feet behind/);
    expect(facingProblem({ ...REST_ASLEEP, head: [25, 27], toe: [26, 29] })).toMatch(/head in front/);
  });
});

describe.each(SCALES)('floor poses drawn at scale %i', (scale) => {
  const LOOK = { hairStyle: 'short', accessory: 'none', floor: false } as const;
  // Every floor frame of every clip, once each.
  const floorFrames = paintedFrames(ALL_CLIPS).filter(({ frame }) => frame.pose.hip[1] >= FLOOR_HIP_Y);

  it('puts the feet ahead of the hips, and a lying head behind them', () => {
    expect(floorFrames.length).toBeGreaterThan(0);
    const wrong = floorFrames.flatMap(({ id, frame }) => {
      const { pose } = frame;
      const drawn = drawPose(pose, frame.fx, LOOK, scale).pixels.filter(run => run.l !== 3);
      const hips = pose.hip[0] * scale;
      const ahead = Math.max(...drawn.filter(run => run.m === 'shoe').map(run => run.x + run.w));
      const hair = drawn.filter(run => run.m === 'hair');
      const behind = hair.reduce((sum, run) => sum + (run.x + run.w / 2) * run.w, 0) / hair.reduce((sum, run) => sum + run.w, 0);
      const lying = pose.head[1] >= LYING_HEAD_Y;
      return ahead <= hips || (lying && !(behind < hips)) ? [`${id}: shoes to ${ahead}, hair at ${behind}, hips ${hips}`] : [];
    });
    expect(wrong).toEqual([]);
  });
});

describe('the slump reaction', () => {
  const LOOK = { hairStyle: 'short', accessory: 'none', floor: false } as const;
  const slumped = () => clipById('slump').keyframes.at(-1)!.pose;

  it.each(SCALES)('hangs the head to face the floor at scale %i: the hair turns from the top of the head to its right side', (scale) => {
    const pose = slumped();
    expect(pose.face).toBe('down');
    const [hx, hy] = pose.head.map(unit => unit * scale);
    const hair = (turned: Pose) => drawPose(turned, { tick: 0 }, LOOK, scale).pixels.filter(run => run.m === 'hair');
    const top = (runs: ReturnType<typeof hair>) => Math.min(...runs.map(run => run.y));
    const right = (runs: ReturnType<typeof hair>) => Math.max(...runs.map(run => run.x + run.w - 1));
    const upright = hair({ ...pose, face: undefined });
    expect(top(upright)).toBeLessThan(hy - scale);
    expect(right(hair(pose))).toBeGreaterThan(hx + scale);
    expect(right(hair(pose))).toBeGreaterThan(right(upright));
  });

  it('rounds the shoulders forward and lets the arms hang straight down in front', () => {
    const { neck, hip, elb, hand, head } = slumped();
    expect(neck[0]).toBeGreaterThan(hip[0]);
    expect(head[0]).toBeGreaterThan(neck[0]);
    expect(elb[1]).toBeGreaterThan(neck[1]);
    expect(hand[1]).toBeGreaterThan(elb[1]);
    expect(elb[0]).toBeGreaterThan(neck[0]);
  });
});

describe('the bored sigh', () => {
  it('hangs the arms in front of the body, not behind the back', () => {
    const sigh = STANDING_CLIPS['long-idle/bored']().filter(frame => frame.fx.eyes === 'closed');
    expect(sigh.length).toBeGreaterThan(0);
    for (const { pose } of sigh) {
      expect(pose.elb[0]).toBeGreaterThan(pose.neck[0]);
      expect(pose.hand[0]).toBeGreaterThan(pose.neck[0]);
    }
  });
});
