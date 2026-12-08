import type { ClipSource } from '../src/source.ts';

export default {
  id: 'dumbbell-biceps-curl',
  title: 'Dumbbell Biceps Curl',
  description: 'The elbows bend to lift the dumbbells, then straighten as the weights lower.',
  equipment: 'dumbbells',
  poses: [
    { atMs: 0, label: 'Arms lowered', angles: { elbow: 8 } },
    { atMs: 1050, label: 'Top of curl', angles: { elbow: 130 } },
    { atMs: 2350, label: 'Arms lowered again', angles: { elbow: 8 } },
  ],
} satisfies ClipSource;
