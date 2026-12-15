import { incognitoPattern } from '@/components/groups/incognito-exercise-card';
import { isCompetitionSessionWire } from '@/src/groups/competition-reader-guards';
import { buildCompetitionSession } from '@/src/groups/competition-session-view-model';
import { buildCompetitionStreamItem } from '@/src/groups/competition-stream-view-model';
import { incognitoBands } from '@/src/groups/incognito';
import { competitionSession } from './helpers/competition-fixtures';

const hidden = { visibility: 'incognito', size: 'medium', variant: 37 } as const;
const session = competitionSession.session;
const set = { session_exercise_id: 'block', weight_value: '100', reps_value: '5', performance_status: null };

test.each([[0, undefined], [1, 'short'], [2, 'short'], [3, 'medium'], [5, 'medium'], [6, 'tall'], [20, 'tall']])(
  'publishes only a band for %i confirmed efforts', (n, band) => {
    const rows = Array.from({ length: Number(n) }, () => set);
    expect(incognitoBands(rows).block).toBe(band);
  });

test('counts valid holds and warmups and ignores drafts, skips and invalid values', () => {
  const warmup = { ...set, set_type: 'warm_up' };
  expect(incognitoBands([warmup, { ...set, session_exercise_id: 'hold', recording_mode: 'hold', duration_sec: 20, reps_value: '' },
    { ...set, performance_status: 'skipped' }, { ...set, performance_status: 'unperformed' },
    { ...set, reps_value: '0' }, { ...set, weight_value: '1e3' }])).toEqual({ block: 'short', hold: 'short' });
});

test('validates exact placeholders and retains their position without affecting figures or public cards', () => {
  const named = { ...hidden, name: 'Bench press', variant: 255 };
  const exercises = [hidden, ...session.exercises, named, { ...hidden, variant: 0 }];
  expect(isCompetitionSessionWire({ ...session, exercises })).toBe(true);
  const visible = buildCompetitionSession(session);
  const mixed = buildCompetitionSession({ ...session, exercises });
  expect(mixed).toEqual({ ...visible, blocks: [hidden, ...visible.cards, exercises[2], exercises[3]] });
  for (const block of [{ ...named, name: '  ' }, { ...named, name: 1 }, { ...named, sets: [] },
    { ...named, set_count: 3 }, { ...named, machine_name: 'Secret' }, { ...named, session_exercise_id: 'id' },
    { ...hidden, sets: [] }, { ...hidden, size: 'large' },
    { visibility: 'incognito', size: 'short' }, ...[-1, 256, 0.1, '4', NaN, null].map(variant => ({ ...hidden, variant }))]) {
    expect(isCompetitionSessionWire({ ...session, exercises: [block] })).toBe(false);
  }
});

test('draws a complete, stable pattern from only the decorative variant', () => {
  const pattern = incognitoPattern(37);
  expect(pattern).toEqual(incognitoPattern(37));
  expect(pattern).not.toEqual(incognitoPattern(38));
  expect(pattern.some(mark => mark.cy > 136)).toBe(true);
  expect(pattern.every(mark => mark.opacity < 0.3)).toBe(true);
});

test('the stream counts only ordinary working sets and omits totals for all-private sessions', () => {
  const card = (id: string, count: number) => ({
    ...session.exercises[0], session_exercise_id: id,
    sets: Array.from({ length: count }, (_, i) => ({ ...session.exercises[0].sets[0], set_id: id + i, order_index: i })),
  });
  const stream = (exercises: (ReturnType<typeof card> | typeof hidden)[]) => buildCompetitionStreamItem({
    kind: 'session', key: 'other:s1', sort_at_ms: 2000, groups: [{ group_id: 'g1', name: 'Crew' }], session: { ...session, exercises },
  }, 'DD-MM-YYYY');
  expect(stream([card('bench', 3), hidden, card('rows', 2)])).toMatchObject({ setsLabel: '5 sets', exercisesLabel: '2 exercises' });
  expect(stream([hidden])).toMatchObject({ hasExerciseDetail: true, incognitoOnly: true });
  expect(stream([])).not.toHaveProperty('incognitoOnly');
});
