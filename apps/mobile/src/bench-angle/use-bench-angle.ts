import { impactAsync, ImpactFeedbackStyle } from 'expo-haptics';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, AppState, Platform } from 'react-native';

import { BenchMeasurement, HOLD_MS, type Reading } from './measurement';
import { watchMotion, type SensorProblem } from './motion';

let awakeTagSequence = 0;

function useForeground() {
  const [active, setActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const update = (status: string | null | undefined) => setActive(status === 'active');
    const subscription = AppState.addEventListener('change', update);
    update(AppState.currentState);
    return () => subscription.remove();
  }, []);
  return active;
}

function keepScreenAwake() {
  const tag = `boga-bench-angle-${++awakeTagSequence}`;
  let disposed = false;
  void activateKeepAwakeAsync(tag).then(() => {
    if (disposed) return deactivateKeepAwake(tag);
  }).catch(() => undefined);
  return () => {
    disposed = true;
    void deactivateKeepAwake(tag).catch(() => undefined);
  };
}

function sameReading(a: Reading, b: Reading) {
  return a.phase === b.phase && a.degrees === b.degrees && a.calibrated === b.calibrated;
}

export function useBenchAngle(focused: boolean) {
  const [measurement] = useState(() => new BenchMeasurement());
  const [reading, setReading] = useState(() => measurement.read());
  const [problem, setProblem] = useState<SensorProblem | null>(null);
  const [attempt, setAttempt] = useState(0);
  const active = useForeground();
  const supported = Platform.OS === 'ios';

  useEffect(() => {
    if (supported && focused && active) return keepScreenAwake();
  }, [active, focused, supported]);

  useEffect(() => {
    if (!supported || !focused || !active) return;
    measurement.restartStream();
    let holdTimer: ReturnType<typeof setTimeout> | undefined;
    const publish = () => {
      const next = measurement.read();
      setReading((previous) => sameReading(previous, next) ? previous : next);
      return next;
    };
    const stop = watchMotion((sample) => {
      const acquired = measurement.sample(sample);
      const next = publish();
      if (!acquired) return;

      if (acquired === 'held') {
        clearTimeout(holdTimer);
        holdTimer = setTimeout(() => {
          measurement.releaseHold();
          publish();
        }, HOLD_MS);
        AccessibilityInfo.announceForAccessibility(`${next.degrees} degrees, reading held`);
      } else {
        AccessibilityInfo.announceForAccessibility('Seat pad calibrated. Move your phone to the back pad.');
      }
      void impactAsync(ImpactFeedbackStyle.Light).catch(() => undefined);
    }, (reason) => {
      publish();
      setProblem(reason);
    }, () => {
      publish();
      setProblem(null);
    });

    return () => {
      stop();
      clearTimeout(holdTimer);
    };
  }, [active, attempt, focused, measurement, supported]);

  return {
    reading,
    problem: supported ? problem : 'unavailable' as const,
    retry: () => {
      setProblem(null);
      setAttempt((previous) => previous + 1);
    },
    calibrate: () => {
      measurement.startCalibration();
      setReading(measurement.read());
    },
    clearCalibration: () => {
      measurement.clearCalibration();
      setReading(measurement.read());
    },
  };
}
