import { sql } from 'drizzle-orm';
import { check, index, integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const exerciseDefinitions = sqliteTable(
  'exercise_definitions',
  {
    id: text('id')
      .primaryKey()
      .notNull()
      .default(sql`(lower(hex(randomblob(16))))`),
    name: text('name').notNull(),
    recordingMode: text('recording_mode', { enum: ['reps', 'hold'] }).notNull().default('reps'),
    loadInputMode: text('load_input_mode', { enum: ['total_load', 'per_side_load'] })
      .notNull()
      .default('total_load'),
    bodyweightContribution: real('bodyweight_contribution').notNull().default(0),
    // Report this exercise once per gym instead of once overall (docs/product/gym.md,
    // gym.split). Synced and retroactive: it selects the reporting bucket at read
    // time and never rewrites a raw row.
    splitByGym: integer('split_by_gym', { mode: 'boolean' }).notNull().default(false),
    // Rest timer default in whole seconds (docs/product/timer.md, timer.rest-default);
    // null uses the device's global rest timer. Synced; no CHECK, because a pulled
    // out-of-range value must not fail the pull — readers fall back instead.
    restTimerSec: integer('rest_timer_sec'),
    // The sprite animation the exercise's card plays (docs/product/sprites.md,
    // sprites.settings); null plays none. Synced; no CHECK, because a newer app may
    // add animations — readers ignore a value they do not know.
    spriteAnimation: text('sprite_animation'),
    deletedAt: integer('deleted_at', { mode: 'timestamp_ms' }),
    localDirty: integer('local_dirty', { mode: 'boolean' }).notNull().default(false),
    localUpdatedAtMs: integer('local_updated_at_ms').notNull().default(0),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => ({
    nameIdx: index('exercise_definitions_name_idx').on(table.name),
    deletedAtIdx: index('exercise_definitions_deleted_at_idx').on(table.deletedAt),
    nameNonEmptyGuard: check('exercise_definitions_name_non_empty', sql`${table.name} <> ''`),
    recordingModeGuard: check('exercise_definitions_recording_mode_valid', sql`${table.recordingMode} in ('reps', 'hold')`),
    loadInputModeGuard: check(
      'exercise_definitions_load_input_mode_valid',
      sql`${table.loadInputMode} in ('total_load', 'per_side_load')`
    ),
  })
);

export type ExerciseDefinition = typeof exerciseDefinitions.$inferSelect;
export type NewExerciseDefinition = typeof exerciseDefinitions.$inferInsert;
