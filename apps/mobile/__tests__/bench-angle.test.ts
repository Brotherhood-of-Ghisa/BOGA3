import type { DeviceMotionMeasurement } from 'expo-sensors';

import { BenchMeasurement } from '@/src/bench-angle/measurement';
import { toMotionSample } from '@/src/bench-angle/motion';

function sample(measurement: BenchMeasurement, atMs: number, angle: number, moving = false) {
  return measurement.sample({ atMs, angle, moving });
}

function settle(measurement: BenchMeasurement, from: number, angle: number) {
  for (let offset = 0; offset < 1500; offset += 50) {
    expect(sample(measurement, from + offset, angle)).toBeUndefined();
  }
  return sample(measurement, from + 1500, angle);
}

describe('bench angle measurement', () => {
  it('measures the phone’s signed long-axis tilt with linear acceleration removed', () => {
    const event = {
      acceleration: { x: 0.2, y: 0.1, z: 0 },
      accelerationIncludingGravity: { x: 0.2, y: -4.9, z: -5 * Math.sqrt(3), timestamp: 1.5 },
      rotationRate: { alpha: 0, beta: 0, gamma: 0 },
    } as DeviceMotionMeasurement;
    const rising = toMotionSample(event);
    expect(rising?.angle).toBeCloseTo(30);
    expect(rising).toMatchObject({ atMs: 1500, moving: true });

    event.accelerationIncludingGravity.y = 5.1;
    event.acceleration = { x: 0.2, y: 0.1, z: 0, timestamp: 1.5 };
    expect(toMotionSample(event)?.angle).toBeCloseTo(-30);
    expect(toMotionSample({ ...event, rotationRate: null })).toBeNull();
    expect(toMotionSample({ ...event, accelerationIncludingGravity: { ...event.accelerationIncludingGravity, y: NaN } })).toBeNull();
  });

  it('smooths the live angle and uses the median of the quiet window for the hold', () => {
    const measurement = new BenchMeasurement();
    sample(measurement, 0, 0, true);
    sample(measurement, 40, 30, true);
    expect(measurement.read()).toEqual({ phase: 'measuring', degrees: 4, calibrated: false });

    for (let at = 100; at < 1600; at += 50) {
      expect(sample(measurement, at, at === 100 ? 14.5 : 15.6)).toBeUndefined();
    }
    expect(sample(measurement, 1600, 15.6)).toBeUndefined();
    expect(sample(measurement, 1650, 14.6)).toBe('held');
    expect(measurement.read()).toMatchObject({ phase: 'held', degrees: 16 });
  });

  it('keeps the held number through movement, then measures and acquires again', () => {
    const measurement = new BenchMeasurement();
    expect(settle(measurement, 0, 15)).toBe('held');
    sample(measurement, 1550, 65, true);
    expect(measurement.read()).toMatchObject({ phase: 'held', degrees: 15 });

    measurement.releaseHold();
    expect(settle(measurement, 6600, 28)).toBe('held');
    expect(measurement.read()).toMatchObject({ phase: 'held', degrees: 28 });
  });

  it('resumes live readings without repeated holds until the phone moves', () => {
    const measurement = new BenchMeasurement();
    expect(settle(measurement, 0, 15)).toBe('held');
    sample(measurement, 1550, 15.1, true);
    measurement.releaseHold();
    expect(settle(measurement, 6500, 15)).toBeUndefined();
    expect(measurement.read()).toMatchObject({ phase: 'measuring', degrees: 15 });

    for (let at = 8050; at <= 8200; at += 50) sample(measurement, at, 15, true);
    expect(settle(measurement, 8250, 15)).toBe('held');
  });

  it('requires a fresh continuous stable window after a sample gap or motion', () => {
    const measurement = new BenchMeasurement();
    for (let at = 0; at <= 1250; at += 50) sample(measurement, at, 20);
    sample(measurement, 1500, 20);
    sample(measurement, 1550, 20, true);
    expect(settle(measurement, 1600, 20)).toBe('held');
  });

  it('uses a fresh seat-pad reference before rounding and waits to move to the back pad', () => {
    const measurement = new BenchMeasurement();
    expect(settle(measurement, 0, 20)).toBe('held');
    measurement.startCalibration();
    expect(measurement.read()).toEqual({ phase: 'calibrating', degrees: null, calibrated: false });
    expect(settle(measurement, 1600, 5.4)).toBe('calibrated');
    expect(settle(measurement, 3150, 5.4)).toBeUndefined();
    expect(measurement.read()).toEqual({ phase: 'repositioning', degrees: null, calibrated: true });

    sample(measurement, 4700, 34, true);
    expect(measurement.read().phase).toBe('repositioning');
    expect(settle(measurement, 4750, 30.6)).toBe('held');
    expect(measurement.read()).toEqual({ phase: 'held', degrees: 25, calibrated: true });

    measurement.restartStream();
    expect(measurement.read()).toEqual({ phase: 'starting', degrees: null, calibrated: true });
    sample(measurement, 6300, 30.6);
    expect(measurement.read().degrees).toBe(25);

    measurement.clearCalibration();
    sample(measurement, 6350, 30.6);
    expect(measurement.read()).toMatchObject({ degrees: 31, calibrated: false });
  });

  it('waits for movement after Calibrate before taking the seat-pad reference', () => {
    const measurement = new BenchMeasurement();
    expect(settle(measurement, 0, 30)).toBe('held');
    measurement.startCalibration();
    expect(settle(measurement, 1550, 30)).toBeUndefined();
    expect(measurement.read()).toEqual({ phase: 'calibrating', degrees: null, calibrated: false });

    // Even equal-angle pads can be measured after a real lift.
    for (let at = 3100; at <= 3250; at += 50) sample(measurement, at, 30, true);
    expect(settle(measurement, 3300, 30)).toBe('calibrated');
  });

  it('clears a pending calibration and formats negative zero as zero', () => {
    const measurement = new BenchMeasurement();
    measurement.startCalibration();
    sample(measurement, 0, 7);
    measurement.clearCalibration();
    sample(measurement, 50, -0.3);
    expect(measurement.read()).toEqual({ phase: 'settling', degrees: 0, calibrated: false });
  });
});
