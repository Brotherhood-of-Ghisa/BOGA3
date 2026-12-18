import { useRef } from 'react';
import { Pressable, Text, View, type KeyDownEvent, type ViewInstance } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Circle, Line, Polygon } from 'react-native-svg';
import { formatOneRepMaxDelta } from '@/components/stats/comparison-format';
import { changeToneColourIn, uiGeometry, uiMark, uiSpace, useUiRoles } from '@/components/ui';
import { useUiText } from '@/components/ui/text-roles';
import { formatOneRepMax } from '@/src/exercise-calculations/format';
import { axisLabel, PLOT_HEIGHT, type RepComparison } from './geometry';
import { movedSincePress } from './swipe';
import { useCurveStyles } from './styles';

type AxisProps = {
  ticks: RepComparison[];
  active?: RepComparison;
  onCompare: (reps: number | null) => void;
};

/** A separate touch strip keeps the numbered axis out of the plot pan and set hit test. */
export function RepAxis({ ticks, active, onCompare }: AxisProps) {
  const styles = useCurveStyles();
  const text = useUiText();
  const refs = useRef<(ViewInstance | null)[]>([]);
  const start = useRef<{ pageX: number; pageY: number } | null>(null);
  const spacing = ticks.length > 1 ? ticks[1].x - ticks[0].x : uiGeometry.tapTarget;
  const size = Math.min(spacing, uiGeometry.tapTarget);
  const selectAt = (x: number) => {
    const nearest = ticks.reduce((a, b) => Math.abs(a.x - x) <= Math.abs(b.x - x) ? a : b);
    onCompare(nearest.reps);
  };
  const pan = Gesture.Pan().runOnJS(true).maxPointers(1).activeOffsetX([-8, 8]).failOffsetY([-10, 10])
    .onStart(e => selectAt(e.x))
    .onUpdate(e => selectAt(e.x));
  const keyDown = (event: KeyDownEvent, i: number) => {
    const { key, ctrlKey, altKey, metaKey } = event.nativeEvent;
    if (ctrlKey || altKey || metaKey) return;
    const next = new Map([['ArrowLeft', i - 1], ['ArrowRight', i + 1], ['Home', 0], ['End', ticks.length - 1]]).get(key);
    if (next === undefined && key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    if (next === undefined) onCompare(null);
    else if (ticks[next]) {
      refs.current[next]?.focus();
      onCompare(ticks[next].reps);
    }
  };
  return <GestureDetector gesture={pan} touchAction="pan-y">
    <View style={styles.axis} testID="rm-compare-axis">
      {ticks.map((tick, i) => {
        const selected = tick === active;
        const label = axisLabel(tick.reps);
        return <Pressable ref={ref => { refs.current[i] = ref; }} key={tick.reps} testID={`rm-rep-${tick.reps}`}
          accessibilityRole="button" accessibilityLabel={`Compare ${tick.reps}RM`} accessibilityState={{ selected }}
          accessibilityValue={selected ? { text: comparisonFigures(tick).summary } : undefined}
          style={[styles.tick, { left: tick.x - size / 2, width: size }]} onKeyDown={e => keyDown(e, i)}
          onPressIn={({ nativeEvent: { pageX, pageY } }) => { start.current = { pageX, pageY }; }}
          onPress={event => {
            const moved = movedSincePress(start.current, event?.nativeEvent);
            start.current = null;
            if (!moved) onCompare(selected ? null : tick.reps);
          }}>
          {selected && <View style={styles.tickStem} />}
          <View style={[styles.tickFace, { width: Math.min(size - uiSpace.xs, label.length > 2 ? size : uiGeometry.compactControlHeight) },
            selected && styles.tickActive]}>
            <Text allowFontScaling={false} numberOfLines={1} adjustsFontSizeToFit style={[text.figureSmall, selected && styles.tickSelectedText]}>{label}</Text>
          </View>
        </Pressable>;
      })}
    </View>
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

/** Both changes use the unrounded predictions. Rounded zero is unsigned in each column. */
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
  const title = `${tick.reps}RM${perSide ? ' per side' : ''}`;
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
