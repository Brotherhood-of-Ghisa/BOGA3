import type { ClipSource } from '../src/source.ts';

export default {
  id: 'barbell-deadlift',
  title: 'Barbell Deadlift',
  description: 'Lift the bar from the floor to standing, then hinge and return the plates to the floor.',
  equipment: 'deadlift-barbell',
  loop: true,
  poses: [
    { atMs: 0, label: 'Bar on the floor', angles: { lift: 0 } },
    { atMs: 920, label: 'Standing lockout', angles: { lift: 100 } },
    { atMs: 1920, label: 'Bar on the floor again', angles: { lift: 0 } },
  ],
} satisfies ClipSource;
