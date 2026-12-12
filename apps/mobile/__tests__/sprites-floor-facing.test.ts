import { CARD_CLIP_IDS, clipById, type ClipId } from '@/src/sprites/clips';
import { COMPLETION_CLIPS } from '@/src/sprites/completion-clips';
import { STANDING_CLIPS } from '@/src/sprites/idle-clips';
import { drawPose } from '@/src/sprites/raster';
import { FLOOR_SIT, PINNED, REST_ASLEEP, type Pose } from '@/src/sprites/rig';
import { FLOOR_HIP_Y, LYING_HEAD_Y } from '@/src/sprites/routine';

// The head is always drawn facing right, so a body on the floor must face
// right too: sitting, the feet reach out in front of the hips; lying, it has
// fallen back, the head behind the hips. A floor pose drawn the other way
// round reads as a body turned away from its own face.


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

describe('the slump reaction', () => {
  const LOOK = { hairStyle: 'short', accessory: 'none', floor: false } as const;
  const hair = (pose: Pose) => drawPose(pose, { tick: 0 }, LOOK).pixels.filter(run => run.m === 'hair');
  const slumped = () => clipById('slump').keyframes.at(-1)!.pose;

  it('hangs the head to face the floor: the hair turns from the top of the head to its right side', () => {
    const pose = slumped();
    expect(pose.face).toBe('down');
    const [hx, hy] = pose.head;
    const top = (runs: ReturnType<typeof hair>) => Math.min(...runs.map(run => run.y));
    const right = (runs: ReturnType<typeof hair>) => Math.max(...runs.map(run => run.x + run.w - 1));
    const upright = hair({ ...pose, face: undefined });
    expect(top(upright)).toBeLessThan(hy - 1);
    expect(right(hair(pose))).toBeGreaterThan(hx + 1);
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
