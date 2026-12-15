// The suite's checks on itself: a seed replays, and a planted divergence
// fails at its step. Pure, so Jest covers them; the lane runs them on real runs.

import { divergenceMessage, type Section } from './compare.ts';
import type { Plant, RunResult } from './runner.ts';

/** Operations per run unless GROUPS_PROPERTIES_STEPS says otherwise. */
export const DEFAULT_STEPS = 300;
/** Steps the replay run repeats. */
export const REPLAY_STEPS = 40;

/** The snapshot section each plant must be reported in first. */
export const PLANT_SECTIONS: Record<Plant, Section> = { entry: 'entries', place: 'boards', event: 'events' };

/** Problems with a replay of the same seed: it must repeat the first run's operations, outcomes and digests. */
export const checkReplay = (first: RunResult, replay: RunResult): string[] => {
  const problems: string[] = [];
  if (replay.divergence || replay.failures.length > 0) problems.push('the replay run failed where the first run passed');
  const steps = replay.operations.length;
  if (steps === 0) problems.push('the replay run ran no steps');
  for (let index = 0; index < steps; index += 1) {
    if (replay.operations[index] !== first.operations[index]) {
      problems.push(`replay differs at step ${index + 1}: "${first.operations[index]}" ≠ "${replay.operations[index]}"`);
      break;
    }
    if (replay.digests[index] !== first.digests[index]) {
      problems.push(`replay outcome differs after step ${index + 1}: digest ${first.digests[index]} ≠ ${replay.digests[index]}`);
      break;
    }
  }
  return problems;
};

/** Problems with a planted run: the plant must land, and the run must fail there, naming its step, seed and section. */
export const checkPlant = (plant: Plant, result: RunResult): string[] => {
  if (!result.planted) return [`the ${plant} plant found nothing to change in ${result.steps} steps`];
  if (!result.divergence) return [`the planted ${plant} divergence was not detected`];
  const message = divergenceMessage(result.divergence);
  const problems: string[] = [];
  if (!message.includes(`at step ${result.divergence.step} of seed ${result.seed}`)) problems.push(`the ${plant} report does not name its step and seed`);
  if (!result.divergence.difference.startsWith(PLANT_SECTIONS[plant])) {
    problems.push(`the ${plant} plant was reported in the wrong section: ${result.divergence.difference}`);
  }
  if (result.failures.length > 0) problems.push(`the ${plant} run also failed: ${result.failures[0]}`);
  return problems;
};

/** Causes that change how every set scores: their comparison job is a full rebuild. */
export const FULL_REBUILD_CAUSES: readonly string[] = ['rules', 'load_mode', 'compatibility'];

/**
 * What is wrong with a publication's path, or null. A job is marked a full
 * rebuild exactly when a cause asks for one (the suite's operations all name
 * their member, so nothing else marks one). A job that publishes its delta
 * (`delta`: group_metric_eval_is_delta before the publication) never calls
 * group_metric_eval_rebuild; every other job calls it once (`rebuilds`: its
 * calls during the live publication).
 */
export const routingProblem = (job: { causes: string[]; full_rebuild: boolean; delta: boolean }, rebuilds: number): string | null => {
  const expected = job.causes.some((cause) => FULL_REBUILD_CAUSES.includes(cause));
  if (job.full_rebuild !== expected) return `causes ${job.causes.join(',')} marked full_rebuild=${job.full_rebuild}`;
  if (job.full_rebuild && job.delta) return `a full-rebuild job was routed to its delta`;
  if (job.delta && rebuilds !== 0) return `a delta job published with ${rebuilds} calls of group_metric_eval_rebuild`;
  if (!job.delta && rebuilds !== 1) return `a full-rebuild job published with ${rebuilds} calls of group_metric_eval_rebuild`;
  return null;
};
