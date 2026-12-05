import { eq } from 'drizzle-orm';

import { __resetClockForTests, type Transaction } from '@/src/data/clock';
import { exerciseDefinitions, sessions, trainingNotes } from '@/src/data/schema';
import {
  addTrainingNote,
  listTrainingNotes,
  parseLocalDateKey,
  removeTrainingNote,
  toLocalDateKey,
  TRAINING_NOTE_MAX_LENGTH,
} from '@/src/data/training-notes';
import { applyPullPage, entityToWire } from '@/src/sync/cycle';
import { notifyLocalWrite } from '@/src/sync/write-nudge';
import { createInMemoryDatabase, type InMemoryDatabaseFixture } from './helpers/in-memory-db';

let mockFixture: InMemoryDatabaseFixture;
jest.mock('@/src/data/bootstrap', () => ({ bootstrapLocalDataLayer: async () => mockFixture.database }));
jest.mock('@/src/sync/write-nudge', () => ({ notifyLocalWrite: jest.fn() }));
jest.mock('@/src/logging/logEvent', () => ({ logEvent: jest.fn() }));

const NOW = new Date(2026, 10, 12, 18, 30);

beforeEach(() => {
  __resetClockForTests();
  jest.mocked(notifyLocalWrite).mockClear();
  mockFixture = createInMemoryDatabase({ foreignKeys: true });
  mockFixture.database.insert(exerciseDefinitions).values([
    { id: 'squat', name: 'Back Squat' },
    { id: 'bench', name: 'Bench Press' },
  ]).run();
});
afterEach(() => mockFixture.close());

const rawNote = (id: string) =>
  mockFixture.database.select().from(trainingNotes).where(eq(trainingNotes.id, id)).get();

describe('local date keys', () => {
  it('formats the local calendar date and rejects impossible dates', () => {
    expect(toLocalDateKey(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
    expect(parseLocalDateKey('2026-02-28')?.getDate()).toBe(28);
    expect(parseLocalDateKey('2026-02-30')).toBeNull();
    expect(parseLocalDateKey('2026-2-3')).toBeNull();
  });
});

describe('addTrainingNote', () => {
  it('stores a trimmed, dirty app note on an exercise and nudges sync', async () => {
    const note = await addTrainingNote({ body: '  From today I squat to a bench  ', notedOn: '2026-11-12', exerciseId: 'squat', now: NOW });
    expect(note).toMatchObject({
      body: 'From today I squat to a bench', notedOn: '2026-11-12', source: 'app',
      exerciseId: 'squat', exerciseName: 'Back Squat',
    });
    expect(rawNote(note.id)).toMatchObject({ localDirty: true, deletedAt: null, source: 'app' });
    expect(notifyLocalWrite).toHaveBeenCalledTimes(1);
  });

  it('stores a general note with no exercise', async () => {
    const note = await addTrainingNote({ body: 'Right shoulder: no pressing', notedOn: '2026-11-01', now: NOW });
    expect(note).toMatchObject({ exerciseId: null, exerciseName: null });
  });

  it.each([
    ['an empty body', { body: '   ', notedOn: '2026-11-12' }, 'Write a note first.'],
    ['an overlong body', { body: 'x'.repeat(TRAINING_NOTE_MAX_LENGTH + 1), notedOn: '2026-11-12' }, 'Keep the note to 1000 characters.'],
    ['an impossible date', { body: 'ok', notedOn: '2026-11-31' }, 'Choose a valid date.'],
    ['a future date', { body: 'ok', notedOn: '2026-11-13' }, 'The date cannot be in the future.'],
    ['an unknown exercise', { body: 'ok', notedOn: '2026-11-12', exerciseId: 'gone' }, 'This exercise is no longer available.'],
  ])('rejects %s without writing', async (_label, input, message) => {
    await expect(addTrainingNote({ ...input, now: NOW })).rejects.toThrow(message);
    expect(mockFixture.database.select().from(trainingNotes).all()).toHaveLength(0);
  });

  describe('on a session', () => {
    const STARTED = new Date(2026, 10, 12, 17, 0);
    beforeEach(() => {
      mockFixture.database.insert(sessions).values({ id: 'session-1', status: 'active', startedAt: STARTED }).run();
    });

    it('attaches a whole-session note labelled Workout with the session start', async () => {
      const note = await addTrainingNote({ body: 'Slept badly', notedOn: '2026-11-12', sessionId: 'session-1', now: NOW });
      expect(note).toMatchObject({
        sessionId: 'session-1', exerciseId: null, targetLabel: 'Workout', targetStartedAt: STARTED, source: 'app', author: 'user',
      });
      expect(rawNote(note.id)).toMatchObject({ sessionId: 'session-1', targetLabel: 'Workout', localDirty: true });
    });

    it('attaches an exercise-within-session note to both, labelled with the exercise', async () => {
      const note = await addTrainingNote({
        body: 'Grip slipped on set 3', notedOn: '2026-11-12', exerciseId: 'bench', sessionId: 'session-1', now: NOW,
      });
      expect(note).toMatchObject({
        sessionId: 'session-1', exerciseId: 'bench', exerciseName: 'Bench Press', targetLabel: 'Bench Press', targetStartedAt: STARTED,
      });
      expect(await listTrainingNotes({ exerciseId: 'bench' })).toHaveLength(1);
    });

    it.each([
      ['an unknown session', 'gone'],
      ['a deleted session', 'session-1'],
    ])('refuses %s without writing', async (_label, sessionId) => {
      mockFixture.database.update(sessions).set({ deletedAt: NOW }).where(eq(sessions.id, 'session-1')).run();
      await expect(addTrainingNote({ body: 'ok', notedOn: '2026-11-12', sessionId, now: NOW }))
        .rejects.toThrow('This session is no longer available.');
      expect(mockFixture.database.select().from(trainingNotes).all()).toHaveLength(0);
    });

    it('carries the session target on the wire', async () => {
      const note = await addTrainingNote({ body: 'ok', notedOn: '2026-11-12', sessionId: 'session-1', now: NOW });
      expect(entityToWire(rawNote(note.id) as Record<string, unknown>, 'training_notes').fields).toMatchObject({
        session_id: 'session-1', target_label: 'Workout', target_started_at: STARTED.getTime(),
      });
    });
  });

  it('refuses a note on a deleted exercise', async () => {
    mockFixture.database.update(exerciseDefinitions).set({ deletedAt: NOW }).where(eq(exerciseDefinitions.id, 'squat')).run();
    await expect(addTrainingNote({ body: 'ok', notedOn: '2026-11-12', exerciseId: 'squat', now: NOW }))
      .rejects.toThrow('This exercise is deleted. Restore it to add notes.');
    expect(mockFixture.database.select().from(trainingNotes).all()).toHaveLength(0);
  });

  it('accepts exactly the longest body', async () => {
    await expect(addTrainingNote({ body: 'x'.repeat(TRAINING_NOTE_MAX_LENGTH), notedOn: '2026-11-12', now: NOW }))
      .resolves.toMatchObject({ notedOn: '2026-11-12' });
  });
});

describe('listTrainingNotes', () => {
  it('orders by applies-from date, newest first, then newest created; filters one exercise', async () => {
    const older = await addTrainingNote({ body: 'older date', notedOn: '2026-10-01', exerciseId: 'squat', now: NOW });
    const first = await addTrainingNote({ body: 'same day, first', notedOn: '2026-11-10', now: new Date(2026, 10, 12, 9) });
    const second = await addTrainingNote({ body: 'same day, second', notedOn: '2026-11-10', exerciseId: 'bench', now: NOW });
    expect((await listTrainingNotes()).map(note => note.id)).toEqual([second.id, first.id, older.id]);
    expect((await listTrainingNotes({ exerciseId: 'squat' })).map(note => note.id)).toEqual([older.id]);
  });

  it('keeps a deleted exercise’s notes, shown with its name', async () => {
    const note = await addTrainingNote({ body: 'bench touch', notedOn: '2026-11-12', exerciseId: 'squat', now: NOW });
    mockFixture.database.update(exerciseDefinitions).set({ deletedAt: NOW }).where(eq(exerciseDefinitions.id, 'squat')).run();
    expect(await listTrainingNotes()).toEqual([expect.objectContaining({ id: note.id, exerciseName: 'Back Squat' })]);
  });
});

describe('removeTrainingNote', () => {
  it('soft-deletes: the row stays, dirty, and leaves every list', async () => {
    const note = await addTrainingNote({ body: 'temporary', notedOn: '2026-11-12', exerciseId: 'squat', now: NOW });
    jest.mocked(notifyLocalWrite).mockClear();
    await removeTrainingNote(note.id, NOW);
    expect(rawNote(note.id)).toMatchObject({ body: 'temporary', localDirty: true, deletedAt: NOW });
    expect(await listTrainingNotes()).toEqual([]);
    expect(await listTrainingNotes({ exerciseId: 'squat' })).toEqual([]);
    expect(notifyLocalWrite).toHaveBeenCalledTimes(1);
  });

  it('is a no-op for a removed or unknown note', async () => {
    const note = await addTrainingNote({ body: 'temporary', notedOn: '2026-11-12', now: NOW });
    await removeTrainingNote(note.id, NOW);
    const removed = rawNote(note.id);
    jest.mocked(notifyLocalWrite).mockClear();
    await removeTrainingNote(note.id, new Date(NOW.getTime() + 1000));
    await removeTrainingNote('missing', NOW);
    expect(rawNote(note.id)).toEqual(removed);
    expect(notifyLocalWrite).not.toHaveBeenCalled();
  });
});

describe('sync', () => {
  it('round-trips a note through the wire and shows a pulled agent note', async () => {
    const note = await addTrainingNote({ body: 'pushed', notedOn: '2026-11-12', exerciseId: 'bench', now: NOW });
    const wire = entityToWire(rawNote(note.id) as Record<string, unknown>, 'training_notes');
    expect(wire.fields).toEqual({
      author: 'user', client_id: null, session_id: null, set_id: null, activity_source: null, activity_external_id: null, target_label: null, target_started_at: null,
      exercise_definition_id: 'bench', body: 'pushed', noted_on: '2026-11-12', source: 'app',
      created_at: NOW.getTime(), updated_at: NOW.getTime(), deleted_at: null,
    });

    const agentNote = {
      type: 'training_notes', id: 'note_agent', client_updated_at_ms: NOW.getTime() + 5,
      fields: {
        exercise_definition_id: null, body: 'Deload this week', noted_on: '2026-11-11', source: 'agent',
        created_at: NOW.getTime(), updated_at: NOW.getTime(), deleted_at: null,
      },
    };
    const db = mockFixture.database;
    expect(db.transaction(tx => applyPullPage(tx as Transaction, [agentNote], 'training_notes'))).toBe(1);
    expect((await listTrainingNotes()).map(row => [row.id, row.source])).toEqual([[note.id, 'app'], ['note_agent', 'agent']]);
    expect(rawNote('note_agent')).toMatchObject({ localDirty: false });

    // A pulled tombstone removes it everywhere.
    const tombstone = { ...agentNote, client_updated_at_ms: NOW.getTime() + 10,
      fields: { ...agentNote.fields, deleted_at: NOW.getTime() + 10 } };
    db.transaction(tx => applyPullPage(tx as Transaction, [tombstone], 'training_notes'));
    expect((await listTrainingNotes()).map(row => row.id)).toEqual([note.id]);
  });
});


it('keeps scoped provenance through pull, app removal and the full-row push', async () => {
  const metadata = { author: 'user', client_id: 'coach-a', session_id: null, set_id: 'deleted-set',
    activity_source: null, activity_external_id: null, target_label: 'Back Squat · Set 3' };
  const envelope = { type: 'training_notes', id: 'scoped', client_updated_at_ms: NOW.getTime(), fields: {
    ...metadata, exercise_definition_id: null, body: 'My own words', noted_on: '2026-11-12', source: 'agent',
    created_at: NOW.getTime(), updated_at: NOW.getTime(), deleted_at: null,
  } };
  mockFixture.database.transaction(tx => applyPullPage(tx as Transaction, [envelope], 'training_notes'));
  expect(await listTrainingNotes()).toEqual([expect.objectContaining({ author: 'user', source: 'agent', setId: 'deleted-set', targetLabel: metadata.target_label })]);
  // No target exists locally: retained references must not introduce FKs.
  await removeTrainingNote('scoped', NOW);
  expect(entityToWire(rawNote('scoped') as Record<string, unknown>, 'training_notes').fields).toMatchObject({ ...metadata, deleted_at: NOW.getTime() });
});


it('hydrates metadata on a dirty legacy tombstone without replacing its newer removal', () => {
  const db = mockFixture.database;
  db.insert(trainingNotes).values({ id: 'legacy-dirty', body: 'Old user words', source: 'agent', notedOn: '2026-11-12',
    deletedAt: NOW, localDirty: true, localUpdatedAtMs: NOW.getTime()+100 }).run();
  const incoming = { type: 'training_notes', id: 'legacy-dirty', client_updated_at_ms: NOW.getTime(), fields: {
    body: 'Old user words', source: 'agent', noted_on: '2026-11-12', deleted_at: null,
    author: 'user', client_id: 'coach', session_id: 'session', target_label: 'Workout', target_started_at: NOW.getTime(),
  } };
  expect(db.transaction(tx => applyPullPage(tx as Transaction, [incoming], 'training_notes'))).toBe(1);
  expect(rawNote('legacy-dirty')).toMatchObject({ author: 'user', clientId: 'coach', sessionId: 'session',
    targetStartedAt: NOW, deletedAt: NOW, localDirty: true, localUpdatedAtMs: NOW.getTime()+100 });
  expect(db.transaction(tx => applyPullPage(tx as Transaction, [incoming], 'training_notes'))).toBe(0);
  expect(entityToWire(rawNote('legacy-dirty') as Record<string, unknown>, 'training_notes').fields)
    .toMatchObject({ author: 'user', session_id: 'session', target_started_at: NOW.getTime(), deleted_at: NOW.getTime() });
});
