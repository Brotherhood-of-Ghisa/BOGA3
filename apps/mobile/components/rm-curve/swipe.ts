import { Gesture } from 'react-native-gesture-handler';
import type { CurveNavigation } from './navigation';

/** Yield early to page scrolling. A completed horizontal drag advances exactly one item. */
export function curveSwipe(move?: CurveNavigation['move']) {
  return Gesture.Pan().runOnJS(true).enabled(!!move).maxPointers(1)
    .activeOffsetX([-12, 12]).failOffsetY([-10, 10])
    .onEnd(({ translationX: x, translationY: y }, success) => {
      if (success && Math.abs(x) > 34 && Math.abs(x) > 1.5 * Math.abs(y)) move?.(x < 0 ? 1 : -1);
    });
}

type Touch = { pageX: number; pageY: number };

export function movedSincePress(start: Touch | null, end?: Touch) {
  return !!start && !!end && Math.hypot(start.pageX - end.pageX, start.pageY - end.pageY) > 12;
}
