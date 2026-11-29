export type MotionSample = { atMs: number; angle: number; moving: boolean };

export type Reading = {
  phase: 'starting' | 'measuring' | 'settling' | 'held' | 'calibrating' | 'repositioning';
  degrees: number | null;
  calibrated: boolean;
};

export const HOLD_MS = 5000;
const STABLE_MS = 1500;
const STABLE_SPAN_DEGREES = 1;
const FILTER_MS = 250;
const MAX_SAMPLE_GAP_MS = 200;
const REPOSITION_DEGREES = 2;
const REPOSITION_MS = 120;

export class BenchMeasurement {
  private mode: 'measure' | 'calibrate' | 'reposition' = 'measure';
  private seatAngle: number | null = null;
  private live: number | null = null;
  private held: number | null = null;
  private samples: MotionSample[] = [];
  private lastSample: MotionSample | null = null;
  private movingSince: number | null = null;
  private rearmFrom: number | null = null;

  read(): Reading {
    const angle = this.mode === 'measure' ? this.held ?? this.live : null;
    return {
      phase: this.phase(),
      degrees: angle === null ? null : Math.round(angle - (this.seatAngle ?? 0)) || 0,
      calibrated: this.seatAngle !== null,
    };
  }

  private phase(): Reading['phase'] {
    if (this.mode === 'calibrate') return 'calibrating';
    if (this.mode === 'reposition') return 'repositioning';
    if (this.held !== null) return 'held';
    if (this.live === null) return 'starting';
    return this.samples.length > 0 ? 'settling' : 'measuring';
  }

  sample(sample: MotionSample): 'held' | 'calibrated' | undefined {
    const elapsed = this.lastSample === null ? Infinity : sample.atMs - this.lastSample.atMs;
    if (elapsed <= 0) return;
    if (elapsed > MAX_SAMPLE_GAP_MS) this.resetSamples();
    this.lastSample = sample;
    this.trackMovement(sample);

    if (this.mode === 'reposition') {
      if (this.rearmFrom !== null || sample.moving) return;
      this.mode = 'measure';
    }

    const filterWeight = 1 - Math.exp(-elapsed / FILTER_MS);
    this.live = this.live === null ? sample.angle : this.live + filterWeight * (sample.angle - this.live);
    if (this.held !== null || this.rearmFrom !== null) return;

    const stableAngle = this.collectStableAngle(sample);
    if (stableAngle === undefined) return;
    this.rearmFrom = stableAngle;

    if (this.mode === 'calibrate') {
      this.mode = 'reposition';
      this.seatAngle = stableAngle;
      this.live = null;
      return 'calibrated';
    }

    this.held = stableAngle;
    return 'held';
  }

  private trackMovement(sample: MotionSample) {
    this.movingSince = sample.moving ? this.movingSince ?? sample.atMs : null;
    if (this.rearmFrom === null) return;
    const turned = Math.abs(sample.angle - this.rearmFrom) >= REPOSITION_DEGREES;
    const moved = this.movingSince !== null && sample.atMs - this.movingSince >= REPOSITION_MS;
    if (turned || moved) this.rearmFrom = null;
  }

  private collectStableAngle(sample: MotionSample): number | undefined {
    if (sample.moving) {
      this.samples = [];
      return;
    }
    this.samples.push(sample);
    const angles = this.samples.map(({ angle }) => angle);
    if (Math.max(...angles) - Math.min(...angles) > STABLE_SPAN_DEGREES) {
      this.samples = [sample];
      return;
    }
    if (sample.atMs - this.samples[0].atMs < STABLE_MS) return;

    this.samples = [];
    const sorted = angles.sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  }

  startCalibration() {
    // Wait for the user to lift the phone from its current surface.
    this.rearmFrom = this.lastSample?.angle ?? null;
    this.mode = 'calibrate';
    this.restartStream();
  }

  clearCalibration() {
    this.mode = 'measure';
    this.seatAngle = null;
    this.restartStream();
  }

  releaseHold() {
    this.held = null;
  }

  restartStream() {
    this.releaseHold();
    this.resetSamples();
    if (this.mode === 'reposition') this.rearmFrom = this.seatAngle;
    if (this.mode === 'measure') this.rearmFrom = null;
  }

  private resetSamples() {
    this.live = null;
    this.samples = [];
    this.lastSample = null;
    this.movingSince = null;
  }
}
