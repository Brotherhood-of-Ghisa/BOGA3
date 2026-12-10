import type { ClipSource } from '../src/source.ts';

export const swingStartMs = 1000;
export const swingRepMs = 1500;
export const swingPreviewReps = 5;

type SwingPose = [shin: number, knee: number, hip: number, arm: number, elbow: number, bellPitch: number];
const ready: SwingPose = [5, -11, 14, 9, 6, 0];
const hike: SwingPose = [4, -40, 105, 8, 5, 34];

function pose(atMs: number, label: string, [shin, knee, hip, upperArm, elbow, bellPitch]: SwingPose) {
  return {
    atMs, label, angles: { shin, knee, hip, upperArm, elbow },
    motion: { farUpperArm: upperArm - 1.5, farElbow: elbow + 2, bellPitch },
  };
}

const swing = [
  pose(0, 'Backswing', hike),
  pose(140, 'Drive the hips', [4, -36, 98, 12, 6, 30]),
  pose(320, 'Stand tall', [4, -18, 39, 36, 5, -15]),
  pose(490, 'Bell rises', [3, -8, 8, 81, 6, -52]),
  pose(620, 'Chest height', [3, -7, 6, 94, 5, -68]),
  pose(755, 'Bell floats', [3, -7, 6, 91, 6, -64]),
  pose(930, 'Bell descends', [4, -10, 12, 71, 7, -29]),
  pose(1100, 'Arms fall', [4, -13, 27, 43, 7, 1]),
  pose(1290, 'Hinge', [4, -29, 85, 20, 6, 25]),
];

const finish = swingStartMs + swingPreviewReps * swingRepMs;
export default {
  id: 'kettlebell-swing',
  title: 'Kettlebell Swing',
  description: 'Five two-handed swings driven by a hip hinge, with soft knees and a chest-height float.',
  equipment: 'kettlebell',
  poses: [
    pose(0, 'Ready', ready),
    pose(375, 'Hold the bell', ready),
    pose(650, 'Start the hinge', [4, -18, 43, 24, 7, -15]),
    ...Array.from({ length: swingPreviewReps }, (_, rep) => swing.map((key) => ({
      ...key, atMs: swingStartMs + rep * swingRepMs + key.atMs,
      label: (rep + 1) + ' · ' + key.label,
    }))).flat(),
    pose(finish, 'Last backswing', hike),
    pose(finish + 310, 'Slow the bell', [4, -23, 56, 19, 7, 15]),
    pose(finish + 680, 'Stand', ready),
    pose(finish + 1100, 'Finish', ready),
  ],
} satisfies ClipSource;
