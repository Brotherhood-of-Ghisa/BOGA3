/**
 * Exercises-segment rules (`src/groups/exercise-view-model.ts`): row order,
 * link-status wording, the owner/admin action matrix, exercise write wording, and the standard-exercise search.
 */

import { STANDARD_EXERCISE_DEFINITION_SEEDS } from '@/src/data/exercise-catalog-seeds';
import {
  GroupApiError,
  NOT_LINKED_STATUS,
  STANDARD_EXERCISE_RESULT_LIMIT,
  buildGroupExerciseRows,
  buildPersonalLinkChoices,
  describeGroupExerciseWriteError,
  formatGroupExerciseLinkStatus,
  groupExerciseActionSuccessMessage,
  visibleExerciseRows,
  groupExerciseArchiveConfirmation,
  searchStandardExercises,
  type GroupExercise,
  type GroupRole,
} from '@/src/groups';
import { SYSTEM_MUSCLE_GROUP_SEEDS } from '@/src/data/exercise-catalog-seeds';
import { sortLibraryRows } from '@/src/groups/library-sort';
import { BROAD_COMBINED_MUSCLES, broadTemplateKeyOf } from '@/src/data/combined-muscles';
import { EMPTY_MUSCLE_SETUP, buildMuscleSetup } from '@/src/exercise-catalog/muscle-setup';

const exercise = (id: string, name: string, overrides: Partial<GroupExercise> = {}): GroupExercise => ({
  group_exercise_id: id,
  name,
  load_input_mode: 'total_load',
  source_exercise_id: null,
  archived_at_ms: null,
  ...overrides,
});

describe('formatGroupExerciseLinkStatus', () => {
  it('reads "Not linked" with no links', () => {
    expect(formatGroupExerciseLinkStatus([])).toBe(NOT_LINKED_STATUS);
    expect(NOT_LINKED_STATUS).toBe('Not linked');
  });

  it('lists my linked exercise names alphabetically', () => {
    expect(formatGroupExerciseLinkStatus(['Bench (hotel gym)', 'Bench (comp grip)'])).toBe(
      'Linked: Bench (comp grip), Bench (hotel gym)',
    );
  });

  it('reads "Linked" when none of the linked exercises is on this device, and skips the unnamed ones otherwise', () => {
    expect(formatGroupExerciseLinkStatus([null])).toBe('Linked');
    expect(formatGroupExerciseLinkStatus([null, 'Bench'])).toBe('Linked: Bench');
  });
});

describe('buildGroupExerciseRows', () => {
  const bench = exercise('ge-bench', 'Bench Press');
  const row = exercise('ge-row', 'Cable Row', { load_input_mode: 'per_side_load' });
  const old = exercise('ge-old', 'Old Squat', { archived_at_ms: 1_757_500_000_000 });

  it('puts active exercises first and archived ones last, each in server order', () => {
    const rows = buildGroupExerciseRows([old, bench, row], []);
    expect(rows.map((r) => r.groupExerciseId)).toEqual(['ge-bench', 'ge-row', 'ge-old']);
    expect(rows.map((r) => r.archived)).toEqual([false, false, true]);
  });

  it('labels the weight entry and joins my links by group exercise', () => {
    const rows = buildGroupExerciseRows(
      [bench, row],
      [
        { exerciseDefinitionId: 'def-comp', groupExerciseId: 'ge-bench', exerciseName: 'Bench (comp grip)' },
        { exerciseDefinitionId: 'def-hotel', groupExerciseId: 'ge-bench', exerciseName: 'Bench (hotel gym)' },
      ],
    );
    expect(rows).toEqual([
      {
        groupExerciseId: 'ge-bench',
        name: 'Bench Press',
        loadInputModeLabel: 'Total load',
        archived: false,
        linkStatus: 'Linked: Bench (comp grip), Bench (hotel gym)',
        linkable: false,
        personalLinks: [{ exerciseDefinitionId: 'def-comp', label: 'Bench (comp grip)' }, { exerciseDefinitionId: 'def-hotel', label: 'Bench (hotel gym)' }],
      },
      {
        groupExerciseId: 'ge-row',
        name: 'Cable Row',
        loadInputModeLabel: 'Per side',
        archived: false,
        linkStatus: 'Not linked',
        linkable: true,
        personalLinks: [],
      },
    ]);
  });

  it('leaves the status out while my links are still loading', () => {
    expect(buildGroupExerciseRows([bench], null)[0].linkStatus).toBeNull();
  });

  it('offers "Link your exercise" only on active rows none of mine is linked to, once links have loaded (E0.4, D8)', () => {
    expect(buildGroupExerciseRows([bench, old], []).map((r) => r.linkable)).toEqual([true, false]);
    expect(buildGroupExerciseRows([bench], [{ exerciseDefinitionId: 'missing', groupExerciseId: 'ge-bench', exerciseName: null }])[0].linkable).toBe(false);
    expect(buildGroupExerciseRows([bench], null)[0].linkable).toBe(false);
  });
});

describe('visibleExerciseRows (the Exercise library filter)', () => {
  const rows = buildGroupExerciseRows([exercise('ge-bench', 'Bench Press'), { ...exercise('ge-old', 'Old Bench'), archived_at_ms: 1 }, exercise('ge-row', 'Cable Row')], []);
  const ids = (shown: typeof rows) => shown.map((row) => row.groupExerciseId);

  it('hides archived rows unless shown', () => {
    expect(ids(visibleExerciseRows(rows, '', false))).toEqual(['ge-bench', 'ge-row']);
    expect(ids(visibleExerciseRows(rows, '', true))).toEqual(['ge-bench', 'ge-row', 'ge-old']);
  });

  it('keeps rows whose name holds the trimmed filter, ignoring case', () => {
    expect(ids(visibleExerciseRows(rows, '  BENCH ', false))).toEqual(['ge-bench']);
    expect(ids(visibleExerciseRows(rows, 'bench', true))).toEqual(['ge-bench', 'ge-old']);
    expect(ids(visibleExerciseRows(rows, 'squat', true))).toEqual([]);
  });
});

it('ranks a zero net score ahead of a negative score and an unavailable tally', () => {
  const rows = buildGroupExerciseRows([
    exercise('ge-negative', 'Bench Press'),
    exercise('ge-missing', 'Cable Row'),
    exercise('ge-zero', 'Deadlift'),
  ], []);
  const tallies = new Map([
    ['ge-negative', { exercise_id: 'ge-negative', keep_count: 12, review_count: 14, my_vote: null }],
    ['ge-zero', { exercise_id: 'ge-zero', keep_count: 2, review_count: 2, my_vote: null }],
  ]);
  const rated = rows.map(row => ({ ...row, inactive: row.archived, tally: tallies.get(row.groupExerciseId) }));
  expect(sortLibraryRows(rated, { field: 'rating', descending: true }).map(row => row.groupExerciseId))
    .toEqual(['ge-zero', 'ge-negative', 'ge-missing']);
});

describe('exercise write wording', () => {
  it('confirms archive, saying links and boards are kept read-only', () => {
    const confirmation = groupExerciseArchiveConfirmation('Cable Row');
    expect(confirmation.title).toBe('Archive Cable Row?');
    expect(confirmation.message).toMatch(/read-only/);
    expect(confirmation.message).toMatch(/no longer offered for new links/);
    expect(confirmation.confirmLabel).toBe('Archive');
  });

  it('reports archive and unarchive success', () => {
    expect(groupExerciseActionSuccessMessage('archive', 'Cable Row')).toBe('Cable Row was archived.');
    expect(groupExerciseActionSuccessMessage('unarchive', 'Cable Row')).toBe('Cable Row is active again.');
  });

  it('describes refusals as "nothing changed" and points at the refreshed list', () => {
    expect(describeGroupExerciseWriteError(new GroupApiError('FORBIDDEN', 'forbidden'))).toMatch(/not allowed.*list has been refreshed/);
    expect(describeGroupExerciseWriteError(new GroupApiError('NOT_FOUND', 'group exercise not found'))).toMatch(
      /no longer available.*list has been refreshed/,
    );
    expect(
      describeGroupExerciseWriteError(new GroupApiError('VALIDATION', 'an archived group exercise is read-only; unarchive it first')),
    ).toBe('An archived group exercise is read-only; unarchive it first. Nothing was changed.');
    expect(describeGroupExerciseWriteError(new GroupApiError('NETWORK', 'Network request failed.'))).toMatch(/Nothing was changed/);
  });
});

describe('searchStandardExercises', () => {
  it('matches every typed word case-insensitively, sorted by name', () => {
    const { options } = searchStandardExercises('BENCH barbell', EMPTY_MUSCLE_SETUP);
    expect(options.length).toBeGreaterThan(0);
    for (const option of options) {
      expect(option.name.toLowerCase()).toContain('bench');
      expect(option.name.toLowerCase()).toContain('barbell');
    }
    const names = options.map((option) => option.name);
    expect(names).toEqual([...names].sort((left, right) => left.localeCompare(right)));
  });

  it('carries the seed id and load mode the create RPC needs', () => {
    const seed = STANDARD_EXERCISE_DEFINITION_SEEDS.find((candidate) => candidate.id === 'seed_barbell_bench_press');
    expect(seed).toBeDefined();
    const match = searchStandardExercises(seed!.name, EMPTY_MUSCLE_SETUP).options.find((option) => option.sourceExerciseId === seed!.id);
    expect(match).toEqual({ sourceExerciseId: seed!.id, name: seed!.name, loadInputMode: seed!.loadInputMode });
  });

  it('caps the results but counts every match', () => {
    const all = searchStandardExercises('', EMPTY_MUSCLE_SETUP);
    expect(all.total).toBe(STANDARD_EXERCISE_DEFINITION_SEEDS.length);
    expect(all.options).toHaveLength(Math.min(STANDARD_EXERCISE_RESULT_LIMIT, all.total));
  });

  it('matches primary muscle groups, as every exercise search does', () => {
    const bench = searchStandardExercises('chest', EMPTY_MUSCLE_SETUP).options.find((option) => option.name.toLowerCase().includes('bench'));
    expect(bench).toBeTruthy();
    const { options, total } = searchStandardExercises('pectoralis', EMPTY_MUSCLE_SETUP);
    expect(options.length).toBeGreaterThan(0);
    expect(total).toBeGreaterThanOrEqual(options.length);
  });

  it('returns nothing for an unmatched query', () => {
    expect(searchStandardExercises('zzz-no-such-lift', EMPTY_MUSCLE_SETUP)).toEqual({ options: [], total: 0 });
  });

  it('matches the user\'s muscles: under Broad a merged entry matches by its muscle, an untracked one not at all', () => {
    const broad = buildMuscleSetup(SYSTEM_MUSCLE_GROUP_SEEDS.map((seed) => ({
      id: seed.id, displayName: seed.displayName, familyName: seed.familyName, sortOrder: seed.sortOrder,
      reportGroup: broadTemplateKeyOf(seed.id), tracked: seed.id === 'calves' ? 0 : 1,
    })), BROAD_COMBINED_MUSCLES);
    const ids = (query: string, muscleSetup: typeof broad) =>
      searchStandardExercises(query, muscleSetup, Infinity).options.map((option) => option.sourceExerciseId);

    expect(ids('lats', EMPTY_MUSCLE_SETUP)).toContain('seed_lat_pulldown');
    expect(ids('lats', broad)).not.toContain('seed_lat_pulldown');
    expect(ids('back', broad)).toContain('seed_lat_pulldown');
    expect(ids('calves', EMPTY_MUSCLE_SETUP)).toContain('seed_standing_calf_raise');
    expect(ids('calves', broad)).not.toContain('seed_standing_calf_raise');
  });
});


describe('personal link identity', () => {
  it('retains every ID and disambiguates duplicate or missing names even when short suffixes collide', () => {
    const choices = buildPersonalLinkChoices([
      { exerciseDefinitionId: 'first-12345678', groupExerciseId: 'ge', exerciseName: 'Same' },
      { exerciseDefinitionId: 'second-12345678', groupExerciseId: 'ge', exerciseName: 'Same' },
      { exerciseDefinitionId: 'missing', groupExerciseId: 'ge', exerciseName: null },
    ]);
    expect(new Set(choices.map((choice) => choice.label)).size).toBe(3);
    expect(choices.find((choice) => choice.exerciseDefinitionId === 'missing')?.label).toBe('Unnamed personal exercise · missing');
    expect(choices.map((choice) => choice.exerciseDefinitionId).sort()).toEqual(['first-12345678', 'missing', 'second-12345678']);
  });
});
