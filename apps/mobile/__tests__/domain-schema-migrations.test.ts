import Database from 'better-sqlite3';

import * as schema from '@/src/data/schema';
import { localRuntimeMigrations } from '@/src/data/migrations';

import { applyAllMigrations, applyMigrationBundle } from './helpers/in-memory-db';

describe('domain schema and runtime migrations', () => {
  it('exports domain tables and no longer exports smoke table from schema index', () => {
    expect(schema).toMatchObject({
      muscleGroups: expect.any(Object),
      exerciseDefinitions: expect.any(Object),
      exerciseTagDefinitions: expect.any(Object),
      exerciseMuscleMappings: expect.any(Object),
      gyms: expect.any(Object),
      sessionExerciseTags: expect.any(Object),
      sessions: expect.any(Object),
      sessionExercises: expect.any(Object),
      exerciseSets: expect.any(Object),
    });
    expect(schema).not.toHaveProperty('smokeRecords');
  });

  it('includes session lifecycle, taxonomy tables, and deterministic ordering constraints in runtime SQL', () => {
    const migrationSql = Object.values(localRuntimeMigrations.migrations).join('\n');
    // The migration history is squashed to a single baseline, so every entity
    // table is created by `m0000` rather than spread across fifteen incremental
    // migrations. The lifecycle constraints that used to live in m0004 are baked
    // straight into the `sessions` CREATE TABLE.
    const baselineMigration = localRuntimeMigrations.migrations.m0000;

    expect(migrationSql).toContain('CREATE TABLE `muscle_groups`');
    expect(migrationSql).toContain('CREATE TABLE `exercise_definitions`');
    expect(migrationSql).toContain('CREATE TABLE `exercise_tag_definitions`');
    expect(migrationSql).toContain('CREATE TABLE `exercise_muscle_mappings`');

    expect(migrationSql).toContain('CREATE TABLE `gyms`');
    expect(migrationSql).toContain('CREATE TABLE `sessions`');
    expect(migrationSql).toContain('CREATE TABLE `session_exercises`');
    expect(migrationSql).toContain('CREATE TABLE `session_exercise_tags`');
    expect(migrationSql).toContain('CREATE TABLE `exercise_sets`');

    expect(migrationSql).toContain('`started_at` integer NOT NULL');
    expect(migrationSql).toContain('`completed_at` integer');
    expect(migrationSql).toContain('`duration_sec` integer');
    expect(migrationSql).toContain('`deleted_at` integer');
    expect(baselineMigration).toContain("`status` text DEFAULT 'active' NOT NULL");
    expect(baselineMigration).toContain(
      'CONSTRAINT "sessions_status_guard" CHECK("sessions"."status" in (\'active\', \'completed\'))'
    );
    expect(baselineMigration).toContain(
      'CONSTRAINT "sessions_duration_non_negative" CHECK("sessions"."duration_sec" is null or "sessions"."duration_sec" >= 0)'
    );
    // The `exercise_sets.set_type` column lives directly in the baseline
    // CREATE TABLE; the standalone `ALTER TABLE ... ADD set_type` migration
    // from the pre-squash history is no longer emitted.
    expect(baselineMigration).toContain('`set_type` text');

    expect(migrationSql).toContain('`is_editable` integer DEFAULT 0 NOT NULL');
    expect(migrationSql).toContain('`weight` real NOT NULL');

    expect(migrationSql).toContain(
      'CREATE UNIQUE INDEX `session_exercises_session_id_order_index_unique` ON `session_exercises` (`session_id`,`order_index`)'
    );
    expect(migrationSql).toContain(
      'CREATE UNIQUE INDEX `exercise_sets_session_exercise_id_order_index_unique` ON `exercise_sets` (`session_exercise_id`,`order_index`)'
    );
    expect(migrationSql).toContain(
      'CREATE UNIQUE INDEX `exercise_muscle_mappings_exercise_id_muscle_group_id_unique` ON `exercise_muscle_mappings` (`exercise_definition_id`,`muscle_group_id`)'
    );
    expect(migrationSql).toContain(
      'CREATE UNIQUE INDEX `exercise_tag_definitions_exercise_id_normalized_name_unique` ON `exercise_tag_definitions` (`exercise_definition_id`,`normalized_name`)'
    );
    expect(migrationSql).toContain(
      'CREATE UNIQUE INDEX `session_exercise_tags_session_exercise_id_tag_definition_unique` ON `session_exercise_tags` (`session_exercise_id`,`exercise_tag_definition_id`)'
    );
    expect(migrationSql).toContain('CREATE INDEX `sessions_deleted_at_idx` ON `sessions` (`deleted_at`)');
    expect(migrationSql).toContain('CREATE INDEX `session_exercises_exercise_definition_id_idx` ON `session_exercises` (`exercise_definition_id`)');
    expect(migrationSql).toContain(
      'CONSTRAINT "exercise_muscle_mappings_weight_positive" CHECK("exercise_muscle_mappings"."weight" > 0)'
    );
    // `muscle_groups` is a normal per-user synced entity: it carries the
    // local-only sync bookkeeping columns and a generated `id` default, and it
    // keeps only generic data guards. The old "must stay non-editable" CHECK is
    // gone so the taxonomy can round-trip on the wire like every other entity.
    expect(migrationSql).toContain(
      '`id` text PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))) NOT NULL'
    );
    expect(migrationSql).toContain(
      'CONSTRAINT "muscle_groups_sort_order_non_negative" CHECK("muscle_groups"."sort_order" >= 0)'
    );
    expect(migrationSql).toContain(
      'CONSTRAINT "muscle_groups_is_editable_boolean_guard" CHECK("muscle_groups"."is_editable" in (0, 1))'
    );
    expect(migrationSql).not.toContain('muscle_groups_non_editable_guard');
    expect(migrationSql).toContain(
      'CONSTRAINT "exercise_definitions_name_non_empty" CHECK("exercise_definitions"."name" <> \'\')'
    );
    expect(migrationSql).toContain(
      'CONSTRAINT "exercise_tag_definitions_name_non_empty" CHECK("exercise_tag_definitions"."name" <> \'\')'
    );
    expect(migrationSql).toContain(
      'CONSTRAINT "exercise_tag_definitions_normalized_name_non_empty" CHECK("exercise_tag_definitions"."normalized_name" <> \'\')'
    );
    expect(migrationSql).toContain('CREATE INDEX `exercise_definitions_deleted_at_idx` ON `exercise_definitions` (`deleted_at`)');

    expect(migrationSql).not.toContain('CREATE INDEX `exercise_definitions_origin_scope_id_idx`');
    expect(migrationSql).not.toContain('CREATE INDEX `exercise_definitions_origin_source_id_idx`');
    expect(migrationSql).not.toContain('CREATE UNIQUE INDEX `exercise_definitions_origin_identity_unique`');
    expect(migrationSql).not.toContain('CONSTRAINT "exercise_definitions_origin_scope_id_non_empty"');
    expect(migrationSql).not.toContain('CONSTRAINT "exercise_definitions_origin_source_id_non_empty"');
    expect(migrationSql).not.toContain('CONSTRAINT "exercise_definitions_origin_source_key_non_empty"');
    expect(migrationSql).not.toContain('`is_user_editable` integer');

    expect(migrationSql).not.toContain('`name` text NOT NULL UNIQUE');

    // Squash invariants: the v1 sync tables never get created in the
    // baseline, so the m0014 `DROP TABLE` follow-up is gone too. The
    // baseline also does not need the m0004-era `__new_sessions` shadow
    // table or the `__new_gyms` rebuild from the original m0013 — those
    // were collapsed straight into the final CREATE TABLE.
    expect(migrationSql).not.toContain('CREATE TABLE `sync_outbox_events`');
    expect(migrationSql).not.toContain('CREATE TABLE `sync_delivery_state`');
    expect(migrationSql).not.toContain('DROP TABLE IF EXISTS `sync_outbox_events`');
    expect(migrationSql).not.toContain('DROP TABLE IF EXISTS `sync_delivery_state`');
    expect(migrationSql).not.toContain('CREATE TABLE `__new_sessions`');
    expect(migrationSql).not.toContain('CREATE TABLE `__new_gyms`');
  });

  it('keeps the squashed v2 baseline as m0000 and appends feature migrations after it', () => {
    // The history was squashed to a single v2 baseline (`m0000`); forward feature
    // migrations append after it. The first follow-up is the local sync
    // quarantine table; planned set targets append after that; the local
    // group cache is m0004, m0005 empties it for the raw-set payload shape,
    // exercise_group_links is m0006, the kg-only cutover is m0010, the
    // derived exercise session facts are m0011 (tables) and m0012 (triggers),
    // the local store's owning account (`account_user_id`) is m0015, and the
    // session planning schema (0016) plus pull-cursor reset (0017) append after it,
    // m0018 drops the facts' volume completeness flag, m0019 drops the plan
    // block's machine snapshot, m0020 adds the gym-split flag, m0021 adds
    // the facts' reporting bucket with the triggers that keep it fresh, and
    // m0022 adds last_modified_by across the four authored plan tables, and
    // m0023 adds the muscle report group and tracked flag, and m0024 adds the
    // exercise rest timer default; m0025 adds merge revisions and account-private recovery;
    // m0026 adds synced muscle targets; m0027 separates the Volume choice; m0028 adds reusable plan uses;
    // m0029 extends the revision fence to the session lifecycle; m0030 mirrors server-owned logging control;
    // m0031 adds combined muscles and the single target map, and re-pulls every row once;
    // m0032 adds training notes; m0033 adds injuries schema; m0038 adds session meet links;
    // m0039 adds the exercise sprite animation, m0040 adds block visibility and m0041 adds name sharing.
    expect(localRuntimeMigrations.journal.entries).toHaveLength(42);
    expect(localRuntimeMigrations.journal.entries[0]).toMatchObject({
      idx: 0,
      tag: expect.stringMatching(/^0000_/),
    });
    expect(localRuntimeMigrations.journal.entries[1]).toMatchObject({
      idx: 1,
      tag: expect.stringMatching(/^0001_/),
    });
    expect(localRuntimeMigrations.journal.entries[2]).toMatchObject({
      idx: 2,
      tag: expect.stringMatching(/^0002_/),
    });
    expect(localRuntimeMigrations.journal.entries[3]).toMatchObject({
      idx: 3,
      tag: expect.stringMatching(/^0003_/),
    });
    expect(localRuntimeMigrations.journal.entries[4]).toMatchObject({
      idx: 4,
      tag: expect.stringMatching(/^0004_/),
    });
    expect(localRuntimeMigrations.journal.entries[5]).toMatchObject({
      idx: 5,
      tag: expect.stringMatching(/^0005_/),
    });
    expect(localRuntimeMigrations.journal.entries[6]).toMatchObject({
      idx: 6,
      tag: expect.stringMatching(/^0006_/),
    });
    expect(Object.keys(localRuntimeMigrations.migrations)).toEqual([
      'm0000',
      'm0001',
      'm0002',
      'm0003',
      'm0004',
      'm0005',
      'm0006',
      'm0007',
      'm0008',
      'm0009',
      'm0010',
      'm0011',
      'm0012',
      'm0013',
      'm0014',
      'm0015',
      'm0016',
      'm0017',
      'm0018',
      'm0019',
      'm0020',
      'm0021',
      'm0022',
      'm0023',
      'm0024',
      'm0025',
      'm0026',
      'm0027',
      'm0028',
      'm0029',
      'm0030',
      'm0031',
      'm0032',
      'm0033',
      'm0034',
      'm0035',
      'm0036',
      'm0037',
      'm0038',
      'm0039',
      'm0040',
      'm0041',
    ]);
  });

  it('creates the synced injuries table and resets pull cursor in m0033', () => {
    expect(localRuntimeMigrations.migrations.m0033).toContain('CREATE TABLE `injuries`');
    expect(localRuntimeMigrations.migrations.m0033).toContain(
      'FOREIGN KEY (`muscle_group_id`) REFERENCES `muscle_groups`(`id`)'
    );
    expect(localRuntimeMigrations.migrations.m0033).toContain(
      'UPDATE sync_runtime_state SET pull_cursor = \'{}\';'
    );
  });

  it('adds the nullable synced muscle targets to the settings row in m0026', () => {
    // Synced, so they pair with app_public.user_settings (spec 05, "Client
    // schema drift rule"). Nullable with no default or CHECK: null means this
    // device has not uploaded or adopted the targets yet, so the kv values stay
    // the fallback until sync moves them.
    expect(localRuntimeMigrations.migrations.m0026.split('--> statement-breakpoint').map(line => line.trim())).toEqual([
      'ALTER TABLE `user_settings` ADD `weekly_working_set_target` integer;',
      'ALTER TABLE `user_settings` ADD `muscle_target_mode` text;',
      'ALTER TABLE `user_settings` ADD `muscle_target_overrides` text;',
      'ALTER TABLE `user_settings` ADD `count_secondary_muscles` integer;',
    ]);
  });

  it('adds independent Volume in m0027 without rewriting legacy Sets or targets', () => {
    const { m0027, ...earlier } = localRuntimeMigrations.migrations;
    const client = new Database(':memory:');
    for (const migration of Object.values(earlier)) client.exec(migration);
    client.exec("insert into user_settings (id, weekly_working_set_target, count_secondary_muscles) values ('settings', 12, 0)");
    client.exec(m0027);
    expect(client.prepare('select weekly_working_set_target, count_secondary_muscles, volume_primary_only from user_settings').get())
      .toEqual({ weekly_working_set_target: 12, count_secondary_muscles: 0, volume_primary_only: null });
    client.close();
  });

  it('adds the combined muscles and single target map in m0031 and re-pulls every row once', () => {
    const { m0031, ...earlier } = localRuntimeMigrations.migrations;
    const client = new Database(':memory:');
    for (const migration of Object.values(earlier)) client.exec(migration);
    client.exec("insert into user_settings (id, muscle_target_overrides, local_updated_at_ms) values ('settings', '{\"detailed\":{\"chest\":9}}', 700)");
    client.exec("insert into sync_runtime_state (id, pull_cursor) values ('primary', '{\"0\":\"cursor\"}')");
    client.exec(m0031);
    // Null until a device writes them: readers take the legacy setup and targets meanwhile.
    expect(client.prepare('select muscle_target_overrides, muscle_targets, combined_muscles from user_settings').get())
      .toEqual({ muscle_target_overrides: '{"detailed":{"chest":9}}', muscle_targets: null, combined_muscles: null });
    // A row an older build pulled lacked the columns, so the next cycle pulls everything again.
    expect(client.prepare('select pull_cursor from sync_runtime_state').get()).toEqual({ pull_cursor: '{}' });
    // A clean settings row loses its stamp so the re-pull replaces it; a dirty one would keep its edit.
    expect(client.prepare('select local_updated_at_ms from user_settings').get()).toEqual({ local_updated_at_ms: 0 });
    client.close();
  });

  it('adds the muscle report group and tracked flag in m0023, keeping every row', () => {
    // Additive columns paired with the server migration that added them to
    // app_public.muscle_groups (spec 05, "Client schema drift rule"). Null and 1
    // mean the entry is its own, tracked muscle, so an upgrade changes no figure.
    const { m0023, ...earlier } = localRuntimeMigrations.migrations;
    const client = new Database(':memory:');
    client.pragma('foreign_keys = ON');
    applyMigrationBundle(client, {
      journal: {
        entries: localRuntimeMigrations.journal.entries.filter((entry) => entry.idx < 23),
      },
      migrations: earlier,
    });
    client.prepare(
      "insert into muscle_groups (id, display_name, family_name, sort_order, is_editable) values ('lats', 'Lats', 'Back', 3, 0)"
    ).run();
    client.prepare(
      "insert into exercise_definitions (id, name) values ('pulldown', 'Pulldown')"
    ).run();
    client.prepare(
      "insert into exercise_muscle_mappings (id, exercise_definition_id, muscle_group_id, weight, role) values ('pulldown:lats', 'pulldown', 'lats', 1, 'primary')"
    ).run();

    m0023.split('--> statement-breakpoint').forEach((chunk) => client.prepare(chunk).run());

    expect(client.prepare('select id, display_name, report_group, tracked from muscle_groups').all()).toEqual([
      { id: 'lats', display_name: 'Lats', report_group: null, tracked: 1 },
    ]);
    expect(client.prepare('select count(*) as n from exercise_muscle_mappings').get()).toEqual({ n: 1 });
    expect(() =>
      client.prepare("update muscle_groups set tracked = 2 where id = 'lats'").run()
    ).toThrow(/muscle_groups_tracked_boolean_guard/);
    client.close();
  });

  it('adds last_modified_by to the four authored plan tables in m0022', () => {
    expect(localRuntimeMigrations.migrations.m0022).toContain(
      'ALTER TABLE `training_programmes` ADD `last_modified_by` text DEFAULT \'human\' NOT NULL CHECK (`last_modified_by` in (\'human\', \'agent\'));',
    );
    expect(localRuntimeMigrations.migrations.m0022).toContain(
      'ALTER TABLE `session_plans` ADD `last_modified_by` text DEFAULT \'human\' NOT NULL CHECK (`last_modified_by` in (\'human\', \'agent\'));',
    );
    expect(localRuntimeMigrations.migrations.m0022).toContain(
      'ALTER TABLE `session_plan_exercises` ADD `last_modified_by` text DEFAULT \'human\' NOT NULL CHECK (`last_modified_by` in (\'human\', \'agent\'));',
    );
    expect(localRuntimeMigrations.migrations.m0022).toContain(
      'ALTER TABLE `session_plan_sets` ADD `last_modified_by` text DEFAULT \'human\' NOT NULL CHECK (`last_modified_by` in (\'human\', \'agent\'));',
    );
  });

  it('drops the facts volume completeness flag in m0018', () => {
    expect(localRuntimeMigrations.migrations.m0018).toContain(
      'ALTER TABLE `exercise_session_facts` DROP COLUMN `volume_complete`;',
    );
  });

  it('drops the plan block machine snapshot in m0019', () => {
    expect(localRuntimeMigrations.migrations.m0019).toContain(
      'ALTER TABLE `session_plan_exercises` DROP COLUMN `machine_name`;',
    );
  });

  it('records the owning account of the local store in m0015', () => {
    expect(localRuntimeMigrations.migrations.m0015).toBe(
      'ALTER TABLE `sync_runtime_state` ADD `account_user_id` text;',
    );
  });

  it('creates the local-only, FK-free exercise session facts tables in m0011', () => {
    const factsMigration = localRuntimeMigrations.migrations.m0011;
    expect(factsMigration).toContain('CREATE TABLE `exercise_session_facts`');
    expect(factsMigration).toContain('PRIMARY KEY(`exercise_definition_id`, `session_id`)');
    expect(factsMigration).toContain(
      'CREATE INDEX `exercise_session_facts_definition_achieved_at_idx` ON `exercise_session_facts` (`exercise_definition_id`,`achieved_at`)'
    );
    expect(factsMigration).toContain('CREATE TABLE `exercise_session_facts_stale`');
    expect(factsMigration).toContain('CREATE TABLE `exercise_session_facts_state`');
    // Derived and out of sync scope: no FKs, no sync bookkeeping columns.
    expect(factsMigration).not.toContain('FOREIGN KEY');
    expect(factsMigration).not.toContain('local_dirty');
  });

  it('queues stale definitions from triggers on every raw and policy table in m0012', () => {
    const triggerMigration = localRuntimeMigrations.migrations.m0012;
    const triggered = Array.from(
      triggerMigration.matchAll(/AFTER (INSERT|UPDATE|DELETE)(?: OF [^]*?)? ON `(\w+)`/g),
      ([, event, table]) => `${table}:${event}`,
    ).sort();
    expect(triggered).toEqual([
      'body_weight_measurements:DELETE',
      'body_weight_measurements:INSERT',
      'body_weight_measurements:UPDATE',
      'exercise_definitions:UPDATE',
      'exercise_sets:DELETE',
      'exercise_sets:INSERT',
      'exercise_sets:UPDATE',
      'session_exercises:DELETE',
      'session_exercises:INSERT',
      'session_exercises:UPDATE',
      'sessions:INSERT',
      'sessions:UPDATE',
      'user_settings:DELETE',
      'user_settings:INSERT',
      'user_settings:UPDATE',
    ]);
    // Data-only side effect: triggers write the queue and nothing else.
    expect(triggerMigration).not.toMatch(/CREATE TABLE|ALTER|DROP|INSERT OR IGNORE INTO `(?!exercise_session_facts_stale)/);
  });

  it('creates the exercise_group_links synced entity in the m0006 follow-up migration', () => {
    const linksMigration = localRuntimeMigrations.migrations.m0006;
    expect(linksMigration).toContain('CREATE TABLE `exercise_group_links`');
    // The only FK is the synced exercise_definitions parent (spec 05 local
    // integrity rule 2); group_id / group_exercise_id carry no FK.
    expect(linksMigration).toContain(
      'FOREIGN KEY (`exercise_definition_id`) REFERENCES `exercise_definitions`(`id`) ON UPDATE no action ON DELETE no action'
    );
    expect(linksMigration.match(/FOREIGN KEY/g)).toHaveLength(1);
    expect(linksMigration).toContain('`local_dirty` integer DEFAULT false NOT NULL');
    expect(linksMigration).toContain('`local_updated_at_ms` integer DEFAULT 0 NOT NULL');
    expect(linksMigration).toContain('exercise_group_links_id_deterministic');
  });

  it('creates the session_meet_links synced entity in m0038 without a cursor reset', () => {
    const linksMigration = localRuntimeMigrations.migrations.m0038;
    expect(linksMigration).toContain('CREATE TABLE `session_meet_links`');
    // The only FK is the synced sessions parent; meet_id carries no FK.
    expect(linksMigration).toContain(
      'FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE cascade'
    );
    expect(linksMigration.match(/FOREIGN KEY/g)).toHaveLength(1);
    expect(linksMigration).toContain('`local_dirty` integer DEFAULT false NOT NULL');
    expect(linksMigration).toContain('session_meet_links_id_deterministic');
    // The new layer-4 type re-pulls only its layer, through the stored layer
    // types (pull-layer-types.ts), never a migration-wide cursor reset.
    expect(linksMigration).not.toContain('pull_cursor');
  });

  it('empties the group cache once in m0005 (groups contract §6.2 shape change)', () => {
    const clearMigration = localRuntimeMigrations.migrations.m0005;
    expect(clearMigration).toContain('DELETE FROM `group_cache`');
    // Data only: the table itself is unchanged.
    expect(clearMigration).not.toMatch(/CREATE|ALTER|DROP/);
  });

  it('creates the local-only group cache table in the m0004 follow-up migration', () => {
    const groupCacheMigration = localRuntimeMigrations.migrations.m0004;
    expect(groupCacheMigration).toContain('CREATE TABLE `group_cache`');
    expect(groupCacheMigration).toContain('`cache_key` text PRIMARY KEY NOT NULL');
    expect(groupCacheMigration).toContain('`user_id` text NOT NULL');
    expect(groupCacheMigration).toContain('`payload_json` text NOT NULL');
    expect(groupCacheMigration).toContain('`fetched_at_ms` integer NOT NULL');
    // A disposable cache of server-authoritative data: FK-free (spec 05 local
    // integrity rule 2) and out of sync scope.
    expect(groupCacheMigration).not.toContain('FOREIGN KEY');
  });

  it('creates the local sync quarantine table in the m0001 follow-up migration', () => {
    const quarantineMigration = localRuntimeMigrations.migrations.m0001;
    expect(quarantineMigration).toContain('CREATE TABLE `sync_quarantine`');
    expect(quarantineMigration).toContain('PRIMARY KEY(`entity_type`, `entity_id`)');
    expect(quarantineMigration).toContain('`error_code` text NOT NULL');
    expect(quarantineMigration).toContain('`occurrence_count` integer DEFAULT 1 NOT NULL');
    // The quarantine table is FK-free local bookkeeping over possibly-orphaned
    // rows — it must declare no foreign keys.
    expect(quarantineMigration).not.toContain('FOREIGN KEY');
  });

  it('adds planned-vs-performed set columns in the m0002 follow-up migration', () => {
    const plannedSetMigration = localRuntimeMigrations.migrations.m0002;
    expect(plannedSetMigration).toContain('ADD `planned_weight_value` text');
    expect(plannedSetMigration).toContain('ADD `planned_reps_value` text');
    expect(plannedSetMigration).toContain('ADD `planned_set_type` text');
    expect(plannedSetMigration).toContain('ADD `performance_status` text');
  });

  it('adds constrained load semantics in the m0003 follow-up migration', () => {
    const loadModeMigration = localRuntimeMigrations.migrations.m0003;
    expect(loadModeMigration).toContain('`load_input_mode` text DEFAULT \'total_load\' NOT NULL');
    expect(loadModeMigration).toContain('exercise_definitions_load_input_mode_valid');
  });

  it('adds the gym-split flag in the m0020 follow-up migration', () => {
    // The flag is a synced domain column, so it pairs with the server migration
    // that added app_public.exercise_definitions.split_by_gym (spec 05, "Client
    // schema drift rule"); it defaults off, so an upgrade changes no report.
    expect(localRuntimeMigrations.migrations.m0020)
      .toContain('ADD `split_by_gym` integer DEFAULT false NOT NULL');
  });

  it('adds the nullable exercise rest timer in the m0024 follow-up migration', () => {
    // Synced, so it pairs with app_public.exercise_definitions.rest_timer_sec
    // (spec 05, "Client schema drift rule"). Nullable with no default or CHECK:
    // existing exercises keep the global timer, and a pulled value never fails
    // a constraint.
    expect(localRuntimeMigrations.migrations.m0024.trim())
      .toBe('ALTER TABLE `exercise_definitions` ADD `rest_timer_sec` integer;');
  });

  it('keeps every existing block ordinary on upgrade', () => {
    expect(localRuntimeMigrations.migrations.m0040.trim())
      .toBe('ALTER TABLE `session_exercises` ADD `exclude_from_groups` integer DEFAULT false NOT NULL;');
  });

  it.each([0, 1])('defaults to anonymous and replays only for Incognito history (excluded=%i)', (excluded) => {
    const { m0041, ...earlier } = localRuntimeMigrations.migrations;
    const client = new Database(':memory:');
    for (const migration of Object.values(earlier)) client.exec(migration);
    const cursor = { '4': 'blocks', '5': 'sets', applied_version: '19', versioned_pull: true };
    client.prepare('INSERT INTO sync_runtime_state (id, pull_cursor) VALUES (?, ?)').run('test', JSON.stringify(cursor));
    client.exec("INSERT INTO sessions (id, started_at) VALUES ('s', 1)");
    client.prepare(`INSERT INTO session_exercises (id, session_id, name, order_index, exclude_from_groups)
      VALUES ('se', 's', 'Row', 0, ?)`).run(excluded);
    client.exec(m0041);
    expect(client.prepare('SELECT share_incognito_name FROM session_exercises').pluck().get()).toBe(0);
    const stored = client.prepare("SELECT pull_cursor FROM sync_runtime_state WHERE id = 'test'").pluck().get();
    expect(JSON.parse(String(stored))).toEqual(excluded ? { '5': 'sets', versioned_pull: true } : cursor);
    client.close();
  });

  it('adds the nullable exercise sprite animation in m0039', () => {
    // Synced, so it pairs with app_public.exercise_definitions.sprite_animation
    // (spec 05, "Client schema drift rule"). Nullable with no default or CHECK:
    // existing exercises play no animation, and a newer app's animation never
    // fails a pulled row.
    expect(localRuntimeMigrations.migrations.m0039.trim())
      .toBe('ALTER TABLE `exercise_definitions` ADD `sprite_animation` text;');
  });

  it('adds the facts reporting bucket and refreshes its triggers in m0021', () => {
    // The bucket is derived and local-only, so it pairs with no server column
    // (spec 05, "Exercise session facts"). The triggers from m0012 are replaced
    // whole — SQLite cannot alter one — so a session changing gym, or the flag
    // being toggled, queues the definitions whose facts it restates.
    const migration = localRuntimeMigrations.migrations.m0021;
    expect(migration).toContain("ADD `gym_bucket` text DEFAULT 'all' NOT NULL");
    expect(migration).toContain('DROP TRIGGER `exercise_session_facts_sessions_update`');
    expect(migration).toContain('OR OLD.`gym_id` IS NOT NEW.`gym_id`');
    expect(migration).toContain('DROP TRIGGER `exercise_session_facts_exercise_definitions_update`');
    expect(migration).toContain('OR OLD.`split_by_gym` IS NOT NEW.`split_by_gym`');
  });
});

describe('muscle_groups is created by the squashed baseline and only gains columns after it', () => {
  // The synced-entity muscle_groups shape ships inside the squashed baseline
  // (the `0000_living_bucky` baseline), NOT as a follow-up incremental
  // migration. The follow-up that DOES exist on the journal is the unrelated
  // local sync-quarantine table — that one is out of scope here.
  const BASELINE_TAG = '0000_living_bucky';

  it('keeps the squashed baseline tagged 0000_living_bucky', () => {
    const baselineEntry = localRuntimeMigrations.journal.entries.find((entry) => entry.idx === 0);
    expect(baselineEntry?.tag).toBe(BASELINE_TAG);
  });

  it('carries the synced-entity muscle_groups shape in the baseline without the non-editable guard', () => {
    const baselineMigration = localRuntimeMigrations.migrations.m0000;

    // The table is created by the baseline itself.
    expect(baselineMigration).toContain('CREATE TABLE `muscle_groups`');
    // It carries the generated id default and the two local-only sync columns,
    // so it round-trips on the wire like every other synced entity.
    expect(baselineMigration).toContain(
      '`id` text PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))) NOT NULL'
    );
    expect(baselineMigration).toContain('`local_dirty` integer DEFAULT false NOT NULL');
    expect(baselineMigration).toContain('`local_updated_at_ms` integer DEFAULT 0 NOT NULL');
    expect(baselineMigration).toContain('`deleted_at` integer');
    // The only data guards left are generic; the "must stay non-editable" CHECK
    // that blocked the wire round-trip is gone.
    expect(baselineMigration).toContain(
      'CONSTRAINT "muscle_groups_sort_order_non_negative" CHECK("muscle_groups"."sort_order" >= 0)'
    );
    expect(baselineMigration).toContain(
      'CONSTRAINT "muscle_groups_is_editable_boolean_guard" CHECK("muscle_groups"."is_editable" in (0, 1))'
    );
    expect(baselineMigration).not.toContain('muscle_groups_non_editable_guard');
  });

  it('never rebuilds muscle_groups after the baseline: follow-ups only add columns', () => {
    // muscle_groups is the FK parent of every exercise mapping, so a follow-up
    // migration may only `ADD` a column to it. A drizzle-kit table rebuild
    // (create `__new_muscle_groups`, copy, drop) would drop the parent under
    // enforced FKs.
    const followUps = localRuntimeMigrations.journal.entries
      .filter((entry) => entry.idx > 0)
      .map((entry) => `m${String(entry.idx).padStart(4, '0')}`);

    for (const key of followUps) {
      const sql = (localRuntimeMigrations.migrations as Record<string, string | undefined>)[key] ?? '';
      const statements = sql
        .split('--> statement-breakpoint')
        .map((chunk) => chunk.trim())
        .filter((chunk) => /TABLE\s+`?(__new_)?muscle_groups`?/i.test(chunk));
      for (const statement of statements) {
        expect(statement).toMatch(/^ALTER TABLE `muscle_groups` ADD `[a-z_]+` /);
      }
    }
  });
});

// The device migrator prepares each `--> statement-breakpoint` chunk once, and
// SQLite compiles only its first statement; the helper runs chunks the same way.
describe('migration chunks run one prepared statement each, as on the device', () => {
  const bundleOf = (sql: string) => ({
    journal: { entries: [{ idx: 0, tag: '0000_probe' }] },
    migrations: { m0000: sql },
  });

  it('applies every shipped migration chunk as a single statement', () => {
    const client = new Database(':memory:');
    expect(() => applyAllMigrations(client)).not.toThrow();
    client.close();
  });

  it('rejects a chunk holding two statements, whose second the device would skip', () => {
    const client = new Database(':memory:');
    expect(() =>
      applyMigrationBundle(client, bundleOf('CREATE TABLE `a` (`id` integer);\nCREATE TABLE `b` (`id` integer);'))
    ).toThrow('Migration "0000_probe" chunk 0: The supplied SQL string contains more than one statement');
    client.close();
  });

  it('rejects a comment-only chunk, which prepares to no statement', () => {
    const client = new Database(':memory:');
    expect(() =>
      applyMigrationBundle(client, bundleOf('CREATE TABLE `a` (`id` integer);\n--> statement-breakpoint\n-- nothing here\n'))
    ).toThrow('Migration "0000_probe" chunk 1: The supplied SQL string contains no statements');
    client.close();
  });

  it('applies a statement led by comments, wiki-link brackets included', () => {
    const client = new Database(':memory:');
    applyMigrationBundle(
      client,
      bundleOf('-- cites ([[copy.no-inline-explanation]])\nCREATE TABLE `a` (`id` integer);\n')
    );
    expect(client.prepare("SELECT name FROM sqlite_master WHERE name = 'a'").get()).toEqual({ name: 'a' });
    client.close();
  });
});


it('upgrades populated notes without inventing legacy authorship or losing tombstones and clocks', () => {
  const client = new Database(':memory:');
  try {
    client.pragma('foreign_keys = ON');
    const prior = { ...localRuntimeMigrations, journal: { ...localRuntimeMigrations.journal,
      entries: localRuntimeMigrations.journal.entries.filter(entry => entry.idx < 34) } };
    applyMigrationBundle(client, prior);
    client.prepare(`insert into training_notes (id,body,noted_on,source,created_at,updated_at,deleted_at,local_dirty,local_updated_at_ms)
      values (?,?,?,?,?,?,?,?,?)`).run('legacy','Kept text','2026-11-12','agent',12,13,14,1,15);
    client.prepare("insert into sync_runtime_state (id,pull_cursor) values ('global',?)").run('{"1":{"id":"seen-by-old-build"}}');
    client.prepare("insert into training_notes (id,body,noted_on,source,local_dirty,local_updated_at_ms) values ('clean','old','2026-11-12','agent',0,16)").run();
    applyMigrationBundle(client, { ...localRuntimeMigrations, journal: { ...localRuntimeMigrations.journal,
      entries: localRuntimeMigrations.journal.entries.filter(entry => entry.idx >= 34) } });
    expect(client.prepare('select pull_cursor from sync_runtime_state').get()).toEqual({ pull_cursor: '{}' });
    expect(client.prepare("select local_updated_at_ms from training_notes where id='clean'").get()).toEqual({ local_updated_at_ms: 0 });
    expect(client.prepare('select * from training_notes where id=?').get('legacy')).toMatchObject({
      body: 'Kept text', source: 'agent', author: null, client_id: null, session_id: null, set_id: null,
      activity_source: null, activity_external_id: null, target_label: null, target_started_at: null,
      created_at: 12, updated_at: 13, deleted_at: 14, local_dirty: 1, local_updated_at_ms: 15,
    });
  } finally { client.close(); }
});
