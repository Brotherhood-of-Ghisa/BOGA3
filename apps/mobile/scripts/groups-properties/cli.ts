// Board property suite entrypoint (lane groups-board-properties).
//
//   tsx scripts/groups-properties/cli.ts
//
// Runs one seeded sequence of GROUPS_PROPERTIES_STEPS operations (default
// DEFAULT_STEPS) and fails on the first publication whose board differs from
// the full rebuild. The seed is GROUPS_PROPERTIES_SEED, or a fresh one; it is
// printed first, and the failure report prints the command that replays it.
// Then the suite proves it can fail and replay: the same seed replays the
// same operations and outcomes, and each planted divergence (one wrong entry,
// place or event) fails at its step, naming the seed. GROUPS_PROPERTIES_CHECKS=0
// skips those checks, for a quick replay; GROUPS_PROPERTIES_PLANT=entry|place|event
// runs one planted divergence instead, which must fail; GROUPS_PROPERTIES_VERBOSE=1
// prints every step. Reads DB_URL (the lane body exports the slot's
// `supabase status`).

import { randomInt } from 'node:crypto';

import { Client } from 'pg';

import { checkPlant, checkReplay, DEFAULT_STEPS, REPLAY_STEPS } from './checks.ts';
import { divergenceMessage } from './compare.ts';
import { parseSeed } from './random.ts';
import { PLANTS, runProperties, type Plant, type RunOptions, type RunResult } from './runner.ts';

const steps = (value: string | undefined): number => {
  if (value === undefined || value === '') return DEFAULT_STEPS;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 5000) throw new Error(`GROUPS_PROPERTIES_STEPS must be 1-5000, got "${value}"`);
  return parsed;
};

const main = async (): Promise<number> => {
  const dbUrl = process.env.DB_URL;
  if (!dbUrl) throw new Error('DB_URL is not set; run through ./boga test groups-board-properties');
  const seed = process.env.GROUPS_PROPERTIES_SEED ? parseSeed(process.env.GROUPS_PROPERTIES_SEED) : randomInt(0, 2 ** 32);
  const count = steps(process.env.GROUPS_PROPERTIES_STEPS);
  const checks = process.env.GROUPS_PROPERTIES_CHECKS !== '0';
  const verbose = process.env.GROUPS_PROPERTIES_VERBOSE === '1';
  const plant = (process.env.GROUPS_PROPERTIES_PLANT || null) as Plant | null;
  if (plant && !PLANTS.includes(plant)) throw new Error(`GROUPS_PROPERTIES_PLANT must be one of ${PLANTS.join(', ')}, got "${plant}"`);
  console.log(`[groups-board-properties] seed ${seed}, ${count} steps`);

  const client = new Client({ connectionString: dbUrl });
  await client.connect();
  const run = (options: RunOptions): Promise<RunResult> => runProperties(client, options);
  try {
    const started = Date.now();
    const result = await run({ seed, steps: count, plant, log: verbose ? (line) => console.log(`  ${line}`) : undefined });
    if (result.divergence || result.failures.length > 0) {
      for (const line of result.operations.slice(-10)) console.error(`  ${line}`);
      if (result.divergence) console.error(`[groups-board-properties] FAIL: ${divergenceMessage(result.divergence)}`);
      for (const failure of result.failures) console.error(`[groups-board-properties] FAIL (seed ${seed}): ${failure}`);
      return 1;
    }
    const kinds = new Map<string, number>();
    for (const line of result.operations) {
      const [, kind = '?', outcome = '?'] = /^step \d+: (\S+).* → (\S+)$/.exec(line) ?? [];
      const key = outcome === 'ok' ? kind : `${kind} (${outcome})`;
      kinds.set(key, (kinds.get(key) ?? 0) + 1);
    }
    console.log(`[groups-board-properties] ok: ${result.operations.length} steps, ${result.publications} publications equal to the full rebuild `
      + `(${result.deltaPublications} delta, ${result.fullRebuilds} marked full_rebuild) `
      + `(${((Date.now() - started) / 1000).toFixed(1)} s)`);
    console.log(`  operations: ${[...kinds].sort().map(([kind, n]) => `${kind} ${n}`).join(', ')}`);
    if (plant) {
      console.error(`[groups-board-properties] FAIL: the planted ${plant} divergence was ${result.planted ? 'not detected' : 'never planted'}`);
      return 1;
    }
    if (!checks) return 0;

    const problems: string[] = [];
    const replay = await run({ seed, steps: Math.min(count, REPLAY_STEPS) });
    problems.push(...checkReplay(result, replay));
    for (const plant of PLANTS) problems.push(...checkPlant(plant, await run({ seed, steps: count, plant })));
    if (problems.length > 0) {
      for (const problem of problems) console.error(`[groups-board-properties] FAIL (seed ${seed}): ${problem}`);
      return 1;
    }
    console.log(`[groups-board-properties] ok: seed ${seed} replays its first ${replay.operations.length} steps; `
      + `planted ${PLANTS.join(', ')} divergences each fail at their step`);
    return 0;
  } finally {
    await client.end();
  }
};

main().then((code) => { process.exitCode = code; }, (error: unknown) => {
  console.error(`[groups-board-properties] FAIL: ${(error as Error).stack ?? String(error)}`);
  process.exitCode = 1;
});
