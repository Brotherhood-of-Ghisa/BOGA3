import type { ClipSource } from '../src/source.ts';

export default {
  id: 'barbell-back-squat',
  title: 'Barbell Back Squat',
  description: 'The hips lower as the knees bend, then rise as the lifter returns to standing.',
  equipment: 'barbell',
  poses: [
    { atMs: 0, label: 'Standing', angles: { shin: 8, knee: -6, hip: 11 } },
    { atMs: 1400, label: 'Bottom of squat', angles: { shin: 29, knee: -123, hip: 143 } },
    { atMs: 2800, label: 'Standing again', angles: { shin: 8, knee: -6, hip: 11 } },
  ],
} satisfies ClipSource;
