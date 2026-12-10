import type { ClipSource } from '../src/source.ts';

export default {
  id: 'lying-face-pull',
  title: 'Lying Face Pull',
  description: 'With heels hooked over the bench, pull the cable rope to either side of the forehead, then reach back toward the pulley.',
  equipment: 'bench-rope-cable',
  loop: true,
  poses: [
    { atMs: 0, label: 'Arms extended', angles: { pull: 0 } },
    { atMs: 1050, label: 'Rope at forehead', angles: { pull: 110 } },
    { atMs: 1520, label: 'Begin the return', angles: { pull: 110 } },
    { atMs: 2750, label: 'Arms extended again', angles: { pull: 0 } },
  ],
} satisfies ClipSource;
