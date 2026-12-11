import deadlift from '../clips/barbell-deadlift.ts';
import flatBench from '../clips/dumbbell-bench-press-exercise-sprites.ts';
import dumbbellPreacher from '../clips/dumbbell-preacher-curl-exercise-sprites.ts';
import pullUp from '../clips/pull-up.ts';
import smithPress from '../clips/smith-incline-bench-press-60-exercise-sprites.ts';
import pushdown from '../clips/triceps-pushdown-v-bar-exercise-sprites.ts';
import { compilePreview } from './dumbbell-previews.ts';
import { equipmentLayers } from './exercise-lifts.ts';
import { compileAdornments } from './squat-preview.ts';
import type { Palette } from './palette.ts';

const mobileViews = [
  [deadlift, 30],
  [flatBench, 0],
  [dumbbellPreacher, 30],
  [pullUp, 90],
  [smithPress, 30],
  [pushdown, 0],
] as const;

export function compileEquipmentPreviews(palette: Palette) {
  return mobileViews.map(([clip, viewAngle]) => ({
    ...compilePreview(clip, palette, '36 0 248 248', ({ lift }) => equipmentLayers(clip.equipment, lift, viewAngle)),
    viewAngle,
    ...(viewAngle === 0 ? {} : { adornments: compileAdornments(palette, viewAngle) }),
  }));
}
