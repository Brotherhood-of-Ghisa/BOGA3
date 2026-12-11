import type { ClipSource } from '../src/source.ts';

export default {
  id: 'smith-incline-bench-press-60-exercise-sprites',
  title: 'Smith Machine Incline Bench Press (60°)',
  description: 'From a bench set to 60°, press the Smith bar straight up its guide rails and lower it toward the upper chest.',
  equipment: 'smith-incline-bench',
  loop: true,
  poses: [
    { atMs: 0, label: 'Bar at upper chest', angles: { lift: 0 } },
    { atMs: 820, label: 'Arms extended', angles: { lift: 100 } },
    { atMs: 1760, label: 'Bar at upper chest again', angles: { lift: 0 } },
  ],
} satisfies ClipSource;
