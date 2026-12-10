import { standing } from './reaction-poses.ts';
import type { ClipSource } from './source.ts';

const ready = { ...standing, upperArm: 5, elbow: 10 };
const flex = { ...standing, hip: 14, upperArm: 94, elbow: 71 };
const lower = { ...standing, shin: 8, knee: -13, hip: 18, upperArm: 43, elbow: 56 };
const quads = { shin: 11, knee: -24, hip: 46, upperArm: 22, elbow: 2 };

export default {
  id: 'mirror-check',
  title: 'Mirror Check',
  description: 'Flex an arm toward the mirror, then lean forward and check the quadriceps.',
  equipment: 'none',
  loop: true,
  poses: [
    { atMs: 0, label: 'At ease', angles: ready },
    { atMs: 400, label: 'Raise the forearm', angles: { ...ready, upperArm: 39, elbow: 104 }, motion: { farUpperArm: -15, farElbow: 14 } },
    { atMs: 930, label: 'Flex biceps', angles: flex, motion: { farUpperArm: -12, farElbow: 21, headDropPx: 0.6 } },
    { atMs: 1500, label: 'Inspect the biceps', angles: { ...flex, upperArm: 99, elbow: 74 }, motion: { farUpperArm: -12, farElbow: 21, headDropPx: 0.6 } },
    { atMs: 1830, label: 'Hold the flex', angles: flex, motion: { farUpperArm: -12, farElbow: 21, headDropPx: 0.75 } },
    { atMs: 2270, label: 'Lower the arm', angles: lower, motion: { farUpperArm: -13, farElbow: 28, headDropPx: 0.9 } },
    { atMs: 2870, label: 'Look at upper legs', angles: quads, motion: { farUpperArm: 3, farElbow: 32, headDropPx: 2.7 } },
    { atMs: 3220, label: 'Flex the quads', angles: { ...quads, knee: -15, hip: 38 }, motion: { farUpperArm: 3, farElbow: 32, headDropPx: 3 } },
    { atMs: 3670, label: 'Check the quads', angles: { ...quads, knee: -16, hip: 38 }, motion: { farUpperArm: 3, farElbow: 32, headDropPx: 3 } },
    { atMs: 4140, label: 'Stand upright', angles: { ...ready, hip: 17, elbow: 16 }, motion: { headDropPx: 0.8 } },
    { atMs: 4750, label: 'At ease', angles: ready },
  ],
} satisfies ClipSource;
