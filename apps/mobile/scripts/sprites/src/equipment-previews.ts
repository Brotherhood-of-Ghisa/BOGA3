import deadlift from '../clips/barbell-deadlift.ts';
import flatBench from '../clips/dumbbell-bench-press-exercise-sprites.ts';
import dumbbellPreacher from '../clips/dumbbell-preacher-curl-exercise-sprites.ts';
import landmine from '../clips/landmine-press.ts';
import luRaise from '../clips/lu-raise.ts';
import plank from '../clips/plank.ts';
import pullUp from '../clips/pull-up.ts';
import sidePlank from '../clips/side-plank.ts';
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
  [luRaise, 90],
  [landmine, 30],
  // Centre the floor holds in the square mobile slot.
  [plank, 0, 72],
  [sidePlank, 0, 40],
] as const;

export function compileEquipmentPreviews(palette: Palette) {
  return mobileViews.map(([clip, viewAngle, top = 0]) => {
    const draw = ({ lift }: { lift: number }) => equipmentLayers(clip.equipment, lift, viewAngle);
    const { faceAngle } = draw({ lift: 0 });
    return {
      ...compilePreview(clip, palette, `36 ${top} 248 248`, draw),
      viewAngle,
      ...(faceAngle === 0 ? {} : { adornments: compileAdornments(palette, faceAngle) }),
    };
  });
}
