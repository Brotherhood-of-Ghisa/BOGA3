import { useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { FigureText, uiSpace, uiTypography, useUiRoles } from '@/components/ui';
import { useUiText, useUiTextTone } from '@/components/ui/text-roles';
import { formatOneRepMax } from '@/src/exercise-calculations/format';
import type { ExerciseDateFormat } from '@/src/preferences/model';
import type { RmCurveModel } from '@/src/rm-curve/model';
import type { CurveMode, RegimeAssessment, UncertaintyMethod } from '@/src/strength-regimes/assessment';
import { FIXED_REGIME_UNCERTAINTY } from '@/src/strength-regimes/fit';
import type { useRegimeAssessment } from '@/src/strength-regimes/use-assessment';
import { formatCompactDate, formatCompactDateRange, formatShortDate } from '@/src/utils/local-time';
import { RmCurveHelp } from './help';
import { RmCurveChart, PeriodMark, periodColour } from './chart';
import { RmCurveDetails } from './details';
import { browseCurve, handleBrowseKey, indexCurve, type BrowseControls } from './navigation';
import { useCurveStyles } from './styles';

type SummaryProps = {
  model: RmCurveModel; result: ReturnType<typeof useRegimeAssessment>; mode: CurveMode; dateFormat: ExerciseDateFormat;
};

/** Keep a row for each requested curve while the asynchronous fit is pending. */
function FitSummary({ model, result, mode, dateFormat }: SummaryProps) {
  const styles = useCurveStyles();
  const roles = useUiRoles();
  const text = useUiText();
  const tone = useUiTextTone();
  const assessment = result?.data;
  const points = model.observations;
  const first = points.at(-1)!.completedAt, last = points[0].completedAt;
  const factor = model.definition.loadInputMode === 'per_side_load' ? 2 : 1;
  const minHeight = mode === 'two' ? 2 * uiTypography.lineHeight.base + uiSpace.xs : uiTypography.lineHeight.base;
  return <>
    <View style={styles.summary}>
      <View style={[styles.dates, styles.heading]}>
        <RmCurveHelp />
        {assessment && <Text allowFontScaling={false} style={[text.bodyStrong, tone.muted]}>
          <FigureText>{`${assessment.sampledSessions} fitting ${assessment.sampledSessions === 1 ? 'session' : 'sessions'}`}</FigureText>
        </Text>}
      </View>
      <Text allowFontScaling={false} style={text.meta} accessibilityLabel={`${formatShortDate(first, dateFormat)} to ${formatShortDate(last, dateFormat)}`}>
        <FigureText>{formatCompactDateRange(first, last, dateFormat)}</FigureText>
      </Text>
      <View style={{ minHeight, gap: uiSpace.xs }}>
        {!assessment?.curves.length && <Text testID="rm-fit-state" accessibilityLiveRegion="polite" allowFontScaling={false} style={[text.body, tone.muted]}>
          {result === null ? 'Fitting curves' : result.limited ? 'Choose a shorter range' : result.error ? 'Fit unavailable' : assessment?.message}
        </Text>}
        {assessment?.curves.map(curve => {
          const label = periodLabel(curve.period, assessment.boundary, dateFormat);
          const value = `1RM ${formatOneRepMax(curve.totalRm / factor)}${factor === 2 ? ' per side' : ''}`;
          const color = periodColour(roles, curve.period);
          return <View key={curve.period} style={styles.legend} accessible accessibilityLabel={`${label.spoken} · ${value}`}>
            <PeriodMark period={curve.period} />
            <Text allowFontScaling={false} style={[text.body, styles.shrink, { color }]}><FigureText>{label.visible}</FigureText></Text>
            <Text allowFontScaling={false} style={[text.bodyStrong, styles.periodValue, { color }]}><FigureText strong>{value}</FigureText></Text>
          </View>;
        })}
      </View>
    </View>
    <Text allowFontScaling={false} style={text.label}>LOAD{points.some(p => p.loadKg !== p.weightKg) ? ' (WITH DATED BODYWEIGHT)' : ''}{factor === 2 ? ' · PER SIDE' : ''}</Text>
  </>;
}

/** Fitted amplitudes and observation-error scales; unsupported histories stay exploratory. */
export function RmRegimes({ model, result, mode, method, controls, dateFormat }: SummaryProps & {
  controls: BrowseControls; method: UncertaintyMethod;
}) {
  const styles = useCurveStyles();
  const assessment = result?.data;
  const index = useMemo(() => indexCurve(model), [model]);
  // Comparing fitted values borrows the chart highlight, never the logged-set cursor.
  const [reps, setReps] = useState<number | null>(null);
  if (reps !== null && assessment?.curves.length !== 2) setReps(null);
  const { point } = controls;
  const browse: BrowseControls = {
    ...controls,
    onSelect: id => { setReps(null); controls.onSelect(id); },
    onOrder: order => { setReps(null); controls.onOrder(order); },
  };
  const nav = browseCurve(index, browse);
  const period = point ? selectedPeriod(point.completedAt, assessment) : undefined;
  const pick = (ids: string[]) => {
    if (!ids.length) return setReps(null);
    browse.onSelect(ids[((point ? ids.indexOf(point.setId) : -1) + 1) % ids.length]);
  };
  const factor = model.definition.loadInputMode === 'per_side_load' ? 2 : 1;
  return <>
    <FitSummary model={model} result={result} mode={mode} dateFormat={dateFormat} />
    <View style={styles.browseArea} testID="rm-browse" onKeyDown={event => handleBrowseKey(event, nav)}>
      <RmCurveChart model={model} index={index} selectedId={point?.setId ?? null} onPick={pick} onMove={nav.move}
        reps={reps} onCompare={setReps}
        uncertainty={method === 'fixed' ? FIXED_REGIME_UNCERTAINTY : assessment?.uncertainty ?? null}
        curves={assessment?.curves ?? []} boundary={assessment?.boundary ?? null} />
      <RmCurveDetails controls={browse} nav={nav} dateFormat={dateFormat} perSide={factor === 2}
        fitted={point && period ? index.fitted.has(point.setId) : undefined}
        period={period} periodLabel={period ? periodLabel(period, assessment?.boundary ?? null, dateFormat) : undefined} />
    </View>
  </>;
}

export function periodLabel(period: 'all' | 'older' | 'newer', boundary: number | null, dateFormat: ExerciseDateFormat) {
  if (period === 'all' || boundary === null) return { visible: 'All dates', spoken: 'All dates' };
  const prefix = period === 'older' ? 'Before' : 'From';
  const date = new Date(boundary);
  return { visible: `${prefix} ${formatCompactDate(date, dateFormat)}`, spoken: `${prefix} ${formatShortDate(date, dateFormat)}` };
}

export function selectedPeriod(time: Date, assessment: RegimeAssessment | null | undefined) {
  if (!assessment?.curves.length) return undefined;
  return assessment.boundary === null ? 'all' as const : time.getTime() < assessment.boundary ? 'older' as const : 'newer' as const;
}
