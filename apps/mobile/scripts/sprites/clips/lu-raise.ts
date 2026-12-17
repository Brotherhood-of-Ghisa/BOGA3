import type { ClipSource } from '../src/source.ts';

export default {
  id: 'lu-raise',
  title: 'Lu Raise',
  description: 'Sweep both dumbbells out past shoulder height, reach overhead, then lower through the same wide arc.',
  equipment: 'lu-raise-dumbbells',
  loop: true,
  poses: [
    { atMs: 0, label: 'Dumbbells beside the thighs', angles: { lift: 0 } },
    { atMs: 1250, label: 'Dumbbells overhead', angles: { lift: 100 } },
    { atMs: 1500, label: 'Start lowering', angles: { lift: 100 } },
    { atMs: 3000, label: 'Dumbbells beside the thighs again', angles: { lift: 0 } },
  ],
} satisfies ClipSource;
