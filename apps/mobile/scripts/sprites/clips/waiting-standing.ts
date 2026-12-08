import { standing } from '../src/reaction-poses.ts';
import type { ClipSource } from '../src/source.ts';

export default {
  id: 'waiting-standing',
  title: 'Waiting Standing',
  description: 'The athlete waits on planted feet, breathing and shifting their posture.',
  equipment: 'none',
  loop: true,
  poses: [
    { atMs: 0, label: 'Standing', angles: standing },
    { atMs: 700, label: 'Breathing in', angles: { ...standing, knee: -5, hip: 9, upperArm: 5 } },
    { atMs: 1550, label: 'Breathing out', angles: { ...standing, shin: 7, knee: -15, hip: 17 },
      motion: { farElbow: 6, headDropPx: 1 } },
    { atMs: 2400, label: 'Standing', angles: standing },
  ],
} satisfies ClipSource;
