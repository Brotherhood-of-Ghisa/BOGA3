/**
 * Outcome: an exercise's sprite animation persists on its definition through
 * the catalog save, dirtying the row for sync. Null clears it, an edit that
 * omits it keeps the stored value, and an animation this app does not list is
 * stored as given ([[sprites.settings]]).
 */

import { eq } from 'drizzle-orm';

import type { LocalDatabase } from '@/src/data/bootstrap';
import { seedSystemExerciseCatalog } from '@/src/data/exercise-catalog-seeds';
import { listExerciseCatalogExercises, saveExerciseCatalogExercise } from '@/src/data/exercise-catalog';
import { exerciseDefinitions } from '@/src/data/schema';

import { createInMemoryDatabase, type InMemoryDatabaseFixture } from './helpers/in-memory-db';

let mockFixture: InMemoryDatabaseFixture;
jest.mock('@/src/data/bootstrap', () => ({ bootstrapLocalDataLayer: async () => mockFixture.database }));
jest.mock('@/src/sync/write-nudge', () => ({ notifyLocalWrite: jest.fn() }));
jest.mock('@/src/logging/logEvent', () => ({ logEvent: jest.fn() }));

beforeEach(() => {
  mockFixture = createInMemoryDatabase();
  seedSystemExerciseCatalog(mockFixture.database as unknown as LocalDatabase);
});
afterEach(() => mockFixture.close());

const edit = {
  id: 'seed_pull_up',
  name: 'Pull-up',
  loadInputMode: 'total_load' as const,
  mappings: [{ muscleGroupId: 'back_lats', weight: 1, role: 'primary' as const }],
};
const stored = () =>
  mockFixture.database
    .select({ spriteAnimation: exerciseDefinitions.spriteAnimation, localDirty: exerciseDefinitions.localDirty })
    .from(exerciseDefinitions)
    .where(eq(exerciseDefinitions.id, edit.id))
    .get();

it('seeds every exercise with no animation', async () => {
  const exercises = await listExerciseCatalogExercises({ includeDeleted: true });
  expect(exercises.length).toBeGreaterThan(0);
  expect(exercises.every((exercise) => exercise.spriteAnimation === null)).toBe(true);
});

it('saves, keeps on omission, and clears on null', async () => {
  expect(await saveExerciseCatalogExercise({ ...edit, spriteAnimation: 'squat' })).toMatchObject({ spriteAnimation: 'squat' });
  expect(stored()).toEqual({ spriteAnimation: 'squat', localDirty: true });

  expect(await saveExerciseCatalogExercise({ ...edit, name: 'Renamed pull-up' })).toMatchObject({ spriteAnimation: 'squat' });

  expect(await saveExerciseCatalogExercise({ ...edit, spriteAnimation: null })).toMatchObject({ spriteAnimation: null });
  expect(stored()?.spriteAnimation).toBeNull();
});

it('creates a new exercise with its animation, and stores one this app does not list as given', async () => {
  const created = await saveExerciseCatalogExercise({ ...edit, id: undefined, name: 'Goblet squat', spriteAnimation: 'squat' });
  expect(created.spriteAnimation).toBe('squat');
  expect(await saveExerciseCatalogExercise({ ...edit, spriteAnimation: 'a-later-animation' }))
    .toMatchObject({ spriteAnimation: 'a-later-animation' });
});
