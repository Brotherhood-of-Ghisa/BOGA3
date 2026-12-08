import { standing, touchdown } from '../src/reaction-poses.ts';
import type { ClipSource } from '../src/source.ts';

export default {
  id: 'jumping',
  title: 'Jumping',
  description: 'The athlete crouches, pushes off, tucks their legs and reaches the ground.',
  equipment: 'none',
  poses: [
    { atMs: 0, label: 'Ready', angles: standing },
    { atMs: 180, label: 'Crouch', angles: { shin: 24, knee: -63, hip: 67, upperArm: -28, elbow: 26 },
      motion: { farUpperArm: -22, farElbow: 18 } },
    { atMs: 300, label: 'Push off', angles: { shin: 10, knee: -16, hip: 22, upperArm: 58, elbow: 25 },
      motion: { farUpperArm: 42, farElbow: 32 } },
    { atMs: 550, label: 'Airborne', angles: { shin: 30, knee: -85, hip: 81, upperArm: 64, elbow: 39 },
      motion: { farUpperArm: -21, farElbow: 52, liftPx: 6 } },
    { atMs: 800, label: 'Touchdown', ...touchdown },
  ],
} satisfies ClipSource;
