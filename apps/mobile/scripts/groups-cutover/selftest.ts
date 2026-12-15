// The cutover compare's lane body (groups-cutover): the compare run on a
// seeded history, and its refusal to stay silent about a planted difference.
//
//   1. In one rolled-back transaction a seeded history is built (the board
//      property suite's operations: sets, edits, links, shares, membership,
//      certification and rules changes across four members) and every group
//      exercise is rebuilt and compared: zero differences. Then one stored
//      entry, score and event are each altered in turn: the compare must name
//      the row, and the altered row must still be as planted afterwards.
//   2. The same history is committed, and the real CLI runs against it as the
//      runbook does: exit 0 on the history, exit 1 naming the row after a
//      planted entry, score and event (the row untouched), exit 0 once put
//      back. The history is deleted afterwards.
//
// Seed: GROUPS_CUTOVER_SEED (default a fixed one, printed); steps: GROUPS_CUTOVER_STEPS.
// Reads DB_URL (the lane body exports the slot's `supabase status`).

import { spawnSync } from 'node:child_process';
import path from 'node:path';

import { Client } from 'pg';

import { parseSeed } from '../groups-properties/random.ts';
import { runProperties, type RunContext } from '../groups-properties/runner.ts';
import { clientDb } from './cli.ts';
import { PLANTS, type Exec, type Plant } from './plants.ts';
import { runCutoverCompare, type Db, type Report } from './rebuild-compare.ts';

const DEFAULT_STEPS = 120;
/** The default seed: its history gives every plant a row in both runs. */
const DEFAULT_SEED = 1215;

const problems: string[] = [];
const expect = (ok: boolean, message: string): void => { if (!ok) problems.push(message); };

const contextDb = (context: RunContext): Db => ({ query: (sql, params) => context.exec(sql, params), scope: context.scope });

const exerciseWith = async (exec: Exec, groupId: string, plant: Plant): Promise<{ id: string; planted: Record<string, unknown> } | null> => {
  const exercises = await exec<{ id: string }>('select id from app_public.group_exercises where group_id=$1 order by name', [groupId]);
  for (const { id } of exercises) {
    const planted = await plant.apply(exec, id);
    if (planted) return { id, planted };
  }
  return null;
};

const reportLines = (report: Report): string => report.lines.join('\n');

/** In the run's transaction: zero differences, then each plant named and left as planted. */
const inTransaction = async (context: RunContext): Promise<void> => {
  const db = contextDb(context);
  const clean = await runCutoverCompare(db, { groupId: context.groupId });
  expect(clean.exitCode === 0, `the seeded history did not compare clean:\n${reportLines(clean)}`);
  expect(clean.compared === context.exercises.length, `compared ${clean.compared} of ${context.exercises.length} exercises`);
  expect(clean.rows > 0, 'the history left no stored rows to compare');
  console.log(`[groups-cutover] seeded history: ${clean.compared} exercises, ${clean.rows} stored rows, ${clean.differences} differences`);
  for (const [name, plant] of Object.entries(PLANTS)) {
    await context.scope(async () => {
      const found = await exerciseWith(context.exec, context.groupId, plant);
      if (!found) { problems.push(`the ${name} plant found no row to alter`); return; }
      const report = await runCutoverCompare(db, { exerciseId: found.id });
      expect(report.exitCode === 1, `the planted ${name} did not fail the compare`);
      const text = reportLines(report);
      expect(text.includes(found.id) && text.includes(`${plant.section} row`), `the ${name} report does not name its exercise and section:\n${text}`);
      for (const part of plant.names(found.planted)) expect(text.includes(part), `the ${name} report does not name "${part}":\n${text}`);
      // The row is as planted: the compare changed nothing.
      expect(await plant.stillPlanted(context.exec, found.planted), `the ${name} compare changed the planted row`);
      console.log(`[groups-cutover] planted ${name}: ${report.differences} difference(s), exit ${report.exitCode}`);
    });
  }
  // Records written before baselines settled with their write hold none; a rebuild gives them one and reports no difference.
  await context.scope(async () => {
    const [{ n }] = await context.exec<{ n: string }>(`with u as (update app_public.group_events set rule_rescore_baseline=null
      where group_id=$1 and kind='record' and rule_rescore_baseline is not null returning 1) select count(*) as n from u`, [context.groupId]);
    const unsettled = await runCutoverCompare(db, { groupId: context.groupId });
    expect(Number(n) > 0, 'the history held no record baseline to unsettle');
    expect(unsettled.exitCode === 0 && unsettled.settled > 0, `unsettled record baselines were not accepted (settled ${unsettled.settled}):\n${reportLines(unsettled)}`);
    console.log(`[groups-cutover] ${n} record baselines unsettled: ${unsettled.settled} settled, exit ${unsettled.exitCode}`);
  });
  const restored = await runCutoverCompare(db, { groupId: context.groupId });
  expect(restored.exitCode === 0, `the plants leaked out of their scopes:\n${reportLines(restored)}`);
};

const cliPath = path.resolve(__dirname, 'cli.ts');

const runCli = (dbUrl: string, args: string[] = []): { code: number; out: string } => {
  const result = spawnSync('npx', ['tsx', cliPath, ...args], { env: { ...process.env, DB_URL: dbUrl }, encoding: 'utf8' });
  return { code: result.status ?? -1, out: `${result.stdout}${result.stderr}` };
};

/** The committed history: the real CLI, run as the runbook runs it. */
const committed = async (dbUrl: string, seed: number, steps: number, client: Client): Promise<void> => {
  let cleanup: { groupId: string; memberIds: string[] } | null = null;
  const result = await runProperties(client, { seed, steps, commit: true, after: async (context) => {
    cleanup = { groupId: context.groupId, memberIds: context.memberIds };
  } });
  if (result.divergence || result.failures.length > 0) { problems.push(`the committed history failed: ${result.failures[0] ?? 'diverged'}`); return; }
  const { groupId, memberIds } = cleanup!;
  const exec: Exec = async (sql, params) => (await client.query(sql, params)).rows;
  try {
    const clean = runCli(dbUrl, ['--group', groupId]);
    expect(clean.code === 0 && /ok: 2 exercises compared/.test(clean.out), `the CLI did not compare the committed history clean (exit ${clean.code}):\n${clean.out}`);
    console.log(`[groups-cutover] CLI on the committed history: exit ${clean.code}`);
    for (const [name, plant] of Object.entries(PLANTS)) {
      const found = await exerciseWith(exec, groupId, plant);
      if (!found) { problems.push(`the committed ${name} plant found no row to alter`); continue; }
      try {
        const run = runCli(dbUrl, ['--group', groupId]);
        expect(run.code === 1, `the CLI exited ${run.code} on a planted ${name}, not 1:\n${run.out}`);
        expect(run.out.includes(found.id) && run.out.includes(`${plant.section} row`), `the CLI report does not name the planted ${name}:\n${run.out}`);
        for (const part of plant.names(found.planted)) expect(run.out.includes(part), `the CLI report does not name "${part}":\n${run.out}`);
        expect(await plant.stillPlanted(exec, found.planted), `the CLI run changed the planted ${name} row`);
        console.log(`[groups-cutover] CLI on a planted ${name}: exit ${run.code}`);
      } finally {
        await plant.undo(exec, found.planted);
      }
    }
    const restored = runCli(dbUrl, ['--group', groupId]);
    expect(restored.code === 0, `the CLI failed after the plants were put back (exit ${restored.code}):\n${restored.out}`);
  } finally {
    await client.query('delete from app_public.groups where id=$1', [groupId]);
    await client.query('delete from auth.users where id=any($1::uuid[])', [memberIds]);
  }
};

const main = async (): Promise<number> => {
  const dbUrl = process.env.DB_URL;
  if (!dbUrl) throw new Error('DB_URL is not set; run through ./boga test groups-cutover');
  const seed = process.env.GROUPS_CUTOVER_SEED ? parseSeed(process.env.GROUPS_CUTOVER_SEED) : DEFAULT_SEED;
  const steps = Number(process.env.GROUPS_CUTOVER_STEPS ?? DEFAULT_STEPS);
  console.log(`[groups-cutover] seed ${seed}, ${steps} steps`);
  const client = new Client({ connectionString: dbUrl });
  await client.connect();
  try {
    const result = await runProperties(client, { seed, steps, after: inTransaction });
    if (result.divergence || result.failures.length > 0) problems.push(`the seeded history failed: ${result.failures[0] ?? result.divergence?.difference}`);
    await committed(dbUrl, seed, steps, client);
  } finally {
    await client.end();
  }
  for (const problem of problems) console.error(`[groups-cutover] FAIL (seed ${seed}): ${problem}`);
  if (problems.length === 0) console.log(`[groups-cutover] ok: seed ${seed}`);
  return problems.length === 0 ? 0 : 1;
};

main().then((code) => { process.exitCode = code; }, (error: unknown) => {
  console.error(`[groups-cutover] FAIL: ${(error as Error).stack ?? String(error)}`);
  process.exitCode = 1;
});
