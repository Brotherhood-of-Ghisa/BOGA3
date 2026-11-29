import { useKeepAwake } from 'expo-keep-awake';
import { useRef, useState } from 'react';
import type { ViewInstance } from 'react-native';

import { Icon, ListRow } from '@/components/ui';
import { formatRestTimerSeconds, REPEATING_TIMER_STEP_SEC, REST_TIMER_STEP_SEC } from '@/src/session-recorder/rest-timer';
import { type ToolTimerMode, useToolTimer } from '@/src/session-recorder/use-tool-timer';

import { TimerFocusModal } from './timer-focus';

const PRIMARY_LABEL = { ready: 'Start', running: 'Pause', paused: 'Resume', completed: 'Start' } as const;

export function ToolTimerRow({ mode, divider = false, testID }: { mode: ToolTimerMode; divider?: boolean; testID: string }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<ViewInstance>(null);
  const timer = useToolTimer(mode, open);
  const repeat = mode === 'repeat';
  const title = repeat ? 'Repeat timer' : 'Countdown timer';
  const timerLabel = title.toLowerCase();
  const phase = getPhase(timer.round, timer.status === 'completed');
  const remaining = formatRestTimerSeconds(timer.remainingSec);
  const active = timer.status === 'running' || timer.status === 'paused';
  const countdownLabel = active
    ? `${phase ?? title}, ${remaining} remaining${timer.status === 'paused' ? ', paused' : ''}`
    : `${phase ?? title}, ${remaining}`;

  const show = () => {
    timer.discard();
    setOpen(true);
  };

  return (
    <>
      <ListRow
        density="list"
        divider={divider}
        label={title}
        leading={<Icon colorRole="inkMuted" name={repeat ? 'refresh' : 'timer'} />}
        trailing={<Icon colorRole="inkFaint" name="chevron-right" size="sm" />}
        onPress={show}
        ref={trigger}
        testID={testID}
      />
      {open && timer.status === 'running' ? <KeepToolTimerAwake /> : null}
      <TimerFocusModal
        controls={{ adjust: timer.adjust, close: () => setOpen(false), primary: timer.primary, reset: timer.reset }}
        display={{
          title,
          timerLabel,
          testID: repeat ? 'tool-repeat-timer-focus' : 'tool-countdown-timer-focus',
          closeLabel: 'Close',
          phase,
          countdownLabel,
          remainingSec: timer.remainingSec,
          ringDurationSec: timer.ringDurationSec,
          adjustment: {
            label: repeat ? 'Interval' : 'Duration',
            durationSec: timer.durationSec,
            minSec: timer.min,
            maxSec: timer.max,
            stepSec: repeat ? REPEATING_TIMER_STEP_SEC : REST_TIMER_STEP_SEC,
            locked: active,
          },
          primaryLabel: PRIMARY_LABEL[timer.status],
          primaryID: 'primary',
        }}
        returnFocus={trigger}
        visible={open}
      />
    </>
  );
}

function getPhase(round: number | null, completed: boolean) {
  if (completed) return 'Complete';
  if (round === null) return undefined;
  return round === 0 ? 'Get ready' : `Round ${round}`;
}

function KeepToolTimerAwake() {
  useKeepAwake(undefined, { suppressDeactivateWarnings: true });
  return null;
}
