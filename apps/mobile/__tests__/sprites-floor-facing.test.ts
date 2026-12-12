import { CARD_CLIP_IDS, clipById, type ClipId } from '@/src/sprites/clips';
import { COMPLETION_CLIPS } from '@/src/sprites/completion-clips';
import { STANDING_CLIPS } from '@/src/sprites/idle-clips';
import { FLOOR_SIT, PINNED, REST_ASLEEP, type Pose } from '@/src/sprites/rig';

// The head is always drawn facing right, so a body on the floor must face
// right too: sitting, the feet reach out in front of the hips; lying, it has
// fallen back, the head behind the hips. A floor pose drawn the other way
// round reads as a body turned away from its own face.

const ON_FLOOR_HIP_Y = 27;
const LYING_HEAD_Y = 20;

const ALL_CLIPS: readonly ClipId[] = [
  ...CARD_CLIP_IDS,
  'resting', 'ready', 'over', 'asleep', 'round',
  ...(Object.keys(COMPLETION_CLIPS) as ClipId[]),
  ...(Object.keys(STANDING_CLIPS) as ClipId[]),
];

const facingProblem = (pose: Pose): string | null => {
  if (pose.hip[1] < ON_FLOOR_HIP_Y) return null;
  if (pose.toe[0] <= pose.hip[0]) return `feet behind the hips (toe ${pose.toe[0]}, hip ${pose.hip[0]})`;
  if (pose.head[1] >= LYING_HEAD_Y && pose.head[0] >= pose.hip[0]) return `lying head in front of the hips (head ${pose.head[0]}, hip ${pose.hip[0]})`;
  return null;
};

describe('floor poses face the way the head does', () => {
  it.each([['FLOOR_SIT', FLOOR_SIT], ['PINNED', PINNED], ['REST_ASLEEP', REST_ASLEEP]] as const)('%s', (_, pose) => {
    expect(pose.hip[1]).toBeGreaterThanOrEqual(ON_FLOOR_HIP_Y);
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
