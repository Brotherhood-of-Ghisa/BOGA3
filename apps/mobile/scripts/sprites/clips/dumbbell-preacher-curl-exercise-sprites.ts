import type { ClipSource } from '../src/source.ts';

export default {
  id: 'dumbbell-preacher-curl-exercise-sprites',
  title: 'Dumbbell Preacher Curl',
  description: 'Keep the upper arm on the preacher pad and curl one dumbbell toward the shoulder, then lower it along the same arc.',
  equipment: 'preacher-dumbbell',
  loop: true,
  poses: [
    { atMs: 0, label: 'Dumbbell lowered', angles: { lift: 0 } },
    { atMs: 740, label: 'Dumbbell near the shoulder', angles: { lift: 100 } },
    { atMs: 1700, label: 'Dumbbell lowered again', angles: { lift: 0 } },
  ],
} satisfies ClipSource;
