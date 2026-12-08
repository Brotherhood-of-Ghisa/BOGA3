import { standing } from '../src/reaction-poses.ts';
import type { ClipSource } from '../src/source.ts';

const grab = { ...standing, hip: 17, upperArm: 34, elbow: 75 };
const bite = { ...standing, upperArm: 67, elbow: 106 };

export default {
  id: 'medal',
  title: 'Medal',
  description: 'The athlete lifts the medal to their mouth, bites it, then lowers it back to their chest.',
  equipment: 'medal',
  poses: [
    { atMs: 0, label: 'Wearing the medal', angles: standing },
    { atMs: 380, label: 'Grab the medal', angles: grab, motion: { medalLift: 0.25, headDropPx: 1 } },
    { atMs: 700, label: 'Lift it to the mouth', angles: bite, motion: { medalLift: 0.9, headDropPx: 0.4 } },
    { atMs: 840, label: 'Bite the medal', angles: bite, motion: { medalLift: 1, headDropPx: 1.7 } },
    { atMs: 1150, label: 'Hold the bite', angles: bite, motion: { medalLift: 1, headDropPx: 1.7 } },
    { atMs: 1480, label: 'Lower the medal', angles: grab, motion: { medalLift: 0.25, headDropPx: 0.6 } },
    { atMs: 1800, label: 'Release the medal', angles: standing },
  ],
} satisfies ClipSource;
