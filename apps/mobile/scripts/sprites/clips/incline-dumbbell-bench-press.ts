import type { ClipSource } from '../src/source.ts';

export default {
  id: 'incline-dumbbell-bench-press',
  title: 'Incline Dumbbell Bench Press',
  description: 'From the inclined bench, the lifter presses both dumbbells up, then lowers them to either side of the chest.',
  equipment: 'incline-bench',
  poses: [
    { atMs: 0, label: 'Dumbbells lowered', angles: { press: -8 } },
    { atMs: 1100, label: 'Arms extended', angles: { press: 78 } },
    { atMs: 2600, label: 'Dumbbells lowered again', angles: { press: -8 } },
  ],
} satisfies ClipSource;
