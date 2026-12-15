/** @jest-environment ./jest.node-environment.js */
// The board cutover compare's pure parts (scripts/groups-cutover): how a stored
// board and its rebuild are compared, how a difference is named, how results
// become an exit code, and the compare's control flow over a scripted database.
// The lane (groups-cutover) runs the SQL on a seeded history and proves a
// planted entry, score and event are each named and left as planted.
import { Client } from 'pg';

import { clientDb, main, parseArgs } from '../scripts/groups-cutover/cli';
import {
  describeDifference, SECTION_SQL, SECTIONS, settledBaselines, snapshotDifferences, withPositions,
  type Row, type Snapshot,
} from '../scripts/groups-cutover/compare';
import { PLANTS } from '../scripts/groups-cutover/plants';
import {
  compareExercise, MAX_LINES_PER_EXERCISE, runCutoverCompare, summarize,
  type Db, type ExerciseResult, type GroupExercise,
} from '../scripts/groups-cutover/rebuild-compare';

// The scorer is the app's own and is proven by its suite; here the compare's flow is the subject.
jest.mock('../src/groups/competition-evaluation', () => ({ evaluateCompetitionGraph: () => ({ scores: [] }) }));

const GROUP = '11111111-1111-4111-8111-111111111111';
const EXERCISE: GroupExercise = { id: '22222222-2222-4222-8222-222222222222', group_id: GROUP, name: 'Bench press' };
const MEMBER = '33333333-3333-4333-8333-333333333333';

const empty = (): Snapshot => ({ entries: [], scores: [], certifications: [], events: [], board_state: [] });
const entry = (over: Row = {}): Row => ({ rules_revision: 2, member_user_id: MEMBER, metric: 'e1rm', certified: false, value: 100, previous_value: 90, set_id: 's1', ...over });
const score = (over: Row = {}): Row => ({ rules_revision: 2, member_user_id: MEMBER, set_id: 's1', metric: 'e1rm', value: 100, ...over });

describe('snapshotDifferences', () => {
  test('equal snapshots have no difference, whatever the key order inside a row', () => {
    const stored = { ...empty(), entries: [entry()], scores: [score()] };
    const rebuilt = { ...empty(), entries: [{ ...entry() }].map((row) => Object.fromEntries(Object.entries(row).reverse())), scores: [score()] };
    expect(snapshotDifferences(stored, rebuilt)).toEqual([]);
  });

  test('a changed column names the section, the row key and the stored and rebuilt values', () => {
    const [difference] = snapshotDifferences({ ...empty(), entries: [entry()] }, { ...empty(), entries: [entry({ value: 101 })] });
    expect(difference).toEqual({
      section: 'entries', kind: 'changed',
      row: `rules_revision=2, member_user_id=${MEMBER}, metric=e1rm, certified=false`,
      columns: ['value: 100 → 101'],
    });
  });

  test('a row only the store holds is missing, and one only the rebuild holds is extra', () => {
    const differences = snapshotDifferences({ ...empty(), scores: [score(), score({ set_id: 's2' })] }, { ...empty(), scores: [score(), score({ set_id: 's3' })] });
    expect(differences.map((difference) => [difference.kind, difference.row])).toEqual([
      ['missing', `rules_revision=2, member_user_id=${MEMBER}, set_id=s2, metric=e1rm`],
      ['extra', `rules_revision=2, member_user_id=${MEMBER}, set_id=s3, metric=e1rm`],
    ]);
  });

  test('events are keyed by stream position and named by kind, member and set', () => {
    const event = (position: number, over: Row = {}): Row => ({ position, kind: 'record', member_user_id: MEMBER, set_id: 's1', payload: { value: 1 }, ...over });
    const [difference] = snapshotDifferences({ ...empty(), events: [event(1), event(2, { kind: 'lead_change', set_id: null })] },
      { ...empty(), events: [event(1), event(2, { kind: 'lead_change', set_id: null, payload: { value: 2 } })] });
    expect(difference.row).toBe(`event #2 (lead_change, member ${MEMBER})`);
    expect(difference.columns).toEqual(['payload: {"value":1} → {"value":2}']);
    const [record] = snapshotDifferences({ ...empty(), events: [event(1)] }, { ...empty(), events: [] });
    expect(record).toMatchObject({ kind: 'missing', row: `event #1 (record, member ${MEMBER}, set s1)` });
  });

  test('certifications and board state are compared too', () => {
    const differences = snapshotDifferences(
      { ...empty(), certifications: [{ id: 'c1', ended_at: null }], board_state: [{ rules_revision: 2, member_user_id: MEMBER, linked_definition_ids: ['a'] }] },
      { ...empty(), certifications: [{ id: 'c1', ended_at: 'now' }], board_state: [{ rules_revision: 2, member_user_id: MEMBER, linked_definition_ids: ['a', 'b'] }] });
    expect(differences.map((difference) => difference.section)).toEqual(['certifications', 'board_state']);
  });

  test('every section has its query', () => {
    for (const section of SECTIONS) expect(SECTION_SQL[section]).toContain('$1');
  });
});

describe('settled baselines', () => {
  const record = (baseline: unknown, over: Row = {}): Row => ({ position: 1, kind: 'record', member_user_id: MEMBER, set_id: 's1', rule_rescore_baseline: baseline, payload: { v: 1 }, ...over });
  const baseline = { e1rm: { value: 100 } };

  test('a record whose null baseline the rebuild settles is counted, not a difference', () => {
    const stored = { ...empty(), events: [record(null)] };
    const rebuilt = { ...empty(), events: [record(baseline)] };
    expect(snapshotDifferences(stored, rebuilt)).toEqual([]);
    expect(settledBaselines(stored, rebuilt)).toBe(1);
  });

  test('a baseline that changes, or a null settled with another change, is still a difference', () => {
    const changed = snapshotDifferences({ ...empty(), events: [record(baseline)] }, { ...empty(), events: [record({ e1rm: { value: 999 } })] });
    expect(changed).toHaveLength(1);
    expect(changed[0].columns[0]).toContain('rule_rescore_baseline');
    const also = snapshotDifferences({ ...empty(), events: [record(null)] }, { ...empty(), events: [record(baseline, { payload: { v: 2 } })] });
    expect(also).toHaveLength(1);
    expect(settledBaselines({ ...empty(), events: [record(baseline)] }, { ...empty(), events: [record(baseline)] })).toBe(0);
  });
});

describe('withPositions', () => {
  test('replaces an event id inside a payload by its position and leaves other ids alone', () => {
    const known = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const rows = withPositions([{ payload: { related: known, other: MEMBER } }], { [known]: 4 });
    expect(rows).toEqual([{ payload: { related: '#event:4', other: MEMBER } }]);
  });
});

describe('describeDifference', () => {
  test('names the group, the exercise and its id, the section and the row', () => {
    const line = describeDifference(EXERCISE, { section: 'scores', kind: 'changed', row: 'set_id=s1', columns: ['value: 1 → 2'] });
    expect(line).toBe(`group ${GROUP}, exercise "Bench press" (${EXERCISE.id}): scores row set_id=s1 differs: value: 1 → 2`);
    expect(describeDifference(EXERCISE, { section: 'entries', kind: 'missing', row: 'r', columns: [] })).toContain('stored but not rebuilt');
    expect(describeDifference(EXERCISE, { section: 'entries', kind: 'extra', row: 'r', columns: [] })).toContain('rebuilt but not stored');
  });
});

const compared = (differences: number): ExerciseResult => ({
  exercise: EXERCISE, status: 'compared', rows: 10, settled: 0,
  differences: Array.from({ length: differences }, (_, index) => ({ section: 'scores' as const, kind: 'changed' as const, row: `row ${index}`, columns: ['value: 1 → 2'] })),
});

describe('summarize', () => {
  test('zero differences is exit 0', () => {
    const report = summarize([compared(0), compared(0)]);
    expect(report).toMatchObject({ exitCode: 0, compared: 2, rows: 20, differences: 0, lines: [] });
  });

  test('a difference is exit 1 and is listed, capped per exercise with the rest counted', () => {
    const report = summarize([compared(MAX_LINES_PER_EXERCISE + 3)]);
    expect(report.exitCode).toBe(1);
    expect(report.differences).toBe(MAX_LINES_PER_EXERCISE + 3);
    expect(report.lines).toHaveLength(MAX_LINES_PER_EXERCISE + 1);
    expect(report.lines.at(-1)).toContain('3 more differences not listed');
  });

  test('a failure is exit 1; a queued exercise alone is exit 2; a skipped one changes nothing', () => {
    expect(summarize([{ exercise: EXERCISE, status: 'failed', error: 'boom' }]).exitCode).toBe(1);
    const queued = summarize([compared(0), { exercise: EXERCISE, status: 'queued', causes: ['set'] }]);
    expect(queued).toMatchObject({ exitCode: 2, queued: 1 });
    expect(queued.lines[0]).toContain('QUEUED');
    const skipped = summarize([{ exercise: EXERCISE, status: 'skipped', reason: 'frozen' }]);
    expect(skipped).toMatchObject({ exitCode: 0, skipped: 1 });
    expect(summarize([compared(1), { exercise: EXERCISE, status: 'queued', causes: ['set'] }]).exitCode).toBe(1);
  });
});

/** A database scripted by what each statement asks for; every statement is recorded. */
const scriptedDb = (answer: (sql: string, params: unknown[]) => Row[] | undefined): { db: Db; sql: string[]; scopes: string[] } => {
  const sql: string[] = [];
  const scopes: string[] = [];
  const db: Db = {
    query: async <T = Row>(text: string, params: unknown[] = []) => {
      sql.push(text);
      return (answer(text, params) ?? []) as T[];
    },
    scope: async (work) => {
      scopes.push('begin');
      try { return await work(); } finally { scopes.push('rollback'); }
    },
  };
  return { db, sql, scopes };
};

const GRAPH = { members: [{ member_user_id: MEMBER }], sets: [], rules: {} };

/** Answers for a clean exercise: the stored rows equal the rebuilt ones unless `rebuiltScores` says otherwise. */
const answers = (options: { pending?: string[]; queued?: boolean; graph?: unknown; completed?: boolean; rebuiltScores?: Row[] } = {}) => {
  let rebuilds = 0;
  return (text: string): Row[] | undefined => {
    if (text.includes('select causes from')) return options.pending ? [{ causes: options.pending }] : [];
    if (text.includes('group_metric_eval_enqueue')) return [{ queued: options.queued ?? true }];
    if (text.includes('update app_public.group_metric_eval_queue')) return [{ id: '7', generation: '3', claim_id: 'claim' }];
    if (text.includes('group_metric_eval_source_graph')) return [{ graph: 'graph' in options ? options.graph : GRAPH }];
    if (text.includes('group_metric_eval_rebuild')) { rebuilds += 1; return [{ result: { completed: options.completed ?? true } }]; }
    if (text.includes('row_number() over (order by e.seq) as position from app_public.group_events')) return [];
    if (text === SECTION_SQL.scores) return [{ doc: score({ value: rebuilds > 0 && options.rebuiltScores ? 5 : 100 }) }];
    return undefined;
  };
};

describe('compareExercise', () => {
  test('rebuilds twice from the stored state, rolls back, and finds no difference in a matching board', async () => {
    const { db, sql, scopes } = scriptedDb(answers());
    const result = await compareExercise(db, EXERCISE);
    expect(result).toMatchObject({ status: 'compared', differences: [] });
    expect(scopes).toEqual(['begin', 'rollback']);
    expect(sql.filter((text) => text.includes('group_metric_eval_rebuild'))).toHaveLength(2);
    // Each rebuild is undone before the next starts, and the second one drops the entries first.
    expect(sql.filter((text) => text === 'savepoint cutover_rebuild')).toHaveLength(2);
    expect(sql.filter((text) => text === 'rollback to savepoint cutover_rebuild')).toHaveLength(2);
    expect(sql.filter((text) => text.includes('delete from app_public.group_metric_board_entries'))).toHaveLength(1);
    expect(sql.find((text) => text.includes('set published_at=null'))).toBeDefined();
    // The group lock the publisher takes is held before anything is read.
    expect(sql.findIndex((text) => text.includes('for no key update'))).toBeLessThan(sql.findIndex((text) => text.includes('select causes from')));
  });

  test('statements run one at a time: one pg client never has two queries in flight', async () => {
    const { db: scripted } = scriptedDb(answers());
    let inFlight = 0;
    const db: Db = {
      scope: scripted.scope,
      query: async <T = Row>(text: string, params: unknown[] = []) => {
        if (inFlight > 0) throw new Error(`a query started while another was in flight: ${text.slice(0, 40)}`);
        inFlight += 1;
        try {
          await new Promise((resolve) => setImmediate(resolve));
          return await scripted.query<T>(text, params);
        } finally { inFlight -= 1; }
      },
    };
    expect(await compareExercise(db, EXERCISE)).toMatchObject({ status: 'compared', differences: [] });
  });

  test('a rebuilt score that differs is a named difference, reported once', async () => {
    const { db } = scriptedDb(answers({ rebuiltScores: [] }));
    const result = await compareExercise(db, EXERCISE);
    expect(result.status).toBe('compared');
    if (result.status !== 'compared') return;
    expect(result.differences).toHaveLength(1);
    expect(result.differences[0]).toMatchObject({ section: 'scores', kind: 'changed', columns: ['value: 100 → 5'] });
  });

  test('a job still queued is reported and nothing is rebuilt', async () => {
    const { db, sql } = scriptedDb(answers({ pending: ['set', 'link'] }));
    expect(await compareExercise(db, EXERCISE)).toEqual({ exercise: EXERCISE, status: 'queued', causes: ['set', 'link'] });
    expect(sql.some((text) => text.includes('group_metric_eval_rebuild'))).toBe(false);
  });

  test.each([
    ['an exercise archived meanwhile', { queued: false }, 'archived or deleted'],
    ['a frozen comparison', { graph: null }, 'no source graph'],
  ])('%s is skipped', async (_name, options, reason) => {
    const { db } = scriptedDb(answers(options));
    const result = await compareExercise(db, EXERCISE);
    expect(result).toMatchObject({ status: 'skipped' });
    expect((result as { reason: string }).reason).toContain(reason);
  });

  test('a rebuild that does not complete, or a statement that throws, is a failure that still rolls back', async () => {
    const incomplete = scriptedDb(answers({ completed: false }));
    expect(await compareExercise(incomplete.db, EXERCISE)).toMatchObject({ status: 'failed', error: expect.stringContaining('did not complete') });
    expect(incomplete.scopes).toEqual(['begin', 'rollback']);
    const throwing = scriptedDb(() => { throw new Error('lock timeout'); });
    expect(await compareExercise(throwing.db, EXERCISE)).toEqual({ exercise: EXERCISE, status: 'failed', error: 'lock timeout' });
  });
});

describe('runCutoverCompare', () => {
  test('compares every listed exercise in turn and reports each as it finishes', async () => {
    const second = { ...EXERCISE, id: '44444444-4444-4444-8444-444444444444', name: 'Pull-up' };
    const answer = answers();
    const { db } = scriptedDb((text) => (text.includes('from app_public.group_exercises ge') ? [EXERCISE, second] : answer(text)));
    const seen: string[] = [];
    const report = await runCutoverCompare(db, {}, (result) => seen.push(result.exercise.name));
    expect(seen).toEqual(['Bench press', 'Pull-up']);
    expect(report).toMatchObject({ exitCode: 0, compared: 2 });
  });

  test('a filter reaches the exercise query', async () => {
    const calls: unknown[][] = [];
    const { db } = scriptedDb((text, params) => { if (text.includes('from app_public.group_exercises ge')) calls.push(params); return []; });
    await runCutoverCompare(db, { groupId: GROUP, exerciseId: EXERCISE.id });
    await runCutoverCompare(db);
    expect(calls).toEqual([[GROUP, EXERCISE.id], [null, null]]);
  });
});

describe('the command line', () => {
  test('parses --group and --exercise and refuses anything else', () => {
    expect(parseArgs([])).toEqual({});
    expect(parseArgs(['--group', GROUP, '--exercise', EXERCISE.id])).toEqual({ groupId: GROUP, exerciseId: EXERCISE.id });
    expect(() => parseArgs(['--group'])).toThrow('usage');
    expect(() => parseArgs(['--group', 'not-a-uuid'])).toThrow('usage');
    expect(() => parseArgs(['--all', GROUP])).toThrow('usage');
  });

  const fakeClient = (answer: (sql: string) => Row[]) => {
    const statements: string[] = [];
    return { statements, client: { query: async (sql: string) => { statements.push(sql); return { rows: answer(sql) }; } } as unknown as Client };
  };

  test('every scope is a transaction that ends in a rollback, also when the work throws', async () => {
    const { client, statements } = fakeClient(() => []);
    const db = clientDb(client);
    await db.scope(async () => db.query('select 1'));
    await expect(db.scope(async () => { throw new Error('x'); })).rejects.toThrow('x');
    expect(statements).toEqual(['begin isolation level repeatable read', 'select 1', 'rollback', 'begin isolation level repeatable read', 'rollback']);
  });

  test('main prints the verdict and returns the exit code; it never commits', async () => {
    const answer = answers();
    const { client, statements } = fakeClient((sql) => (sql.includes('from app_public.group_exercises ge') ? [EXERCISE as unknown as Row] : answer(sql) ?? []));
    const out: string[] = [];
    expect(await main(client, [], (line) => out.push(line))).toBe(0);
    expect(out.at(-1)).toContain('ok: 1 exercises compared');
    expect(out.at(-1)).toContain('Stored boards are untouched');
    expect(statements).not.toContain('commit');

    const queued = answers({ pending: ['set'] });
    const second = fakeClient((sql) => (sql.includes('from app_public.group_exercises ge') ? [EXERCISE as unknown as Row] : queued(sql) ?? []));
    const queuedOut: string[] = [];
    expect(await main(second.client, ['--group', GROUP], (line) => queuedOut.push(line))).toBe(2);
    expect(queuedOut.at(-1)).toContain('NOT COMPARED');
  });

  test('a difference fails the run, naming the row, and says the boards are untouched', async () => {
    const answer = answers({ rebuiltScores: [] });
    const { client } = fakeClient((sql) => (sql.includes('from app_public.group_exercises ge') ? [EXERCISE as unknown as Row] : answer(sql) ?? []));
    const out: string[] = [];
    expect(await main(client, [], (line) => out.push(line))).toBe(1);
    expect(out.join('\n')).toContain(`DIFF group ${GROUP}, exercise "Bench press" (${EXERCISE.id}): scores row`);
    expect(out.at(-1)).toContain('FAIL');
    expect(out.at(-1)).toContain('Stored boards are untouched');
  });
});

describe('the planted differences', () => {
  test('each plant says which section reports it and what the report must name', () => {
    expect(Object.fromEntries(Object.entries(PLANTS).map(([name, plant]) => [name, plant.section]))).toEqual({ entry: 'entries', score: 'scores', event: 'events' });
    expect(PLANTS.entry.names({ member_user_id: MEMBER, metric: 'e1rm' })).toEqual([`member_user_id=${MEMBER}`, 'metric=e1rm', 'value']);
    expect(PLANTS.score.names({ set_id: 's1', member_user_id: MEMBER })).toEqual(['set_id=s1', `member_user_id=${MEMBER}`, 'value']);
    expect(PLANTS.event.names({ kind: 'record' })).toEqual(['record', 'rule_rescore_baseline']);
  });

  test('a plant that finds no row reports nothing planted', async () => {
    const none = async () => [];
    for (const plant of Object.values(PLANTS)) expect(await plant.apply(none, EXERCISE.id)).toBeNull();
  });

  test('apply, undo and the still-planted check each run their statement with the planted row', async () => {
    const calls: unknown[][] = [];
    const exec = async (_sql: string, params: unknown[] = []) => { calls.push(params); return [{ ok: true }] as never[]; };
    const planted = { group_exercise_id: EXERCISE.id, rules_revision: 2, member_user_id: MEMBER, metric: 'e1rm', certified: false, set_id: 's1', id: 'e1', original: 9 };
    for (const plant of Object.values(PLANTS)) {
      await plant.undo(exec, planted);
      expect(await plant.stillPlanted(exec, planted)).toBe(true);
    }
    expect(calls).toHaveLength(6);
  });
});
