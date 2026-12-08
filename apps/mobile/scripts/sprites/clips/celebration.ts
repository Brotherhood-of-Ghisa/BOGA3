import { standing } from '../src/reaction-poses.ts';
import type { ClipSource } from '../src/source.ts';

export default {
  id: 'celebration',
  title: 'Celebration',
  description: 'The athlete draws back both elbows, throws their fists up, and holds the cheer.',
  equipment: 'none',
  poses: [
    { atMs: 0, label: 'Ready', angles: standing },
    { atMs: 140, label: 'Wind-up', angles: { shin: 9, knee: -24, hip: 23, upperArm: -24, elbow: 48 },
      motion: { farUpperArm: -20, farElbow: 42 } },
    { atMs: 340, label: 'Fists up', angles: { ...standing, upperArm: 113, elbow: 33 },
      motion: { farUpperArm: 103, farElbow: 31 } },
    { atMs: 480, label: 'Fist pump', angles: { ...standing, knee: -16, hip: 20, upperArm: 78, elbow: 62 },
      motion: { farUpperArm: 96, farElbow: 35 } },
    { atMs: 630, label: 'Cheer', angles: { ...standing, upperArm: 118, elbow: 28 },
      motion: { farUpperArm: 110, farElbow: 22 } },
    { atMs: 1100, label: 'Hold the cheer', angles: { ...standing, upperArm: 118, elbow: 28 },
      motion: { farUpperArm: 110, farElbow: 22 } },
  ],
} satisfies ClipSource;
