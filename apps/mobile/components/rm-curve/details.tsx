import { Text, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { FigureText, IconButton, SegmentedControl, uiSpace, useUiRoles } from '@/components/ui';
import { useUiText, useUiTextTone } from '@/components/ui/text-roles';
import { formatOneRepMax, formatWeight } from '@/src/exercise-calculations/format';
import type { ExerciseDateFormat } from '@/src/preferences/model';
import type { RmCurveObservation } from '@/src/rm-curve/model';
import { NO_GYM_LABEL } from '@/src/utils/gym-scope-route';
import { formatCompactDate, formatShortDate } from '@/src/utils/local-time';
import { PeriodMark, periodColour } from './chart';
import type { BrowseControls, CurveNavigation } from './navigation';
import { curveSwipe } from './swipe';
import { useCurveStyles } from './styles';

export function setDescription(point: RmCurveObservation, dateFormat: ExerciseDateFormat) {
  const unit = point.loadContext.loadInputMode === 'per_side_load' ? ' per side' : '';
  return `${formatShortDate(point.completedAt, dateFormat)} · block ${point.blockOrder + 1}, set ${point.setOrder + 1}. ` +
    `${point.reps} reps, RIR ${point.rir}, ${point.equivalentReps} equivalent reps. ` +
    `Load ${formatWeight(point.loadKg)}${unit}, Weight ${formatWeight(point.weightKg)}${unit}, 1RM ${formatOneRepMax(point.existingOneRepMax)}${unit}. ${point.gymName ?? NO_GYM_LABEL}.`;
}

type DetailProps = {
  controls: BrowseControls; nav: CurveNavigation; dateFormat: ExerciseDateFormat; perSide: boolean;
  period?: 'all' | 'older' | 'newer'; periodLabel?: { visible: string; spoken: string }; fitted?: boolean;
};

function PointStepper({ controls: { order, point }, nav, perSide }: DetailProps) {
  const styles = useCurveStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  const byPoint = order === 'point';
  const name = byPoint ? 'Point' : 'Set';
  const overlap = byPoint && nav.here.length > 1 ? ` · Set ${nav.local + 1} of ${nav.here.length}` : '';
  const position = point ? `${name} ${nav.position + 1} of ${nav.count}${overlap}`
    : `${nav.count} ${name.toLowerCase()}${nav.count === 1 ? '' : 's'}`;
  return <View style={styles.stepper}>
    <IconButton framed name="chevron-left" accessibilityLabel={byPoint ? 'Previous set' : 'Older set'}
      testID="rm-browse-prev" disabled={nav.previous === undefined} onPress={() => nav.move(-1)} />
    <GestureDetector gesture={curveSwipe(nav.move)} touchAction="pan-y">
      <View testID="rm-browse-readout" style={styles.readout}>
        <Text testID="rm-browse-position" accessibilityLiveRegion="polite" allowFontScaling={false} style={[text.bodyStrong, styles.center]}>
          <FigureText strong>{position}</FigureText>
        </Text>
        {point && <Text allowFontScaling={false} style={[text.body, tone.muted, styles.center]}>
          <FigureText>{`Reps + RIR ${point.equivalentReps} · Load ${formatWeight(point.loadKg)}${perSide ? ' per side' : ''}`}</FigureText>
        </Text>}
      </View>
    </GestureDetector>
    <IconButton framed name="chevron-right" accessibilityLabel={byPoint ? 'Next set' : 'Newer set'}
      testID="rm-browse-next" disabled={nav.next === undefined} onPress={() => nav.move(1)} />
  </View>;
}

export function RmCurveDetails(props: DetailProps) {
  const { controls: { point, order, onOrder }, dateFormat, perSide, period, periodLabel } = props;
  const styles = useCurveStyles();
  const roles = useUiRoles();
  const text = useUiText();
  const tone = useUiTextTone();
  return <View style={styles.browser} testID={point ? 'rm-curve-details' : undefined}>
    <View style={styles.toggle}>
      <SegmentedControl layout="inline" density="compact" hitSlop={uiSpace.md}
        testIDPrefix="rm-order" accessibilityLabel="Browse sets" value={order} onChange={onOrder}
        options={[{ value: 'point', label: 'By point' }, { value: 'date', label: 'By date' }]} />
    </View>
    <PointStepper {...props} />
    {point && <View style={styles.setDetail}>
      <View style={styles.dates}>
        <Text allowFontScaling={false} style={[text.body, styles.shrink]}
          accessibilityLabel={`${formatShortDate(point.completedAt, dateFormat)} · block ${point.blockOrder + 1}, set ${point.setOrder + 1}`}>
          <FigureText>{`${formatCompactDate(point.completedAt, dateFormat)} · block ${point.blockOrder + 1}, set ${point.setOrder + 1}`}</FigureText></Text>
        <Text allowFontScaling={false} style={[text.body, tone.muted, styles.shrink]}>{point.gymName ?? NO_GYM_LABEL}</Text>
      </View>
      {period && periodLabel && <View style={styles.legend}>
        <PeriodMark period={period} />
        <Text testID="rm-selected-period" allowFontScaling={false} style={[text.body, styles.shrink, { color: periodColour(roles, period) }]}
          accessibilityLabel={`${periodLabel.spoken} · ${props.fitted ? 'In fit' : 'Other'}`}>
          <FigureText>{`${periodLabel.visible} · ${props.fitted ? 'In fit' : 'Other'}`}</FigureText>
        </Text>
      </View>}
      <View style={styles.metrics}>
        <View style={styles.metric}><Text allowFontScaling={false} style={text.label}>REPS / RIR</Text><Text allowFontScaling={false} style={text.figure}>{point.reps} / {point.rir}</Text></View>
        <View style={styles.metric}><Text allowFontScaling={false} style={text.label}>{perSide ? 'WEIGHT / 1RM · PER SIDE' : 'WEIGHT / 1RM'}</Text>
          <Text allowFontScaling={false} style={text.figure}>{formatWeight(point.weightKg)} / {formatOneRepMax(point.existingOneRepMax)}</Text></View>
      </View>
    </View>}
  </View>;
}
