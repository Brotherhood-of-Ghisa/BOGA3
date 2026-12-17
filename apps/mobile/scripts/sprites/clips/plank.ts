import type { ClipSource } from '../src/source.ts';

export default {
  id: 'plank',
  title: 'Plank',
  description: 'Hold a straight line from shoulders to heels on both forearms and toes. Breathe steadily.',
  equipment: 'forearm-plank',
  loop: true,
  poses: [
    { atMs: 0, label: 'Brace on both forearms', angles: { lift: 0 } },
    { atMs: 1500, label: 'Breathe in', angles: { lift: 100 } },
    { atMs: 3500, label: 'Breathe out', angles: { lift: 0 } },
  ],
} satisfies ClipSource;
