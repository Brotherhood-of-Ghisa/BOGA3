import { useRef } from 'react';
import { Pressable, Text, View, type KeyDownEvent } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Circle, Line, Polygon } from 'react-native-svg';
import { formatOneRepMaxDelta } from '@/components/stats/comparison-format';
import { changeToneColourIn, uiMark, uiSpace, useUiRoles } from '@/components/ui';
import { useUiText } from '@/components/ui/text-roles';
import { formatOneRepMax } from '@/src/exercise-calculations/format';
import { axisLabel, PLOT_HEIGHT, type RepComparison, type curveGeometry } from './geometry';
import { movedSincePress } from './swipe';
import { useCurveStyles } from './styles';

type Scale = ReturnType<typeof curveGeometry>;
type AxisProps = {
  plot: Scale;
  perSide: boolean;
  active?: RepComparison;
  selected?: number;
  onCompare?: (reps: number | null) => void;
};

/** Always label the cursor. Keep minor marks where there is room even on a sparse ruler. */
function Ruler({ plot, selected }: Pick<AxisProps, 'plot' | 'selected'>) {
  const styles = useCurveStyles();
  const text = useUiText();
  const labels = new Set(plot.xTicks);
  const stems = new Set(plot.stems);
  if (selected !== undefined) stems.add(selected);
  const width = plot.tickWidth;
  const limit = plot.width - width;
  const left = (n: number) => Math.max(0, Math.min(limit, plot.x(n) - width / 2));
  return <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
    {Array.from(stems).map(rep => {
      const current = selected === rep;
      const near = selected !== undefined && Math.abs(left(rep) - left(selected)) < width;
      const label = current || (labels.has(rep) && !near);
      return <View key={rep} style={[styles.tick, { left: left(rep), width }]}>
        <View style={[styles.tickStem, { left: plot.x(rep) - left(rep) - width / 2 }]} />
        {label && <Text allowFontScaling={false} numberOfLines={1} testID={current ? 'rm-active-rep' : undefined}
          style={[text.figureSmall, current && styles.tickSelectedText]}>{axisLabel(rep)}</Text>}
      </View>;
    })}
  </View>;
}

function axisKey(event: KeyDownEvent, plot: Scale, current: number, compare: NonNullable<AxisProps['onCompare']>) {
  const { key, ctrlKey, altKey, metaKey } = event.nativeEvent;
  if (ctrlKey || altKey || metaKey) return;
  const values = new Map([['ArrowLeft', current - 1], ['ArrowRight', current + 1],
    ['ArrowDown', current - 1], ['ArrowUp', current + 1], ['Home', plot.firstRep], ['End', plot.lastRep]]);
  const next = values.get(key);
  if (next === undefined && key !== 'Escape') return;
  event.preventDefault();
  event.stopPropagation();
  compare(next === undefined ? null : plot.clampRep(next));
}

function comparisonTitle(reps: number, perSide: boolean) {
  return `${reps}RM${perSide ? ' per side' : ''}`;
}

/** One continuous target. Dragging, tapping and accessible adjustments use the same integer scale. */
export function RepAxis({ plot, perSide, selected, active, onCompare }: AxisProps) {
  const styles = useCurveStyles();
  const start = useRef<{ pageX: number; pageY: number } | null>(null);
  const current = active?.reps ?? selected ?? plot.firstRep;
  const ruler = <Ruler plot={plot} selected={active?.reps ?? selected} />;
  if (!onCompare) return <View style={styles.axis}>{ruler}</View>;
  const toggle = (rep: number) => onCompare(active?.reps === rep ? null : rep);
  const pan = Gesture.Pan().runOnJS(true).maxPointers(1).activeOffsetX([-12, 12]).failOffsetY([-10, 10])
    .onStart(e => onCompare(plot.repAt(e.x)))
    .onUpdate(e => onCompare(plot.repAt(e.x)));
  const value = active ? `${comparisonTitle(active.reps, perSide)}. ${comparisonFigures(active).summary}` : `${current} reps`;
  return <GestureDetector gesture={pan} touchAction="pan-y">
    <Pressable style={styles.axis} testID="rm-compare-axis" accessibilityRole="adjustable"
      accessibilityLabel="Compare fitted loads" accessibilityValue={{ text: value }}
      aria-valuemin={plot.firstRep} aria-valuemax={plot.lastRep} aria-valuenow={current} aria-valuetext={value}
      onAccessibilityTap={() => toggle(current)}
      accessibilityHint="Adjust by one rep. Activate to compare or return to the selected set."
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }, { name: 'activate' }]}
      onAccessibilityAction={({ nativeEvent: { actionName } }) => {
        if (actionName === 'activate') toggle(current);
        if (actionName === 'increment') onCompare(plot.clampRep(current + 1));
        if (actionName === 'decrement') onCompare(plot.clampRep(current - 1));
      }}
      onKeyDown={event => axisKey(event, plot, current, onCompare)}
      onPressIn={({ nativeEvent }) => { start.current = nativeEvent ? { pageX: nativeEvent.pageX, pageY: nativeEvent.pageY } : null; }}
      onPress={({ nativeEvent }) => {
        const moved = movedSincePress(start.current, nativeEvent);
        start.current = null;
        if (moved) return;
        // Web clicks have a target-relative offset. The ruler children ignore pointer events.
        // Keyboard activation can arrive without a native event or coordinates.
        const x = nativeEvent?.locationX ?? (nativeEvent as { offsetX?: number } | undefined)?.offsetX;
        toggle(x !== undefined && Number.isFinite(x) ? plot.repAt(x) : current);
      }}>
      {ruler}
    </Pressable>
  </GestureDetector>;
}

// Keep the set targets fixed even when a fitted tail leaves the observed load range.
function guidePosition(y: number) {
  const top = 10, bottom = PLOT_HEIGHT - uiSpace.md;
  return { centre: Math.min(bottom, Math.max(top, y)), direction: y < top ? -1 : y > bottom ? 1 : 0 };
}

export function RepGuide({ tick, y }: { tick: RepComparison; y: (load: number) => number }) {
  const roles = useUiRoles();
  const { x } = tick;
  const earlier = guidePosition(y(tick.earlier)), later = guidePosition(y(tick.later));
  const diamond = (r: number) => `${x},${later.centre - r} ${x + r},${later.centre} ${x},${later.centre + r} ${x - r},${later.centre}`;
  const arrow = (point: typeof earlier, period: 'earlier' | 'later') => {
    const { centre, direction } = point;
    const offset = Math.abs(earlier.centre - later.centre) < 16 ? (period === 'earlier' ? -9 : 9) : 0;
    const mid = x + offset, base = centre - direction * 5;
    return <Polygon testID={`rm-${period}-offscale`} fill={period === 'earlier' ? roles.regimeOlder : roles.regimeNewer}
      points={`${mid},${centre + direction * 6} ${mid + 6},${base} ${mid - 6},${base}`} />;
  };
  return <>
    <Line testID="rm-compare-guide" x1={x} x2={x} y1={uiSpace.sm} y2={PLOT_HEIGHT - uiSpace.xs}
      stroke={roles.inkMuted} strokeWidth={1.5} />
    <Line x1={x} x2={x} y1={earlier.centre} y2={later.centre} stroke={roles.ink} strokeWidth={2} />
    {earlier.direction ? arrow(earlier, 'earlier') : <>
      <Circle cx={x} cy={earlier.centre} r={8} fill={roles.surface} />
      <Circle cx={x} cy={earlier.centre} r={4.5} fill={roles.surface} stroke={roles.regimeOlder} strokeWidth={3.5} />
    </>}
    {later.direction ? arrow(later, 'later') : <>
      <Polygon points={diamond(10)} fill={roles.surface} />
      <Polygon points={diamond(5.5)} fill={roles.surface} stroke={roles.regimeNewer} strokeWidth={3.5} />
    </>}
  </>;
}

/** Both changes use the unrounded predictions. See [[comparison.change-display]]. */
export function comparisonFigures({ earlier, later }: Pick<RepComparison, 'earlier' | 'later'>) {
  const change = formatOneRepMaxDelta(later, earlier);
  const relative = formatOneRepMaxDelta(100 * ((later - earlier) / earlier), 0);
  const percent = relative.text === '—' ? relative.text : `${relative.text}%`;
  const before = formatOneRepMax(earlier), after = formatOneRepMax(later);
  const summary = `Earlier ${before}. Later ${after}. Change ${change.text}, ${percent}.`;
  return { earlier: before, later: after, change, relative, percent, summary };
}

export function ComparisonLegend({ tick, width, perSide }: { tick: RepComparison; width: number; perSide: boolean }) {
  const styles = useCurveStyles();
  const text = useUiText();
  const roles = useUiRoles();
  const { earlier, later, change, relative, percent, summary } = comparisonFigures(tick);
  const legendWidth = Math.min(136, width / 2 - uiSpace.md);
  const corner = tick.x <= width / 2 ? { right: 0, top: 0 }
    : { left: Math.min(38, tick.x - legendWidth - uiSpace.md), bottom: uiSpace.md };
  const title = comparisonTitle(tick.reps, perSide);
  const label = `${title}. ${summary}`;
  const row = (name: string, value: string, color: string, diamond: boolean) =>
    <View style={styles.compareRow}>
      <View style={styles.compareName}>
        <View style={[diamond ? { width: 8, height: 8, transform: [{ rotate: '45deg' }] } : uiMark.round(8), { backgroundColor: color }]} />
        <Text allowFontScaling={false} style={[text.meta, { color }]}>{name}</Text>
      </View>
      <Text allowFontScaling={false} style={[text.figureSmall, { color }]}>{value}</Text>
    </View>;
  return <View testID="rm-comparison" style={[styles.compare, { width: legendWidth }, corner]} pointerEvents="none"
    accessible accessibilityLabel={label} accessibilityLiveRegion="polite">
    <Text allowFontScaling={false} style={text.bodyStrong}>{title}</Text>
    {row('Earlier', earlier, roles.regimeOlder, false)}
    {row('Later', later, roles.regimeNewer, true)}
    <View style={[styles.compareRow, styles.compareDelta]}>
      <Text allowFontScaling={false} style={[text.figureSmall, { color: changeToneColourIn(roles, change.tone) }]}>{change.text}</Text>
      <Text allowFontScaling={false} style={[text.figureSmall, { color: changeToneColourIn(roles, relative.tone) }]}>{percent}</Text>
    </View>
  </View>;
}
