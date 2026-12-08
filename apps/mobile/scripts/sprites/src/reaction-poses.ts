import type { ClipSource, PoseAngles } from './source.ts';

export const standing = { shin: 4, knee: -9, hip: 11 } satisfies PoseAngles;

export const touchdown = {
  angles: { shin: 12, knee: -30, hip: 32, upperArm: 33, elbow: 25 },
  motion: { farUpperArm: -19, farElbow: 27 },
} satisfies Pick<ClipSource['poses'][number], 'angles' | 'motion'>;
