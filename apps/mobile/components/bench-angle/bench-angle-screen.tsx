import { useIsFocused } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { ActionButton, Card, Icon, Notice, ScreenScroll, uiGeometry, uiSpace, uiTypography } from '@/components/ui';
import { useUiText, useUiTextTone } from '@/components/ui/text-roles';
import type { Reading } from '@/src/bench-angle/measurement';
import { useBenchAngle } from '@/src/bench-angle/use-bench-angle';

const placement = {
  calibrating: 'Lift your phone and place it screen up on the seat pad, with its top toward the head of the bench.',
  repositioning: 'Move your phone to the back pad. Keep it facing the same way.',
  measuring: 'Place your phone screen up, with its top toward the head of the bench.',
};

const status = {
  starting: 'Starting sensor…',
  measuring: 'Measuring',
  settling: 'Hold still',
  calibrating: 'Calibrating…',
};

function MeasurementCard({ reading }: { reading: Reading }) {
  const text = useUiText();
  const tone = useUiTextTone();
  return (
    <Card style={layout.card}>
      <Text allowFontScaling={false} style={[text.title, tone.muted, layout.center]}>
        {reading.phase === 'calibrating' ? 'On the seat pad' : 'On the back pad'}
      </Text>
      <View style={layout.figureSlot}>
        {reading.phase === 'repositioning' ? (
          <View style={layout.confirmation}>
            <Icon name="success" size="sm" />
            <Text allowFontScaling={false} style={text.bodyStrong}>Seat pad calibrated</Text>
          </View>
        ) : reading.degrees !== null ? (
          <Text
            allowFontScaling={false}
            accessibilityLabel={`${reading.degrees} degrees`}
            adjustsFontSizeToFit
            numberOfLines={1}
            style={[text.figureHero, layout.figure, layout.center]}
            testID="bench-angle-reading">
            {reading.degrees}°
          </Text>
        ) : null}
      </View>
      <View style={layout.statusSlot}>
        {reading.phase === 'held' ? (
          <Notice centered icon="success" message="Reading held" />
        ) : reading.phase !== 'repositioning' ? (
          <Text allowFontScaling={false} style={[text.bodyStrong, tone.muted, layout.center]}>{status[reading.phase]}</Text>
        ) : null}
      </View>
    </Card>
  );
}

function CalibrationControls({ reading, calibrate, clear }: {
  reading: Reading;
  calibrate: () => void;
  clear: () => void;
}) {
  const text = useUiText();
  const tone = useUiTextTone();
  if (reading.phase === 'starting') return null;
  if (reading.phase === 'calibrating') {
    return <ActionButton label="Cancel" variant="text" onPress={clear} />;
  }
  if (!reading.calibrated) {
    return <ActionButton label="Calibrate" variant="outline" onPress={calibrate} />;
  }
  return (
    <View style={layout.reference}>
      {reading.phase !== 'repositioning' && (
        <Text allowFontScaling={false} style={[text.body, tone.pageMuted, layout.center]}>Seat pad reference</Text>
      )}
      <ActionButton label="Clear calibration" variant="outline" onPress={clear} />
    </View>
  );
}

// The seat angle lives for this visit. A held back-pad reading always has
// priority over a sensor interruption until its display window has elapsed.
export function BenchAngleScreen() {
  const focused = useIsFocused();
  const { reading, problem, retry, calibrate, clearCalibration } = useBenchAngle(focused);
  const text = useUiText();
  const tone = useUiTextTone();
  const guidance = reading.phase === 'calibrating' || reading.phase === 'repositioning'
    ? placement[reading.phase] : placement.measuring;
  const problemVisible = problem !== null && reading.phase !== 'held';

  return (
    <ScreenScroll contentInsetAdjustmentBehavior="automatic" testID="bench-angle-screen">
      <View style={layout.guidance}>
        <Text allowFontScaling={false} style={[text.body, tone.page, layout.center]}>{guidance}</Text>
      </View>
      {problemVisible ? (
        <Notice
          icon="warning"
          live
          message={problem === 'unavailable' ? 'Motion sensor unavailable' : 'Motion readings stopped'}
          testID="bench-angle-sensor-notice"
          tone={problem === 'interrupted' ? 'danger' : 'neutral'}
        />
      ) : (
        <MeasurementCard reading={reading} />
      )}
      <View style={layout.actions}>
        {problemVisible ? (
          problem === 'interrupted' && <ActionButton label="Retry" variant="outline" onPress={retry} />
        ) : (
          <CalibrationControls reading={reading} calibrate={calibrate} clear={clearCalibration} />
        )}
      </View>
    </ScreenScroll>
  );
}

const layout = StyleSheet.create({
  center: { textAlign: 'center' },
  card: { gap: uiSpace.md, paddingHorizontal: uiSpace.lg, paddingTop: uiSpace.xl, paddingBottom: uiSpace.lg },
  guidance: {
    minHeight: 3 * uiTypography.lineHeight.base,
    justifyContent: 'center',
    paddingHorizontal: uiSpace.lg,
  },
  figureSlot: { minHeight: uiTypography.lineHeight.timer, justifyContent: 'center' },
  figure: { fontSize: uiTypography.size.timer, lineHeight: uiTypography.lineHeight.timer },
  statusSlot: { minHeight: uiGeometry.tapTarget, justifyContent: 'center' },
  confirmation: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: uiSpace.sm },
  actions: { alignItems: 'center', paddingTop: uiSpace.xs },
  reference: { alignItems: 'center', gap: uiSpace.sm },
});
