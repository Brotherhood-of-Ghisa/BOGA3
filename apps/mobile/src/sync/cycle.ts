import { invalidateBodyWeightContext } from '@/src/bodyweight/invalidation';
import { refreshBodyweightCalculationPreference } from '@/src/bodyweight/calculation-preference';
import { refreshAccountLocalSyncedPreferences } from '@/src/preferences/account-local';
import { adoptOrUploadMuscleTargets } from '@/src/sync/muscle-target-adoption';
import { migrateLegacyMuscleSetupLogged } from '@/src/sync/combined-muscle-migration';
// Client sync cycle: drains the server snapshot, then pushes until local work
// is exhausted. A push that cannot adopt its version triggers another pull.
//
// The cycle keeps no surviving in-memory state between invocations: every call
// reconstructs what it needs from SQLite (the per-row dirty bit, the per-layer
// pull cursors). Re-running from the same starting state produces the same
// final state, so an interrupted cycle is safe to retry on the next tick.
//
// Push leg: collect dirty rows in FK-safe topological order (parents before
// children), POST a batch, and on a successful ack clear the dirty bit only on
// rows that were not edited again while the request was in flight. Pull leg:
// drain each topological layer in order so a child page never lands before its
// parents are local, applying each page under last-write-wins (LWW) keyed on a
// client-monotonic timestamp.
//
// The wire envelope carries the typed entity columns under "fields"; the two
// local-only bookkeeping columns (the dirty bit and the monotonic timestamp)
// never cross the wire.

import { and, asc, eq, isNotNull, isNull, notInArray, sql } from 'drizzle-orm';

import { mergePullCanApply, syncExerciseMerges, validateMergeOutcomes } from './exercise-merge';
import { attachWorkoutLifecycle, clearWorkoutLifecycle, deferredWorkoutHeaders } from './workout-lifecycle';
import type { MergeWireEntity } from '@/src/exercise-core/merge-types';
import type { Writer } from '@/src/auth/atlas-route';
import { backendProfile } from '@/src/config/atlas';
import { recordBackendEvent } from '@/src/connectivity/backend-status';
import { reportAtlasTiming } from '@/src/utils/atlas-timing';
import { getSignedInUserId } from '@/src/auth/session-user';
import { readRawCursorState, writeRawCursorState } from './cursor-state';
import { readLocalDataOwner } from '@/src/data/local-wipe';
import { prepareRecovery, rememberAcceptedWorkouts, rememberPulledWorkouts } from './atlas-recovery';
import { getAtlasRecovery, getRequiredSupabaseMobileClient } from '@/src/auth/supabase';
import { ensureLocalDataOwnedBy, withLocalDataLock } from '@/src/sync/account-wipe';
import { clearAuthRequired, markAuthRequired } from '@/src/sync/auth-required-signal';
import { clearCycleError, markCycleError } from '@/src/sync/cycle-error-signal';
import { notifyRowsPushed } from '@/src/sync/push-signal';
import { runBootstrapper } from '@/src/sync/bootstrapper';
import { invalidateExerciseCatalogCache } from '@/src/exercise-catalog/invalidation';
import { runBundleMigrations } from '@/src/data/bundle-migrations';
import { bootstrapLocalDataLayer, type LocalDatabase } from '@/src/data/bootstrap';
import { nowMonotonic, observeRemoteTimestamp, PRIMARY_RUNTIME_STATE_ID, type Transaction } from '@/src/data/clock';
import { repairProvenanceForWirePage } from '@/src/data/session-drafts';
import { repairRoutineUseClaimsForWirePage } from '@/src/data/session-plan-use-store';
import * as schema from '@/src/data/schema';
import { getLoggingUserId } from '@/src/logging/currentUser';
import { logEvent } from '@/src/logging/logEvent';
import {
  findPushBatchFkViolations,
  SYNCABLE_FK_GRAPH,
  type PushFkViolation,
} from '@/src/sync/fk-graph';
import {
  quarantineKey,
  quarantineRows,
  readQuarantine,
  type QuarantineRecordInput,
  type QuarantineWriteResult,
} from '@/src/sync/quarantine';
import { TOPO_LAYERS, type EntityTableName } from '@/src/sync/topo-order';
import { recordLayerTypes, resetLayersMissingTypes } from '@/src/sync/pull-layer-types';

// -----------------------------------------------------------------------------
// Tunables
// -----------------------------------------------------------------------------

/** Maximum rows in a single push batch and a single pull page. */
export const BATCH_CAP = 200;

const SYNC_PUSH_RPC = 'sync_push';
const SYNC_PULL_RPC = 'sync_pull';
const VERSIONED_PULL_KEY = 'versioned_pull';
const APPLIED_VERSION_KEY = 'applied_version';

/**
 * The Postgres schema the sync RPCs live in. PostgREST exposes them under this
 * schema, not the default `public`, so the client must select it before
 * dispatching — a plain `.rpc(...)` on the default schema cannot find the
 * function and fails with a "could not find function public.sync_*" error.
 */
const SYNC_RPC_SCHEMA = 'app_public';

// -----------------------------------------------------------------------------
// Wire types
// -----------------------------------------------------------------------------

/** A JSON-primitive value as it appears in the wire "fields" object. */
export type WireValue = string | number | boolean | null;

/** The wire "fields" payload: typed entity columns keyed by snake_case name. */
export type WireFields = Record<string, WireValue>;

/** The shared push/pull envelope (one row crossing the wire). */
export interface WireEntity {
  type: EntityTableName;
  id: string;
  client_updated_at_ms: number;
  fields: WireFields;
  lifecycle_action?: { id: string; base_revision: number };
}

/** An opaque per-layer pull cursor; round-tripped to the server verbatim. */
export type PullCursor = {
  server_received_at: string;
  owner_user_id: string;
  type: string;
  id: string;
} | null;

/** The JSON object stored in sync_runtime_state.pull_cursor, keyed by layer. */
export type PullCursorMap = Record<string, PullCursor>;

interface PullResponse {
  entities: WireEntity[];
  next_cursor: PullCursor;
  has_more: boolean;
  merge_sequence?: number;
  merge_conflict_count?: number;
}

/** Structured error envelope a successful-status RPC body can carry. */
interface ErrorEnvelope {
  error?: { code?: string; message?: string };
}

// -----------------------------------------------------------------------------
// Error classification
// -----------------------------------------------------------------------------

export type SyncErrorCode =
  | 'AUTH_REQUIRED'
  | 'FK_VIOLATION'
  | 'LOCAL_FK_VIOLATION'
  | 'BLOCK_ALREADY_ATTACHED'
  | 'UPDATE_REQUIRED'
  | 'INTERNAL';

export class SyncCycleError extends Error {
  readonly code: SyncErrorCode;
  /**
   * Optional structured, privacy-safe diagnostics surfaced into the
   * `sync.cycle_result` log context. For a server FK_VIOLATION this is a
   * {@link ServerFkViolationDetail} carrying the offending table/constraint and
   * the opaque FK ids the batch tried to write — never names/weights.
   */
  readonly detail?: ServerFkViolationDetail;

  constructor(code: SyncErrorCode, message: string, detail?: ServerFkViolationDetail) {
    super(message);
    this.name = 'SyncCycleError';
    this.code = code;
    this.detail = detail;
  }
}

/**
 * The single, explicit outcome of one cycle call. Every non-converged path is
 * classified into one of these values so the gate, scheduler, background task,
 * and status surfaces derive their view from the same result.
 */
export type SyncCycleOutcome = 'converged' | 'auth-required' | 'fk-violation' | 'update-required' | 'internal';

/** Entity envelopes transferred during a cycle, including completed work before a failure. */
export type SyncTransferCounts = { pushed: number; pulled: number; initialPull?: boolean; workoutPush?: boolean; backend?: Writer; recovered?: number };

type CycleMeasurement = { userId: string | null; startedAt: number; transfer: SyncTransferCounts };

/**
 * Maps a server response into a sync error code, or null when the response is a
 * clean success. The two server RPCs surface failures differently and both
 * shapes are handled here:
 *
 *  - One RPC raises a database exception whose message string is prefixed with
 *    the token ("FK_VIOLATION: ...", "AUTH_REQUIRED: ...", "INTERNAL: ...").
 *    The Supabase client surfaces this as a transport error object whose
 *    message carries the token.
 *  - The other RPC returns a normal success body carrying
 *    { error: { code, message } } for the same conditions.
 *
 * Transport/network failures with no recognisable token collapse to INTERNAL.
 */
export const classifyRpcResult = (
  rpcError: { message?: string } | null,
  data: unknown,
): SyncErrorCode | null => {
  if (rpcError) {
    const message = rpcError.message ?? '';
    if (message.includes('UPDATE_REQUIRED')) return 'UPDATE_REQUIRED';
    if (message.includes('AUTH_REQUIRED')) {
      return 'AUTH_REQUIRED';
    }
    // Before FK_VIOLATION: the server token is self-contained, and the
    // provenance arbitration envelope never carries the FK token.
    if (message.includes('BLOCK_ALREADY_ATTACHED')) {
      return 'BLOCK_ALREADY_ATTACHED';
    }
    if (message.includes('FK_VIOLATION')) {
      return 'FK_VIOLATION';
    }
    return 'INTERNAL';
  }

  const envelope = (data ?? null) as ErrorEnvelope | null;
  const code = envelope?.error?.code;
  if (code === 'UPDATE_REQUIRED') return 'UPDATE_REQUIRED';
  if (code === 'AUTH_REQUIRED') {
    return 'AUTH_REQUIRED';
  }
  if (code === 'BLOCK_ALREADY_ATTACHED') {
    return 'BLOCK_ALREADY_ATTACHED';
  }
  if (code === 'FK_VIOLATION') {
    return 'FK_VIOLATION';
  }
  if (code) {
    return 'INTERNAL';
  }

  return null;
};

const LOCAL_FK_ERROR_CODE: SyncErrorCode = 'LOCAL_FK_VIOLATION';
const MAX_EXCEPTION_MESSAGE_LENGTH = 300;

const sanitizeExceptionMessage = (error: unknown): string => {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === 'object' && error !== null && 'message' in error
        ? String((error as { message?: unknown }).message ?? '')
        : String(error ?? '');

  const compact = raw.replace(/\s+/g, ' ').trim();
  if (!compact) {
    return 'Unknown SQLite error';
  }
  return compact.length > MAX_EXCEPTION_MESSAGE_LENGTH
    ? `${compact.slice(0, MAX_EXCEPTION_MESSAGE_LENGTH)}...`
    : compact;
};

const readErrorCode = (error: unknown): string | null => {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' ? code : null;
  }
  return null;
};

const isLocalSqliteForeignKeyError = (error: unknown): boolean => {
  const code = readErrorCode(error);
  if (code === 'SQLITE_CONSTRAINT_FOREIGNKEY' || code?.includes('FOREIGNKEY')) {
    return true;
  }
  return sanitizeExceptionMessage(error).toLowerCase().includes('foreign key');
};

/** The three provenance columns whose unique violation means arbitration. */
const PROVENANCE_UNIQUE_COLUMNS = [
  'source_plan_exercise_id',
  'source_plan_set_id',
  'sessions.source_plan_id',
] as const;

/**
 * A local unique violation on one of the three provenance partial unique
 * indexes, raised while applying a pulled row: the server had already
 * committed a competing attachment of the same plan block or source target,
 * and the local claimant loses (session-planning contract §4.5). Matched by
 * the failed column (SQLite's message names columns, not indexes) so
 * unrelated unique violations classify unchanged.
 */
const isLocalProvenanceUniqueViolation = (error: unknown): boolean => {
  const message = sanitizeExceptionMessage(error);
  if (!message.toLowerCase().includes('unique constraint failed')) {
    return false;
  }
  return PROVENANCE_UNIQUE_COLUMNS.some((column) => message.includes(column));
};

/**
 * Structured, privacy-safe description of a server FK_VIOLATION, derived by
 * mapping the Postgres error string back onto the push batch we sent. A bare
 * "violates foreign key constraint" tells an operator nothing actionable; this
 * recovers WHICH table, WHICH constraint, the suspected FK column, and the
 * opaque parent ids the batch tried to write — so the failure is diagnosable.
 *
 * Carries opaque identifiers ONLY (random-hex row ids, FK column names, the
 * unresolved parent ids / taxonomy keys) — NEVER a row payload or user-entered
 * value (names, machine names, weights). Same discipline as the quarantine log.
 */
export interface ServerFkViolationDetail {
  /** The child table named in the PG message (`on table "<x>"`), or null. */
  readonly table: string | null;
  /** The constraint named in the PG message (`constraint "<x>"`), or null. */
  readonly constraint: string | null;
  /** The FK column on `table` the constraint maps to, when identifiable. */
  readonly suspectColumn: string | null;
  /** True when more offending rows existed than `rows` lists (capped for log size). */
  readonly truncated: boolean;
  /**
   * The batch rows of `table` with their syncable FK references (opaque ids
   * only). The `suspectColumn` value is the parent id the server could not
   * resolve — the actual culprit the old message hid.
   */
  readonly rows: readonly { readonly id: string; readonly refs: Record<string, WireValue> }[];
}

/** Cap the rows listed in one FK_VIOLATION diagnostic so a large batch can't bloat a log row. */
const MAX_LOGGED_FK_ROWS = 20;

/** Extracts the value of a `<label> "<value>"` pair from a Postgres error string. */
const parseQuotedAfter = (message: string, label: string): string | null => {
  const match = new RegExp(`${label} "([^"]+)"`).exec(message);
  return match ? match[1] : null;
};

/**
 * Builds a {@link ServerFkViolationDetail} from a server FK_VIOLATION message and
 * the batch that triggered it. Pure and side-effect free so it is unit-testable
 * without a live RPC; the only inputs are the error string and the wire batch.
 */
export const describeServerFkViolation = (
  serverMessage: string,
  batch: readonly WireEntity[],
): ServerFkViolationDetail => {
  const message = serverMessage ?? '';
  const table = parseQuotedAfter(message, 'on table');
  const constraint = parseQuotedAfter(message, 'constraint');

  const edges = table ? SYNCABLE_FK_GRAPH[table as EntityTableName] : undefined;

  // Identify the suspect FK column. Strip the child-table prefix off the
  // constraint name first, so a child table whose own name contains a parent
  // stem (e.g. `session_exercises` contains `session`) cannot shadow the real
  // edge; then match the remaining suffix against each edge's parent column /
  // parent type.
  let suspectColumn: string | null = null;
  if (edges && constraint && table) {
    const suffix = constraint.startsWith(`${table}_`)
      ? constraint.slice(table.length + 1)
      : constraint;
    const match = edges.find((edge) => {
      const stem = edge.parentIdField.replace(/_id$/, '');
      return suffix.includes(stem) || suffix.includes(edge.parentType);
    });
    suspectColumn = match?.parentIdField ?? null;
  }

  const refFields = edges?.map((edge) => edge.parentIdField) ?? [];
  const offending = batch.filter((entity) => entity.type === table);
  const rows = offending.slice(0, MAX_LOGGED_FK_ROWS).map((entity) => ({
    id: entity.id,
    refs: Object.fromEntries(
      refFields.map((field) => [field, entity.fields[field] ?? null]),
    ) as Record<string, WireValue>,
  }));

  return {
    table,
    constraint,
    suspectColumn,
    truncated: offending.length > rows.length,
    rows,
  };
};

const logPullLocalFkViolation = (
  error: unknown,
  layer: number,
  entities: readonly WireEntity[],
): void => {
  const entityTypes = Array.from(new Set(entities.map((entity) => entity.type))).sort();
  const exceptionMessage = sanitizeExceptionMessage(error);

  try {
    void logEvent({
      level: 'error',
      source: 'database',
      event: 'sync.pull_local_fk_violation',
      message: 'Local SQLite foreign-key violation while applying a pulled sync page.',
      context: {
        layer,
        entity_types: entityTypes,
        row_count: entities.length,
        operation: 'pull_page_apply',
        error_code: LOCAL_FK_ERROR_CODE,
        exception_message: exceptionMessage,
      },
    }).catch(() => undefined);
  } catch {
    // Diagnostic logging is best-effort and must never mask the sync error.
  }
};

/**
 * Best-effort observability for the provenance arbitration repair (contract
 * §4.5): a competing attachment won, this device's losing provenance was
 * cleared deterministically, and its rows re-push as unsourced. Ids only —
 * never a row payload.
 */
const logProvenanceArbitrationRepair = (
  leg: 'push' | 'pull',
  layer?: number,
  claims?: { blocks: Set<string>; targets: Set<string> } | null,
): void => {
  try {
    void logEvent({
      level: 'info',
      source: 'database',
      event: 'sync.block_attachment_arbitration_repair',
      message:
        'A competing attachment of a plan block won; the losing provenance was cleared deterministically.',
      context: {
        operation: 'provenance_arbitration_repair',
        leg,
        ...(layer === undefined ? {} : { layer }),
        ...(claims
          ? { cleared_blocks: claims.blocks.size, cleared_targets: claims.targets.size }
          : {}),
        error_code: 'BLOCK_ALREADY_ATTACHED',
      },
    }).catch(() => undefined);
  } catch {
    // Diagnostic logging is best-effort and must never mask the sync error.
  }
};

/** Cap the per-event row list so a large orphan backlog cannot bloat one log row. */
const MAX_LOGGED_QUARANTINE_ROWS = 20;

/** Maps a push FK preflight violation onto a quarantine record. */
const violationToQuarantineRecord = (violation: PushFkViolation): QuarantineRecordInput => ({
  entityType: violation.childType,
  entityId: violation.childId,
  errorCode: LOCAL_FK_ERROR_CODE,
  parentType: violation.parentType,
  parentIdField: violation.parentIdField,
  parentId: violation.parentId,
});

/**
 * Records that one or more dirty rows were freshly quarantined as one structured
 * event, so an operator can identify the orphan rows that were pulled out of the
 * push stream. Logs only opaque identifiers and structural metadata — the
 * random-hex row id, the parent type, the missing FK column, and the unresolved
 * parent id — never a row payload or any user-entered value (names, machine
 * names, weights).
 *
 * Best-effort: a logging failure must never prevent the quarantine persistence
 * (already committed) or the continued push of the valid rows beside it.
 */
const logRowsQuarantined = (created: readonly QuarantineWriteResult[]): void => {
  try {
    void logEvent({
      level: 'warn',
      source: 'sync',
      event: 'sync.row_quarantined',
      message: 'Quarantined dirty rows whose required FK parents are missing locally.',
      context: {
        operation: 'push_batch_preflight',
        error_code: LOCAL_FK_ERROR_CODE,
        quarantined_count: created.length,
        rows: created.slice(0, MAX_LOGGED_QUARANTINE_ROWS).map(({ input }) => ({
          entity_type: input.entityType,
          entity_id: input.entityId,
          parent_type: input.parentType,
          parent_id_field: input.parentIdField,
          parent_id: input.parentId,
        })),
      },
    }).catch(() => undefined);
  } catch {
    // Diagnostic logging is best-effort and must never mask sync progress.
  }
};

/**
 * Records that the push leg continued flushing valid rows after quarantining one
 * or more orphans in the same drain — the observable proof that one bad row no
 * longer wedges the whole backlog. Counts only; carries no row identity or
 * payload.
 *
 * Best-effort: a logging failure must never affect the push that already
 * happened.
 */
const logPushContinuedAfterQuarantine = (
  pushedRowCount: number,
  quarantinedRowCount: number,
): void => {
  try {
    void logEvent({
      level: 'info',
      source: 'sync',
      event: 'sync.push_continued_after_quarantine',
      message: 'Push continued flushing valid rows after quarantining orphaned rows.',
      context: {
        operation: 'push_batch_continue',
        pushed_row_count: pushedRowCount,
        quarantined_row_count: quarantinedRowCount,
      },
    }).catch(() => undefined);
  } catch {
    // Diagnostic logging is best-effort and must never affect the push.
  }
};

/**
 * Records the classified outcome of a finished cycle as one structured event.
 * The non-converged classes carry a sanitized exception message (never a payload
 * or user-entered value) so a backend outage / FK mismatch is diagnosable.
 *
 * Fire-and-forget on purpose: a logging failure must never change the cycle's
 * result or mask it — a thrown structural error still propagates and a returned
 * result is still returned regardless of whether this insert succeeds.
 */
const logCycleOutcome = (
  outcome: SyncCycleOutcome,
  errorCode: SyncErrorCode | null,
  measurement: CycleMeasurement,
  error?: unknown,
): void => {
  const level: 'info' | 'warn' | 'error' =
    outcome === 'converged' ? 'info' : outcome === 'fk-violation' ? 'error' : 'warn';

  // Server FK_VIOLATION carries structured batch context (which table/column/
  // row ids) on the SyncCycleError; lift it into the log so the failure names
  // the offending values instead of just the constraint.
  // When sign-out clears the logging mirror, a late cycle cannot queue a log
  // owned by the previous account or expose its technical context to the next.
  const sameAccount = measurement.userId === getLoggingUserId();
  if (sameAccount && measurement.userId && outcome === 'converged') {
    const { initialPull, workoutPush } = measurement.transfer;
    reportAtlasTiming(initialPull ? 'initial' : workoutPush ? 'workout' : 'incremental', measurement.startedAt);
  }
  const detail = sameAccount && error instanceof SyncCycleError ? error.detail : undefined;

  try {
    void logEvent({
      level,
      source: 'sync',
      event: 'sync.cycle_result',
      message: 'Sync cycle finished.',
      userId: sameAccount ? measurement.userId : null,
      context: {
        outcome,
        ...(sameAccount && measurement.transfer.backend ? { backend: measurement.transfer.backend } : {}),
        error_code: errorCode,
        duration_ms: Math.round(performance.now() - measurement.startedAt),
        pushed_rows: measurement.transfer.pushed,
        pulled_rows: measurement.transfer.pulled,
        ...(sameAccount && error !== undefined ? { exception_message: sanitizeExceptionMessage(error) } : {}),
        ...(detail ? { fk_violation: detail } : {}),
      },
    }).catch(() => undefined);
    if (sameAccount && measurement.userId && measurement.transfer.recovered && measurement.transfer.backend === 'frankfurt') {
      recordBackendEvent(measurement.userId, { change: 'recovered', backend: 'frankfurt', count: measurement.transfer.recovered });
    }
  } catch {
    // Best-effort: cycle-result logging must never change the cycle's result.
  }
};

// -----------------------------------------------------------------------------
// Per-entity field maps (the typed-column mapping, as built by the server)
// -----------------------------------------------------------------------------

/**
 * Describes one typed server column on an entity. "kind" controls the value
 * conversion between the SQLite/Drizzle row and the wire "fields" object:
 *
 *  - 'scalar': pass through (string / number / boolean / null).
 *  - 'timestamp': the Drizzle column stores epoch ms as a Date, so the row
 *    value is a Date (or null) and the wire value is an epoch-ms integer (or
 *    null).
 */
interface FieldSpec {
  /** snake_case wire / server column name. */
  wireKey: string;
  /** camelCase Drizzle property name on the row object. */
  prop: string;
  kind: 'scalar' | 'timestamp';
  /**
   * The pull keeps the local value when an envelope omits the key (a server
   * predating the column), mirroring the push RPC's omitted-field
   * preservation: an insert takes the column default, an update leaves it.
   */
  keepWhenAbsent?: true;
  /**
   * The pull also keeps the local value when the envelope carries null,
   * mirroring the push RPC, which never clears these columns.
   */
  keepWhenNull?: true;
}

const TS = (wireKey: string, prop: string): FieldSpec => ({ wireKey, prop, kind: 'timestamp' });
const SC = (wireKey: string, prop: string): FieldSpec => ({ wireKey, prop, kind: 'scalar' });
const KEEP = (wireKey: string, prop: string): FieldSpec => ({ wireKey, prop, kind: 'scalar', keepWhenAbsent: true });
/** A synced muscle-target setting: null means "not uploaded", so it never clears a value. */
const TARGET = (wireKey: string, prop: string): FieldSpec =>
  ({ wireKey, prop, kind: 'scalar', keepWhenAbsent: true, keepWhenNull: true });

/**
 * For each entity, the ordered list of typed columns that appear in the wire
 * "fields" object. These mirror the server's push / pull projections exactly.
 * The local-only bookkeeping columns are deliberately absent so they never
 * cross the wire. deleted_at is a normal LWW column and is emitted like any
 * other.
 */
// Creation metadata is immutable. Hydration of a legacy row may fill missing
// values without overwriting a newer pending removal or its LWW clock.
const NOTE_METADATA_FIELDS: readonly FieldSpec[] = [
  TARGET('author', 'author'), TARGET('client_id', 'clientId'), TARGET('session_id', 'sessionId'), TARGET('set_id', 'setId'),
  TARGET('activity_source', 'activitySource'), TARGET('activity_external_id', 'activityExternalId'),
  TARGET('target_label', 'targetLabel'),
  { ...TS('target_started_at', 'targetStartedAt'), keepWhenAbsent: true, keepWhenNull: true },
];

const ENTITY_FIELDS: Record<EntityTableName, FieldSpec[]> = {
  user_settings: [
    SC('bodyweight_calculations_enabled', 'bodyweightCalculationsEnabled'),
    TARGET('weekly_working_set_target', 'weeklyWorkingSetTarget'),
    TARGET('muscle_target_mode', 'muscleTargetMode'),
    // JSON text on the wire; the server stores jsonb.
    TARGET('muscle_target_overrides', 'muscleTargetOverrides'),
    // JSON text on the wire, like the overrides: the single target map and
    // the combined-muscle definitions. Null never clears either.
    TARGET('muscle_targets', 'muscleTargets'),
    TARGET('combined_muscles', 'combinedMuscles'),
    TARGET('count_secondary_muscles', 'countSecondaryMuscles'),
    TARGET('volume_primary_only', 'volumePrimaryOnly'),
    TS('created_at', 'createdAt'),
    TS('updated_at', 'updatedAt'),
    TS('deleted_at', 'deletedAt'),
  ],
  body_weight_measurements: [
    SC('weight_kg', 'weightKg'),
    TS('measured_at', 'measuredAt'),
    TARGET('source', 'source'),
    KEEP('external_id', 'externalId'),
    TARGET('ignored', 'ignored'),
    TS('created_at', 'createdAt'),
    TS('updated_at', 'updatedAt'),
    TS('deleted_at', 'deletedAt'),
  ],
  training_notes: [
    SC('exercise_definition_id', 'exerciseDefinitionId'), SC('body', 'body'), SC('noted_on', 'notedOn'),
    ...NOTE_METADATA_FIELDS,
    SC('source', 'source'), TS('created_at', 'createdAt'), TS('updated_at', 'updatedAt'), TS('deleted_at', 'deletedAt'),
  ],
  training_programmes: [
    SC('name', 'name'),
    SC('description', 'description'),
    SC('last_modified_by', 'lastModifiedBy'),
    TS('created_at', 'createdAt'),
    TS('updated_at', 'updatedAt'),
    TS('deleted_at', 'deletedAt'),
  ],
  session_plans: [
    SC('programme_id', 'programmeId'),
    SC('programme_order_index', 'programmeOrderIndex'),
    SC('gym_id', 'gymId'),
    SC('title', 'title'),
    TS('scheduled_for', 'scheduledFor'),
    KEEP('is_routine', 'isRoutine'),
    SC('provenance', 'provenance'),
    SC('last_modified_by', 'lastModifiedBy'),
    TS('created_at', 'createdAt'),
    TS('updated_at', 'updatedAt'),
    TS('deleted_at', 'deletedAt'),
  ],
  session_plan_exercises: [
    SC('session_plan_id', 'sessionPlanId'),
    SC('exercise_definition_id', 'exerciseDefinitionId'),
    SC('order_index', 'orderIndex'),
    SC('name', 'name'),
    SC('progress_status', 'progressStatus'),
    TS('resolved_at', 'resolvedAt'),
    SC('last_modified_by', 'lastModifiedBy'),
    TS('created_at', 'createdAt'),
    TS('updated_at', 'updatedAt'),
    TS('deleted_at', 'deletedAt'),
  ],
  session_plan_sets: [
    SC('session_plan_exercise_id', 'sessionPlanExerciseId'),
    SC('order_index', 'orderIndex'),
    SC('target_weight_value', 'targetWeightValue'),
    SC('target_reps', 'targetReps'),
    KEEP('recording_mode', 'recordingMode'),
    SC('target_duration_sec', 'targetDurationSec'),
    SC('target_set_type', 'targetSetType'),
    SC('last_modified_by', 'lastModifiedBy'),
    TS('created_at', 'createdAt'),
    TS('updated_at', 'updatedAt'),
    TS('deleted_at', 'deletedAt'),
  ],
  gyms: [
    SC('name', 'name'),
    SC('latitude', 'latitude'),
    SC('longitude', 'longitude'),
    SC('coordinate_accuracy_m', 'coordinateAccuracyM'),
    TS('coordinates_updated_at', 'coordinatesUpdatedAt'),
    TS('created_at', 'createdAt'),
    TS('updated_at', 'updatedAt'),
    TS('deleted_at', 'deletedAt'),
  ],
  exercise_definitions: [
    SC('name', 'name'),
    SC('load_input_mode', 'loadInputMode'),
    KEEP('recording_mode', 'recordingMode'),
    SC('bodyweight_contribution', 'bodyweightContribution'),
    SC('split_by_gym', 'splitByGym'),
    KEEP('rest_timer_sec', 'restTimerSec'),
    KEEP('sprite_animation', 'spriteAnimation'),
    TS('created_at', 'createdAt'),
    TS('updated_at', 'updatedAt'),
    TS('deleted_at', 'deletedAt'),
  ],
  muscle_groups: [
    SC('display_name', 'displayName'),
    SC('family_name', 'familyName'),
    SC('sort_order', 'sortOrder'),
    SC('is_editable', 'isEditable'),
    KEEP('report_group', 'reportGroup'),
    KEEP('tracked', 'tracked'),
    TS('created_at', 'createdAt'),
    TS('updated_at', 'updatedAt'),
    TS('deleted_at', 'deletedAt'),
  ],
  exercise_tag_definitions: [
    SC('exercise_definition_id', 'exerciseDefinitionId'),
    SC('name', 'name'),
    SC('normalized_name', 'normalizedName'),
    TS('created_at', 'createdAt'),
    TS('updated_at', 'updatedAt'),
    TS('deleted_at', 'deletedAt'),
  ],
  session_plan_uses: [
    SC('session_plan_id', 'sessionPlanId'), SC('slot_index', 'slotIndex'), SC('kind', 'kind'),
    TS('skipped_at', 'skippedAt'), TS('created_at', 'createdAt'),
    TS('updated_at', 'updatedAt'), TS('deleted_at', 'deletedAt'),
  ],
  sessions: [
    KEEP('merge_revision', 'mergeRevision'),
    KEEP('logging_client_id', 'loggingClientId'),
    KEEP('logging_granted_at', 'loggingGrantedAt'),
    SC('source_plan_use_id', 'sourcePlanUseId'),
    SC('gym_id', 'gymId'),
    SC('source_plan_id', 'sourcePlanId'),
    SC('status', 'status'),
    TS('started_at', 'startedAt'),
    TS('completed_at', 'completedAt'),
    SC('duration_sec', 'durationSec'),
    TS('created_at', 'createdAt'),
    TS('updated_at', 'updatedAt'),
    TS('deleted_at', 'deletedAt'),
  ],
  exercise_muscle_mappings: [
    SC('exercise_definition_id', 'exerciseDefinitionId'),
    SC('muscle_group_id', 'muscleGroupId'),
    SC('weight', 'weight'),
    SC('role', 'role'),
    TS('created_at', 'createdAt'),
    TS('updated_at', 'updatedAt'),
    TS('deleted_at', 'deletedAt'),
  ],
  exercise_group_links: [
    SC('exercise_definition_id', 'exerciseDefinitionId'),
    SC('group_id', 'groupId'),
    SC('group_exercise_id', 'groupExerciseId'),
    TS('created_at', 'createdAt'),
    TS('updated_at', 'updatedAt'),
    TS('deleted_at', 'deletedAt'),
  ],
  session_meet_links: [
    SC('session_id', 'sessionId'),
    SC('meet_id', 'meetId'),
    TS('created_at', 'createdAt'),
    TS('updated_at', 'updatedAt'),
    TS('deleted_at', 'deletedAt'),
  ],
  session_exercises: [
    SC('source_plan_use_id', 'sourcePlanUseId'),
    KEEP('merge_revision', 'mergeRevision'),
    SC('session_id', 'sessionId'),
    SC('exercise_definition_id', 'exerciseDefinitionId'),
    SC('source_plan_exercise_id', 'sourcePlanExerciseId'),
    SC('order_index', 'orderIndex'),
    SC('name', 'name'),
    SC('machine_name', 'machineName'),
    KEEP('exclude_from_groups', 'excludeFromGroups'),
    KEEP('share_incognito_name', 'shareIncognitoName'),
    TS('created_at', 'createdAt'),
    TS('updated_at', 'updatedAt'),
    TS('deleted_at', 'deletedAt'),
  ],
  exercise_sets: [
    SC('source_plan_use_id', 'sourcePlanUseId'),
    KEEP('merge_revision', 'mergeRevision'),
    SC('session_exercise_id', 'sessionExerciseId'),
    SC('source_plan_set_id', 'sourcePlanSetId'),
    SC('order_index', 'orderIndex'),
    SC('weight_value', 'weightValue'),
    SC('reps_value', 'repsValue'),
    KEEP('recording_mode', 'recordingMode'),
    SC('duration_sec', 'durationSec'),
    SC('set_type', 'setType'),
    SC('planned_weight_value', 'plannedWeightValue'),
    SC('planned_reps_value', 'plannedRepsValue'),
    SC('planned_set_type', 'plannedSetType'),
    SC('performance_status', 'performanceStatus'),
    TS('created_at', 'createdAt'),
    TS('updated_at', 'updatedAt'),
    TS('deleted_at', 'deletedAt'),
  ],
  session_exercise_tags: [
    KEEP('merge_revision', 'mergeRevision'),
    SC('session_exercise_id', 'sessionExerciseId'),
    SC('exercise_tag_definition_id', 'exerciseTagDefinitionId'),
    TS('created_at', 'createdAt'),
    TS('deleted_at', 'deletedAt'),
  ],
  injuries: [
    SC('muscle_group_id', 'muscleGroupId'),
    SC('side', 'side'),
    SC('status', 'status'),
    SC('pain_score', 'painScore'),
    SC('label', 'label'),
    SC('notes', 'notes'),
    SC('contraindications', 'contraindications'),
    TS('started_at', 'startedAt'),
    TS('resolved_at', 'resolvedAt'),
    TS('created_at', 'createdAt'),
    TS('updated_at', 'updatedAt'),
    TS('deleted_at', 'deletedAt'),
  ],
};

/** The Drizzle table object for each entity type. */
const ENTITY_TABLES: Record<EntityTableName, (typeof schema)[keyof typeof schema]> = {
  user_settings: schema.userSettings,
  body_weight_measurements: schema.bodyWeightMeasurements,
  training_notes: schema.trainingNotes,
  training_programmes: schema.trainingProgrammes,
  session_plans: schema.sessionPlans,
  session_plan_uses: schema.sessionPlanUses,
  session_plan_exercises: schema.sessionPlanExercises,
  session_plan_sets: schema.sessionPlanSets,
  gyms: schema.gyms,
  exercise_definitions: schema.exerciseDefinitions,
  muscle_groups: schema.muscleGroups,
  exercise_tag_definitions: schema.exerciseTagDefinitions,
  sessions: schema.sessions,
  exercise_muscle_mappings: schema.exerciseMuscleMappings,
  exercise_group_links: schema.exerciseGroupLinks,
  session_exercises: schema.sessionExercises,
  exercise_sets: schema.exerciseSets,
  session_exercise_tags: schema.sessionExerciseTags,
  injuries: schema.injuries,
  session_meet_links: schema.sessionMeetLinks,
};

/** Every entity type in fixed topological order (parents before children). */
const ENTITY_ORDER: EntityTableName[] = TOPO_LAYERS.flatMap(
  (layer) => layer as readonly EntityTableName[],
);

// -----------------------------------------------------------------------------
// Wire serialisation
// -----------------------------------------------------------------------------

/** A loosely-typed entity row as read from / written to Drizzle. */
type EntityRow = Record<string, unknown>;

const toWireValue = (value: unknown, kind: FieldSpec['kind']): WireValue => {
  if (value === null || value === undefined) {
    return null;
  }
  if (kind === 'timestamp') {
    // The epoch-ms column hands back a Date; emit the epoch-ms integer.
    if (value instanceof Date) {
      return value.getTime();
    }
    return typeof value === 'number' ? value : Number(value);
  }
  return value as WireValue;
};

const fromWireValue = (value: WireValue, kind: FieldSpec['kind']): unknown => {
  if (value === null || value === undefined) {
    return null;
  }
  if (kind === 'timestamp') {
    // The wire carries epoch ms; the epoch-ms column wants a Date.
    return new Date(typeof value === 'number' ? value : Number(value));
  }
  return value;
};

/**
 * Serialises a local entity row into the shared wire envelope. Emits every
 * typed server column under "fields" (including deleted_at, which is a normal
 * LWW column); never emits local-only bookkeeping columns. The wire
 * envelope's LWW key is the row's monotonic local timestamp.
 */
export const entityToWire = (row: EntityRow, type: EntityTableName): WireEntity => {
  const fields: WireFields = {};
  for (const spec of ENTITY_FIELDS[type]) {
    fields[spec.wireKey] = toWireValue(row[spec.prop], spec.kind);
  }
  return {
    type,
    id: String(row.id),
    client_updated_at_ms: Number(row.localUpdatedAtMs ?? 0),
    fields,
  };
};

/**
 * Builds the column values for inserting / updating a row from an incoming wire
 * envelope. Sets the two local bookkeeping columns to the "server holds this
 * row" state: not dirty, and stamped with the incoming monotonic timestamp.
 */
export const wireToEntity = (envelope: WireEntity, type: EntityTableName): EntityRow => {
  const values: EntityRow = {
    id: envelope.id,
    localDirty: false,
    localUpdatedAtMs: envelope.client_updated_at_ms,
  };
  for (const spec of ENTITY_FIELDS[type]) {
    if (spec.keepWhenAbsent && !(spec.wireKey in envelope.fields)) {
      continue;
    }
    if (spec.keepWhenNull && envelope.fields[spec.wireKey] === null) {
      continue;
    }
    values[spec.prop] = fromWireValue(envelope.fields[spec.wireKey] ?? null, spec.kind);
  }
  if (
    type === 'training_programmes' ||
    type === 'session_plans' ||
    type === 'session_plan_exercises' ||
    type === 'session_plan_sets'
  ) {
    values.lastModifiedBy = values.lastModifiedBy ?? 'human';
  }
  if (type === 'session_plans') {
    values.provenance = values.provenance ?? 'human';
  }
  return values;
};

// -----------------------------------------------------------------------------
// Push batch selection
// -----------------------------------------------------------------------------

/**
 * Collects up to batchCap dirty rows, walking entity tables in topological
 * order (parents before children) so the batch never contains a child whose
 * parent is neither clean-on-server nor in the same batch. Within a table,
 * oldest-dirty rows come first (FIFO by monotonic timestamp) so the dirty queue
 * drains without starving the oldest entry. Stops as soon as the cap is hit.
 * Returns the serialised wire envelopes; an empty array means the dirty stream
 * is exhausted.
 *
 * Quarantined rows are excluded: a row recorded in `sync_quarantine` is a known
 * structural orphan that the server would reject, so it is skipped here rather
 * than wedging the batch behind it. The exclusion reads the quarantine table in
 * the caller's transaction, so a row quarantined earlier in the same transaction
 * is already absent from a subsequent selection.
 */
export const selectPushBatch = (
  tx: Transaction,
  batchCap: number,
  excludedKeysByType?: ReadonlyMap<string, ReadonlySet<string>>,
): WireEntity[] => {
  const batch: WireEntity[] = [];
  const quarantinedIdsByType = readQuarantine(tx).idsByType;
  const deferredHeaders = deferredWorkoutHeaders(tx);
  const owner = tx.select().from(schema.syncRuntimeState)
    .where(eq(schema.syncRuntimeState.id, PRIMARY_RUNTIME_STATE_ID)).get()?.accountUserId ?? null;

  for (const type of ENTITY_ORDER) {
    if (batch.length >= batchCap) {
      break;
    }
    const remaining = batchCap - batch.length;
    const table = ENTITY_TABLES[type] as typeof schema.gyms;
    const drainedExclusions = excludedKeysByType?.get(type);
    const excludedIds = [
      ...(quarantinedIdsByType.get(type) ?? []),
      ...(drainedExclusions ?? []),
      ...(type === 'sessions' ? deferredHeaders : []),
    ];
    const dirtyClause = eq(table.localDirty, true);
    const whereClause =
      excludedIds.length > 0
        ? and(dirtyClause, notInArray(table.id, excludedIds))
        : dirtyClause;
    const claimOrder =
      type === 'session_exercises'
        ? asc(
            sql<number>`CASE WHEN ${schema.sessionExercises.deletedAt} IS NULL AND ${schema.sessionExercises.sourcePlanExerciseId} IS NOT NULL THEN 1 ELSE 0 END`,
          )
        : type === 'exercise_sets'
          ? asc(
              sql<number>`CASE WHEN ${schema.exerciseSets.deletedAt} IS NULL AND ${schema.exerciseSets.sourcePlanSetId} IS NOT NULL THEN 1 ELSE 0 END`,
            )
          : type === 'sessions'
            ? asc(
                sql<number>`CASE WHEN ${schema.sessions.deletedAt} IS NULL AND ${schema.sessions.sourcePlanId} IS NOT NULL THEN 1 ELSE 0 END`,
              )
            : undefined;
    const orderClauses = claimOrder ? [claimOrder, asc(table.localUpdatedAtMs)] : [asc(table.localUpdatedAtMs)];
    const rows = tx
      .select()
      .from(table)
      .where(whereClause)
      .orderBy(...orderClauses)
      .limit(remaining)
      .all() as EntityRow[];

    for (const row of rows) {
      const entity = entityToWire(row, type);
      attachWorkoutLifecycle(tx, owner, entity);
      batch.push(entity);
    }
  }

  return batch;
};

/**
 * The cleared provenance cards whose equally-dirty sets were cut off by the
 * batch boundary: a card the repair just cleared to unsourced must not ship
 * in a batch that excludes its still-claiming sets — the server's deferred
 * cross-level check rejects an unsourced card holding source-derived sets
 * (`PROVENANCE_VIOLATION`), which would wedge the backlog the arbitration
 * repair exists to unblock. Deferring the card is the safe order: its sets
 * push (and ack clean) first, then the card re-pushes in a later drain — a
 * sourced card holding only null-linked sets is valid throughout.
 */
const findProvenanceClearSplitCards = (tx: Transaction, selected: WireEntity[]): string[] => {
  const splitCards: string[] = [];
  for (const entity of selected) {
    if (entity.type !== 'session_exercises' || entity.fields.source_plan_exercise_id !== null) {
      continue;
    }
    const stillClaiming = tx
      .select({ id: schema.exerciseSets.id })
      .from(schema.exerciseSets)
      .where(
        and(
          eq(schema.exerciseSets.sessionExerciseId, String(entity.id)),
          isNotNull(schema.exerciseSets.sourcePlanSetId),
          isNull(schema.exerciseSets.deletedAt),
          eq(schema.exerciseSets.localDirty, true),
        ),
      )
      .all();
    if (stillClaiming.length > 0) {
      splitCards.push(rowKey('session_exercises', String(entity.id)));
    }
  }
  return splitCards;
};

// -----------------------------------------------------------------------------
// Pull page apply
// -----------------------------------------------------------------------------

/**
 * Applies one pull page's worth of entities under per-row last-write-wins and
 * returns how many rows it actually wrote. For each incoming row: insert it if
 * absent; overwrite every typed column if the incoming monotonic timestamp is
 * strictly newer than the local one; otherwise no-op (the local edit is newer
 * and stays dirty). Applied rows are stamped not dirty with the incoming
 * timestamp.
 *
 * The return value counts ONLY rows whose local state changed (insert or
 * incoming-wins); no-op LWW rows are excluded. This is what lets the convergence
 * loop tell a quiet round from a benign re-pull of rows the device already
 * holds: counting "rows the server returned" would treat a no-op echo (a row
 * the server hands back unchanged, e.g. this device's own just-pushed row, or a
 * row a second device re-stamped to an equal-or-older value) as motion and spin
 * an extra, pointless round. Counting rows actually written makes "nothing
 * changed locally" the exact convergence signal.
 *
 * Runs inside the caller's transaction so the whole page either lands or rolls
 * back together; a per-row insert failure (e.g. an FK violation) aborts the
 * whole page.
 */
type OrderedTableConfig = {
  table: typeof schema.gyms;
  parentField: string;
  parentCol: (table: typeof schema.gyms) => unknown;
  orderColName: string;
};

const ORDERED_TABLE_CONFIGS: Partial<Record<EntityTableName, OrderedTableConfig>> = {
  session_plan_exercises: {
    table: schema.sessionPlanExercises as unknown as typeof schema.gyms,
    parentField: 'sessionPlanId',
    parentCol: () => schema.sessionPlanExercises.sessionPlanId,
    orderColName: 'orderIndex',
  },
  session_plan_sets: {
    table: schema.sessionPlanSets as unknown as typeof schema.gyms,
    parentField: 'sessionPlanExerciseId',
    parentCol: () => schema.sessionPlanSets.sessionPlanExerciseId,
    orderColName: 'orderIndex',
  },
  session_exercises: {
    table: schema.sessionExercises as unknown as typeof schema.gyms,
    parentField: 'sessionId',
    parentCol: () => schema.sessionExercises.sessionId,
    orderColName: 'orderIndex',
  },
  exercise_sets: {
    table: schema.exerciseSets as unknown as typeof schema.gyms,
    parentField: 'sessionExerciseId',
    parentCol: () => schema.exerciseSets.sessionExerciseId,
    orderColName: 'orderIndex',
  },
};

export interface ProvisionalMove {
  id: string;
  type: EntityTableName;
}

export interface PullDrainTracker {
  provisionalMoves: Map<string, ProvisionalMove>;
}

export const createPullDrainTracker = (): PullDrainTracker => ({
  provisionalMoves: new Map(),
});

export const finalizePullDrain = (
  tx: Transaction,
  tracker: PullDrainTracker,
  layer?: number,
): number => {
  if (tracker.provisionalMoves.size === 0) {
    clearPersistedPendingMoves(tx, layer);
    return 0;
  }
  let finalizedCount = 0;
  for (const move of tracker.provisionalMoves.values()) {
    const config = ORDERED_TABLE_CONFIGS[move.type];
    if (!config) continue;
    const stamp = nowMonotonic(tx);
    tx.update(config.table)
      .set({
        localDirty: true,
        localUpdatedAtMs: stamp,
      } as never)
      .where(eq(config.table.id, move.id))
      .run();
    finalizedCount += 1;
  }
  tracker.provisionalMoves.clear();
  clearPersistedPendingMoves(tx, layer);
  return finalizedCount;
};

interface SiblingCandidate {
  id: string;
  isExisting: boolean;
  existingRow?: EntityRow;
  targetValues: Record<string, unknown>;
  targetOrderIndex: number;
  effectiveTimestamp: number;
  isLocalWinner: boolean;
  needsConflictRepair: boolean;
  isIncomingNew: boolean;
}

type SiblingEntityRow = EntityRow & {
  id: string;
  orderIndex: number;
  localDirty: boolean | number;
  localUpdatedAtMs: number;
};

const buildSiblingCandidates = (
  type: EntityTableName,
  existingSiblings: SiblingEntityRow[],
  incomingEnvelopes: WireEntity[],
): SiblingCandidate[] => {
  const existingById = new Map<string, SiblingEntityRow>();
  for (const row of existingSiblings) {
    existingById.set(row.id, row);
  }

  const incomingById = new Map<string, WireEntity>();
  for (const env of incomingEnvelopes) {
    incomingById.set(env.id, env);
  }

  const candidates: SiblingCandidate[] = [];
  const allIds = new Set<string>([...existingById.keys(), ...incomingById.keys()]);

  for (const id of allIds) {
    const incoming = incomingById.get(id);
    const existing = existingById.get(id);

    if (incoming && !existing) {
      const values = wireToEntity(incoming, type) as Record<string, unknown>;
      candidates.push({
        id,
        isExisting: false,
        targetValues: values,
        targetOrderIndex: Number(values.orderIndex ?? 0),
        effectiveTimestamp: incoming.client_updated_at_ms,
        isLocalWinner: false,
        needsConflictRepair: false,
        isIncomingNew: true,
      });
    } else if (incoming && existing) {
      const values = wireToEntity(incoming, type) as Record<string, unknown>;
      if (incoming.client_updated_at_ms > Number(existing.localUpdatedAtMs)) {
        candidates.push({
          id,
          isExisting: true,
          existingRow: existing,
          targetValues: values,
          targetOrderIndex: Number(values.orderIndex ?? 0),
          effectiveTimestamp: incoming.client_updated_at_ms,
          isLocalWinner: false,
          needsConflictRepair: false,
          isIncomingNew: false,
        });
      } else {
        candidates.push({
          id,
          isExisting: true,
          existingRow: existing,
          targetValues: existing as unknown as Record<string, unknown>,
          targetOrderIndex: Number(existing.orderIndex),
          effectiveTimestamp: Number(existing.localUpdatedAtMs),
          isLocalWinner: true,
          needsConflictRepair: false,
          isIncomingNew: false,
        });
      }
    } else if (!incoming && existing) {
      candidates.push({
        id,
        isExisting: true,
        existingRow: existing,
        targetValues: existing as unknown as Record<string, unknown>,
        targetOrderIndex: Number(existing.orderIndex),
        effectiveTimestamp: Number(existing.localUpdatedAtMs),
        isLocalWinner: true,
        needsConflictRepair: false,
        isIncomingNew: false,
      });
    }
  }

  return candidates;
};

const resolveCandidateOrderSlots = (
  candidates: SiblingCandidate[],
  type: EntityTableName,
  config: OrderedTableConfig,
  tracker: PullDrainTracker,
): void => {
  const bySlot = new Map<number, SiblingCandidate[]>();
  for (const cand of candidates) {
    const list = bySlot.get(cand.targetOrderIndex) ?? [];
    list.push(cand);
    bySlot.set(cand.targetOrderIndex, list);
  }

  const occupiedSlots = new Set<number>();
  const unassigned: SiblingCandidate[] = [];

  for (const [slot, claimants] of bySlot.entries()) {
    if (claimants.length === 1) {
      occupiedSlots.add(slot);
      continue;
    }

    claimants.sort((a, b) => {
      if (a.effectiveTimestamp !== b.effectiveTimestamp) {
        return b.effectiveTimestamp - a.effectiveTimestamp;
      }
      if (a.isLocalWinner !== b.isLocalWinner) {
        return a.isLocalWinner ? -1 : 1;
      }
      return a.id.localeCompare(b.id);
    });

    occupiedSlots.add(slot);
    for (let i = 1; i < claimants.length; i++) {
      unassigned.push(claimants[i]);
    }
  }

  for (const cand of unassigned) {
    let nextSlot = cand.targetOrderIndex >= 2_000_000 ? 2_000_000 : 0;
    while (occupiedSlots.has(nextSlot)) {
      nextSlot++;
    }
    occupiedSlots.add(nextSlot);
    cand.targetOrderIndex = nextSlot;
    // An intentional conflict repair write is needed if an incoming envelope was modified,
    // or if a dirty local row had to be relocated. Clean local rows temporarily shifted
    // across split pages keep their clean status and existing timestamp.
    if (!cand.isExisting || Boolean(cand.existingRow?.localDirty) || !cand.isLocalWinner) {
      cand.needsConflictRepair = true;
    } else if (
      cand.existingRow &&
      cand.targetOrderIndex !== Number(cand.existingRow.orderIndex)
    ) {
      tracker.provisionalMoves.set(cand.id, {
        id: cand.id,
        type,
      });
    }
  }
};

const PULL_SCRATCH_BASE = 10_000_000;

const writeSiblingCandidate = (
  tx: Transaction,
  config: OrderedTableConfig,
  cand: SiblingCandidate,
): number => {
  if (cand.isIncomingNew) {
    const dirty = cand.needsConflictRepair;
    const stamp = dirty ? nowMonotonic(tx) : cand.effectiveTimestamp;
    tx.insert(config.table)
      .values({
        ...cand.targetValues,
        orderIndex: cand.targetOrderIndex,
        localDirty: dirty,
        localUpdatedAtMs: stamp,
      } as never)
      .run();
    return 1;
  }

  if (!cand.isExisting) {
    return 0;
  }

  if (cand.isLocalWinner && !cand.needsConflictRepair) {
    tx.update(config.table)
      .set({ [config.orderColName]: cand.targetOrderIndex } as never)
      .where(eq(config.table.id, cand.id))
      .run();
    return 0;
  }

  const dirty = cand.needsConflictRepair
    ? true
    : (cand.isLocalWinner ? Boolean(cand.existingRow?.localDirty) : false);
  const stamp = cand.needsConflictRepair
    ? nowMonotonic(tx)
    : (cand.isLocalWinner ? Number(cand.existingRow?.localUpdatedAtMs) : cand.effectiveTimestamp);
  tx.update(config.table)
    .set({
      ...cand.targetValues,
      orderIndex: cand.targetOrderIndex,
      localDirty: dirty,
      localUpdatedAtMs: stamp,
    } as never)
    .where(eq(config.table.id, cand.id))
    .run();
  return 1;
};

const applySiblingWrites = (
  tx: Transaction,
  config: OrderedTableConfig,
  existingSiblings: SiblingEntityRow[],
  candidates: SiblingCandidate[],
): number => {
  let changed = 0;
  // Tombstones can occupy any high slot; temporary writes must also clear final targets.
  const scratchBase = Math.max(
    existingSiblings.reduce((max, row) => Math.max(max, row.orderIndex + 1), PULL_SCRATCH_BASE),
    candidates.reduce((max, cand) => Math.max(max, cand.targetOrderIndex + 1), PULL_SCRATCH_BASE),
  );

  for (let i = 0; i < existingSiblings.length; i++) {
    const row = existingSiblings[i];
    tx.update(config.table)
      .set({ [config.orderColName]: scratchBase + i } as never)
      .where(eq(config.table.id, row.id))
      .run();
  }

  for (const cand of candidates) {
    changed += writeSiblingCandidate(tx, config, cand);
  }

  return changed;
};

interface OrderedPullOptions {
  type: EntityTableName;
  config: OrderedTableConfig;
  tracker: PullDrainTracker;
  force?: boolean;
}

/** Recover immutable permission skipped by older readers, even when local edits win. */
const hydrateIncognitoName = (tx: Transaction, envelope: WireEntity, existing: EntityRow | undefined): number => {
  if (envelope.type !== 'session_exercises' || !existing?.excludeFromGroups || existing.shareIncognitoName ||
      envelope.fields.exclude_from_groups !== true || envelope.fields.share_incognito_name !== true ||
      envelope.client_updated_at_ms > Number(existing.localUpdatedAtMs)) return 0;
  tx.update(schema.sessionExercises).set({ shareIncognitoName: true })
    .where(eq(schema.sessionExercises.id, envelope.id)).run();
  return 1;
};

const applyOrderedPullPage = (
  tx: Transaction,
  entities: WireEntity[],
  opts: OrderedPullOptions,
): number => {
  const { type, config, tracker, force = false } = opts;
  for (const envelope of entities) {
    tracker.provisionalMoves.delete(envelope.id);
  }

  const byParent = new Map<string, WireEntity[]>();
  const orphaned: WireEntity[] = [];
  let changed = 0;

  for (const envelope of entities) {
    const existing = tx
      .select()
      .from(config.table)
      .where(eq(config.table.id, envelope.id))
      .get() as EntityRow | undefined;
    if (!force && !mergePullCanApply(tx, envelope, existing)) continue;
    changed += hydrateIncognitoName(tx, envelope, existing);

    const values = wireToEntity(envelope, type) as Record<string, unknown>;
    const parentId = values[config.parentField];
    if (typeof parentId === 'string' && parentId.length > 0) {
      const list = byParent.get(parentId) ?? [];
      list.push(envelope);
      byParent.set(parentId, list);
    } else {
      orphaned.push(envelope);
    }
  }

  for (const [parentId, incomingEnvelopes] of byParent.entries()) {
    const parentCol = config.parentCol(config.table) as never;
    const existingSiblings = tx
      .select()
      .from(config.table)
      .where(eq(parentCol, parentId))
      .all() as unknown as SiblingEntityRow[];

    const candidates = buildSiblingCandidates(type, existingSiblings, incomingEnvelopes);
    resolveCandidateOrderSlots(candidates, type, config, tracker);
    changed += applySiblingWrites(tx, config, existingSiblings, candidates);
  }

  for (const envelope of orphaned) {
    const existing = tx
      .select()
      .from(config.table)
      .where(eq(config.table.id, envelope.id))
      .get() as EntityRow | undefined;
    if (!force && !mergePullCanApply(tx, envelope, existing)) continue;
    const values = wireToEntity(envelope, type);
    if (!existing) {
      tx.insert(config.table).values(values as never).run();
      changed += 1;
    } else if (force || envelope.client_updated_at_ms > Number(existing.localUpdatedAtMs)) {
      tx.update(config.table).set(values as never).where(eq(config.table.id, envelope.id)).run();
      changed += 1;
    }
  }

  return changed;
};

/** Upgrade legacy source rows without discarding their pending value edits or clocks. */
const hydrateHealthWeightMetadata = (tx: Transaction, envelope: WireEntity, existing: EntityRow | undefined): boolean => {
  if (!existing || existing.externalId != null || !envelope.id.startsWith('apple-health-weight:') ||
    envelope.fields.source !== 'apple_health' || envelope.fields.external_id == null) return false;
  tx.update(schema.bodyWeightMeasurements).set({ source: 'apple_health',
    externalId: String(envelope.fields.external_id), ignored: envelope.fields.ignored === true,
    deletedAt: envelope.fields.deleted_at == null ? null : new Date(Number(envelope.fields.deleted_at)),
  }).where(eq(schema.bodyWeightMeasurements.id, envelope.id)).run();
  return true;
};

const applyUnorderedPullPage = (
  tx: Transaction,
  entities: WireEntity[],
  type: EntityTableName,
  force = false,
): number => {
  const table = ENTITY_TABLES[type] as typeof schema.gyms;
  let changed = 0;

  for (const envelope of entities) {
    const existing = tx
      .select()
      .from(table)
      .where(eq(table.id, envelope.id))
      .get() as EntityRow | undefined;

    if (type === 'body_weight_measurements' && hydrateHealthWeightMetadata(tx, envelope, existing)) changed += 1;

    if (type === 'training_notes' && existing && !force
      && envelope.client_updated_at_ms <= Number(existing.localUpdatedAtMs)) {
      const metadata = Object.fromEntries(NOTE_METADATA_FIELDS.flatMap(spec =>
        existing[spec.prop] == null && envelope.fields[spec.wireKey] != null
          ? [[spec.prop, fromWireValue(envelope.fields[spec.wireKey], spec.kind)]] : []));
      if (Object.keys(metadata).length) {
        tx.update(table).set(metadata as never).where(eq(table.id, envelope.id)).run();
        changed += 1;
      }
    }

    if (!force && !mergePullCanApply(tx, envelope, existing)) continue;
    const values = wireToEntity(envelope, type);
    if (type === 'body_weight_measurements' && existing?.source === 'apple_health' && envelope.fields.ignored == null) {
      delete values.deletedAt;
    }

    if (!existing) {
      tx.insert(table).values(values as never).run();
      changed += 1;
      continue;
    }

    if (force || envelope.client_updated_at_ms > Number(existing.localUpdatedAtMs)) {
      tx.update(table).set(values as never).where(eq(table.id, envelope.id)).run();
      changed += 1;
    }
  }

  return changed;
};

/**
 * Applies one typed page of pulled wire entities under last-write-wins (LWW),
 * keyed on `envelope.client_updated_at_ms`.
 *
 * Rules:
 *  - Unknown id locally: insert row as-is with `local_dirty = false` and
 *    `local_updated_at_ms = envelope.client_updated_at_ms`.
 *  - Known id locally and `incoming.client_updated_at_ms > local.local_updated_at_ms`:
 *    overwrite local with incoming; clear `local_dirty` (the server caught up
 *    to or beat whatever local edit was there).
 *  - Known id locally and `incoming.client_updated_at_ms <= local.local_updated_at_ms`:
 *    keep local edits, dirty bit and timestamp. Replays may fill missing
 *    Incognito permission or Health metadata skipped by earlier builds.
 *  - Reordering pulls on ordered entities reconcile siblings holistically,
 *    preserving local winners, conflict-repairing slot collisions, and ensuring
 *    scratch slots never leak outside the transaction.
 *
 * Runs inside the caller's transaction so the whole page either lands or rolls
 * back together; a per-row insert failure (e.g. an FK violation) aborts the
 * whole page.
 */
export const applyPullPage = (
  tx: Transaction,
  entities: WireEntity[],
  type: EntityTableName,
  forceOrTrackerOrOptions?: boolean | PullDrainTracker | { force?: boolean; tracker?: PullDrainTracker },
  maybeTracker?: PullDrainTracker,
): number => {
  let force = false;
  let tracker: PullDrainTracker | undefined;

  if (typeof forceOrTrackerOrOptions === 'boolean') {
    force = forceOrTrackerOrOptions;
    tracker = maybeTracker;
  } else if (forceOrTrackerOrOptions && 'provisionalMoves' in forceOrTrackerOrOptions) {
    tracker = forceOrTrackerOrOptions;
  } else if (forceOrTrackerOrOptions && typeof forceOrTrackerOrOptions === 'object') {
    force = Boolean(forceOrTrackerOrOptions.force);
    tracker = forceOrTrackerOrOptions.tracker;
  }

  let newestStamp = 0;
  for (const envelope of entities) {
    newestStamp = Math.max(newestStamp, envelope.client_updated_at_ms);
  }

  // The next local edit or conflict repair of any pulled row must out-stamp it under LWW.
  if (entities.length > 0) {
    observeRemoteTimestamp(tx, newestStamp);
  }

  const activeTracker = tracker ?? createPullDrainTracker();
  const orderConfig = ORDERED_TABLE_CONFIGS[type];
  const changed = orderConfig
    ? applyOrderedPullPage(tx, entities, { type, config: orderConfig, tracker: activeTracker, force })
    : applyUnorderedPullPage(tx, entities, type, force);

  let finalized = 0;
  if (!tracker) {
    finalized = finalizePullDrain(tx, activeTracker);
  }

  return changed + finalized;
};

// -----------------------------------------------------------------------------
// Pull cursor persistence
// -----------------------------------------------------------------------------

export const applyMergeRows = (tx: Transaction, rows: MergeWireEntity[], force = false): number => {
  if (rows.some(row => !ENTITY_ORDER.includes(row.type as EntityTableName))) {
    throw new Error('Invalid exercise history entity.');
  }
  let changed = 0;
  for (const type of ENTITY_ORDER) {
    const entities = rows.filter(row => row.type === type) as WireEntity[];
    if (entities.length) changed += applyPullPage(tx, entities, type, force);
  }
  if (backendProfile().mode === 'recovery') rememberPulledWorkouts(tx, rows, entityToWire);
  return changed;
};

const readCursorMap = (tx: Transaction): PullCursorMap => {
  const raw = readRawCursorState(tx);
  const map: PullCursorMap = {};
  for (const [k, v] of Object.entries(raw)) {
    if (/^\d+$/.test(k)) {
      map[k] = v as PullCursor;
    }
  }
  return map;
};

export const readPendingProvisionalMoves = (tx: Transaction): ProvisionalMove[] => {
  const raw = readRawCursorState(tx);
  const list = raw.provisional_moves;
  if (Array.isArray(list)) {
    return list as ProvisionalMove[];
  }
  return [];
};

export const writeCursorAndPendingMoves = (
  tx: Transaction,
  layer: number,
  cursor: PullCursor,
  pendingMoves?: ProvisionalMove[],
): void => {
  const state = readRawCursorState(tx);
  state[String(layer)] = cursor;
  recordLayerTypes(state, layer);
  if (pendingMoves !== undefined) {
    const otherLayers = readPendingProvisionalMoves(tx).filter(move => !TOPO_LAYERS[layer].includes(move.type));
    updatePendingMoves(state, [...otherLayers, ...pendingMoves]);
  }
  writeRawCursorState(tx, state);
};

const updatePendingMoves = (state: Record<string, unknown>, moves: ProvisionalMove[]): void => {
  if (moves.length > 0) state.provisional_moves = moves;
  else delete state.provisional_moves;
};

const clearPersistedPendingMoves = (tx: Transaction, layer?: number): void => {
  const state = readRawCursorState(tx);
  if (!('provisional_moves' in state)) return;
  const remaining = layer === undefined ? [] :
    readPendingProvisionalMoves(tx).filter(move => !TOPO_LAYERS[layer].includes(move.type));
  updatePendingMoves(state, remaining);
  writeRawCursorState(tx, state);
};

const logPullLayersReset = (layers: number[]): void => {
  try {
    void logEvent({
      level: 'info',
      source: 'database',
      event: 'sync.pull_layers_reset',
      message: 'Pull restarted for layers whose known entity types changed since their cursor was stored.',
      context: { operation: 'pull_layer_types_reset', layers },
    }).catch(() => undefined);
  } catch {
    // Logging must never fail the cycle.
  }
};

/**
 * Restarts the pull of every layer whose stored cursor was advanced by a build
 * that did not apply one of this build's entity types there, so rows of a type
 * an older build skipped arrive now. Other layers keep their cursors; rows, dirty
 * bits and the bootstrap flag are untouched. Returns the layers reset.
 */
export const resetPullCursorsForNewLayerTypes = (database: LocalDatabase): number[] => {
  const reset = database.transaction((tx) => {
    const transaction = tx as Transaction;
    const state = readRawCursorState(transaction);
    const layers = resetLayersMissingTypes(state);
    if (layers.length > 0) {
      delete state[APPLIED_VERSION_KEY];
      writeRawCursorState(transaction, state);
    }
    return layers;
  });
  if (reset.length > 0) logPullLayersReset(reset);
  return reset;
};

// -----------------------------------------------------------------------------
// RPC plumbing
// -----------------------------------------------------------------------------

type RpcResult = { data: unknown; error: { message?: string; code?: string } | null };

const isChangeVersion = (value: unknown): value is string =>
  typeof value === 'string' && /^(0|[1-9]\d*)$/.test(value);

interface PushVersion {
  before: string;
  after: string;
}

const readPushVersion = (data: unknown): PushVersion | null => {
  const ack = data as { version_before?: unknown; version_after?: unknown; version_needs_pull?: boolean };
  return isChangeVersion(ack.version_before) && isChangeVersion(ack.version_after) && ack.version_needs_pull === false
    ? { before: ack.version_before, after: ack.version_after }
    : null;
};

/**
 * Posts a push batch. The named "entities" parameter maps the wire body
 * { entities: [...] } straight onto the RPC argument. Throws SyncCycleError on
 * any recognised failure so the caller can branch per error code.
 */
// Pin the bearer and check both ends of each request while an account wipe waits for this cycle.
const callOwnerSyncRpc = async (database: LocalDatabase, name: string, args: Record<string, unknown>): Promise<RpcResult> => {
  const owner = database.select().from(schema.syncRuntimeState)
    .where(eq(schema.syncRuntimeState.id, PRIMARY_RUNTIME_STATE_ID)).get()?.accountUserId ?? null;
  if (await getSignedInUserId() !== owner) throw new SyncCycleError('AUTH_REQUIRED', 'Account changed during sync.');
  const client = getRequiredSupabaseMobileClient();
  const session = owner ? (await client.auth.getSession()).data.session : null;
  if (owner && session?.user.id !== owner) throw new SyncCycleError('AUTH_REQUIRED', 'Account changed during sync.');
  const result = await client.schema(SYNC_RPC_SCHEMA).rpc(name, args)
    .setHeader('Authorization', session ? 'Bearer ' + session.access_token : 'Bearer ');
  if (await getSignedInUserId() !== owner) throw new SyncCycleError('AUTH_REQUIRED', 'Account changed during sync.');
  if (!owner && result.error?.code === 'PGRST301') throw new SyncCycleError('AUTH_REQUIRED', 'Sign in to sync.');
  return result as RpcResult;
};

const callSyncPush = async (database: LocalDatabase, entities: WireEntity[]): Promise<{ version: PushVersion | null; preserved: Set<string> }> => {
  // The dedicated endpoint proves support atomically. Never let a legacy
  // server accept the parent while silently dropping its privacy flag.
  const guarded = entities.some(row => row.type === 'session_exercises' && row.fields.exclude_from_groups === true);
  const { data, error } = await callOwnerSyncRpc(database, guarded ? 'sync_push_incognito' : SYNC_PUSH_RPC, { entities });
  const code = classifyRpcResult(error, data);
  if (code) {
    const message = error?.message ?? `sync push failed: ${code}`;
    // Map a server FK_VIOLATION back onto the batch we just sent so the log can
    // name the offending row(s), column, and unresolved parent id instead of a
    // bare constraint name. Ids only — never the row payload.
    if (code === 'FK_VIOLATION') {
      throw new SyncCycleError(code, message, describeServerFkViolation(message, entities));
    }
    throw new SyncCycleError(code, message);
  }
  const preserved = validateMergeOutcomes(data, entities);
  const held = new Set<string>();
  if (preserved) {
    for (const item of (data as { outcomes: { type: string; id: string; outcome: string }[] }).outcomes) {
      if (item.outcome === 'preserved') held.add(rowKey(item.type, item.id));
    }
  }
  return { version: preserved || entities.some(entity => entity.lifecycle_action) ? null : readPushVersion(data), preserved: held };
};

/**
 * Posts one pull request for a layer/cursor. The RPC takes a single unnamed
 * argument, so the whole body is the argument value. Throws SyncCycleError on a
 * recognised failure; otherwise returns the typed page.
 */
const callSyncPull = async (
  database: LocalDatabase, layer: number, cursor: PullCursor, transfer?: SyncTransferCounts,
): Promise<PullResponse> => {
  const { data, error } = await callOwnerSyncRpc(database, SYNC_PULL_RPC, { layer, cursor, limit: BATCH_CAP });

  const code = classifyRpcResult(error, data);
  if (code) {
    throw new SyncCycleError(code, error?.message ?? `sync pull failed: ${code}`);
  }

  const page = (data ?? {}) as Partial<PullResponse>;
  validateMergeState(page);
  if (transfer) transfer.pulled += page.entities?.length ?? 0;
  return {
    entities: page.entities ?? [],
    next_cursor: page.next_cursor ?? null,
    has_more: page.has_more ?? false,
    merge_sequence: page.merge_sequence ?? 0,
    merge_conflict_count: page.merge_conflict_count ?? 0,
  };
};

const validateMergeState = (state: Pick<PullResponse, 'merge_sequence' | 'merge_conflict_count'>): void => {
  for (const value of [state.merge_sequence, state.merge_conflict_count]) {
    if (value !== undefined && (!Number.isSafeInteger(value) || value < 0)) {
      throw new SyncCycleError('INTERNAL', 'Invalid merge sync state.');
    }
  }
};

interface VersionedPullResponse {
  version: string;
  pages: Record<string, PullResponse>;
  unchanged?: true;
  restart?: true;
  merge_sequence: number;
  merge_conflict_count: number;
}

const callVersionedPull = async (
  database: LocalDatabase,
  cursors: PullCursorMap,
  versions: { known_version?: string; expected_version?: string },
  transfer?: SyncTransferCounts,
): Promise<VersionedPullResponse | null> => {
  const { data, error } = await callOwnerSyncRpc(database, 'sync_pull_layers', { cursors, ...versions, limit: BATCH_CAP });
  // A binary can still sync against a server that has yet to apply the migration.
  if (error?.code === 'PGRST202') return null;
  const code = classifyRpcResult(error, data);
  if (code) throw new SyncCycleError(code, error?.message ?? `sync pull failed: ${code}`);
  const result = data as Partial<VersionedPullResponse> | null;
  if (!result || !isChangeVersion(result.version) || !result.pages) {
    throw new SyncCycleError('INTERNAL', 'Invalid versioned pull response.');
  }
  validateMergeState(result);
  if (result.restart === true && versions.expected_version && result.version !== versions.expected_version) {
    return result as VersionedPullResponse;
  }
  if (result.unchanged === true && versions.known_version === result.version) {
    return result as VersionedPullResponse;
  }
  if (result.restart || result.unchanged || (versions.expected_version && result.version !== versions.expected_version)) {
    throw new SyncCycleError('INTERNAL', 'Unexpected pull version.');
  }
  let received = 0;
  for (const layer of Object.keys(cursors)) {
    const page = result.pages[layer];
    if (!Array.isArray(page?.entities) || typeof page.has_more !== 'boolean' || page.next_cursor === undefined) {
      throw new SyncCycleError('INTERNAL', 'Invalid versioned pull page.');
    }
    received += page.entities.length;
  }
  if (transfer) transfer.pulled += received;
  return result as VersionedPullResponse;
};

// -----------------------------------------------------------------------------
// Cycle legs
// -----------------------------------------------------------------------------

/**
 * Reports progress as the pull leg crosses observable boundaries. `onPage` fires
 * after each applied page with how many rows that page carried; `onLayerDrained`
 * fires once a layer has drained to `has_more = false`, with the 1-based count of
 * layers completed so far. Both are optional so the converged-state cycle can run
 * the same leg without instrumentation.
 */
export interface PullProgressReporter {
  onPage?: (rowsApplied: number) => void;
  onLayerDrained?: (layersCompleted: number) => void;
}

/**
 * The two counts a pull leg produces. They differ deliberately and must not be
 * collapsed into one:
 *
 *  - `received`: rows the server returned across the leg (every `entities`
 *    envelope, no-op LWW rows included). This is what the first-sign-in seed
 *    decision keys off — "did the server hold ANYTHING for this user" — so a
 *    resumed bootstrap that re-pulls already-local rows (cursor reset, every row
 *    a no-op) still sees a non-empty pull and does NOT re-seed over the server's
 *    data. See `bootstrapper.ts`.
 *  - `changed`: rows `applyPullPage` actually wrote (insert or incoming-wins).
 *    This is the convergence-quietness signal: a round is quiet only when both
 *    pull legs changed nothing locally. Using `received` here would count a
 *    benign no-op echo as motion and spin a pointless extra round.
 */
export interface PullLegResult {
  received: number;
  changed: number;
}

/**
 * Drains every topological layer once, applying each page and advancing that
 * layer's cursor after the page commits. Returns both the rows received and the
 * rows actually changed across all layers (see {@link PullLegResult}). When a
 * reporter is passed, emits a page event per applied page and a layer event per
 * drained layer so a first-sync caller can surface advancing progress.
 */
/**
 * Applies one pulled page and advances that layer's cursor in one transaction
 * (the cursor only moves past rows that actually committed locally). On a
 * provenance unique violation — a pulled row claiming a plan block or source
 * target a local row already holds — the server committed first, so the local
 * claimant loses: clear exactly those claims outside the failed transaction
 * and apply the page once more (contract §4.5). Other local FK failures are
 * classified as `LOCAL_FK_VIOLATION`; anything else rethrows.
 */
const applyPageWithArbitrationRepair = async (
  database: LocalDatabase,
  page: PullResponse,
  layerTypes: readonly EntityTableName[],
  layer: number,
  tracker?: PullDrainTracker,
): Promise<number> => {
  const applyPage = (): number => {
    const trackerSnapshot = tracker
      ? new Map(tracker.provisionalMoves)
      : null;

    try {
      return database.transaction((tx) => {
        const transaction = tx as Transaction;
        let changed = 0;
        for (const type of layerTypes) {
          const forType = page.entities.filter((entity) => entity.type === type);
          if (forType.length > 0) {
            changed += applyPullPage(transaction, forType, type, tracker);
          }
        }
        if (backendProfile().mode === 'recovery') rememberPulledWorkouts(transaction, page.entities, entityToWire);
        writeCursorAndPendingMoves(
          transaction,
          layer,
          page.next_cursor,
          tracker ? Array.from(tracker.provisionalMoves.values()) : undefined,
        );
        return changed;
      });
    } catch (error) {
      if (tracker && trackerSnapshot) {
        tracker.provisionalMoves = trackerSnapshot;
      }
      throw error;
    }
  };

  try {
    return applyPage();
  } catch (error) {
    if (String(error).includes('UNIQUE constraint failed: session_plan_uses.session_plan_id, session_plan_uses.slot_index')) {
      await repairRoutineUseClaimsForWirePage(page.entities);
      return applyPage();
    }
    if (isLocalProvenanceUniqueViolation(error)) {
      // A pulled provenance row claims a plan block or source target a local
      // row already holds: the server committed first, so the local claimant
      // loses. Clear exactly the will-write claims outside the failed
      // transaction and apply the page once more (contract §4.5).
      const claims = await repairProvenanceForWirePage(page.entities);
      logProvenanceArbitrationRepair('pull', layer, claims);
      return applyPage();
    }
    if (isLocalSqliteForeignKeyError(error)) {
      logPullLocalFkViolation(error, layer, page.entities);
      const types = Array.from(new Set(page.entities.map((entity) => entity.type))).sort();
      throw new SyncCycleError(
        LOCAL_FK_ERROR_CODE,
        `local pull apply failed for ${types.join(', ')} (layer ${layer + 1} of ${TOPO_LAYERS.length}): ` +
          sanitizeExceptionMessage(error),
      );
    }
    throw error;
  }
};

const notifyPageCommitted = async (page: PullResponse, pageChanged: number): Promise<void> => {
  if (pageChanged <= 0) return;
  invalidateExerciseCatalogCache();
  if (page.entities.some(entity => entity.type === 'body_weight_measurements' || entity.type === 'sessions')) {
    invalidateBodyWeightContext();
  }
  if (page.entities.some(entity => entity.type === 'user_settings')) {
    await refreshBodyweightCalculationPreference();
    await refreshAccountLocalSyncedPreferences();
  }
};

const syncPostDrainMerges = async (
  database: LocalDatabase,
  remoteMergeSequence: number,
  conflictCount: number,
): Promise<number> => {
  const owner = database.select().from(schema.syncRuntimeState)
    .where(eq(schema.syncRuntimeState.id, PRIMARY_RUNTIME_STATE_ID)).get()?.accountUserId;
  if (!owner) return 0;
  const changed = await syncExerciseMerges({
    database,
    owner,
    remoteSequence: remoteMergeSequence,
    conflictCount,
    adapter: {
      toWire: (row, type) => entityToWire(row as EntityRow, type as EntityTableName),
      apply: applyMergeRows,
    },
  });
  if (changed > 0) {
    invalidateExerciseCatalogCache();
    invalidateBodyWeightContext();
  }
  return changed;
};

type PullRead = (layer: number, cursor: PullCursor) => Promise<PullResponse | null>;

const drainPullLayer = async (
  database: LocalDatabase,
  read: PullRead,
  layer: number,
  totals: PullLegResult,
  reporter?: PullProgressReporter,
): Promise<{ mergeSequence: number; conflictCount: number } | null> => {
  const layerTypes = TOPO_LAYERS[layer] as readonly EntityTableName[];
  const tracker = createPullDrainTracker();
  const state = database.transaction((tx) => ({
    cursor: readCursorMap(tx as Transaction)[String(layer)] ?? null,
    restoredMoves: readPendingProvisionalMoves(tx as Transaction).filter(move => layerTypes.includes(move.type)),
  }));
  for (const move of state.restoredMoves) {
    tracker.provisionalMoves.set(move.id, move);
  }

  let cursor = state.cursor;
  let mergeSequence = 0;
  let conflictCount = 0;
  for (;;) {
    const page = await read(layer, cursor);
    if (!page) return null;
    mergeSequence = Math.max(mergeSequence, page.merge_sequence ?? 0);
    conflictCount = Math.max(conflictCount, page.merge_conflict_count ?? 0);
    const changed = await applyPageWithArbitrationRepair(database, page, layerTypes, layer, tracker);
    await notifyPageCommitted(page, changed);
    totals.received += page.entities.length;
    totals.changed += changed;
    reporter?.onPage?.(page.entities.length);
    if (!page.has_more) break;
    cursor = page.next_cursor;
  }

  if (tracker.provisionalMoves.size > 0) {
    const finalized = database.transaction((tx) => finalizePullDrain(tx as Transaction, tracker, layer));
    if (finalized > 0) {
      invalidateExerciseCatalogCache();
      totals.changed += finalized;
    }
  }

  reporter?.onLayerDrained?.(layer + 1);
  return { mergeSequence, conflictCount };
};

const appliedVersion = (tx: Transaction): string | undefined => {
  const version = readRawCursorState(tx)[APPLIED_VERSION_KEY];
  return isChangeVersion(version) ? version : undefined;
};

const writeAppliedVersion = (tx: Transaction, version?: string): void => {
  const state = readRawCursorState(tx);
  if (version === undefined) delete state[APPLIED_VERSION_KEY];
  else state[APPLIED_VERSION_KEY] = version;
  writeRawCursorState(tx, state);
};

const startVersionedReplay = (tx: Transaction): void => {
  const state = readRawCursorState(tx);
  for (const key of Object.keys(state)) {
    if (/^\d+$/.test(key)) delete state[key];
  }
  delete state[APPLIED_VERSION_KEY];
  state[VERSIONED_PULL_KEY] = true;
  writeRawCursorState(tx, state);
};

const clearVersionedReplay = (tx: Transaction): void => {
  const state = readRawCursorState(tx);
  if (state[VERSIONED_PULL_KEY] !== true) return;
  delete state[VERSIONED_PULL_KEY];
  delete state[APPLIED_VERSION_KEY];
  writeRawCursorState(tx, state);
};

const runLegacyPull = async (
  database: LocalDatabase,
  totals: PullLegResult,
  reporter?: PullProgressReporter,
  transfer?: SyncTransferCounts,
): Promise<void> => {
  database.transaction(tx => clearVersionedReplay(tx as Transaction));
  let mergeSequence = 0;
  let conflictCount = 0;
  for (let layer = 0; layer < TOPO_LAYERS.length; layer += 1) {
    const state = await drainPullLayer(database, (index, cursor) => callSyncPull(database, index, cursor, transfer),
      layer, totals, reporter);
    if (!state) throw new SyncCycleError('INTERNAL', 'Legacy pull did not return a page.');
    mergeSequence = Math.max(mergeSequence, state.mergeSequence);
    conflictCount = Math.max(conflictCount, state.conflictCount);
  }
  totals.changed += await syncPostDrainMerges(database, mergeSequence, conflictCount);
};

const drainVersionedPages = async (
  database: LocalDatabase,
  initial: VersionedPullResponse,
  totals: PullLegResult,
  reporter?: PullProgressReporter,
  transfer?: SyncTransferCounts,
): Promise<boolean> => {
  const pages = { ...initial.pages };
  const read: PullRead = async (layer, cursor) => {
    const cached = pages[layer];
    if (cached) {
      delete pages[layer];
      return cached;
    }
    const next = await callVersionedPull(database, { [layer]: cursor }, { expected_version: initial.version }, transfer);
    if (!next) throw new SyncCycleError('INTERNAL', 'Versioned pull disappeared during paging.');
    return next.restart ? null : next.pages[layer];
  };
  for (let layer = 0; layer < TOPO_LAYERS.length; layer += 1) {
    const drained = await drainPullLayer(database, read, layer, totals, reporter);
    if (!drained) return false;
  }
  return true;
};

const runPullLeg = async (
  database: LocalDatabase,
  reporter?: PullProgressReporter,
  transfer?: SyncTransferCounts,
  force = false,
  legacyOnly = false,
): Promise<PullLegResult & { versioned: boolean }> => {
  const totals = { received: 0, changed: 0, versioned: !legacyOnly };
  while (totals.versioned) {
    const { replay, cursors, knownVersion } = database.transaction(tx => {
      const transaction = tx as Transaction;
      const replay = readRawCursorState(transaction)[VERSIONED_PULL_KEY] !== true;
      const saved = replay ? {} : readCursorMap(transaction);
      const cursors = Object.fromEntries(TOPO_LAYERS.map((_, layer) => [layer, saved[layer] ?? null]));
      const fullyDrained = TOPO_LAYERS.every((_, layer) => layer in saved);
      return { replay, cursors, knownVersion: !fullyDrained || force ? undefined : appliedVersion(transaction) };
    });
    const result = await callVersionedPull(database, cursors, { known_version: knownVersion }, transfer);
    if (!result) {
      totals.versioned = false;
      break;
    }
    if (replay) database.transaction(tx => startVersionedReplay(tx as Transaction));
    if (!result.unchanged) {
      if (knownVersion !== undefined) database.transaction(tx => writeAppliedVersion(tx as Transaction));
      if (!await drainVersionedPages(database, result, totals, reporter, transfer)) continue;
    }
    totals.changed += await syncPostDrainMerges(database, result.merge_sequence ?? 0, result.merge_conflict_count ?? 0);
    if (!result.unchanged) database.transaction(tx => writeAppliedVersion(tx as Transaction, result.version));
    return totals;
  }
  await runLegacyPull(database, totals, reporter, transfer);
  return totals;
};

/**
 * Drains every topological layer once, reporting per-page and per-layer
 * progress. This is the first full pull the bootstrapper runs before deciding
 * whether to seed: its return value is the total rows RECEIVED across every
 * layer (tombstones included, since a tombstone is a normal returned row). The
 * seed decision must use received — not rows-changed — so a resumed bootstrap
 * that re-pulls already-local rows (all no-ops) does not look empty and re-seed.
 */
export const runFirstFullPull = async (
  database: LocalDatabase,
  reporter?: PullProgressReporter,
  transfer?: SyncTransferCounts,
): Promise<number> => {
  if (transfer) transfer.initialPull = true;
  return (await runPullLeg(database, reporter, transfer, true)).received;
};

/** Stable map key for a row's identity across the in-flight push window. */
const rowKey = (type: EntityTableName, id: string): string => `${type} ${id}`;

/**
 * Drains the dirty stream: repeatedly select a batch, push it, and on the
 * success ack clear the dirty bit on each row that has not been edited again
 * since it was serialised. Returns the number of rows pushed so the cycle can
 * tell whether the push leg was quiet.
 */
interface PushLegResult {
  pushed: number;
  retry: boolean;
  needsPull: boolean;
}

const adoptPushVersion = (database: LocalDatabase, ack: PushVersion | null): boolean =>
  database.transaction(tx => {
    const transaction = tx as Transaction;
    if (ack && appliedVersion(transaction) === ack.before) {
      writeAppliedVersion(transaction, ack.after);
      return true;
    }
    writeAppliedVersion(transaction);
    return false;
  });

function acknowledgeRow(tx: Transaction, entity: WireEntity, sentAt: Map<string, number>) {
  const expected = sentAt.get(rowKey(entity.type, entity.id));
  if (expected === undefined) return false;
  const table = ENTITY_TABLES[entity.type] as typeof schema.gyms;
  const current = tx.select({ localUpdatedAtMs: table.localUpdatedAtMs }).from(table)
    .where(eq(table.id, entity.id)).get();
  if (!current || current.localUpdatedAtMs !== expected) return false;
  tx.update(table).set({ localDirty: false } as never)
    .where(and(eq(table.id, entity.id), eq(table.localUpdatedAtMs, expected))).run();
  if (entity.lifecycle_action) {
    const owner = tx.select().from(schema.syncRuntimeState)
      .where(eq(schema.syncRuntimeState.id, PRIMARY_RUNTIME_STATE_ID)).get()?.accountUserId;
    if (owner) clearWorkoutLifecycle(tx, owner, entity.id);
  }
  return true;
}

function acknowledgeBatch(database: LocalDatabase, batch: WireEntity[], sentAt: Map<string, number>, preserved: Set<string>) {
  if (backendProfile().mode !== 'recovery') {
    for (const row of batch) database.transaction(t => acknowledgeRow(t as Transaction, row, sentAt));
    return 0;
  }
  return database.transaction(t => {
    const tx = t as Transaction;
    const accepted = batch.filter(row => acknowledgeRow(tx, row, sentAt) && !preserved.has(rowKey(row.type, row.id)));
    return rememberAcceptedWorkouts(tx, accepted);
  });
}

const runPushLeg = async (database: LocalDatabase, transfer: SyncTransferCounts, versioned: boolean): Promise<PushLegResult> => {
  let pushedTotal = 0;
  let needsPull = false;

  // Rows this drain has already sent at least once. A row stays dirty after its
  // ack when it was edited again while the request was in flight (the
  // push-in-flight race): its current timestamp no longer matches the one we
  // sent, so the ack skips it. If we re-selected such a row in the same drain we
  // would push it forever, since each push can race with another edit. Instead
  // the drain stops once a batch makes no forward progress (every row in it has
  // already been sent this drain) and the newer value re-pushes on the next
  // convergence round.
  const attempted = new Set<string>();

  for (;;) {
    // Snapshot the batch and the per-row sent timestamps in one read. The map
    // captures the monotonic timestamp at serialise time so the ack handler can
    // detect a concurrent edit that landed while the request was in flight.
    //
    // FK closure preflight + quarantine, all inside this one transaction so the
    // selection, the quarantine writes, and the final batch are consistent: an
    // orphan dirty row (a required FK parent neither in the batch nor present &
    // clean locally) would be rejected wholesale by the server's FK check,
    // wedging the dirty stream behind one bad row. Instead, quarantine the
    // orphan(s) — persisting them so future selections skip them — and re-select
    // so the remaining valid rows continue. Cascades resolve in a bounded loop:
    // a child of a just-quarantined orphan is caught on the next pass because the
    // preflight treats a quarantined parent as not-on-server.
    const { batch, sentAt, created } = database.transaction((tx) => {
      const transaction = tx as Transaction;
      const quarantinedKeys = new Set(readQuarantine(transaction).keys);
      const createdThisDrain: QuarantineWriteResult[] = [];
      // Provenance-split deferrals for this drain (see
      // `findProvenanceClearSplitCards`): the excluded card re-enters
      // selection on the next drain, once its cleared sets have acked.
      const drainedKeys = new Set<string>();
      const excludedByType = (): Map<string, Set<string>> => {
        const map = new Map<string, Set<string>>();
        for (const key of drainedKeys) {
          const splitAt = key.indexOf(' ');
          const type = key.slice(0, splitAt);
          const id = key.slice(splitAt + 1);
          const set = map.get(type) ?? new Set<string>();
          set.add(id);
          map.set(type, set);
        }
        return map;
      };

      let selected = selectPushBatch(transaction, BATCH_CAP, excludedByType());
      // Each pass quarantines at least one row and re-selects (which now excludes
      // it); a clean preflight ends the loop. The pass cap is the layer count + 1
      // so even a full top-to-bottom orphan chain cannot spin.
      for (let pass = 0; pass <= ENTITY_ORDER.length; pass += 1) {
        const violations = findPushBatchFkViolations(transaction, selected, quarantinedKeys);
        if (violations.length === 0) {
          break;
        }
        const written = quarantineRows(
          transaction,
          violations.map(violationToQuarantineRecord),
          Date.now(),
        );
        createdThisDrain.push(...written);
        for (const violation of violations) {
          quarantinedKeys.add(quarantineKey(violation.childType, violation.childId));
        }
        selected = selectPushBatch(transaction, BATCH_CAP, excludedByType());
      }

      // Keep a cleared provenance card with its cleared sets: defer the card
      // to the next drain when the batch boundary would split them.
      for (let guard = 0; guard <= BATCH_CAP; guard += 1) {
        const splitCards = findProvenanceClearSplitCards(transaction, selected);
        if (splitCards.length === 0) {
          break;
        }
        for (const key of splitCards) {
          drainedKeys.add(key);
        }
        selected = selectPushBatch(transaction, BATCH_CAP, excludedByType());
      }

      const stamps = new Map<string, number>();
      for (const entity of selected) {
        stamps.set(rowKey(entity.type, entity.id), entity.client_updated_at_ms);
      }
      return { batch: selected, sentAt: stamps, created: createdThisDrain };
    });

    // Log the freshly-quarantined rows once, after the transaction commits, so
    // the persistence is durable regardless of whether the (best-effort) log
    // succeeds.
    const newlyQuarantined = created.filter((result) => result.created);
    if (newlyQuarantined.length > 0) {
      logRowsQuarantined(newlyQuarantined);
    }

    if (batch.length === 0) {
      // Nothing left to push: either the dirty stream is exhausted or every
      // remaining dirty row was quarantined this drain.
      break;
    }

    // Forward-progress guard: if no row in this batch is new to the drain, the
    // dirty stream is not shrinking (every remaining row lost its ack to a
    // concurrent edit). Stop and let the next convergence round re-push them.
    const hasNewRow = batch.some((entity) => !attempted.has(rowKey(entity.type, entity.id)));
    if (!hasNewRow) {
      return { pushed: pushedTotal, retry: true, needsPull };
    }
    for (const entity of batch) {
      attempted.add(rowKey(entity.type, entity.id));
    }

    const { version, preserved } = await callSyncPush(database, batch);
    if (batch.some(row => ['sessions', 'session_exercises', 'exercise_sets'].includes(row.type))) {
      transfer.workoutPush = true;
    }
    transfer.pushed += batch.length;
    const recovered = acknowledgeBatch(database, batch, sentAt, preserved);
    if (recovered) transfer.recovered = (transfer.recovered ?? 0) + recovered;

    // Persist the version only after all local acknowledgements have committed.
    if (versioned && !adoptPushVersion(database, version)) needsPull = true;
    pushedTotal += batch.length;

    // The valid rows just flushed despite an orphan being quarantined this drain:
    // record that one bad row no longer wedged the backlog. Counts only — the
    // quarantined rows' identities were already logged by `logRowsQuarantined`.
    if (newlyQuarantined.length > 0) {
      logPushContinuedAfterQuarantine(batch.length, newlyQuarantined.length);
    }
  }

  return { pushed: pushedTotal, retry: false, needsPull };
};

// -----------------------------------------------------------------------------
// Entry point
// -----------------------------------------------------------------------------

/**
 * Runs one convergence cycle: check the server, drain changed layers, then
 * push dirty rows. A push that spans an unseen version or needs reconciliation
 * drains the server again. Re-edits during push retry until the dirty stream
 * stops making progress or the cycle fails.
 *
 * It never throws: every outcome — convergence, the recoverable no-JWT /
 * server-internal envelopes, a structural FK violation, AND any unexpected throw
 * from the bootstrapper/seed/pull/push (a Drizzle/SQLite write failure, a seed
 * verification error, a malformed-payload `new Date(NaN)`, a missing Supabase
 * client) — is classified into a single {@link SyncCycleOutcome} and returned.
 * It also raises the matching observable signal (the auth-required flag or the
 * non-auth error code) before returning, so the gate and the scheduler read one
 * consistent view of the same cycle. On any non-converged outcome the dirty bits
 * and cursors are left untouched, so the next scheduled tick re-runs cleanly.
 *
 * The whole cycle holds the local-data lock (`withLocalDataLock`), so a
 * sign-out or developer wipe waits for it rather than emptying the store
 * between two pages of a pull.
 */
export const runSyncCycle = (): Promise<SyncCycleOutcome> => withLocalDataLock(runSyncCycleLocked);

const resolveSyncOwner = async (database: LocalDatabase, transfer: SyncTransferCounts) => {
  const profile = backendProfile();
  if (profile.mode !== 'recovery') {
    if (profile.mode === 'fixed') transfer.backend = 'atlas';
    return getSignedInUserId();
  }
  const recovery = getAtlasRecovery();
  if (!recovery) throw new Error('Recovery client unavailable.');
  // Preview has only an Atlas session. A pre-login cycle must raise the signal
  // that sign-in clears, or a stale writer error obscures the entire first pull.
  if (profile.preview && !(await getSignedInUserId())) {
    throw new SyncCycleError('AUTH_REQUIRED', 'Sign in to Preview before syncing.');
  }
  // The native background task can start before the foreground auth service.
  const stored = recovery.bindsLocalOwner && readLocalDataOwner(database);
  if (stored) recovery.bindDevice(stored, false);
  const owner = await prepareRecovery(database, recovery, {
    pull: callVersionedPull, serialize: entityToWire, reset: startVersionedReplay, bootstrap: runBootstrapper,
    selected: writer => { transfer.backend = writer; },
  });
  if (owner !== await getSignedInUserId()) throw new Error('Recovery owner changed.');
  return owner;
};

const runSyncCycleLocked = async (): Promise<SyncCycleOutcome> => {
  const measurement: CycleMeasurement = { userId: getLoggingUserId(), startedAt: performance.now(), transfer: { pushed: 0, pulled: 0 } };
  // Rows the push legs sent: once the cycle ends, server-derived readers
  // (group reads) are told the server has them.
  let pushedRows = 0;

  try {
    const database = await bootstrapLocalDataLayer();
    // The local store must belong to the account this cycle syncs as. A store
    // that holds another account's rows and pull cursors is wiped first, so the
    // bootstrapper below restores this account from scratch instead of pulling
    // incrementally from the previous account's positions. No session (null) is
    // left to the RPCs, which report AUTH_REQUIRED without mutating anything.
    const userId = await resolveSyncOwner(database, measurement.transfer);
    measurement.userId = userId;
    if (userId) {
      await ensureLocalDataOwnedBy(database, userId);
    }

    // First-sign-in bootstrap: seed the starter catalog iff the server holds
    // nothing for this user, then mark the first cycle as drained. A no-op once
    // it has completed for this device-account. Runs before the convergence
    // loop so a fresh account has its seeded rows ready to push in the same call.
    await runBootstrapper(database, measurement.transfer);

    // Before the first pull leg: re-pull any layer on which this build applies
    // a type the build that advanced its cursor did not. After the bootstrapper,
    // whose from-scratch pull records this build's lists itself.
    if (userId) resetPullCursorsForNewLayerTypes(database);

    // Apply any pending catalog-bundle migrations, then bring the applied-
    // generation marker up to the current generation. Runs after the
    // bootstrapper on every cycle — whether it seeded a fresh account or no-op'd
    // on a returning one — so a later bundle change reaches already-seeded
    // devices. Migrated rows go dirty and push in the same call below; a no-op
    // (no pending migration) only advances the marker.
    runBundleMigrations(database);

    const pull = (legacyOnly = false) =>
      runPullLeg(database, undefined, measurement.transfer, false, legacyOnly);
    let pulledBefore = await pull();
    let targetsAdoptionChecked = false;
    for (;;) {
      // A replay can make deferred old-client metadata safe to seed in this round.
      runBundleMigrations(database);
      if (userId && !targetsAdoptionChecked) {
        targetsAdoptionChecked = true;
        await adoptOrUploadMuscleTargets(userId);
        await migrateLegacyMuscleSetupLogged();
      }
      const pushed = await runPushLegRecoveringLostAttachment(database, measurement.transfer, pulledBefore.versioned);
      if (pushed === null) {
        pulledBefore = await pull(!pulledBefore.versioned);
        continue;
      }
      pushedRows += pushed.pushed;

      const pulledAfter = pulledBefore.versioned && !pushed.needsPull
        ? null
        : await pull(!pulledBefore.versioned);
      const converged = pulledBefore.versioned && pulledAfter?.versioned !== false
        ? !pushed.retry && (pulledAfter?.changed ?? 0) === 0
        : pulledBefore.changed === 0 && pushed.pushed === 0 && pulledAfter?.changed === 0;
      if (converged) {
        const outcome = markConverged();
        logCycleOutcome(outcome, null, measurement);
        return outcome;
      }
      if (pulledAfter) {
        pulledBefore = pulledAfter.versioned ? pulledAfter : await pull(true);
      }
    }
  } catch (error) {
    const outcome = classifyThrow(error);
    logFailedCycle(outcome, measurement, error);
    return outcome;
  } finally {
    if (pushedRows > 0) {
      notifyRowsPushed();
    }
  }
};

/**
 * Runs the push leg, recovering from a lost plan-block attachment race.
 * A competing device committed its attachment of the same plan block after
 * this round's pull drained (server commit order is the tiebreak). Pull again:
 * the winner arrives and the pull-side arbitration repair clears this device's
 * losing claim deterministically — entered work stays, unsourced — and the
 * caller restarts the round to re-push the repaired rows to convergence
 * (contract §4.5). Returns the pushed count, or `null` when the round must
 * restart. A recovery pull that changes nothing rethrows the push error, so the
 * loop never spins holding the sync lock.
 */
const runPushLegRecoveringLostAttachment = async (
  database: LocalDatabase,
  transfer: SyncTransferCounts,
  versioned: boolean,
): Promise<PushLegResult | null> => {
  try {
    return await runPushLeg(database, transfer, versioned);
  } catch (error) {
    if (!(error instanceof SyncCycleError && error.code === 'BLOCK_ALREADY_ATTACHED')) {
      throw error;
    }
    logProvenanceArbitrationRepair('push');
    const recoveryPull = await runPullLeg(database, undefined, transfer, true, !versioned);
    if (recoveryPull.changed === 0) {
      throw error;
    }
    return null;
  }
};

/**
 * Records a converged cycle and returns the matching outcome. A cycle that
 * converged talked to the server with a valid session, so any earlier "no
 * signed-in user" condition is resolved: clear the auth flag so the route layer
 * no longer holds the user on sign-in, and clear any prior failure code so a
 * watching gate stops showing an error.
 */
const markConverged = (): SyncCycleOutcome => {
  clearAuthRequired();
  clearCycleError();
  return 'converged';
};

function logFailedCycle(outcome: SyncCycleOutcome, measurement: CycleMeasurement, error: unknown) {
  if (outcome === 'auth-required') {
    logCycleOutcome(outcome, null, measurement);
    return;
  }
  const code = outcome === 'internal' || !(error instanceof SyncCycleError) ? 'INTERNAL' : error.code;
  logCycleOutcome(outcome, code, measurement, error);
}

/**
 * The technical detail the first-sync gate shows under a failure: the same
 * sanitized, length-capped exception message the cycle-result log carries
 * (e.g. entity types, layer and the SQLite error for a local FK failure). The
 * local SQLite path carries no row values; a server or transport message is
 * passed through as-is and may quote an id — the signed-in user's own data.
 */
const describeErrorDetail = (error: unknown): string => sanitizeExceptionMessage(error);

/**
 * Classifies a throw escaping the cycle body into a single outcome and raises
 * the matching observable signal. A recognised {@link SyncCycleError} maps to
 * its code; ANY other throw — a Drizzle/SQLite write failure, the seed
 * verification error, a malformed-payload `new Date(NaN)`, a missing Supabase
 * client — is treated as a recoverable INTERNAL failure rather than escaping
 * unclassified. Letting such a throw escape was the bug that left the first-sync
 * gate spinning forever with no error and no Retry: the bootstrap flag was never
 * set AND no error code was ever recorded, so the gate fell through to
 * in-progress with nothing to lift it.
 */
const classifyThrow = (error: unknown): SyncCycleOutcome => {
  if (error instanceof SyncCycleError && error.code === 'UPDATE_REQUIRED') {
    markCycleError('UPDATE_REQUIRED', describeErrorDetail(error));
    return 'update-required';
  }
  if (error instanceof SyncCycleError && error.code === 'AUTH_REQUIRED') {
    // The server reports no signed-in user. This is not an error to surface — it
    // is the route signal that the app needs a session. Raise the observable flag
    // so the route layer sends the user to sign-in (dirty bits and cursors are
    // untouched, so a post-login cycle re-pushes and re-pulls the same state). It
    // is a route decision, not an in-gate error, so the failure code stays clear.
    markAuthRequired();
    clearCycleError();
    return 'auth-required';
  }

  if (
    error instanceof SyncCycleError &&
    (error.code === 'FK_VIOLATION' || error.code === 'LOCAL_FK_VIOLATION')
  ) {
    // Structural bug: a plain re-run will not push past it. Dirty bits and
    // cursors are left untouched so nothing is silently dropped. Record the code
    // so a watching gate shows the error and a single Retry rather than trapping
    // the user behind a silent block.
    markCycleError(error.code, describeErrorDetail(error));
    return 'fk-violation';
  }

  // A recognised server-internal hiccup OR any other unexpected throw: give up
  // this cycle cleanly as a retriable INTERNAL failure. Dirty bits stay set and
  // cursors are unchanged, so the next scheduled tick starts a fresh cycle that
  // re-pushes and re-pulls the same state. Record the code so a watching gate
  // shows the error and a single Retry.
  markCycleError('INTERNAL', describeErrorDetail(error));
  return 'internal';
};
