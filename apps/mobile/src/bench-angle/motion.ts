import { DeviceMotion, type DeviceMotionMeasurement } from 'expo-sensors';

import type { MotionSample } from './measurement';

const SAMPLE_INTERVAL_MS = 40;
const SENSOR_TIMEOUT_MS = 2000;
const ROTATION_LIMIT = 3;
const ACCELERATION_LIMIT = 0.2;

export type SensorProblem = 'unavailable' | 'interrupted';

// On iOS the fields share Core Motion's device axes and monotonic timestamp.
export function toMotionSample(data: DeviceMotionMeasurement): MotionSample | null {
  const { acceleration, accelerationIncludingGravity: total, rotationRate } = data;
  if (!acceleration || !total || !rotationRate) return null;
  const x = total.x - acceleration.x;
  const y = total.y - acceleration.y;
  const z = total.z - acceleration.z;
  const gravity = Math.hypot(x, y, z);
  const movement = Math.hypot(acceleration.x, acceleration.y, acceleration.z);
  const rotation = Math.hypot(rotationRate.alpha, rotationRate.beta, rotationRate.gamma);
  const atMs = total.timestamp * 1000;
  if (![atMs, gravity, movement, rotation].every(Number.isFinite) || gravity < 1) return null;

  return {
    atMs,
    angle: Math.atan2(-y, Math.hypot(x, z)) * 180 / Math.PI,
    moving: movement >= ACCELERATION_LIMIT || rotation >= ROTATION_LIMIT,
  };
}

export function watchMotion(
  onSample: (sample: MotionSample) => void,
  onProblem: (problem: SensorProblem) => void,
  onReady: () => void,
) {
  let stopped = false;
  let subscription: ReturnType<typeof DeviceMotion.addListener> | undefined;
  let watchdog: ReturnType<typeof setTimeout>;
  let lastAt = -Infinity;

  const stop = () => {
    stopped = true;
    clearTimeout(watchdog);
    subscription?.remove();
    subscription = undefined;
  };
  const fail = (problem: SensorProblem) => {
    if (stopped) return;
    stop();
    onProblem(problem);
  };
  const refreshWatchdog = () => {
    clearTimeout(watchdog);
    watchdog = setTimeout(() => fail('interrupted'), SENSOR_TIMEOUT_MS);
  };

  refreshWatchdog();
  // The raw iOS stream bypasses Expo's Motion & Fitness requester (CMPedometer).
  void DeviceMotion.isAvailableAsync().then((available) => {
    if (stopped) return;
    if (!available) {
      fail('unavailable');
      return;
    }
    onReady();
    DeviceMotion.setUpdateInterval(SAMPLE_INTERVAL_MS);
    subscription = DeviceMotion.addListener((data) => {
      if (stopped) return;
      const sample = toMotionSample(data);
      if (!sample || sample.atMs <= lastAt) return;
      lastAt = sample.atMs;
      refreshWatchdog();
      onSample(sample);
    });
  }).catch(() => fail('interrupted'));

  return stop;
}
