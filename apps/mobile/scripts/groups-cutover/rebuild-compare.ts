// The board cutover compare: every group exercise is rebuilt with the full
// rebuild path (group_metric_eval_rebuild over the whole source graph, scored
// by the app's TS) inside a scope that is always rolled back, and the boards
// it leaves are compared with the board that was stored. Members who have left
// are not in the graph: their stored scores and entries are frozen history
// and are neither rebuilt nor dropped. Nothing is committed, so
// a difference never changes a stored board; the scope also holds the group's
// publication lock only while that one exercise is compared.
//
// The compare's reach: scores, entries, Certified scope and board state exactly;
// events only as far as record rescore baselines.
//
// An exercise with a comparison job still queued or claimed has a stored board
// that is behind by design; it is reported as queued and never compared.

import { evaluateCompetitionGraph, type CompetitionEvaluationGraph } from '../../src/groups/competition-evaluation.ts';
import {
  describeDifference, SECTION_SQL, SECTIONS, settledBaselines, snapshotDifferences, withPositions,
  type Difference, type Row, type Snapshot,
} from './compare.ts';

/** What the compare needs of a database: statements, and a scope it always rolls back. */
export type Db = {
  query<T = Row>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Runs `work` in a transaction (or savepoint) that is rolled back whether `work` returns or throws. */
  scope<T>(work: () => Promise<T>): Promise<T>;
};

export type GroupExercise = { id: string; group_id: string; name: string };

export type ExerciseResult =
  | { exercise: GroupExercise; status: 'compared'; rows: number; differences: Difference[]; settled: number }
  | { exercise: GroupExercise; status: 'queued'; causes: string[] }
  /** Nothing to rebuild: the exercise was archived meanwhile, or has no source graph (frozen). */
  | { exercise: GroupExercise; status: 'skipped'; reason: string }
  | { exercise: GroupExercise; status: 'failed'; error: string };

export type Filter = { groupId?: string | null; exerciseId?: string | null };

/** Exercises the rebuild reaches: not archived, in a group that is not deleted. */
const EXERCISES_SQL = `select ge.id, ge.group_id, ge.name from app_public.group_exercises ge
  join app_public.groups g on g.id=ge.group_id
  where ge.archived_at is null and g.deleted_at is null
    and ($1::uuid is null or ge.group_id=$1) and ($2::uuid is null or ge.id=$2)
  order by ge.group_id, ge.name, ge.id`;

const EVENT_IDS_SQL = `select e.id, row_number() over (order by e.seq) as position
  from app_public.group_events e where e.group_exercise_id=$1`;

/** Bound per exercise, not a hosted limit: a rebuild of one exercise's whole history. */
const STATEMENT_TIMEOUT = '10min';
const LOCK_TIMEOUT = '30s';

export const listExercises = (db: Db, filter: Filter = {}): Promise<GroupExercise[]> =>
  db.query<GroupExercise>(EXERCISES_SQL, [filter.groupId ?? null, filter.exerciseId ?? null]);

/** The exercise's stored board, as the compare reads it. */
export const snapshot = async (db: Db, exerciseId: string): Promise<Snapshot> => {
  const ids = Object.fromEntries((await db.query<{ id: string; position: string }>(EVENT_IDS_SQL, [exerciseId]))
    .map((row) => [row.id, Number(row.position)]));
  // One section at a time: one pg client runs one query at a time.
  const result: Partial<Snapshot> = {};
  for (const section of SECTIONS) {
    const found = await db.query(SECTION_SQL[section], [exerciseId]);
    result[section] = withPositions(found.map((row) => row.doc as Row), ids);
  }
  return result as Snapshot;
};

/**
 * The exercise's rebuild: queue a whole-graph job with the `rules` cause (a
 * rescore: scores, entries and rescore baselines follow the stored facts, and
 * the events already written stay history), claim it, score the graph,
 * publish through the rebuild path. `fromScratch` first drops the current
 * revision's entries of the members the graph reaches and publishes silently
 * (as a revision's first publication does, so no event is written), so the
 * entries are derived again from the scores, links and certifications alone.
 */
const rebuild = async (db: Db, exercise: GroupExercise, fromScratch: boolean): Promise<{ skipped: string } | null> => {
  const [{ queued }] = await db.query<{ queued: boolean }>(
    "select app_public.group_metric_eval_enqueue($1,$2,'rules') as queued", [exercise.group_id, exercise.id]);
  if (!queued) return { skipped: 'archived or deleted while the compare ran' };
  const [job] = await db.query<{ id: string; generation: string; claim_id: string }>(
    `update app_public.group_metric_eval_queue set claimed_until=now()+interval '10 minutes', claim_id=gen_random_uuid()
      where group_exercise_id=$1 returning id, generation, claim_id`, [exercise.id]);
  const sourceGraph = async (): Promise<CompetitionEvaluationGraph | null> => (await db.query<{ graph: CompetitionEvaluationGraph | null }>(
    'select app_public.group_metric_eval_source_graph($1,$2) as graph', [exercise.group_id, exercise.id]))[0].graph;
  let graph = await sourceGraph();
  if (!graph) return { skipped: 'no source graph (frozen comparison)' };
  if (fromScratch) {
    await db.query(`update app_public.group_rule_revisions set published_at=null
      where group_exercise_id=$1 and revision=(select rules_revision from app_public.group_exercises where id=$1)`, [exercise.id]);
    await db.query(`delete from app_public.group_metric_board_entries e
      where e.group_exercise_id=$1 and e.rules_revision=(select x.rules_revision from app_public.group_exercises x where x.id=$1)
        and e.member_user_id::text in (select m->>'member_user_id' from jsonb_array_elements($2::jsonb->'members') m)`,
    [exercise.id, JSON.stringify(graph)]);
    // The graph carries the state it was built from; the publication checks the evaluation against a new one.
    graph = await sourceGraph();
    if (!graph) return { skipped: 'no source graph (frozen comparison)' };
  }
  const [{ result }] = await db.query<{ result: { completed?: boolean } }>(
    'select app_public.group_metric_eval_rebuild($1::bigint,$2::bigint,$3::uuid,$4::jsonb) as result',
    [job.id, job.generation, job.claim_id, JSON.stringify(evaluateCompetitionGraph(graph))]);
  if (result?.completed !== true) throw new Error(`the rebuild did not complete: ${JSON.stringify(result)}`);
  return null;
};

/** One rebuild from the stored state, then the state put back: its snapshot, or why nothing was rebuilt. */
const rebuilt = async (db: Db, exercise: GroupExercise, fromScratch: boolean): Promise<Snapshot | { skipped: string }> => {
  await db.query('savepoint cutover_rebuild');
  try {
    const skipped = await rebuild(db, exercise, fromScratch);
    return skipped ?? await snapshot(db, exercise.id);
  } finally {
    await db.query('rollback to savepoint cutover_rebuild');
  }
};

/**
 * Rebuilds one exercise and compares it with its stored board; the scope
 * rolls everything back. Two rebuilds start from the stored state: one over
 * it, which finds what the rebuild path would change in scores, Certified
 * scope, events and board state; one with the current revision's entries
 * dropped first, which finds an entry the stored board has wrong. Events are
 * history no rebuild can write again, and a rescore (cause `rules`) leaves
 * records, voids and lead changes as they are, so the only event data the
 * compare checks is each record's rescore baseline (a stored null that the
 * rebuild settles is counted, not reported). A missing or extra record, void
 * or lead-change event is not detected.
 */
export const compareExercise = (db: Db, exercise: GroupExercise): Promise<ExerciseResult> => db.scope(async (): Promise<ExerciseResult> => {
  try {
    await db.query(`set local statement_timeout='${STATEMENT_TIMEOUT}'`);
    await db.query(`set local lock_timeout='${LOCK_TIMEOUT}'`);
    // The same locks the publisher takes, so no publication lands between the snapshots.
    await db.query('select 1 from app_public.groups where id=$1 for no key update', [exercise.group_id]);
    await db.query('select pg_advisory_xact_lock(25005,hashtext($1::text))', [exercise.group_id]);
    const [pending] = await db.query<{ causes: string[] }>(
      'select causes from app_public.group_metric_eval_queue where group_exercise_id=$1', [exercise.id]);
    if (pending) return { exercise, status: 'queued', causes: pending.causes };
    const stored = await snapshot(db, exercise.id);
    const over = await rebuilt(db, exercise, false);
    if ('skipped' in over) return { exercise, status: 'skipped', reason: over.skipped };
    const scratch = await rebuilt(db, exercise, true);
    if ('skipped' in scratch) return { exercise, status: 'skipped', reason: scratch.skipped };
    const seen = new Set<string>();
    const differences = [...snapshotDifferences(stored, over), ...snapshotDifferences(stored, scratch).filter((d) => d.section === 'entries')]
      .filter((difference) => {
        const key = JSON.stringify(difference);
        return seen.has(key) ? false : (seen.add(key), true);
      });
    return { exercise, status: 'compared', rows: SECTIONS.reduce((sum, section) => sum + stored[section].length, 0), differences,
      settled: settledBaselines(stored, over) };
  } catch (error) {
    return { exercise, status: 'failed', error: (error as Error).message };
  }
});

export type Report = {
  results: ExerciseResult[];
  compared: number;
  rows: number;
  differences: number;
  /** Stored records that held no rescore baseline and were given one: informational. */
  settled: number;
  queued: number;
  skipped: number;
  failed: number;
  /** 0: every exercise compared, zero differences. 1: a difference or a failure. 2: only queued exercises stopped it. */
  exitCode: 0 | 1 | 2;
  lines: string[];
};

/** The most differences printed for one exercise; the count still includes them all. */
export const MAX_LINES_PER_EXERCISE = 20;

/** Folds the results into the counts, the exit code and the report lines. */
export const summarize = (results: ExerciseResult[]): Report => {
  const lines: string[] = [];
  const count = { compared: 0, rows: 0, differences: 0, settled: 0, queued: 0, skipped: 0, failed: 0 };
  for (const result of results) {
    const where = `group ${result.exercise.group_id}, exercise "${result.exercise.name}" (${result.exercise.id})`;
    if (result.status === 'compared') {
      count.compared += 1;
      count.rows += result.rows;
      count.differences += result.differences.length;
      count.settled += result.settled;
      for (const difference of result.differences.slice(0, MAX_LINES_PER_EXERCISE)) lines.push(`DIFF ${describeDifference(result.exercise, difference)}`);
      if (result.differences.length > MAX_LINES_PER_EXERCISE) {
        lines.push(`DIFF ${where}: ${result.differences.length - MAX_LINES_PER_EXERCISE} more differences not listed`);
      }
    } else if (result.status === 'queued') {
      count.queued += 1;
      lines.push(`QUEUED ${where}: a comparison job (${result.causes.join(',')}) is still pending; not compared`);
    } else if (result.status === 'skipped') {
      count.skipped += 1;
      lines.push(`SKIPPED ${where}: ${result.reason}`);
    } else {
      count.failed += 1;
      lines.push(`FAILED ${where}: ${result.error}`);
    }
  }
  const exitCode = count.differences > 0 || count.failed > 0 ? 1 : count.queued > 0 ? 2 : 0;
  return { results, ...count, exitCode, lines };
};

/** Every exercise (or the filtered ones), in turn. */
export const runCutoverCompare = async (db: Db, filter: Filter = {}, onResult?: (result: ExerciseResult) => void): Promise<Report> => {
  const results: ExerciseResult[] = [];
  for (const exercise of await listExercises(db, filter)) {
    const result = await compareExercise(db, exercise);
    results.push(result);
    onResult?.(result);
  }
  return summarize(results);
};
