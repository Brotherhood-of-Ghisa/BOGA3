import { useRef, useState, type ReactNode, type RefObject } from 'react';
import {
  AccessibilityInfo, findNodeHandle, Modal, ScrollView, StyleSheet,
  Text, View, useWindowDimensions, type TextInstance, type ViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle } from 'react-native-svg';

import { TimerSprite } from '@/components/sprites/timer-sprite';
import { TechniqueVideoModalCover } from '@/components/technique-video/playback-context';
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
 * Fullscreen presentation of the host's live timer. Closing returns to the
 * strip while the workout store continues to own the countdown and cues.
 */
export function TimerFocus({ view, onAdjust, onPrimary, onReset }: Props) {
  const [expanded, setExpanded] = useState(false);
  const trigger = useRef<ViewInstance>(null);
  const isRepeating = view.mode === 'repeating';
  const name = isRepeating ? 'Repeating' : 'Rest';
  const phase = isRepeating ? (view.round === 0 ? 'Get ready' : `Round ${view.round}`) : undefined;
  const isPaused = isRepeating && view.isPaused;
  const countdownLabel = view.status === 'completed'
    ? `Rest complete, ${view.formatted}`
    : `${phase ?? name}, ${view.formatted} remaining${isPaused ? ', paused' : ''}`;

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
      <TimerFocusModal
        sprite={(size) => <TimerSprite size={size} testID={isRepeating ? 'repeating-timer-focus-sprite' : 'rest-timer-focus-sprite'} view={view} />}
        controls={{
          adjust: onAdjust,
          close: () => setExpanded(false),
          primary: onPrimary,
          reset: isRepeating ? onReset : undefined,
        }}
        returnFocus={trigger}
        visible={expanded}
        display={{
          title: name,
          timerLabel: `${view.mode} timer`,
          testID: isRepeating ? 'repeating-timer-focus' : 'rest-timer-focus',
          closeLabel: 'Collapse',
          phase,
          countdownLabel,
          remainingSec: view.remainingSec,
          ringDurationSec: isRepeating
            ? (view.round === 0 ? REPEATING_TIMER_PREPARATION_SEC : view.intervalSec)
            : view.durationSec,
          adjustment: isRepeating ? {
            label: 'Interval',
            durationSec: view.intervalSec,
            minSec: MIN_REPEATING_TIMER_INTERVAL_SECONDS,
            maxSec: MAX_REPEATING_TIMER_INTERVAL_SECONDS,
            stepSec: REPEATING_TIMER_STEP_SEC,
          } : { stepSec: REST_TIMER_STEP_SEC },
          primaryLabel: isRepeating ? (isPaused ? 'Resume' : 'Pause') : 'Restart',
          primaryID: isRepeating ? 'toggle' : 'restart',
        }}
      />
    </>
  );
}

type FocusAdjustment = {
  stepSec: number;
  label?: string;
  durationSec?: number;
  minSec?: number;
  maxSec?: number;
  locked?: boolean;
};

type FocusDisplay = {
  title: string;
  timerLabel: string;
  testID: string;
  closeLabel: string;
  phase?: string;
  countdownLabel: string;
  remainingSec: number;
  ringDurationSec: number;
  adjustment: FocusAdjustment;
  primaryLabel: string;
  primaryID: string;
};

// The ring's diameter from which its sprite draws at 96 pt rather than 64.
const FULL_SPRITE_RING = 300;

export function TimerFocusModal({ controls, display, visible, returnFocus, sprite }: {
  controls: { adjust: (deltaSec: number) => void; close: () => void; primary: () => void; reset?: () => void };
  display: FocusDisplay;
  visible: boolean;
  returnFocus: RefObject<ViewInstance | null>;
  // The workout timer's sprite (`timerClip`) at a size for the ring, under its digits.
  sprite?: (size: number) => ReactNode;
}) {
  const styles = useStyles();
  const text = useUiText();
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
  const { testID: prefix } = display;

  return (
    <Modal
      animationType="slide"
      onDismiss={() => focus(returnFocus.current)}
      onRequestClose={controls.close}
      onShow={() => focus(title.current)}
      presentationStyle="fullScreen"
      testID={`${prefix}-modal`}
      visible={visible}>
      <Screen>
        <TechniqueVideoModalCover />
        <View
          accessibilityViewIsModal
          onAccessibilityEscape={controls.close}
          style={[styles.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}
          testID={prefix}>
          <View style={styles.header}>
            <Text allowFontScaling={false} accessibilityRole="header" ref={title} style={text.sheetTitle}>{display.title}</Text>
            <IconButton accessibilityLabel={`${display.closeLabel} ${display.timerLabel}`} name="x" onPress={controls.close} testID={`${prefix}-close`} />
          </View>
          <ScrollView contentContainerStyle={styles.body}>
            {display.phase ? (
              <Text adjustsFontSizeToFit allowFontScaling={false} minimumFontScale={0.5} numberOfLines={1} style={styles.phase} testID={`${prefix}-round`}>{display.phase}</Text>
            ) : null}
            <View style={[styles.meter, { width: diameter, height: diameter }]} testID={`${prefix}-meter`}>
              <TimerRing diameter={diameter} fraction={display.remainingSec / display.ringDurationSec} testID={`${prefix}-progress`} />
              <View
                accessible
                accessibilityLabel={display.countdownLabel}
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
                  {formatRestTimerSeconds(display.remainingSec)}
                </Text>
              </View>
              {sprite ? (
                <View pointerEvents="none" style={[styles.sprite, { bottom: diameter / 9 }]}>
                  {sprite(diameter >= FULL_SPRITE_RING ? 96 : 64)}
                </View>
              ) : null}
            </View>
            <FocusAdjustments adjustment={display.adjustment} diameter={diameter} onAdjust={controls.adjust} prefix={prefix} />
            <View style={styles.primary}>
              <ActionButton accessibilityLabel={`${display.primaryLabel} ${display.timerLabel}`} label={display.primaryLabel} onPress={controls.primary} size="large" testID={`${prefix}-${display.primaryID}`} variant="primary" />
            </View>
            {controls.reset ? (
              <View style={styles.reset}>
                <ActionButton accessibilityLabel={`Reset ${display.timerLabel}`} label="Reset" onPress={controls.reset} size="large" testID={`${prefix}-reset`} variant="text" />
              </View>
            ) : null}
          </ScrollView>
        </View>
      </Screen>
    </Modal>
  );
}

function FocusAdjustments({ adjustment, diameter, onAdjust, prefix }: {
  adjustment: FocusAdjustment;
  diameter: number;
  onAdjust: (deltaSec: number) => void;
  prefix: string;
}) {
  const styles = useStyles();
  const text = useUiText();
  const { durationSec, label, locked, maxSec, minSec, stepSec } = adjustment;
  const duration = durationSec === undefined ? undefined : formatRestTimerSeconds(durationSec);

  return (
    <View style={[styles.intervalRow, { width: diameter }]}>
      <View style={styles.intervalControl}>
        <ActionButton accessibilityLabel={`Subtract ${stepSec} seconds`} disabled={locked || (durationSec !== undefined && minSec !== undefined && durationSec <= minSec)} label={`−${stepSec}s`} onPress={() => onAdjust(-stepSec)} testID={`${prefix}-minus`} variant="outline" />
      </View>
      {duration ? (
        <View style={styles.interval}>
          <Text allowFontScaling={false} style={text.label}>{label}</Text>
          <Text accessibilityLabel={`${label} ${duration}`} allowFontScaling={false} style={text.figureHero} testID={`${prefix}-interval`}>{duration}</Text>
        </View>
      ) : null}
      <View style={styles.intervalControl}>
        <ActionButton accessibilityLabel={`Add ${stepSec} seconds`} disabled={locked || (durationSec !== undefined && maxSec !== undefined && durationSec >= maxSec)} label={`+${stepSec}s`} onPress={() => onAdjust(stepSec)} testID={`${prefix}-plus`} variant="outline" />
      </View>
    </View>
  );
}

function focus(node: ViewInstance | TextInstance | null) {
  const handle = findNodeHandle(node);
  if (typeof handle === 'number') AccessibilityInfo.setAccessibilityFocus(handle);
}

function TimerRing({ diameter, fraction, testID }: { diameter: number; fraction: number; testID: string }) {
  const roles = useUiRoles();
  const stroke = uiSpace.sm;
  const radius = (diameter - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const remaining = Math.min(1, Math.max(0, fraction));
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
  sprite: { position: 'absolute', alignSelf: 'center' },
  readout: { width: '80%', alignItems: 'center', gap: uiSpace.sm },
  phase: { alignSelf: 'stretch', textAlign: 'center', fontFamily: uiFonts.display.family, fontWeight: '800', fontSize: uiTypography.size.xxl * 2, lineHeight: uiTypography.lineHeight.xxl * 2, color: roles.ink },
  countdown: { alignSelf: 'stretch', textAlign: 'center', fontFamily: uiFonts.figure.family, fontWeight: '700', fontVariant: ['tabular-nums'], color: roles.ink },
  primary: { alignSelf: 'stretch' },
  reset: { marginTop: 'auto', paddingTop: uiSpace.lg, alignSelf: 'stretch' },
  intervalRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: uiSpace.sm, borderTopWidth: uiBorder.width, borderTopColor: roles.ruleSoft, paddingTop: uiSpace.lg },
  intervalControl: { width: '29%' },
  interval: { alignItems: 'center', gap: uiSpace.xs },
}));
