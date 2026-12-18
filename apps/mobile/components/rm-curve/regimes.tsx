import { useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { FigureText, uiMark, useUiRoles } from '@/components/ui';
import { useUiText, useUiTextTone } from '@/components/ui/text-roles';
import { formatOneRepMax } from '@/src/exercise-calculations/format';
import type { ExerciseDateFormat } from '@/src/preferences/model';
import type { RmCurveModel } from '@/src/rm-curve/model';
import type { RegimeAssessment, UncertaintyMethod } from '@/src/strength-regimes/assessment';
import { FIXED_REGIME_UNCERTAINTY } from '@/src/strength-regimes/fit';
import type { useRegimeAssessment } from '@/src/strength-regimes/use-assessment';
import { formatShortDate } from '@/src/utils/local-time';
import { RmCurveChart, periodColour } from './chart';
import { RmCurveDetails } from './details';
import { browseCurve, handleBrowseKey, indexCurve, type BrowseControls } from './navigation';
import { useCurveStyles } from './styles';

const LEGEND_DOT = 12;

/** Fitted amplitudes and observation-error scales; unsupported histories stay exploratory. */
export function RmRegimes({ model, result, method, controls, dateFormat }: {
  model: RmCurveModel; result: ReturnType<typeof useRegimeAssessment>; controls: BrowseControls;
  method: UncertaintyMethod; dateFormat: ExerciseDateFormat;
}) {
  const styles = useCurveStyles();
  const roles = useUiRoles();
  const text = useUiText();
  const tone = useUiTextTone();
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
    <View style={styles.browseArea} testID="rm-browse" onKeyDown={event => handleBrowseKey(event, nav)}>
      <RmCurveChart model={model} index={index} selectedId={point?.setId ?? null} onPick={pick} onMove={nav.move}
        reps={reps} onCompare={setReps}
        uncertainty={method === 'fixed' ? FIXED_REGIME_UNCERTAINTY : assessment?.uncertainty ?? null}
        curves={assessment?.curves ?? []} boundary={assessment?.boundary ?? null} />
      <RmCurveDetails controls={browse} nav={nav} dateFormat={dateFormat} perSide={factor === 2}
        fitted={point && period ? index.fitted.has(point.setId) : undefined}
        period={period} periodLabel={period ? periodLabel(period, assessment?.boundary ?? null, dateFormat) : undefined} />
    </View>
    {!assessment?.curves.length && <Text testID="rm-fit-state" accessibilityLiveRegion="polite" allowFontScaling={false} style={[text.body, tone.muted]}>
      {result === null ? 'Fitting curves' : result.limited ? 'Choose a shorter range' : result.error ? 'Fit unavailable' : assessment?.message}
    </Text>}
    {assessment ? <Text allowFontScaling={false} style={text.body}><FigureText>{`${assessment.sampledSessions} fitting sessions`}</FigureText></Text> : null}
    {assessment?.curves.map(curve => <View key={curve.period} style={styles.legend}>
      <View style={[uiMark.ring(periodColour(roles, curve.period), LEGEND_DOT), curve.period === 'newer' ? { borderRadius: 0, transform: [{ rotate: '45deg' }] } : null]} />
      <Text allowFontScaling={false} style={[text.body, styles.shrink, { color: periodColour(roles, curve.period) }]}>
        <FigureText>{`${periodLabel(curve.period, assessment.boundary, dateFormat)} · 1RM ${formatOneRepMax(curve.totalRm / factor)}${factor === 2 ? ' per side' : ''}`}</FigureText>
      </Text>
    </View>)}
  </>;
}

export function periodLabel(period: 'all' | 'older' | 'newer', boundary: number | null, dateFormat: ExerciseDateFormat) {
  return period === 'all' ? 'All dates' : `${period === 'older' ? 'Before' : 'From'} ${formatShortDate(new Date(boundary!), dateFormat)}`;
}

export function selectedPeriod(time: Date, assessment: RegimeAssessment | null | undefined) {
  if (!assessment?.curves.length) return undefined;
  return assessment.boundary === null ? 'all' as const : time.getTime() < assessment.boundary ? 'older' as const : 'newer' as const;
}
