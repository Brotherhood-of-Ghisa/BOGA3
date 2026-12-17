import type { ClipSource } from '../src/source.ts';

export default {
  id: 'side-plank',
  title: 'Side Plank',
  description: 'Balance on one forearm with feet stacked, hips lifted and the free arm reaching straight up.',
  equipment: 'side-plank',
  loop: true,
  poses: [
    { atMs: 0, label: 'Stack the shoulders and feet', angles: { lift: 0 } },
    { atMs: 1500, label: 'Breathe in', angles: { lift: 100 } },
    { atMs: 3500, label: 'Breathe out', angles: { lift: 0 } },
  ],
} satisfies ClipSource;
