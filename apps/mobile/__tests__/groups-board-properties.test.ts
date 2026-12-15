/** @jest-environment ./jest.node-environment.js */
// The board property suite's pure parts (scripts/groups-properties): the
// seeded generator replays from its seed, the operation model stays valid,
// pushes carry the wire shape, and a difference is reported by section with
// its step and seed. The lane (groups-board-properties) runs them on the
// database and proves the comparison against the full rebuild.
import { checkPlant, checkReplay, PLANT_SECTIONS, routingProblem } from '../scripts/groups-properties/checks';
import { canonicalize, divergenceMessage, SECTIONS, snapshotDifference, type Snapshot } from '../scripts/groups-properties/compare';
import { definitionEntity, initialDefinitions, linkEntity, sessionEntities } from '../scripts/groups-properties/entities';
import {
  applyOperation,
  describeOperation,
  drawStep,
  generateOperations,
  initialModel,
  MEMBER_COUNT,
  OPERATION_KINDS,
  type Model,
  type Operation,
} from '../scripts/groups-properties/operations';
import { createRandom, parseSeed } from '../scripts/groups-properties/random';
import type { RunResult } from '../scripts/groups-properties/runner';

describe('the seeded generator', () => {
  test('one seed gives one sequence; another seed gives another', () => {
    const first = generateOperations(createRandom(42), 300).map(describeOperation);
    const again = generateOperations(createRandom(42), 300).map(describeOperation);
    const other = generateOperations(createRandom(43), 300).map(describeOperation);
    expect(again).toEqual(first);
    expect(other).not.toEqual(first);
  });

  test('draws stay in range and pick only from the list', () => {
    const random = createRandom(7);
    for (let draw = 0; draw < 1000; draw += 1) {
      const value = random.next();
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
      expect(random.int(5)).toBeLessThan(5);
      expect(['a', 'b']).toContain(random.pick(['a', 'b']));
    }
    expect(() => random.int(0)).toThrow('positive integer');
    expect(() => random.pick([])).toThrow('non-empty');
  });

  test.each([['0', 0], ['4294967295', 4294967295], [' 12 ', 12]])('parses the seed %p', (text, seed) => {
    expect(parseSeed(text)).toBe(seed);
  });

  test.each(['-1', '4294967296', '1.5', 'abc', ''])('rejects the seed %p', (text) => {
    expect(() => parseSeed(text)).toThrow('a seed is an integer');
  });
});

describe('the operation model', () => {
  const walk = (seed: number, steps: number): { model: Model; operations: Operation[] } => {
    const model = initialModel();
    const random = createRandom(seed);
    const operations: Operation[] = [];
    for (let step = 0; step < steps; step += 1) {
      operations.push(drawStep(model, random));
      // The owner and one other member always stay, so a certifier exists.
      expect(model.active[0]).toBe(true);
      expect(model.active.filter(Boolean).length).toBeGreaterThanOrEqual(2);
    }
    return { model, operations };
  };

  test('a long run draws every kind of operation, across every member', () => {
    const { operations } = walk(1, 2000);
    expect(new Set(operations.map((operation) => operation.kind))).toEqual(new Set(OPERATION_KINDS));
    const members = new Set(operations.flatMap((operation) => ('member' in operation ? [operation.member] : [])));
    expect(members.size).toBe(MEMBER_COUNT);
  });

  test('the clock only moves forward, and every operation names something that exists', () => {
    const model = initialModel();
    const random = createRandom(9);
    let clock = model.clock;
    for (let step = 0; step < 500; step += 1) {
      const operation = drawStep(model, random);
      expect(model.clock).toBeGreaterThan(clock);
      clock = model.clock;
      if ('session' in operation) expect(model.sessions.some((session) => session.id === operation.session)).toBe(true);
    }
  });

  test('applying records the write in the model', () => {
    const model = initialModel();
    const start: Operation = { kind: 'start_session', member: 1, session: 'm1-s0', block: 'm1-s0-b0', definition: 'bench',
      set: 'm1-s0-b0-x0', weight: '60', reps: '5' };
    applyOperation(model, start);
    applyOperation(model, { kind: 'edit_set', member: 1, session: 'm1-s0', block: 'm1-s0-b0', set: 'm1-s0-b0-x0', weight: '70', reps: '3' });
    applyOperation(model, { kind: 'set_effort', member: 1, session: 'm1-s0', block: 'm1-s0-b0', set: 'm1-s0-b0-x0',
      setType: 'warm_up', performance: 'skipped' });
    applyOperation(model, { kind: 'delete_set', member: 1, session: 'm1-s0', block: 'm1-s0-b0', set: 'm1-s0-b0-x0' });
    applyOperation(model, { kind: 'exclude_block', member: 1, session: 'm1-s0', block: 'm1-s0-b0', excluded: true });
    applyOperation(model, { kind: 'complete_session', member: 1, session: 'm1-s0' });
    applyOperation(model, { kind: 'link', member: 1, definition: 'row', exercise: 0 });
    applyOperation(model, { kind: 'definition_mode', member: 1, definition: 'row', mode: 'per_side_load' });
    applyOperation(model, { kind: 'leave', member: 2 });
    applyOperation(model, { kind: 'exercise_rules', exercise: 1, loadMode: 'per_side_load', contribution: 0.5 });
    applyOperation(model, { kind: 'bodyweight_toggle', enabled: false });
    applyOperation(model, { kind: 'certify', certifier: 0, exercise: 0, metric: 'e1rm', pick: 3 });

    const [session] = model.sessions;
    expect(session).toMatchObject({ status: 'completed', completedAt: 0, blocks: [{ excluded: true }] });
    expect(session.blocks[0].sets[0]).toMatchObject({ weight: '70', reps: '3', setType: 'warm_up', performance: 'skipped', deleted: true });
    expect(model.links[1].row).toBe(0);
    expect(model.modes[1].row).toBe('per_side_load');
    expect(model.active[2]).toBe(false);
    expect(model.exercises[1]).toEqual({ loadMode: 'per_side_load', contribution: 0.5 });
    expect(model.bodyweightEnabled).toBe(false);
    expect(() => applyOperation(model, { kind: 'add_set', member: 1, session: 'nope', block: 'b', set: 'x', weight: '1', reps: '1' }))
      .toThrow('no session nope');
  });

  test('describes an operation on one line', () => {
    expect(describeOperation({ kind: 'link', member: 2, definition: 'row', exercise: null })).toBe('link member=2 definition=row exercise=-');
  });
});

describe('sync_push entities', () => {
  test('a started session pushes its session, block and set at the model clock', () => {
    const model = initialModel();
    model.clock = 5000;
    const operation: Operation = { kind: 'start_session', member: 0, session: 'm0-s0', block: 'm0-s0-b0', definition: 'pullup',
      set: 'm0-s0-b0-x0', weight: '10', reps: '6' };
    applyOperation(model, operation);
    const entities = sessionEntities(model, operation, 1_000_000)!;
    expect(entities.map((entity) => entity.type)).toEqual(['sessions', 'session_exercises', 'exercise_sets']);
    expect(entities[0]).toMatchObject({ id: 'm0-s0', client_updated_at_ms: 1_005_000,
      fields: { status: 'active', started_at: 1_005_000, completed_at: null, deleted_at: null } });
    expect(entities[1].fields).toMatchObject({ session_id: 'm0-s0', exercise_definition_id: 'pullup', exclude_from_groups: false });
    expect(entities[2].fields).toMatchObject({ session_exercise_id: 'm0-s0-b0', weight_value: '10', reps_value: '6',
      set_type: 'rir_2', performance_status: null, deleted_at: null });

    model.clock = 65_000;
    const complete: Operation = { kind: 'complete_session', member: 0, session: 'm0-s0' };
    applyOperation(model, complete);
    expect(sessionEntities(model, complete, 1_000_000)![0].fields).toMatchObject({ status: 'completed', completed_at: 1_065_000, duration_sec: 60 });
    model.clock = 70_000;
    const remove: Operation = { kind: 'delete_set', member: 0, session: 'm0-s0', block: 'm0-s0-b0', set: 'm0-s0-b0-x0' };
    applyOperation(model, remove);
    expect(sessionEntities(model, remove, 1_000_000)![0].fields).toMatchObject({ deleted_at: 1_070_000 });
    expect(sessionEntities(model, { kind: 'leave', member: 1 }, 0)).toBeNull();
  });

  test('an unlink tombstones the link and keeps its last exercise', () => {
    expect(linkEntity('g', 'row', null, 'ex-1', 10, 20)).toMatchObject({ id: 'g:row',
      fields: { group_exercise_id: 'ex-1', created_at: 10, updated_at: 20, deleted_at: 20 } });
    expect(linkEntity('g', 'row', 'ex-2', 'ex-1', 10, 20).fields).toMatchObject({ group_exercise_id: 'ex-2', deleted_at: null });
  });

  test('definitions carry their load mode; the pull-up counts bodyweight', () => {
    expect(definitionEntity('bench', 'per_side_load', 3).fields).toMatchObject({ load_input_mode: 'per_side_load', bodyweight_contribution: 0 });
    expect(initialDefinitions(1).map((entity) => [entity.id, entity.fields.bodyweight_contribution])).toEqual([['bench', 0], ['pullup', 1], ['row', 0]]);
  });
});

describe('comparison and reports', () => {
  const snapshot = (overrides: Partial<Snapshot> = {}): Snapshot =>
    ({ ...Object.fromEntries(SECTIONS.map((section) => [section, []])), ...overrides }) as Snapshot;

  test('event ids compare by position and tokens are left out', () => {
    const id = '11111111-2222-4333-8444-555555555555';
    const member = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    expect(canonicalize({ related: id, text: `see ${id}`, member, write_token: 'x', rows: [{ token: 1, value: 2 }] }, { [id]: 4 }))
      .toEqual({ related: '#event:4', text: 'see #event:4', member, rows: [{ value: 2 }] });
  });

  test('the first difference is reported in reading order: boards before tables', () => {
    expect(snapshotDifference(snapshot(), snapshot())).toBeNull();
    const full = snapshot({ boards: [{ place: 1 }], entries: [{ value: 5 }] });
    const live = snapshot({ boards: [{ place: 2 }], entries: [{ value: 6 }] });
    expect(snapshotDifference(full, live)).toBe('boards[0].place: 1 ≠ 2');
    expect(snapshotDifference(snapshot({ events: [{}] }), snapshot())).toBe('events: 1 items ≠ 0 items');
  });

  test('a divergence names its step, seed and replay command', () => {
    const message = divergenceMessage({ seed: 9, steps: 300, step: 12, operation: 'edit_set member=1',
      publication: '#3, job 7 (Bench press; causes set)', difference: 'entries[0].value: 5 ≠ 6' });
    expect(message).toContain('at step 12 of seed 9');
    expect(message).toContain('edit_set member=1');
    expect(message).toContain('GROUPS_PROPERTIES_SEED=9 GROUPS_PROPERTIES_STEPS=300 ./boga test groups-board-properties');
  });
});

describe('the self-checks', () => {
  const result = (overrides: Partial<RunResult> = {}): RunResult => ({ seed: 5, steps: 3, operations: ['a', 'b', 'c'],
    digests: ['1', '2', '3'], publications: 3, fullRebuilds: 1, deltaPublications: 2, planted: false, divergence: null, failures: [], ...overrides });

  test('a replay must repeat the operations and outcomes it covers', () => {
    expect(checkReplay(result(), result({ operations: ['a', 'b'], digests: ['1', '2'] }))).toEqual([]);
    expect(checkReplay(result(), result({ operations: ['a', 'x'] }))).toEqual(['replay differs at step 2: "b" ≠ "x"']);
    expect(checkReplay(result(), result({ digests: ['1', '9'] }))).toEqual(['replay outcome differs after step 2: digest 2 ≠ 9']);
    expect(checkReplay(result(), result({ operations: [], digests: [], failures: ['boom'] })))
      .toEqual(['the replay run failed where the first run passed', 'the replay run ran no steps']);
  });

  test('a plant must land and fail at its step in its section', () => {
    const divergence = (difference: string) => ({ seed: 5, steps: 3, step: 2, operation: 'op', publication: '#1', difference });
    expect(checkPlant('event', result())).toEqual(['the event plant found nothing to change in 3 steps']);
    expect(checkPlant('event', result({ planted: true }))).toEqual(['the planted event divergence was not detected']);
    expect(checkPlant('place', result({ planted: true, divergence: divergence('boards[1].entries[0]: 1 ≠ 2') }))).toEqual([]);
    expect(checkPlant('entry', result({ planted: true, divergence: divergence('events[0]: x ≠ y'), failures: ['late'] }))).toEqual([
      'the entry plant was reported in the wrong section: events[0]: x ≠ y',
      'the entry run also failed: late',
    ]);
    expect(Object.keys(PLANT_SECTIONS).sort()).toEqual(['entry', 'event', 'place']);
  });
});

describe('the publish path', () => {
  test.each([
    [['rules'], true],
    [['load_mode', 'set'], true],
    [['compatibility'], true],
    [['set', 'link', 'membership', 'certification'], false],
  ])('causes %p mark a full rebuild: %p', (causes, full) => {
    expect(routingProblem({ causes, full_rebuild: full, delta: !full }, full ? 1 : 0)).toBeNull();
    expect(routingProblem({ causes, full_rebuild: !full, delta: full }, 1)).toBe(`causes ${causes.join(',')} marked full_rebuild=${!full}`);
  });

  test('a full rebuild must publish through group_metric_eval_rebuild once', () => {
    expect(routingProblem({ causes: ['rules'], full_rebuild: true, delta: false }, 0))
      .toBe('a full-rebuild job published with 0 calls of group_metric_eval_rebuild');
    expect(routingProblem({ causes: ['rules'], full_rebuild: true, delta: true }, 0))
      .toBe('a full-rebuild job was routed to its delta');
  });

  test('a delta job never calls the full rebuild; an unmarked job that is not a delta (a first publication) calls it once', () => {
    expect(routingProblem({ causes: ['set'], full_rebuild: false, delta: true }, 0)).toBeNull();
    expect(routingProblem({ causes: ['set'], full_rebuild: false, delta: true }, 1))
      .toBe('a delta job published with 1 calls of group_metric_eval_rebuild');
    expect(routingProblem({ causes: ['set'], full_rebuild: false, delta: false }, 1)).toBeNull();
  });
});
