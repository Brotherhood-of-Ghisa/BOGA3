import type { ClipSource } from '../src/source.ts';

export default {
  id: 'dumbbell-bench-press-exercise-sprites',
  title: 'Dumbbell Bench Press',
  description: 'With feet planted on either side of a flat bench, press both dumbbells above the chest and lower them under control.',
  equipment: 'flat-dumbbell-bench',
  loop: true,
  poses: [
    { atMs: 0, label: 'Dumbbells beside the chest', angles: { lift: 0 } },
    { atMs: 760, label: 'Arms extended', angles: { lift: 100 } },
    { atMs: 1680, label: 'Dumbbells beside the chest again', angles: { lift: 0 } },
  ],
} satisfies ClipSource;
