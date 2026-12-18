import { useId, useRef, useState } from 'react';
import { Platform, Pressable, Text, View, type ViewInstance } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Svg, { Circle, ClipPath, Defs, Ellipse, G, Line, Polyline, RadialGradient, Rect, Stop, Text as SvgText } from 'react-native-svg';
import { uiMark } from '@/components/ui/marks';
import { useUiText, useUiTextTone } from '@/components/ui/text-roles';
import type { UiRoles } from '@/components/ui/theme';
import { useUiRoles } from '@/components/ui/theme-context';
import { uiGeometry, uiSpace } from '@/components/ui/tokens';
import type { ObservationUncertainty, RegimeCurve } from '@/src/strength-regimes/assessment';
import { FIXED_REGIME_UNCERTAINTY } from '@/src/strength-regimes/fit';
import type { RmCurveModel } from '@/src/rm-curve/model';
import type { CurveIndex, CurveNavigation } from './navigation';
import { ComparisonLegend, RepAxis, RepGuide } from './comparison';
import { curveSwipe, movedSincePress } from './swipe';
import { useCurveStyles } from './styles';
import { axisLabel, curveGeometry, pointsAt, PLOT_HEIGHT } from './geometry';

export const periodColour = (roles: UiRoles, period: RegimeCurve['period']) => period === 'newer' ? roles.regimeNewer : roles.regimeOlder;

export function PeriodMark({ period }: { period: RegimeCurve['period'] }) {
  const roles = useUiRoles();
  return <View style={[uiMark.ring(periodColour(roles, period), uiSpace.md),
    period === 'newer' ? { borderRadius: 0, transform: [{ rotate: '45deg' }] } : null]} />;
}

/** Exact coordinates; complete-session date partitions share curve and point identity. */
export function RmCurveChart({ model, selectedId, onPick, index, onMove, reps, onCompare, curves = [], boundary = null, uncertainty = FIXED_REGIME_UNCERTAINTY }: {
  reps?: number | null; onCompare?: (reps: number | null) => void;
  index?: CurveIndex; onMove?: CurveNavigation['move'];
  curves?: RegimeCurve[]; boundary?: number | null;
  uncertainty?: ObservationUncertainty | null;
  model: RmCurveModel; selectedId: string | null; onPick: (ids: string[]) => void;
}) {
  const roles = useUiRoles();
  const text = useUiText();
  const textTone = useUiTextTone();
  // An axis tick is a legend: the micro-label, faint, drawn by the SVG's own text
  // props (`design-language.md` §3).
  const TICK = {
    fill: textTone.faint.color, fontFamily: text.label.fontFamily, fontWeight: text.label.fontWeight,
    fontSize: text.label.fontSize, letterSpacing: text.label.letterSpacing,
  };
  const [width, setWidth] = useState(300);
  const haloId = useId();
  const host = useRef<ViewInstance | null>(null);
  const start = useRef<{ pageX: number; pageY: number } | null>(null);
  const plot = curveGeometry(model, width, curves, uncertainty, { index, active: reps });
  const perSide = model.definition.loadInputMode === 'per_side_load';
  const compare = curves.length === 2 ? onCompare : undefined;
  const comparison = plot.comparisons.find(t => t.reps === reps);
  const colours = { neutral: roles.inkMuted, older: periodColour(roles, 'older'), newer: periodColour(roles, 'newer') };
  const marks = plot.points.map((p, index) => {
    const newer = boundary !== null && model.observations[index].completedAt.getTime() >= boundary;
    const tone = boundary === null && !curves.length ? 'neutral' : newer ? 'newer' : 'older';
    const radius = (newer ? 5 : 4) + (p.ids.length > 1 ? 1 : 0);
    return { ...p, newer, tone, radius, colour: colours[tone] };
  });
  const cursor = marks.find(p => p.id === selectedId);
  const selected = comparison ? undefined : cursor;
  // Keep the scale steady. The readout still carries the exact load beside a nearby grid label.
  const loads = selected && plot.yTicks.every(load => Math.abs(plot.y(load) - selected.y) >= text.label.lineHeight)
    ? [...plot.yTicks, selected.load] : plot.yTicks;
  const activate = () => onPick(cursor?.ids ?? plot.points[0]?.ids ?? []);
  // Keep the selected set on top. Otherwise a coincident hollow mark mustn't hide a fit input.
  const priority = (p: typeof marks[number]) => p === selected ? 2 : Number(p.fitted);
  marks.sort((a, b) => priority(a) - priority(b));
  const left = plot.x(plot.minReps), top = compare ? uiSpace.sm : plot.y(plot.maxLoad);
  const bottom = compare ? PLOT_HEIGHT - uiSpace.md : plot.y(plot.minLoad);
  return <>
    <View>
      <GestureDetector gesture={curveSwipe(onMove)} touchAction="pan-y">
        <Pressable ref={host} testID="rm-curve-plot" accessibilityRole="button"
          accessibilityLabel={`${model.observations.length} observed sets. RIR0-equivalent repetitions versus load. The selected halo shows modelled spread in RIR and load.`}
          accessibilityHint="Activate again for another set at this point. Swipe horizontally or use the arrows below to browse by point or date."
          onLayout={event => {
            const measured = event.nativeEvent.layout.width;
            if (measured > 0 && measured !== width) {
              setWidth(measured);
              if (comparison) onCompare?.(null);
            }
          }}
          onAccessibilityTap={activate}
          onPressIn={({ nativeEvent: { pageX, pageY } }) => { start.current = { pageX, pageY }; }}
          onPress={event => {
            // A browser can deliver a click after the pan already advanced the selection.
            const moved = movedSincePress(start.current, event.nativeEvent);
            start.current = null;
            if (moved) return;
            const x = event.nativeEvent?.locationX, y = event.nativeEvent?.locationY;
            const mouse = event.nativeEvent as { clientX?: number; clientY?: number };
            const clientX = mouse?.clientX ?? NaN, clientY = mouse?.clientY ?? NaN;
            // Mouse page coordinates drift when the document scrolls; measure in the viewport.
            if (Platform.OS === 'web' && host.current && Number.isFinite(clientX) && Number.isFinite(clientY)) {
              host.current.measureInWindow((left, top) => onPick(pointsAt(plot, clientX - left, clientY - top, uiGeometry.tapTarget)));
              return;
            }
            if (Number.isFinite(x) && Number.isFinite(y)) { onPick(pointsAt(plot, x, y, uiGeometry.tapTarget)); return; }
            activate();
          }}>
          <Svg pointerEvents="none" width={width} height={PLOT_HEIGHT} accessible={false}>
            <Defs>
              <ClipPath id={`${haloId}-clip`}>
                <Rect x={left} y={top} width={plot.innerWidth} height={bottom - top} />
              </ClipPath>
              {Object.entries(colours).map(([tone, colour]) => <RadialGradient key={tone} id={`${haloId}-${tone}`}>
                <Stop offset="0" stopColor={colour} stopOpacity={0.5} />
                <Stop offset="0.5" stopColor={colour} stopOpacity={0.25} />
                <Stop offset="1" stopColor={colour} stopOpacity={0} />
              </RadialGradient>)}
            </Defs>
            {plot.yTicks.map(load => <Line key={load} x1={left} x2={plot.x(plot.maxReps)}
              y1={plot.y(load)} y2={plot.y(load)} stroke={roles.ruleSoft} />)}
            {loads.map(load => <SvgText key={load} x={left - uiSpace.xs} y={plot.y(load) + uiSpace.xs}
              textAnchor="end" {...TICK} fill={load === selected?.load ? roles.ink : TICK.fill}>{axisLabel(load)}</SvgText>)}
            <G clipPath={`url(#${haloId}-clip)`}>
              {selected && <Polyline points={`${left},${selected.y} ${selected.x},${selected.y} ${selected.x},${plot.y(plot.minLoad)}`}
                stroke={roles.inkFaint} strokeDasharray="2 4" fill="none" opacity={0.6} />}
              {plot.lines.map(line => <Polyline key={line.period} testID={`rm-fit-${line.period}`} points={line.line} fill="none"
                stroke={periodColour(roles, line.period)} strokeWidth={2} strokeDasharray={line.period === 'newer' ? '6 4' : undefined} opacity={line.opacity} />)}
              {selected?.halo && <Ellipse testID={`rm-halo-${selected.id}`} cx={selected.x} cy={selected.y}
                rx={selected.radius + selected.halo.rx} ry={selected.radius + selected.halo.ry} fill={`url(#${haloId}-${selected.tone})`} />}
            </G>
            <G opacity={comparison ? 0.5 : 1}>
              {marks.map(({ id, x, y, radius: r, newer, fitted, colour }) => {
                const props = { testID: `rm-point-${id}`, fill: fitted ? colour : roles.surface, stroke: colour, strokeWidth: fitted ? 0 : 1.5 };
                return newer ? <Polyline key={id} {...props} points={`${x},${y - r} ${x + r},${y} ${x},${y + r} ${x - r},${y} ${x},${y - r}`} />
                  : <Circle key={id} {...props} cx={x} cy={y} r={r} />;
              })}
            </G>
            {comparison && <RepGuide tick={comparison} y={plot.y} />}
            {selected && <Polyline testID="rm-selection-caret"
              points={`${selected.x - 4},${selected.y - 15} ${selected.x},${selected.y - 11} ${selected.x + 4},${selected.y - 15}`}
              fill="none" stroke={roles.ink} strokeWidth={2} />}
          </Svg>
        </Pressable>
      </GestureDetector>
      {comparison && <ComparisonLegend tick={comparison} width={width} perSide={perSide} />}
    </View>
    <RepAxis plot={plot} perSide={perSide} selected={selected?.reps} active={comparison} onCompare={compare} />
    <ChartKey hasFit={curves.length > 0} />
  </>;
}

function ChartKey({ hasFit }: { hasFit: boolean }) {
  const styles = useCurveStyles();
  const text = useUiText();
  const roles = useUiRoles();
  return <View style={styles.dates}>
    <Text allowFontScaling={false} style={text.label}>REPS + RIR</Text>
    {hasFit && <View style={styles.legend}>
      <View style={[uiMark.round(9), { backgroundColor: roles.inkMuted }]} />
      <Text allowFontScaling={false} style={text.label}>In fit</Text>
      <View style={uiMark.ring(roles.inkMuted, 9, 2)} />
      <Text allowFontScaling={false} style={text.label}>Other sets</Text>
    </View>}
  </View>;
}
