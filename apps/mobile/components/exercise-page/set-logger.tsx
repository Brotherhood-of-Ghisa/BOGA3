import { formatOneRepMax, formatVolume } from '@/src/exercise-calculations/format';
import { forwardRef } from 'react';
import { Pressable, Text, type TextInputInstance, View } from 'react-native';

import type { LoadContext } from '@/src/exercise-calculations/load-metrics';
import { canonicalizeWeightForReps } from '@/src/exercise-calculations/set-semantics';
import { MAX_SET_DURATION_SEC, parseSetDuration } from '@/src/exercise-calculations/parse';
import { Notice } from '@/components/ui/notice';
import { useTechniqueVideo } from '@/components/technique-video/playback-context';
import { FigureText } from '@/components/ui/figure-text';
import { Icon } from '@/components/ui/icon';
import { uiMark } from '@/components/ui/marks';
import { useUiText, useUiTextTone } from '@/components/ui/text-roles';
import { makeStyles } from '@/components/ui/theme-context';
import {
  uiBorder,
  uiGeometry,
  uiSpace,
} from '@/components/ui/tokens';
import type { SessionSetTypeValue } from '@/src/data/set-types';
import {
  canCommitLogger,
  previewMetrics,
} from '@/src/session-recorder/exercise-page-model';

import { SetEntryFields } from './set-entry-fields';

type SetLoggerProps = {
  recordingMode?: 'reps' | 'hold';
  durationSec?: number | null;
  onChangeDuration?: (value: number | null) => void;
  loadContext: LoadContext;
  number: number;
  /** The open set is already performed: the tick draws filled, not as a ring. */
  performed?: boolean;
  weightValue: string;
  repsValue: string;
  setType: SessionSetTypeValue;
  onChangeWeight: (value: string) => void;
  onChangeReps: (value: string) => void;
  onCycleEffort: () => void;
  onOpenEffort: () => void;
  onCommit: () => void;
  // The swipe-right equivalent, as the logger's `confirm` accessibility
  // action (`ux-rules.md` "Swipes on the exercise page"):
  // the tick confirms without the swipe's last-set add-set continuation. Absent when the values are not a valid set.
  onConfirm?: () => void;
  // The swipe-left equivalent, as the logger's `discard` accessibility action.
  // Offered for any row the page holds.
  onDrop?: () => void;
};

// Permit partial decimal entry; the shared parser validates finite load on commit.
const isWeightInput = (text: string) => /^\d*\.?\d*$/.test(text);
const REPS_PATTERN = /^\d{0,3}$/;

const DASH = '—';

const actionsHint = (canConfirm: boolean, canDrop: boolean): string | undefined => {
  if (canConfirm && canDrop) return 'Confirm or drop the set from the actions menu';
  if (canConfirm) return 'Confirm the set from the actions menu';
  return canDrop ? 'Drop the set from the actions menu' : undefined;
};

/**
 * The open set, expanded in place into the logger (spec 08,
 * "In-place row logger pattern"):
 * Effort · Weight · Reps · the commit tick, all fields one height.
 * The Effort control leads the row, aligned to the set viewer's effort column;
 * it is followed by the narrower weight input, reps, and the commit tick. The
 * tick is the screen's one `accent` primary; it is disabled until the
 * values are a valid set. Its shape carries the set's state (ring = not yet,
 * filled = done, `design-language.md` §5): an `accent` ring while the set is
 * not yet performed, a filled `accent` disc once it is, a faint ring while
 * disabled. While pressed it draws the other state as press feedback.
 */
export const SetLogger = forwardRef<TextInputInstance, SetLoggerProps>(function SetLogger(
  { number, performed = false, weightValue, repsValue, setType, onChangeWeight, onChangeReps, onCycleEffort, onOpenEffort, onCommit, onConfirm, onDrop, loadContext, recordingMode, durationSec, onChangeDuration },
  weightInputRef
) {
  const styles = useStyles();
  const showKeyboard = !useTechniqueVideo()?.blocksLoggerKeyboard;
  const text = useUiText();
  const tone = useUiTextTone();
  const canonicalWeight = canonicalizeWeightForReps(weightValue, repsValue);
  const { oneRepMax, volume } = previewMetrics(canonicalWeight, repsValue, loadContext);
  const canCommit = canCommitLogger({ weightValue, repsValue, recordingMode, durationSec });
  const durationError = durationSec != null && parseSetDuration(durationSec) === null ? `Enter whole seconds from 1 to ${MAX_SET_DURATION_SEC}.` : undefined;

  return (
    <View style={styles.logger} testID="exercise-set-logger">
      <View pointerEvents="none" style={styles.stripe} />
      <View
        accessibilityActions={[
          ...(onConfirm ? [{ name: 'confirm', label: `Confirm set ${number}` }] : []),
          ...(onDrop ? [{ name: 'discard', label: `Drop set ${number}` }] : []),
        ]}
        accessibilityHint={actionsHint(onConfirm !== undefined, onDrop !== undefined)}
        accessibilityLabel={`Set ${number}, in progress`}
        accessible
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === 'confirm') onConfirm?.();
          if (event.nativeEvent.actionName === 'discard') onDrop?.();
        }}
        style={styles.header}
        testID="exercise-set-logger-header">
        <Text allowFontScaling={false} style={[text.label, tone.accent]}>{`Set ${number}`}</Text>
        {recordingMode !== 'hold' ? <Text allowFontScaling={false} style={text.meta} testID="exercise-set-logger-preview">
          <FigureText>{`1RM ${oneRepMax !== null ? formatOneRepMax(oneRepMax) : DASH} · VOL ${volume !== null ? formatVolume(volume) : DASH}`}</FigureText>
        </Text> : null}
      </View>
      <SetEntryFields
        number={number}
        weightValue={weightValue}
        repsValue={repsValue}
        recordingMode={recordingMode}
        durationValue={durationSec == null ? '' : String(durationSec)}
        durationError={durationError}
        onChangeDuration={(value) => { if (/^\d*$/.test(value) && value.length <= String(MAX_SET_DURATION_SEC).length) onChangeDuration?.(value === '' ? null : Number(value)); }}
        setType={setType}
        showKeyboard={showKeyboard}
        onChangeWeight={(value) => { if (isWeightInput(value)) onChangeWeight(value); }}
        onChangeReps={(value) => { if (REPS_PATTERN.test(value)) onChangeReps(value); }}
        onCycleEffort={onCycleEffort}
        onOpenEffort={onOpenEffort}
        ref={weightInputRef}
        testID="exercise-set-logger">
        <View style={styles.control}>
          <Pressable
            accessibilityLabel={`Log set ${number} as performed`}
            accessibilityRole="button"
            accessibilityState={{ disabled: !canCommit }}
            disabled={!canCommit}
            onPress={onCommit}
            style={({ pressed }) => styles[tickStyle(canCommit, shownDone(performed, pressed))]}
            testID="exercise-set-logger-commit">
            {({ pressed }) => (
              <Icon colorRole={tickIconRole(canCommit, shownDone(performed, pressed))} name="check" testID="exercise-set-logger-commit-icon" />
            )}
          </Pressable>
        </View>
      </SetEntryFields>
      {durationError ? <Notice live message={durationError} tone="danger" /> : null}
    </View>
  );
});

// A press previews the other state: a ring fills, a filled disc empties.
const shownDone = (performed: boolean, pressed: boolean): boolean => performed !== pressed;

type TickStyle = 'tickDisabled' | 'tickPerformed' | 'tickOpen';

const tickStyle = (canCommit: boolean, performed: boolean): TickStyle => {
  if (!canCommit) return 'tickDisabled';
  return performed ? 'tickPerformed' : 'tickOpen';
};

const tickIconRole = (canCommit: boolean, performed: boolean) => {
  if (!canCommit) return 'inkFaint' as const;
  return performed ? ('onAccent' as const) : ('accent' as const);
};

const TICK_RING_WIDTH = uiBorder.width * 2;

const useStyles = makeStyles((roles) => ({
  // The row being edited: `accent-wash` ground with an `accent` stripe on its
  // leading edge. Stripe + padding keep the tick on the list's control axis.
  logger: {
    gap: uiSpace.sm,
    paddingTop: uiSpace.sm,
    paddingBottom: uiSpace.md,
    paddingLeft: uiSpace.sm + uiSpace.xs,
    paddingRight: uiSpace.md,
    backgroundColor: roles.accentWash,
    borderTopWidth: uiBorder.width,
    borderBottomWidth: uiBorder.width,
    borderTopColor: roles.ruleSoft,
    borderBottomColor: roles.ruleSoft,
  },
  // A selection mark on the leading edge, not a container edge: never copy it to frame a card.
  stripe: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: uiSpace.xs,
    backgroundColor: roles.accent,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  // Pinned to the trailing edge so the tick keeps the list's control axis.
  control: {
    width: uiGeometry.tapTarget,
    marginLeft: 'auto',
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Filled: the open set is already performed.
  tickPerformed: {
    ...uiMark.round(uiGeometry.tapTarget),
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: roles.accent,
  },
  // Ring: the open set is not performed yet; still the screen's primary.
  tickOpen: {
    ...uiMark.ring(roles.accent, uiGeometry.tapTarget, TICK_RING_WIDTH),
    alignItems: 'center',
    justifyContent: 'center',
  },
  tickDisabled: {
    ...uiMark.ring(roles.inkFaint, uiGeometry.tapTarget, TICK_RING_WIDTH),
    alignItems: 'center',
    justifyContent: 'center',
  },
}));
