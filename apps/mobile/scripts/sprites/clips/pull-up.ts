import type { ClipSource } from '../src/source.ts';

export default {
  id: 'pull-up',
  title: 'Pull-up',
  description: 'Start in a dead hang, pull until the chin clears the bar, then lower to the same hang.',
  equipment: 'pull-up-bar',
  loop: true,
  poses: [
    { atMs: 0, label: 'Dead hang', angles: { lift: 0 } },
    { atMs: 890, label: 'Chin above the bar', angles: { lift: 100 } },
    { atMs: 1800, label: 'Dead hang again', angles: { lift: 0 } },
  ],
} satisfies ClipSource;
