import { standing, touchdown } from '../src/reaction-poses.ts';
import type { ClipSource } from '../src/source.ts';

export default {
  id: 'landing',
  title: 'Landing',
  description: 'The athlete bends their knees on impact, recovers their balance and stands.',
  equipment: 'none',
  poses: [
    { atMs: 0, label: 'Touchdown', ...touchdown },
    { atMs: 140, label: 'Absorb impact', angles: { shin: 25, knee: -68, hip: 74, upperArm: 51, elbow: 18 },
      motion: { farUpperArm: -24, farElbow: 19 } },
    { atMs: 460, label: 'Stand up', angles: { shin: 7, knee: -17, hip: 20, upperArm: 6, elbow: 8 },
      motion: { farUpperArm: -6, farElbow: 6 } },
    { atMs: 720, label: 'Standing', angles: standing },
  ],
} satisfies ClipSource;
