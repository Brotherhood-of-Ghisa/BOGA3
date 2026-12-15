// Board cutover compare entrypoint (rollout step 3: docs/runbook-hosted-operations.md).
//
//   DB_URL=<postgres connection string> npx tsx scripts/groups-cutover/cli.ts [--group <uuid>] [--exercise <uuid>]
//
// Rebuilds every group exercise with the full rebuild path and compares the
// result with the stored boards (entries, set scores, Certified scope, events).
// Every rebuild runs in a transaction that is rolled back, so stored boards are
// never changed. Exit 0: zero differences. Exit 1: a difference (named by group
// exercise and row) or a failure. Exit 2: nothing differed, but an exercise
// still had a comparison job queued and was not compared; rerun once the queue
// has drained. The connection string is read from the environment and never printed.
// Locally, supabase/scripts/groups-cutover-compare.sh supplies DB_URL.

import { Client } from 'pg';

import type { Db, ExerciseResult, Filter, Report } from './rebuild-compare.ts';
import { runCutoverCompare } from './rebuild-compare.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `--group <uuid>` and `--exercise <uuid>`: narrow the run; anything else is refused. */
export const parseArgs = (argv: string[]): Filter => {
  const filter: Filter = {};
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index];
    const value = argv[index + 1];
    if ((flag !== '--group' && flag !== '--exercise') || !value || !UUID.test(value)) {
      throw new Error(`usage: cli.ts [--group <uuid>] [--exercise <uuid>] (got "${argv.slice(index).join(' ')}")`);
    }
    if (flag === '--group') filter.groupId = value;
    else filter.exerciseId = value;
  }
  return filter;
};

/** A connected client as a Db: every scope is a transaction that ends in a rollback. */
export const clientDb = (client: Client): Db => ({
  query: async <T,>(sql: string, params: unknown[] = []) => (await client.query(sql, params)).rows as T[],
  scope: async <T,>(work: () => Promise<T>): Promise<T> => {
    // One snapshot for the whole scope: a set synced meanwhile cannot make a stored row look stale.
    await client.query('begin isolation level repeatable read');
    try {
      return await work();
    } finally {
      await client.query('rollback');
    }
  },
});

const progress = (result: ExerciseResult): string => {
  const name = `${result.exercise.name} (${result.exercise.id})`;
  if (result.status === 'compared') return `${result.differences.length === 0 ? 'ok' : 'DIFF'} ${name}: ${result.rows} rows, ${result.differences.length} differences`;
  return `${result.status} ${name}`;
};

/** The run: prints one line per exercise, then the differences and the verdict. Returns the exit code. */
export const main = async (client: Client, argv: string[], out: (line: string) => void = console.log): Promise<number> => {
  const filter = parseArgs(argv);
  const started = Date.now();
  const report: Report = await runCutoverCompare(clientDb(client), filter, (result) => out(`[groups-cutover] ${progress(result)}`));
  for (const line of report.lines) out(`[groups-cutover] ${line}`);
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  const totals = `${report.compared} exercises compared (${report.rows} stored rows), ${report.differences} differences, `
    + `${report.settled} record baselines settled (not differences), ${report.queued} queued, ${report.skipped} skipped, ${report.failed} failed (${seconds} s)`;
  if (report.exitCode === 0) out(`[groups-cutover] ok: ${totals}. Stored boards are untouched.`);
  else if (report.exitCode === 2) out(`[groups-cutover] NOT COMPARED: ${totals}. Rerun once the comparison queue has drained.`);
  else out(`[groups-cutover] FAIL: ${totals}. Stop the rollout. Stored boards are untouched.`);
  return report.exitCode;
};

const run = async (): Promise<number> => {
  const dbUrl = process.env.DB_URL;
  if (!dbUrl) throw new Error('DB_URL is not set (a postgres connection string; locally use supabase/scripts/groups-cutover-compare.sh)');
  const client = new Client({ connectionString: dbUrl });
  await client.connect();
  try {
    return await main(client, process.argv.slice(2));
  } finally {
    await client.end();
  }
};

if (require.main === module) {
  run().then((code) => { process.exitCode = code; }, (error: unknown) => {
    // The message can carry a connection error; it never carries the URL itself.
    console.error(`[groups-cutover] FAIL: ${(error as Error).message}`);
    process.exitCode = 1;
  });
}
