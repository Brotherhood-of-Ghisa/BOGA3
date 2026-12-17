import type { ClipSource } from '../src/source.ts';

export default {
  id: 'landmine-press',
  title: 'Landmine Press',
  description: 'Stand holding the end of the bar at chest height with both hands. Press up and forward, then lower to the chest.',
  equipment: 'landmine-barbell',
  loop: true,
  poses: [
    { atMs: 0, label: 'Bar at the chest', angles: { lift: 0 } },
    { atMs: 1250, label: 'Arms extended up and forward', angles: { lift: 100 } },
    { atMs: 1500, label: 'Start lowering', angles: { lift: 100 } },
    { atMs: 3000, label: 'Bar back at the chest', angles: { lift: 0 } },
  ],
} satisfies ClipSource;
