import { entityToWire } from '@/src/sync/cycle';
import { buildCompletionManifest, countPlaceChanges, isWorkoutBest, summaryContributions,
  type SummaryBoard, type SummaryTarget } from '@/src/notifications/workout-events';

/** A board from member:value pairs, best first; the lifter's entry comes from this workout unless said otherwise. */
const board = (rows: [string, number][], previous: number | null, options: Partial<SummaryBoard> = {}): SummaryBoard => ({
  metric: 'e1rm', certified: false, rows: rows.map(([member_user_id, value]) => ({ member_user_id, value })),
  lifter: { from_session: true, previous_value: previous }, ...options,
});
const target = (boards: SummaryBoard[], group_id = 'group-a', group_exercise_id = 'bench'): SummaryTarget =>
  ({ group_id, group_exercise_id, boards });

describe('a workout best', () => {
  test('beats the previous best; equal is not a best', () => {
    expect(isWorkoutBest(board([['lifter', 105]], 100), 'lifter')).toBe(true);
    expect(isWorkoutBest(board([['lifter', 100]], 100), 'lifter')).toBe(false);
  });
  test('a first entry with no earlier best is a best, below first place too', () => {
    expect(isWorkoutBest(board([['peer', 200], ['lifter', 80]], null), 'lifter')).toBe(true);
  });
  test('needs an entry from this workout that the board shows', () => {
    expect(isWorkoutBest(board([['lifter', 105]], 100, { lifter: { from_session: false, previous_value: 90 } }), 'lifter')).toBe(false);
    expect(isWorkoutBest(board([['peer', 120]], 100), 'lifter')).toBe(false);
    expect(isWorkoutBest(board([['lifter', 105]], 100, { lifter: null }), 'lifter')).toBe(false);
  });
});

describe('place changes', () => {
  test('place up: the lifter rises and each member passed moves down', () => {
    const passed = board([['a', 120], ['lifter', 115], ['b', 110], ['c', 105]], 100);
    expect(countPlaceChanges(passed, 'lifter')).toBe(3);
  });
  test('a new best that passes nobody changes no place', () => {
    expect(countPlaceChanges(board([['a', 120], ['b', 110], ['lifter', 105]], 100), 'lifter')).toBe(0);
  });
  test('a tie shares the place: the lifter moves up, the member tied with keeps theirs', () => {
    expect(countPlaceChanges(board([['a', 110], ['lifter', 110]], 100), 'lifter')).toBe(1);
  });
  test('a first entry places the lifter and moves down everyone below it', () => {
    expect(countPlaceChanges(board([['a', 120], ['lifter', 110], ['b', 100]], null), 'lifter')).toBe(2);
  });
  test('place down: members the lifter passes each lose a place', () => {
    const down = board([['lifter', 130], ['a', 120], ['b', 110]], 100);
    expect(countPlaceChanges(down, 'lifter')).toBe(3);
    expect(countPlaceChanges(board([['lifter', 130], ['a', 120]], 115), 'lifter')).toBe(2);
  });
  test('no entry from this workout, a hidden row or no entry: nothing moved', () => {
    expect(countPlaceChanges(board([['lifter', 130], ['a', 120]], 100, { lifter: { from_session: false, previous_value: 100 } }), 'lifter')).toBe(0);
    expect(countPlaceChanges(board([['a', 120]], 100), 'lifter')).toBe(0);
    expect(countPlaceChanges(board([['lifter', 100], ['a', 120]], 100), 'lifter')).toBe(0);
  });
});

describe('summary contributions', () => {
  test('counts one best per group exercise x metric from the All scope, and place changes on every board', () => {
    const boards = [
      board([['a', 120], ['lifter', 115]], 100),
      board([['a', 120], ['lifter', 115]], 100, { certified: true }),
      board([['lifter', 900], ['a', 800]], 700, { metric: 'volume' }),
    ];
    expect(summaryContributions([target(boards)], 'lifter')).toEqual([{ group_id: 'group-a', best_count: 2, rank_count: 2 }]);
  });
  test('a Certified-only improvement is no best but still moves places', () => {
    const certified = board([['lifter', 115], ['a', 110]], 100, { certified: true });
    expect(summaryContributions([target([certified])], 'lifter')).toEqual([{ group_id: 'group-a', best_count: 0, rank_count: 2 }]);
  });
  test('counts a Seconds best and its board', () => {
    const hold = board([['lifter', 90], ['peer', 60]], 45, { metric: 'seconds' });
    expect(summaryContributions([target([hold], 'group-a', 'plank')], 'lifter')).toEqual([{ group_id: 'group-a', best_count: 1, rank_count: 2 }]);
  });
  test('keeps groups apart, one entry per group, and adds a group exercise of the same group', () => {
    const best = board([['lifter', 105]], 100);
    expect(summaryContributions([target([best]), target([best], 'group-b'), target([best], 'group-a', 'squat')], 'lifter')).toEqual([
      { group_id: 'group-a', best_count: 2, rank_count: 0 }, { group_id: 'group-b', best_count: 1, rank_count: 0 }]);
  });
  test('a group with nothing new still contributes zeros; a tie is no best', () => {
    expect(summaryContributions([target([board([['lifter', 100]], 100)])], 'lifter')).toEqual([{ group_id: 'group-a', best_count: 0, rank_count: 0 }]);
  });
  test('rejects a repeated comparison and an unknown metric', () => {
    const best = board([['lifter', 105]], 100);
    expect(() => summaryContributions([target([best]), target([best])], 'lifter')).toThrow('Duplicate');
    expect(() => summaryContributions([target([{ ...best, metric: 'weight' as never }])], 'lifter')).toThrow('Invalid');
  });
});

describe('canonical completion graph', () => {
  const session = (clock: number) => entityToWire({ id: 'session', status: 'completed', startedAt: new Date(1000),
    completedAt: new Date(2000), deletedAt: null, localUpdatedAtMs: clock }, 'sessions');
  test('reuses real sync domain serialization while excluding clamped bookkeeping', () => {
    expect(buildCompletionManifest([session(900000)])).toEqual(buildCompletionManifest([session(300000)]));
    expect(buildCompletionManifest([session(900000)])[0]).not.toHaveProperty('client_updated_at_ms');
  });
  test('preserves exact values and tombstones, and copies the declared graph', () => {
    const set = { type: 'exercise_sets', id: 'set', fields: { session_exercise_id: 'block', deleted_at: 2000 } };
    const result = buildCompletionManifest([session(1), set]);
    set.fields.deleted_at = 3000;
    expect(result[0].fields.deleted_at).toBe(2000);
  });
  test.each([
    [], [session(1), session(2)], [{ ...session(1), type: 'gyms' }],
    [{ ...session(1), id: '' }], [{ ...session(1), fields: { ...session(1).fields, status: 'active' } }],
    [{ ...session(1), fields: { ...session(1).fields, owner_user_id: 'another-account' } }],
    [{ ...session(1), fields: { ...session(1).fields, completed_at: Infinity } }],
  ].map(entities => ({ entities })))('rejects an invalid completion declaration %#', ({ entities }) => {
    expect(() => buildCompletionManifest(entities)).toThrow();
  });
});
