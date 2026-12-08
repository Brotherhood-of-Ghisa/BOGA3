import { standing } from '../src/reaction-poses.ts';
import type { ClipSource } from '../src/source.ts';

const holding = { ...standing, upperArm: 65, elbow: 95 };
const reading = { farUpperArm: 17, farElbow: 55 };
const flourish = { farUpperArm: 121, farElbow: 17 };

export default {
  id: 'scrolling-phone',
  title: 'Scrolling Phone',
  description: 'The athlete holds the phone in front of their face with the left hand and makes a sweeping upward swipe with the right index finger.',
  equipment: 'phone',
  loop: true,
  poses: [
    { atMs: 0, label: 'Reading', angles: holding, motion: reading },
    { atMs: 300, label: 'Reading', angles: holding, motion: reading },
    { atMs: 535, label: 'Wind up', angles: holding, motion: { farUpperArm: -31, farElbow: 33 } },
    { atMs: 735, label: 'Touch the screen', angles: holding, motion: { farUpperArm: 68, farElbow: 98, swipe: 1 } },
    { atMs: 880, label: 'Swipe up', angles: holding, motion: { farUpperArm: 96, farElbow: 89, swipe: 1 } },
    { atMs: 1060, label: 'Follow through', angles: holding, motion: flourish },
    { atMs: 1180, label: 'Hold the flourish', angles: holding, motion: flourish },
    { atMs: 1530, label: 'Hand returns', angles: holding, motion: reading },
    { atMs: 1900, label: 'Reading', angles: holding, motion: reading },
  ],
} satisfies ClipSource;
