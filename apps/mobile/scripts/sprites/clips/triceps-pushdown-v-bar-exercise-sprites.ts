import type { ClipSource } from '../src/source.ts';

export default {
  id: 'triceps-pushdown-v-bar-exercise-sprites',
  title: 'Triceps Pushdown (V-Bar)',
  description: 'With elbows by the sides, press the V-bar toward the thighs, then let it rise as the elbows bend.',
  equipment: 'v-bar-cable',
  loop: true,
  poses: [
    { atMs: 0, label: 'Elbows bent', angles: { lift: 0 } },
    { atMs: 720, label: 'Arms extended', angles: { lift: 100 } },
    { atMs: 1620, label: 'Elbows bent again', angles: { lift: 0 } },
  ],
} satisfies ClipSource;
