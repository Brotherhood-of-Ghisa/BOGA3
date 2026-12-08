import { standing } from '../src/reaction-poses.ts';
import type { ClipSource } from '../src/source.ts';

const slumped = { shin: 11, knee: -34, hip: 59, upperArm: 23, elbow: 7 };
const dropped = { farUpperArm: 19, farElbow: 4, headDropPx: 2.5 };

export default {
  id: 'defeat',
  title: 'Defeat',
  description: 'The athlete hesitates, then drops their head and shoulders.',
  equipment: 'none',
  poses: [
    { atMs: 0, label: 'Upright', angles: standing },
    { atMs: 170, label: 'Hesitate', angles: { ...standing, upperArm: 23, elbow: 46 },
      motion: { farUpperArm: 17, farElbow: 38 } },
    { atMs: 500, label: 'Shoulders drop', angles: { shin: 13, knee: -39, hip: 65, upperArm: 25 },
      motion: { farUpperArm: 22, headDropPx: 3 } },
    { atMs: 680, label: 'Slumped', angles: slumped, motion: dropped },
    { atMs: 1250, label: 'Hold the slump', angles: slumped, motion: dropped },
  ],
} satisfies ClipSource;
