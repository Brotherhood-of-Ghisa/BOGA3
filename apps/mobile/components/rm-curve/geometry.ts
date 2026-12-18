import { uiSpace, uiTypography } from '@/components/ui/tokens';
import { niceStep } from '@/components/heatmaps/timeline';
import type { ObservationUncertainty, RegimeCurve } from '@/src/strength-regimes/assessment';
import { FIXED_REGIME_UNCERTAINTY } from '@/src/strength-regimes/fit';
import type { RmCurveModel } from '@/src/rm-curve/model';
import { predictRmCurveLoad } from '@/src/exercise-calculations/rm-curve';
import { formatOneRepMax } from '@/src/exercise-calculations/format';
import { indexCurve } from './navigation';

export const PLOT_HEIGHT = 220;
const RIGHT = 24, TOP = 24, BOTTOM = 24;

export const axisLabel = (value: number) => Math.abs(value) >= 1_000_000 ? value.toExponential(1) : String(Number(formatOneRepMax(value)));

/** Use only visible observations. Neither a pending fit nor its extrapolated tails should move a target. */
function axes(model: RmCurveModel, width: number) {
  let fewest = model.observations[0]?.equivalentReps ?? 1, most = 0;
  let lightest = model.observations[0]?.loadKg ?? 0, heaviest = 0;
  for (const p of model.observations) {
    fewest = Math.min(fewest, p.equivalentReps);
    most = Math.max(most, p.equivalentReps);
    lightest = Math.min(lightest, p.loadKg);
    heaviest = Math.max(heaviest, p.loadKg);
  }
  const minReps = fewest - 1, maxReps = most + 1;
  // Leave space around a single load too. Scientific labels need a larger span to stay distinct.
  const pad = Math.max(2.5, (heaviest - lightest) * 0.05, heaviest >= 10000 ? heaviest * 0.2 : 0);
  const low = Math.max(0, lightest - pad);
  const high = Math.min(Number.MAX_VALUE, heaviest + pad);
  const step = niceStep(high - low, false);
  const first = Math.floor(low / step);
  const last = Math.ceil(high / step);
  const yTicks = Array.from({ length: last - first + 1 }, (_, i) => Math.min(Number.MAX_VALUE, (first + i) * step));
  const minLoad = yTicks[0], maxLoad = yTicks[last - first];
  const left = maxLoad >= 10000 ? 56 : 38;
  const innerWidth = Math.max(1, width - left - RIGHT);
  // Plex Mono advances by 0.6 em. Keep the label budget independent of the touch strip.
  const digits = maxReps >= 1_000_000 ? 7 : String(maxReps).length;
  const tickWidth = Math.round(digits * uiTypography.size.sm * 0.6) + uiSpace.xs;
  const firstRep = Math.max(1, minReps), lastRep = Math.min(Number.MAX_SAFE_INTEGER, maxReps);
  const clampRep = (value: number) => Math.max(firstRep, Math.min(lastRep, Math.round(value)));
  const repAt = (pixel: number) => clampRep(minReps + (pixel - left) / innerWidth * (maxReps - minReps));
  const intervals = Math.max(1, Math.floor(innerWidth / tickWidth));
  const repStep = niceStep((maxReps - minReps) * 4 / intervals, true);
  const start = Math.ceil(firstRep / repStep) * repStep;
  const ticks = Array.from({ length: Math.floor((lastRep - start) / repStep) + 1 }, (_, i) => start + i * repStep);
  // Adjacent extreme legacy counts can round to the same scientific label.
  const xTicks = ticks.filter((tick, i) => i === 0 || axisLabel(tick) !== axisLabel(ticks[i - 1]));
  const x = (reps: number) => left + ((reps - minReps) / (maxReps - minReps)) * innerWidth;
  const y = (load: number) => TOP + (1 - (load - minLoad) / (maxLoad - minLoad)) * (PLOT_HEIGHT - TOP - BOTTOM);
  const repWidth = innerWidth / (maxReps - minReps);
  const stems = repWidth >= uiSpace.sm ? Array.from({ length: lastRep - firstRep + 1 }, (_, i) => firstRep + i) : xTicks;
  return { width, minReps, maxReps, minLoad, maxLoad, xTicks, yTicks, x, y, innerWidth,
    firstRep, lastRep, clampRep, repAt, tickWidth, stems };
}

export type RepComparison = { reps: number; x: number; earlier: number; later: number };

/** Predict at the actual tick, including singles and gaps in the sampled curve.
 * The existing inversion already returns the load in the chart's units. */
function compareTicks(curves: RegimeCurve[], scale: ReturnType<typeof axes>, model: RmCurveModel, active?: number | null): RepComparison[] {
  const older = curves.find(c => c.period === 'older');
  const newer = curves.find(c => c.period === 'newer');
  if (!older || !newer) return [];
  const mode = model.definition.loadInputMode;
  const ticks = new Set(scale.xTicks);
  if (active != null && active === scale.clampRep(active)) ticks.add(active);
  return Array.from(ticks).flatMap(reps => {
    const earlier = predictRmCurveLoad(older.totalRm, reps, mode);
    const later = predictRmCurveLoad(newer.totalRm, reps, mode);
    return earlier === null || later === null ? [] : [{ reps, x: scale.x(reps), earlier, later }];
  });
}

/** Ratios before multiplication keep finite extreme inputs on the plot. */
export function curveGeometry(model: RmCurveModel, width: number, curves: RegimeCurve[] = [],
  uncertainty: ObservationUncertainty | null = FIXED_REGIME_UNCERTAINTY,
  { index = indexCurve(model), active }: { index?: ReturnType<typeof indexCurve>; active?: number | null } = {}) {
  const scale = axes(model, width);
  const { x, y, minReps, maxReps, minLoad, maxLoad, innerWidth } = scale;
  // The symmetric -1/0/+1 RIR error has variance 1-p; load SD is in total-load units.
  const rirSd = uncertainty?.correctProbability == null ? null : Math.sqrt(1 - uncertainty.correctProbability);
  const loadSd = (uncertainty?.loadSd ?? 0) / (model.definition.loadInputMode === 'per_side_load' ? 2 : 1);
  const duration = model.end.getTime() - model.start.getTime();
  const points = model.observations.map(p => ({
    id: p.setId, reps: p.equivalentReps, load: p.loadKg, ids: index.byId.get(p.setId)!, fitted: curves.length > 0 && index.fitted.has(p.setId),
    x: x(p.equivalentReps), y: y(p.loadKg),
    halo: uncertainty && (p.rir === 0 || rirSd !== null) ? {
      rx: (p.rir === 0 ? 0 : rirSd!) * innerWidth / (maxReps - minReps),
      ry: (loadSd / (maxLoad - minLoad)) * (PLOT_HEIGHT - TOP - BOTTOM),
    } : null,
    recency: Math.min(3, Math.max(0, Math.floor(4 * (p.completedAt.getTime() - model.start.getTime()) / duration))),
  }));
  const comparisons = compareTicks(curves, scale, model, active);
  const lines = curves.map(curve => {
    // Keep the line under the guide even at the padded last tick and on sparsely sampled tails.
    const extras = comparisons.filter(t => !curve.knots.some(k => k.reps === t.reps))
      .map(t => ({ reps: t.reps, loadKg: curve.period === 'older' ? t.earlier : t.later }));
    const knots = extras.length ? [...curve.knots, ...extras].sort((a, b) => a.reps - b.reps) : curve.knots;
    const line = knots.map(p => `${x(p.reps)},${y(p.loadKg)}`).join(' ');
    return { ...curve, line };
  });
  return { ...scale, lines, points, comparisons };
}

/** Resolve the nearest centre, keeping chronological order only for exact overlaps and distance ties. */
export function pointsAt(geometry: ReturnType<typeof curveGeometry>, x: number, y: number, target: number) {
  let nearest: string[] = [];
  let distance = target / 2;
  for (const p of geometry.points) {
    const d = Math.hypot(p.x - x, p.y - y);
    if (d < distance || (!nearest.length && d === distance)) {
      nearest = p.ids;
      distance = d;
    }
  }
  return nearest;
}
