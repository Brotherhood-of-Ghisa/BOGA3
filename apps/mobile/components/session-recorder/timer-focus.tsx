import { useRef, useState } from 'react';
import {
  AccessibilityInfo, findNodeHandle, Modal, ScrollView, StyleSheet,
  Text, View, useWindowDimensions, type TextInstance, type ViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle } from 'react-native-svg';

import { ActionButton, IconButton, Screen, makeStyles, uiBorder, uiFonts, uiGeometry, uiSpace, uiTypography, useUiRoles, useUiText } from '@/components/ui';
import { MAX_REPEATING_TIMER_INTERVAL_SECONDS, MIN_REPEATING_TIMER_INTERVAL_SECONDS } from '@/src/preferences/model';
import {
  formatRestTimerSeconds, REPEATING_TIMER_PREPARATION_SEC, REPEATING_TIMER_STEP_SEC,
  REST_TIMER_STEP_SEC, type RestTimerView,
} from '@/src/session-recorder/rest-timer';

type ActiveTimerView = Exclude<RestTimerView, { status: 'idle' }>;

type Props = {
  view: ActiveTimerView;
  onAdjust: (deltaSec: number) => void;
  onPrimary: () => void;
  onReset: () => void;
};

/**
 * Fullscreen presentation of the host's live timer. Close, Back and accessibility
 * escape return to the strip. The store owns the countdown and cues.
 */
export function TimerFocus({ view, onAdjust, onPrimary, onReset }: Props) {
  const styles = useStyles();
  const text = useUiText();
  const [expanded, setExpanded] = useState(false);
  const trigger = useRef<ViewInstance>(null);
  const title = useRef<TextInstance>(null);
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const controlsHeight = uiGeometry.tapTarget + uiSpace.sm * 2 + uiBorder.width
    + uiTypography.lineHeight.xxl * 2
    + text.label.lineHeight + uiSpace.xs + text.figureHero.lineHeight + uiSpace.lg + uiBorder.width
    + uiGeometry.tapTarget + uiSpace.xl + uiGeometry.tapTarget + uiSpace.xl + uiSpace.lg
    + uiSpace.lg * 6;
  const diameter = Math.min(
    width - uiSpace.xxl,
    Math.max(uiGeometry.tapTarget * 4, height - insets.top - insets.bottom - controlsHeight),
    uiGeometry.tapTarget * 10,
  );
  const isRepeating = view.mode === 'repeating';
  const name = isRepeating ? 'Repeating' : 'Rest';
  const prefix = `${view.mode}-timer-focus`;
  const phase = focusPhase(view);
  const isPaused = isRepeating && view.isPaused;
  // iOS Text caches spoken labels when visible digits repeat; the existing View owns the label.
  const countdownLabel = view.status === 'completed'
    ? `Rest complete, ${view.formatted}`
    : `${phase || name}, ${view.formatted} remaining${isPaused ? ', paused' : ''}`;
  const primaryLabel = isRepeating ? (isPaused ? 'Resume' : 'Pause') : 'Restart';
  const close = () => setExpanded(false);

  return (
    <>
      <IconButton
        accessibilityLabel={`Expand ${view.mode} timer`}
        name="expand-chart"
        onPress={() => setExpanded(true)}
        ref={trigger}
        size="sm"
        testID={isRepeating ? 'repeating-timer-expand' : 'rest-timer-expand'}
      />
      <Modal
        animationType="slide"
        onDismiss={() => focus(trigger.current)}
        onRequestClose={close}
        onShow={() => focus(title.current)}
        presentationStyle="fullScreen"
        testID={`${prefix}-modal`}
        visible={expanded}>
        <Screen>
          <View
            accessibilityViewIsModal
            onAccessibilityEscape={close}
            style={[styles.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}
            testID={isRepeating ? 'repeating-timer-focus' : 'rest-timer-focus'}>
            <View style={styles.header}>
              <Text allowFontScaling={false} accessibilityRole="header" ref={title} style={text.sheetTitle}>{name}</Text>
              <IconButton accessibilityLabel={`Collapse ${view.mode} timer`} name="x" onPress={close} testID={isRepeating ? 'repeating-timer-focus-close' : 'rest-timer-focus-close'} />
            </View>
            <ScrollView contentContainerStyle={styles.body}>
              {phase ? (
                <Text adjustsFontSizeToFit allowFontScaling={false} minimumFontScale={0.5} numberOfLines={1} style={styles.phase} testID={isRepeating ? `${prefix}-round` : `${prefix}-status`}>{phase}</Text>
              ) : null}
              <View style={[styles.meter, { width: diameter, height: diameter }]} testID={`${prefix}-meter`}>
                <TimerRing diameter={diameter} view={view} testID={`${prefix}-progress`} />
                <View
                  accessible
                  accessibilityLabel={countdownLabel}
                  accessibilityLiveRegion="none"
                  style={styles.readout}
                  testID={`${prefix}-readout`}>
                  <Text
                    accessible={false}
                    accessibilityLiveRegion="none"
                    adjustsFontSizeToFit
                    allowFontScaling={false}
                    minimumFontScale={0.5}
                    numberOfLines={1}
                    style={[styles.countdown, { fontSize: Math.min(uiTypography.size.timer, diameter / 3.4), lineHeight: Math.min(uiTypography.lineHeight.timer, diameter / 3) }]}
                    testID={`${prefix}-countdown`}>
                    {view.formatted}
                  </Text>
                </View>
              </View>
              <FocusAdjustments diameter={diameter} onAdjust={onAdjust} prefix={prefix} view={view} />
              <View style={styles.primary}>
                <ActionButton accessibilityLabel={`${primaryLabel} ${view.mode} timer`} label={primaryLabel} onPress={onPrimary} size="large" testID={isRepeating ? `${prefix}-toggle` : `${prefix}-restart`} variant="primary" />
              </View>
              {isRepeating ? (
                <View style={styles.reset}>
                  <ActionButton accessibilityLabel="Reset repeating timer" label="Reset" onPress={onReset} size="large" testID="repeating-timer-focus-reset" variant="text" />
                </View>
              ) : null}
            </ScrollView>
          </View>
        </Screen>
      </Modal>
    </>
  );
}

function focusPhase(view: ActiveTimerView): string {
  if (view.mode === 'rest') return view.status === 'completed' ? 'Rest complete' : '';
  return view.round === 0 ? 'Get ready' : `Round ${view.round}`;
}

function FocusAdjustments({ diameter, onAdjust, prefix, view }: {
  diameter: number;
  onAdjust: (deltaSec: number) => void;
  prefix: string;
  view: ActiveTimerView;
}) {
  const styles = useStyles();
  const text = useUiText();
  const intervalSec = view.mode === 'repeating' ? view.intervalSec : undefined;
  const stepSec = view.mode === 'repeating' ? REPEATING_TIMER_STEP_SEC : REST_TIMER_STEP_SEC;
  const interval = intervalSec === undefined ? undefined : formatRestTimerSeconds(intervalSec);

  return (
    <View style={[styles.intervalRow, { width: diameter }]}>
      <View style={styles.intervalControl}>
        <ActionButton accessibilityLabel={`Subtract ${stepSec} seconds`} disabled={intervalSec !== undefined && intervalSec <= MIN_REPEATING_TIMER_INTERVAL_SECONDS} label={`−${stepSec}s`} onPress={() => onAdjust(-stepSec)} testID={`${prefix}-minus`} variant="outline" />
      </View>
      {interval ? (
        <View style={styles.interval}>
          <Text allowFontScaling={false} style={text.label}>Interval</Text>
          <Text accessibilityLabel={`Interval ${interval}`} allowFontScaling={false} style={text.figureHero} testID={`${prefix}-interval`}>{interval}</Text>
        </View>
      ) : null}
      <View style={styles.intervalControl}>
        <ActionButton accessibilityLabel={`Add ${stepSec} seconds`} disabled={intervalSec !== undefined && intervalSec >= MAX_REPEATING_TIMER_INTERVAL_SECONDS} label={`+${stepSec}s`} onPress={() => onAdjust(stepSec)} testID={`${prefix}-plus`} variant="outline" />
      </View>
    </View>
  );
}

function focus(node: ViewInstance | TextInstance | null) {
  const handle = findNodeHandle(node);
  if (typeof handle === 'number') AccessibilityInfo.setAccessibilityFocus(handle);
}

function TimerRing({ diameter, view, testID }: { diameter: number; view: ActiveTimerView; testID: string }) {
  const roles = useUiRoles();
  const stroke = uiSpace.sm;
  const radius = (diameter - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const duration = view.mode === 'rest' ? view.durationSec : view.round === 0 ? REPEATING_TIMER_PREPARATION_SEC : view.intervalSec;
  const remaining = Math.min(1, Math.max(0, view.remainingSec / duration));
  return (
    <Svg accessible={false} height={diameter} pointerEvents="none" style={StyleSheet.absoluteFill} width={diameter}>
      <Circle cx={diameter / 2} cy={diameter / 2} fill="none" r={radius} stroke={roles.rule} strokeWidth={stroke} />
      {remaining > 0 ? (
        <Circle cx={diameter / 2} cy={diameter / 2} fill="none" r={radius} rotation={-90} origin={`${diameter / 2}, ${diameter / 2}`} stroke={roles.accent} strokeDasharray={[circumference, circumference]} strokeDashoffset={circumference * (1 - remaining)} strokeLinecap="round" strokeWidth={stroke} testID={testID} />
      ) : null}
    </Svg>
  );
}

const useStyles = makeStyles((roles) => ({
  screen: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: uiSpace.lg, paddingVertical: uiSpace.sm, borderBottomWidth: uiBorder.width, borderBottomColor: roles.ruleSoft },
  body: { flexGrow: 1, alignItems: 'center', padding: uiSpace.lg, gap: uiSpace.lg },
  meter: { alignItems: 'center', justifyContent: 'center' },
  readout: { width: '80%', alignItems: 'center', gap: uiSpace.sm },
  phase: { alignSelf: 'stretch', textAlign: 'center', fontFamily: uiFonts.display.family, fontWeight: '800', fontSize: uiTypography.size.xxl * 2, lineHeight: uiTypography.lineHeight.xxl * 2, color: roles.ink },
  countdown: { alignSelf: 'stretch', textAlign: 'center', fontFamily: uiFonts.figure.family, fontWeight: '700', fontVariant: ['tabular-nums'], color: roles.ink },
  primary: { alignSelf: 'stretch' },
  reset: { marginTop: 'auto', paddingTop: uiSpace.lg, alignSelf: 'stretch' },
  intervalRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: uiSpace.sm, borderTopWidth: uiBorder.width, borderTopColor: roles.ruleSoft, paddingTop: uiSpace.lg },
  intervalControl: { width: '29%' },
  interval: { alignItems: 'center', gap: uiSpace.xs },
}));
