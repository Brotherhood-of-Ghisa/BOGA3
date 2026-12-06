import { and, asc, eq, inArray, isNull } from 'drizzle-orm';

import { bootstrapLocalDataLayer, type LocalDatabase } from './bootstrap';
import { nowMonotonic, type Transaction } from './clock';
import { exerciseDefinitions, exerciseMuscleMappings, muscleGroups } from './schema';
import { invalidateExerciseCatalogCache } from '@/src/exercise-catalog/invalidation';
import { validateExerciseCore, type LoadInputMode } from '@/src/exercise-core';
import { isRecordingMode, type RecordingMode } from '@/src/exercise-core/recording-mode';
import { validateBodyweightContribution } from '@/src/exercise-core/bodyweight-contribution';
import { validateExerciseRestTimerSec } from '@/src/exercise-core/rest-timer';
import { notifyLocalWrite } from '@/src/sync/write-nudge';

export type ExerciseCatalogMuscleGroup = {
  id: string;
  displayName: string;
  familyName: string;
  sortOrder: number;
  /** The user's muscle setup ([[muscle.report-groups]]): the muscle this entry reports under, null = itself. */
  reportGroup: string | null;
  /** 0 when the user does not track this entry ([[muscle.untracked]]). */
  tracked: number;
};

export type ExerciseCatalogExerciseMuscleMapping = {
  id: string;
  muscleGroupId: string;
  weight: number;
  role: 'primary' | 'secondary' | 'stabilizer' | null;
};

export type ExerciseCatalogExercise = {
  bodyweightContribution: number;
  id: string;
  name: string;
  loadInputMode?: LoadInputMode;
  recordingMode?: RecordingMode;
  /** `Track each gym separately` ([[gym.split]]). */
  splitByGym: boolean;
  /** Rest timer default in seconds; null uses the global timer ([[timer.rest-default]]). */
  restTimerSec: number | null;
  /** The card's sprite animation ([[sprites.settings]]); null plays none. Unchecked: readers ignore an unknown value. */
  spriteAnimation: string | null;
  deletedAt: Date | null;
  mappings: ExerciseCatalogExerciseMuscleMapping[];
};

export type ListExerciseCatalogExercisesOptions = {
  includeDeleted?: boolean;
};

export type SaveExerciseCatalogExerciseInput = {
  /** Omission preserves an existing contribution; an intentional edit supplies it. */
  bodyweightContribution?: number;
  id?: string;
  name: string;
  loadInputMode?: LoadInputMode;
  recordingMode?: RecordingMode;
  /** Omission preserves the stored value (a new exercise starts whole). */
  splitByGym?: boolean;
  /** Null clears it back to the global timer; omission preserves the stored value. */
  restTimerSec?: number | null;
  /** Null clears it (no animation); omission preserves the stored value. */
  spriteAnimation?: string | null;
  mappings: {
    muscleGroupId: string;
    weight: number;
    role?: 'primary' | 'secondary' | 'stabilizer' | null;
  }[];
  now?: Date;
};

export type SetExerciseCatalogExerciseDeletedStateInput = {
  id: string;
  isDeleted: boolean;
  now?: Date;
};

type DrizzleExerciseRow = {
  bodyweightContribution: number;
  id: string;
  name: string;
  loadInputMode: LoadInputMode;
  recordingMode?: RecordingMode;
  splitByGym: boolean;
  restTimerSec: number | null;
  spriteAnimation: string | null;
  deletedAt: Date | null;
};

export type ExerciseCatalogStore = {
  listMuscleGroups(): Promise<ExerciseCatalogMuscleGroup[]>;
  listExercises(input: { includeDeleted: boolean }): Promise<ExerciseCatalogExercise[]>;
  saveExercise(input: {
    bodyweightContribution?: number;
    id?: string;
    name: string;
    loadInputMode?: LoadInputMode;
  recordingMode?: RecordingMode;
    splitByGym?: boolean;
    restTimerSec?: number | null;
    spriteAnimation?: string | null;
    mappings: {
      muscleGroupId: string;
      weight: number;
      role: 'primary' | 'secondary' | 'stabilizer' | null;
    }[];
    now: Date;
  }): Promise<ExerciseCatalogExercise>;
  setExerciseDeletedState(input: {
    id: string;
    deletedAt: Date | null;
    now: Date;
  }): Promise<void>;
};

const createLocalId = (prefix: string) =>
  `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

/**
 * The id a new muscle link takes: derived from its pair, so two writers that
 * each add the same link (another device, or a server-side writer) produce one
 * row under LWW instead of two rows colliding on the device's unique
 * `(exercise_definition_id, muscle_group_id)` index at pull apply. Any
 * server-side writer must mint the same shape and revive an existing row for
 * the pair, whatever its id. Rows minted before this (random or seed ids) keep
 * their ids; writers revive them by pair.
 */
export const exerciseMuscleMappingId = (exerciseDefinitionId: string, muscleGroupId: string) =>
  `map_${exerciseDefinitionId}__${muscleGroupId}`;

const mapExerciseGraph = (
  exerciseRow: DrizzleExerciseRow | undefined,
  mappingRows: {
    id: string;
    exerciseDefinitionId: string;
    muscleGroupId: string;
    weight: number;
    role: 'primary' | 'secondary' | 'stabilizer' | null;
  }[]
): ExerciseCatalogExercise => {
  if (!exerciseRow) {
    throw new Error('Exercise not found after save');
  }

  return {
    id: exerciseRow.id,
    name: exerciseRow.name,
    loadInputMode: exerciseRow.loadInputMode,
    recordingMode: exerciseRow.recordingMode ?? 'reps',
    bodyweightContribution: exerciseRow.bodyweightContribution,
    splitByGym: exerciseRow.splitByGym,
    restTimerSec: exerciseRow.restTimerSec,
    spriteAnimation: exerciseRow.spriteAnimation ?? null,
    deletedAt: exerciseRow.deletedAt,
    mappings: mappingRows
      .filter((mapping) => mapping.exerciseDefinitionId === exerciseRow.id)
      .map((mapping) => ({
        id: mapping.id,
        muscleGroupId: mapping.muscleGroupId,
        weight: mapping.weight,
        role: mapping.role,
      })),
  };
};

const listExerciseGraphs = async (
  database: LocalDatabase,
  input: { includeDeleted: boolean }
): Promise<ExerciseCatalogExercise[]> => {
  const baseQuery = database
    .select({
      id: exerciseDefinitions.id,
      name: exerciseDefinitions.name,
      loadInputMode: exerciseDefinitions.loadInputMode,
      recordingMode: exerciseDefinitions.recordingMode,
      bodyweightContribution: exerciseDefinitions.bodyweightContribution,
      splitByGym: exerciseDefinitions.splitByGym,
      restTimerSec: exerciseDefinitions.restTimerSec,
      spriteAnimation: exerciseDefinitions.spriteAnimation,
      deletedAt: exerciseDefinitions.deletedAt,
    })
    .from(exerciseDefinitions);

  const exerciseRows = (
    input.includeDeleted
      ? baseQuery.orderBy(asc(exerciseDefinitions.name)).all()
      : baseQuery
          .where(isNull(exerciseDefinitions.deletedAt))
          .orderBy(asc(exerciseDefinitions.name))
          .all()
  ) as DrizzleExerciseRow[];

  if (exerciseRows.length === 0) {
    return [];
  }

  const exerciseIds = exerciseRows.map((row) => row.id);
  const mappingRows = database
    .select({
      id: exerciseMuscleMappings.id,
      exerciseDefinitionId: exerciseMuscleMappings.exerciseDefinitionId,
      muscleGroupId: exerciseMuscleMappings.muscleGroupId,
      weight: exerciseMuscleMappings.weight,
      role: exerciseMuscleMappings.role,
    })
    .from(exerciseMuscleMappings)
    .where(
      and(
        inArray(exerciseMuscleMappings.exerciseDefinitionId, exerciseIds),
        isNull(exerciseMuscleMappings.deletedAt)
      )
    )
    .orderBy(asc(exerciseMuscleMappings.exerciseDefinitionId), asc(exerciseMuscleMappings.muscleGroupId))
    .all();

  return exerciseRows.map((exerciseRow) => mapExerciseGraph(exerciseRow, mappingRows));
};

export type ExerciseGraphWrite = {
  bodyweightContribution?: number;
  id: string;
  name: string;
  loadInputMode: LoadInputMode;
  recordingMode?: RecordingMode;
  /** Omission preserves the stored value. */
  splitByGym?: boolean;
  /** Omission preserves the stored value; null clears it. */
  restTimerSec?: number | null;
  /** Omission preserves the stored value; null clears it. */
  spriteAnimation?: string | null;
  mappings: {
    muscleGroupId: string;
    weight: number;
    role: 'primary' | 'secondary' | 'stabilizer' | null;
  }[];
  now: Date;
};

/** A new local `exercise_definitions` id. */
export const createLocalExerciseId = (): string => createLocalId('exercise-definition');

/**
 * Writes one exercise definition and reconciles its muscle-link rows inside the
 * caller's transaction: inserts the definition, or updates (and revives) an
 * existing one. Every written row is dirtied; the caller nudges after commit.
 * Input must already be normalized (`normalizeExerciseGraphInput`).
 */
export const writeExerciseGraph = (tx: Transaction, input: ExerciseGraphWrite): void => {
  const exerciseId = input.id;
  if (input.recordingMode !== undefined && !isRecordingMode(input.recordingMode)) {
    throw new Error('Recording must be Reps or Hold');
  }
  const checkedContribution = input.bodyweightContribution === undefined
    ? null
    : validateBodyweightContribution(input.bodyweightContribution);
  if (checkedContribution && !checkedContribution.ok) throw new Error(checkedContribution.message);
  const contributionUpdate = checkedContribution?.ok
    ? { bodyweightContribution: checkedContribution.value }
    : {};
  const existing = tx
    .select({ id: exerciseDefinitions.id })
    .from(exerciseDefinitions)
    .where(eq(exerciseDefinitions.id, exerciseId))
    .get();

  if (existing) {
    tx.update(exerciseDefinitions)
      .set({
        ...contributionUpdate,
        // Undefined keeps the stored value: Drizzle drops undefined keys.
        splitByGym: input.splitByGym,
        restTimerSec: input.restTimerSec,
        spriteAnimation: input.spriteAnimation,
        name: input.name,
        loadInputMode: input.loadInputMode,
        recordingMode: input.recordingMode,
        deletedAt: null,
        updatedAt: input.now,
        localDirty: true,
        localUpdatedAtMs: nowMonotonic(tx),
      })
      .where(eq(exerciseDefinitions.id, exerciseId))
      .run();
  } else {
    tx.insert(exerciseDefinitions)
      .values({
        id: exerciseId,
        ...contributionUpdate,
        splitByGym: input.splitByGym,
        restTimerSec: input.restTimerSec,
        spriteAnimation: input.spriteAnimation,
        name: input.name,
        loadInputMode: input.loadInputMode,
        recordingMode: input.recordingMode,
        deletedAt: null,
        createdAt: input.now,
        updatedAt: input.now,
        localDirty: true,
        localUpdatedAtMs: nowMonotonic(tx),
      })
      .run();
  }

  // Reconcile the muscle-link rows against the new payload instead of
  // hard-deleting and re-inserting. A removed link is kept as a tombstone
  // (`deleted_at` set) so the deletion pushes to the server and survives a
  // reinstall; its row still occupies the unique
  // (exercise_definition_id, muscle_group_id) slot, so a link to the same
  // muscle group is revived in place rather than inserted afresh (which
  // would collide). The whole set rides the same push batch.
  const existingMappings = tx
    .select({
      id: exerciseMuscleMappings.id,
      muscleGroupId: exerciseMuscleMappings.muscleGroupId,
    })
    .from(exerciseMuscleMappings)
    .where(eq(exerciseMuscleMappings.exerciseDefinitionId, exerciseId))
    .all();
  const existingMappingByMuscleGroupId = new Map(
    existingMappings.map((mapping) => [mapping.muscleGroupId, mapping.id])
  );
  const nextMuscleGroupIds = new Set(input.mappings.map((mapping) => mapping.muscleGroupId));

  for (const existingMapping of existingMappings) {
    if (nextMuscleGroupIds.has(existingMapping.muscleGroupId)) {
      continue;
    }
    tx.update(exerciseMuscleMappings)
      .set({
        deletedAt: input.now,
        updatedAt: input.now,
        localDirty: true,
        localUpdatedAtMs: nowMonotonic(tx),
      })
      .where(eq(exerciseMuscleMappings.id, existingMapping.id))
      .run();
  }

  for (const mapping of input.mappings) {
    const existingMappingId = existingMappingByMuscleGroupId.get(mapping.muscleGroupId);
    if (existingMappingId) {
      tx.update(exerciseMuscleMappings)
        .set({
          weight: mapping.weight,
          role: mapping.role,
          deletedAt: null,
          updatedAt: input.now,
          localDirty: true,
          localUpdatedAtMs: nowMonotonic(tx),
        })
        .where(eq(exerciseMuscleMappings.id, existingMappingId))
        .run();
      continue;
    }

    tx.insert(exerciseMuscleMappings)
      .values({
        id: exerciseMuscleMappingId(exerciseId, mapping.muscleGroupId),
        exerciseDefinitionId: exerciseId,
        muscleGroupId: mapping.muscleGroupId,
        weight: mapping.weight,
        role: mapping.role,
        deletedAt: null,
        createdAt: input.now,
        updatedAt: input.now,
        localDirty: true,
        localUpdatedAtMs: nowMonotonic(tx),
      })
      .run();
  }
};

/** Re-projects one saved exercise and its live muscle links. Throws when the row is missing. */
export const readExerciseGraph = (database: LocalDatabase, exerciseId: string): ExerciseCatalogExercise => {
  const exerciseRow = database
    .select({
      id: exerciseDefinitions.id,
      name: exerciseDefinitions.name,
      loadInputMode: exerciseDefinitions.loadInputMode,
      recordingMode: exerciseDefinitions.recordingMode,
      bodyweightContribution: exerciseDefinitions.bodyweightContribution,
      splitByGym: exerciseDefinitions.splitByGym,
      restTimerSec: exerciseDefinitions.restTimerSec,
      spriteAnimation: exerciseDefinitions.spriteAnimation,
      deletedAt: exerciseDefinitions.deletedAt,
    })
    .from(exerciseDefinitions)
    .where(eq(exerciseDefinitions.id, exerciseId))
    .get() as DrizzleExerciseRow | undefined;

  const mappingRows = database
    .select({
      id: exerciseMuscleMappings.id,
      exerciseDefinitionId: exerciseMuscleMappings.exerciseDefinitionId,
      muscleGroupId: exerciseMuscleMappings.muscleGroupId,
      weight: exerciseMuscleMappings.weight,
      role: exerciseMuscleMappings.role,
    })
    .from(exerciseMuscleMappings)
    .where(
      and(
        eq(exerciseMuscleMappings.exerciseDefinitionId, exerciseId),
        isNull(exerciseMuscleMappings.deletedAt)
      )
    )
    .orderBy(asc(exerciseMuscleMappings.muscleGroupId))
    .all();

  return mapExerciseGraph(exerciseRow, mappingRows);
};

export const createDrizzleExerciseCatalogStore = (): ExerciseCatalogStore => ({
  async listMuscleGroups() {
    const database = await bootstrapLocalDataLayer();

    return database
      .select({
        id: muscleGroups.id,
        displayName: muscleGroups.displayName,
        familyName: muscleGroups.familyName,
        sortOrder: muscleGroups.sortOrder,
        reportGroup: muscleGroups.reportGroup,
        tracked: muscleGroups.tracked,
      })
      .from(muscleGroups)
      .orderBy(asc(muscleGroups.sortOrder), asc(muscleGroups.displayName))
      .all();
  },
  async listExercises(input) {
    const database = await bootstrapLocalDataLayer();
    return listExerciseGraphs(database, input);
  },
  async saveExercise(input) {
    const database = await bootstrapLocalDataLayer();
    const exerciseId = input.id ?? createLocalExerciseId();

    database.transaction((tx) => {
      writeExerciseGraph(tx, {
        id: exerciseId,
        name: input.name,
        loadInputMode: input.loadInputMode ?? 'total_load',
        recordingMode: input.recordingMode,
        bodyweightContribution: input.bodyweightContribution,
        splitByGym: input.splitByGym,
        restTimerSec: input.restTimerSec,
        spriteAnimation: input.spriteAnimation,
        mappings: input.mappings,
        now: input.now,
      });
    });

    // Post-commit: the definition and its muscle-link rows were dirtied in the
    // transaction above; one nudge per save asks the scheduler to push the batch
    // soon. The read below only re-projects the saved graph for the return value.
    notifyLocalWrite();

    return readExerciseGraph(database, exerciseId);
  },
  async setExerciseDeletedState(input) {
    const database = await bootstrapLocalDataLayer();

    database.transaction((tx) => {
      tx.update(exerciseDefinitions)
        .set({
          deletedAt: input.deletedAt,
          updatedAt: input.now,
          localDirty: true,
          localUpdatedAtMs: nowMonotonic(tx),
        })
        .where(eq(exerciseDefinitions.id, input.id))
        .run();
    });

    // Post-commit: the definition row was dirtied above; nudge to push the
    // soft-delete/restore soon.
    notifyLocalWrite();
  },
});

const assertFiniteDate = (value: Date) => {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new Error('now must be a valid Date');
  }
};

const deriveRoleFromWeight = (weight: number): 'primary' | 'secondary' => (weight > 0.75 ? 'primary' : 'secondary');

// The shared ExerciseCore rules, which group exercises apply too. An omitted
// mode keeps the `total_load` default.
const normalizeExerciseCoreForSave = (input: Pick<SaveExerciseCatalogExerciseInput, 'name' | 'loadInputMode' | 'mappings'>) => {
  const core = validateExerciseCore({ name: input.name, loadInputMode: input.loadInputMode ?? 'total_load' });
  if (!core.ok) {
    throw new Error(core.message);
  }
  if (input.mappings.length < 1) {
    throw new Error('At least one muscle link is required');
  }
  return core.value;
};

/**
 * Validates and normalizes a personal exercise save (name and load mode through
 * the shared ExerciseCore validator, at least one known, unique, in-range muscle
 * link, a valid `now`). Throws on the first problem. Every personal exercise
 * write goes through this, including `createExerciseWithGroupLink`.
 */
export const normalizeExerciseGraphInput = (
  input: Omit<SaveExerciseCatalogExerciseInput, 'id'>,
  knownMuscleIds: ReadonlySet<string>
): Omit<ExerciseGraphWrite, 'id'> => {
  const { name, loadInputMode } = normalizeExerciseCoreForSave(input);
  if (input.recordingMode !== undefined && !isRecordingMode(input.recordingMode)) {
    throw new Error('Recording must be Reps or Hold');
  }

  const now = input.now ?? new Date();
  assertFiniteDate(now);

  const seenMuscleIds = new Set<string>();
  const mappings = input.mappings.map((mapping, index) => {
    if (seenMuscleIds.has(mapping.muscleGroupId)) {
      throw new Error(`Duplicate muscle link at index ${index}: ${mapping.muscleGroupId}`);
    }
    seenMuscleIds.add(mapping.muscleGroupId);

    if (!knownMuscleIds.has(mapping.muscleGroupId)) {
      throw new Error(`Unknown muscle group: ${mapping.muscleGroupId}`);
    }

    if (!Number.isFinite(mapping.weight) || mapping.weight <= 0 || mapping.weight > 1) {
      throw new Error(`Invalid muscle weight for ${mapping.muscleGroupId}: ${mapping.weight}`);
    }

    return {
      muscleGroupId: mapping.muscleGroupId,
      weight: mapping.weight,
      role: mapping.role ?? deriveRoleFromWeight(mapping.weight),
    };
  });

  const checkedContribution = input.bodyweightContribution === undefined
    ? null
    : validateBodyweightContribution(input.bodyweightContribution);
  if (checkedContribution && !checkedContribution.ok) throw new Error(checkedContribution.message);
  const checkedRestTimer = input.restTimerSec === undefined ? null : validateExerciseRestTimerSec(input.restTimerSec);
  if (checkedRestTimer && !checkedRestTimer.ok) throw new Error(checkedRestTimer.message);
  return {
    name,
    loadInputMode,
    recordingMode: input.recordingMode,
    mappings,
    now,
    ...(checkedContribution?.ok ? { bodyweightContribution: checkedContribution.value } : {}),
    splitByGym: input.splitByGym,
    ...(checkedRestTimer?.ok ? { restTimerSec: checkedRestTimer.value } : {}),
    ...(input.spriteAnimation !== undefined ? { spriteAnimation: input.spriteAnimation } : {}),
  };
};

export const createExerciseCatalogRepository = (store: ExerciseCatalogStore = createDrizzleExerciseCatalogStore()) => {
  const persistDeletedState = async (input: SetExerciseCatalogExerciseDeletedStateInput): Promise<void> => {
    const trimmedId = input.id.trim();
    if (!trimmedId) {
      throw new Error('Exercise id is required');
    }

    const now = input.now ?? new Date();
    assertFiniteDate(now);

    await store.setExerciseDeletedState({
      id: trimmedId,
      deletedAt: input.isDeleted ? now : null,
      now,
    });
  };

  return {
    listMuscleGroups() {
      return store.listMuscleGroups();
    },
    listExercises(options: ListExerciseCatalogExercisesOptions = {}) {
      return store.listExercises({
        includeDeleted: options.includeDeleted === true,
      });
    },
    async saveExercise(input: SaveExerciseCatalogExerciseInput): Promise<ExerciseCatalogExercise> {
      // Cheap checks first, so an invalid name never reads the muscle groups.
      normalizeExerciseCoreForSave(input);
      const knownMuscleIds = new Set((await store.listMuscleGroups()).map((muscleGroup) => muscleGroup.id));
      const graph = normalizeExerciseGraphInput(input, knownMuscleIds);

      return store.saveExercise({ id: input.id, ...graph });
    },
    async setExerciseDeletedState(input: SetExerciseCatalogExerciseDeletedStateInput): Promise<void> {
      await persistDeletedState(input);
    },
    async deleteExercise(id: string, now?: Date): Promise<void> {
      await persistDeletedState({
        id,
        isDeleted: true,
        now,
      });
    },
    async undeleteExercise(id: string, now?: Date): Promise<void> {
      await persistDeletedState({
        id,
        isDeleted: false,
        now,
      });
    },
  };
};

const defaultExerciseCatalogRepository = createExerciseCatalogRepository();

export const listExerciseCatalogMuscleGroups = defaultExerciseCatalogRepository.listMuscleGroups;
export const listExerciseCatalogExercises = defaultExerciseCatalogRepository.listExercises;

export const saveExerciseCatalogExercise = async (
  input: SaveExerciseCatalogExerciseInput
): Promise<ExerciseCatalogExercise> => {
  const saved = await defaultExerciseCatalogRepository.saveExercise(input);
  invalidateExerciseCatalogCache();
  return saved;
};

export const setExerciseCatalogExerciseDeletedState = async (
  input: SetExerciseCatalogExerciseDeletedStateInput
): Promise<void> => {
  await defaultExerciseCatalogRepository.setExerciseDeletedState(input);
  invalidateExerciseCatalogCache();
};

export const deleteExerciseCatalogExercise = async (id: string, now?: Date): Promise<void> => {
  await defaultExerciseCatalogRepository.deleteExercise(id, now);
  invalidateExerciseCatalogCache();
};

export const undeleteExerciseCatalogExercise = async (id: string, now?: Date): Promise<void> => {
  await defaultExerciseCatalogRepository.undeleteExercise(id, now);
  invalidateExerciseCatalogCache();
};
