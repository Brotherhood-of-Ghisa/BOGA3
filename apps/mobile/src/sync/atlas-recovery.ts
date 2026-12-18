import { sha256 } from '@noble/hashes/sha2';
import { bytesToHex } from '@noble/hashes/utils';
import { eq } from 'drizzle-orm';
import { permitsTransition, requireRoute, sameRoute, type Route, type Writer } from '@/src/auth/atlas-route';
import type { LocalDatabase } from '@/src/data/bootstrap';
import { PRIMARY_RUNTIME_STATE_ID, type Transaction } from '@/src/data/clock';
import { countDirtyRows, hasSyncHistory, stampLocalDataOwner } from '@/src/data/local-wipe';
import * as schema from '@/src/data/schema';
import type { MergeWireEntity as Row } from '@/src/exercise-core/merge-types';
import { readRawCursorState, writeRawCursorState } from './cursor-state';
import { quarantineKey, readQuarantine } from './quarantine';
import { TOPO_LAYERS } from './topo-order';

const tables = {
  sessions: schema.sessions,
  session_exercises: schema.sessionExercises,
  exercise_sets: schema.exerciseSets,
};
type Kind = keyof typeof tables;
type Receipt = { type: Kind; id: string; stamp: number; digest?: string; restricted: boolean; recovering?: string };
type Journal = { route: Route; receipts: Receipt[] };
type Cursor = { server_received_at: string; owner_user_id: string; type: string; id: string } | null;
type Page = { entities: Row[]; next_cursor: Cursor; has_more: boolean };
type Pull = (db: LocalDatabase, cursors: Record<string, Cursor>, versions: { expected_version?: string }) =>
  Promise<{ version: string; pages: Record<string, Page>; restart?: true; unchanged?: true } | null>;
type Controls = {
  select(): Promise<Route>;
  assertCurrent(route: Route): void;
  confirm(route: Route, previous?: Writer): void;
};
type Tools = {
  pull: Pull;
  bootstrap: (db: LocalDatabase) => Promise<void>;
  serialize: (data: Record<string, unknown>, kind: Kind) => Row;
  reset: (tx: Transaction) => void;
  selected: (writer: Writer) => void;
};
const key = (row: { type: string; id: string }) => quarantineKey(row.type, row.id);
const isWorkout = (type: string): type is Kind => Object.hasOwn(tables, type);

// Hash the canonical scalar fields. Keep no extra workout contents in the cursor.
function digest(row: Row) {
  return bytesToHex(sha256(JSON.stringify(Object.keys(row.fields).sort().map(k => [k, row.fields[k]]))));
}

function revision(row: Row, type: Kind): Receipt {
  const restricted = row.fields.deleted_at != null || !!row.lifecycle_action || !!row.fields.merge_revision
    || !!row.fields.logging_client_id || !!row.fields.logging_granted_at;
  return { type, id: row.id, stamp: row.client_updated_at_ms, restricted, digest: digest(row) };
}

// Track revisions received from another phone or Coach, not just local pushes.
// Only record an exact clean winner. Never replace a pending recovery marker
// with an echo or revive permission to replay a protected revision.
export function rememberPulledWorkouts(tx: Transaction, page: Row[], serialize: Tools['serialize']) {
  if (!page.some(row => isWorkout(row.type))) return;
  const state = readRawCursorState(tx);
  const journal = state.atlas_recovery as Journal | undefined;
  if (!journal) return; // Initial bootstrap has no confirmed route yet.
  const receipts = new Map(journal.receipts.map(r => [key(r), r]));
  let changed = false;
  for (const row of page) {
    if (!isWorkout(row.type)) continue;
    const prior = receipts.get(key(row));
    if (prior && prior.stamp >= row.client_updated_at_ms) continue;
    const table = tables[row.type] as typeof schema.sessions;
    const local = tx.select().from(table).where(eq(table.id, row.id)).get();
    if (!local || local.localDirty || local.localUpdatedAtMs !== row.client_updated_at_ms) continue;
    const current = revision(serialize(local, row.type), row.type);
    if (current.digest !== digest(row)) continue;
    const pending = prior?.recovering;
    if (pending) {
      for (const r of receipts.values()) if (r.recovering === pending) delete r.recovering;
    }
    receipts.set(key(row), current);
    changed = true;
  }
  if (!changed) return;
  journal.receipts = [...receipts.values()];
  writeRawCursorState(tx, state);
}

// Persist the journal once in the same SQLite transaction as the dirty bits.
// A later edit cancels recovery credit for the entire completed workout.
export function rememberAcceptedWorkouts(tx: Transaction, rows: Row[]) {
  if (!rows.some(row => isWorkout(row.type))) return 0;
  const state = readRawCursorState(tx);
  const journal = state.atlas_recovery as Journal | undefined;
  requireRoute(journal);
  const receipts = new Map(journal.receipts.map(r => [key(r), r]));
  const completed = new Set<string>();
  const cancelled = new Set<string>();
  for (const row of rows) {
    if (!isWorkout(row.type)) continue;
    const prior = receipts.get(key(row));
    const current = revision(row, row.type);
    receipts.set(key(row), current);
    if (!prior?.recovering) continue;
    if (prior.stamp === current.stamp && !current.restricted) completed.add(prior.recovering);
    else cancelled.add(prior.recovering);
  }
  for (const id of cancelled) completed.delete(id);
  for (const r of receipts.values()) {
    if (!r.recovering) continue;
    completed.delete(r.recovering);
    if (cancelled.has(r.recovering)) delete r.recovering;
  }
  journal.receipts = [...receipts.values()];
  writeRawCursorState(tx, state);
  return completed.size;
}

// Read all layers from one stable server revision. A missing page, concurrent
// snapshot change or truncated scan cannot establish that a row is absent.
async function snapshot(db: LocalDatabase, pull: Pull, check: () => void) {
  const rows = new Map<string, Row>();
  let cursors: Record<string, Cursor> = Object.fromEntries(TOPO_LAYERS.map((_, i) => [i, null]));
  let version: string | undefined;
  const visited = new Set<string>();
  for (;;) {
    check();
    const result = await pull(db, cursors, version ? { expected_version: version } : {});
    requireRoute(result && !result.restart && !result.unchanged && (!version || result.version === version));
    requireRoute(result.version);
    version = result.version;
    const next: Record<string, Cursor> = {};
    for (const i of Object.keys(cursors)) {
      const page = result.pages[i];
      requireRoute(page && Array.isArray(page.entities) && typeof page.has_more === 'boolean');
      for (const row of page.entities) {
        requireRoute(TOPO_LAYERS[Number(i)].includes(row.type) && !!row.id && !!row.fields && !rows.has(key(row)));
        rows.set(key(row), row);
      }
      if (!page.has_more) continue;
      const cursor = JSON.stringify([i, page.next_cursor]);
      requireRoute(page.next_cursor && page.entities.length && !visited.has(cursor));
      visited.add(cursor);
      next[i] = page.next_cursor;
    }
    if (!Object.keys(next).length) return rows;
    cursors = next;
  }
}

function checkStored(tx: Transaction, route: Route) {
  const local = tx.select().from(schema.syncRuntimeState)
    .where(eq(schema.syncRuntimeState.id, PRIMARY_RUNTIME_STATE_ID)).get();
  requireRoute(local?.accountUserId === route.owner && local.bootstrapCompletedAt != null);
  const state = readRawCursorState(tx);
  const previous = state.atlas_recovery as Journal | undefined;
  const last = (state.atlas_seen as Route | undefined) ?? previous?.route;
  if (!last) requireRoute(route.writer === 'atlas');
  else requireRoute(permitsTransition(last, route));
  if (previous) requireRoute(previous.route.owner === route.owner && Array.isArray(previous.receipts));
  return { previous, state };
}

function active(rows: Map<string, Row>, type: string, id: unknown) {
  const row = rows.get(quarantineKey(type, String(id)));
  requireRoute(row && row.fields.deleted_at == null);
  return row;
}

function replayParent(rows: Map<string, Row>, type: Kind, id: unknown) {
  const parent = active(rows, type, id);
  requireRoute(!revision(parent, type).restricted);
  return parent.fields;
}

function checkGraph(row: Row, available: Map<string, Row>, route: Route) {
  const f = row.fields;
  if (row.type === 'sessions') {
    requireRoute(Number(f.started_at) >= route.checkpoint && !f.source_plan_id && !f.source_plan_use_id);
    if (f.gym_id) active(available, 'gyms', f.gym_id);
  } else if (row.type === 'session_exercises') {
    replayParent(available, 'sessions', f.session_id);
    active(available, 'exercise_definitions', f.exercise_definition_id);
    requireRoute(!f.source_plan_exercise_id && !f.source_plan_use_id);
  } else {
    const block = replayParent(available, 'session_exercises', f.session_exercise_id);
    replayParent(available, 'sessions', block.session_id);
    requireRoute(!f.source_plan_set_id && !f.source_plan_use_id);
  }
}

// Track only missing completed workouts, including their linked rows. The marker
// survives batch boundaries and retries and is never serialized into a wire entity.
function markRecovery(missing: Receipt[], available: Map<string, Row>) {
  const completed = new Set(missing.filter(r =>
    r.type === 'sessions' && available.get(key(r))?.fields.status === 'completed').map(r => r.id));
  for (const receipt of missing) {
    const row = available.get(key(receipt))!;
    const exercise = receipt.type === 'exercise_sets'
      ? available.get(quarantineKey('session_exercises', String(row.fields.session_exercise_id))) : row;
    const session = receipt.type === 'sessions' ? receipt.id : String(exercise?.fields.session_id);
    if (completed.has(session)) receipt.recovering = session;
  }
}

function canRetry(previous: Route, next: Route) {
  return next.writer === 'frankfurt' && previous.writer === next.writer &&
    previous.owner === next.owner && previous.checkpoint === next.checkpoint;
}

function checkExisting(receipt: Receipt, row: Row, existing: Row, dirty: boolean) {
  const exact = existing.client_updated_at_ms === row.client_updated_at_ms && digest(existing) === digest(row);
  if (!dirty) {
    // A second device may be behind a fully replicated writer. A strictly
    // newer, ordinary revision wins on the full pull before the next push.
    const newer = existing.client_updated_at_ms > receipt.stamp && !receipt.restricted
      && digest(row) === receipt.digest && !revision(existing, receipt.type).restricted;
    requireRoute(exact || newer);
    return;
  }
  requireRoute(!receipt.restricted && existing.fields.deleted_at == null && row.fields.deleted_at == null);
  // A lost reply may leave the exact current edit dirty. Otherwise prove its
  // original base still exists, including same-millisecond device conflicts.
  requireRoute(exact || (existing.client_updated_at_ms === receipt.stamp && digest(existing) === receipt.digest));
}

function requeue(tx: Transaction, previous: Journal, route: Route, remote: Map<string, Row>, serialize: Tools['serialize']) {
  const available = new Map(remote);
  const missing: Receipt[] = [];
  const excluded = readQuarantine(tx).keys;
  const renewing = canRetry(previous.route, route);
  for (const receipt of previous.receipts) {
    if (!renewing) delete receipt.recovering;
    requireRoute(isWorkout(receipt.type) && !excluded.has(key(receipt)));
    const table = tables[receipt.type] as typeof schema.sessions;
    const local = tx.select().from(table).where(eq(table.id, receipt.id)).get();
    requireRoute(local && (local.localDirty || local.localUpdatedAtMs === receipt.stamp));
    const row = serialize(local, receipt.type);
    const existing = remote.get(key(row));
    if (existing) {
      checkExisting(receipt, row, existing, local.localDirty);
      continue;
    }
    // Handback requires the operator to have reconciled the two databases first.
    // A new permission for the identical checkpoint may resume only the
    // previously validated, still-dirty revision after a lost response.
    const retry = renewing && receipt.recovering && local.localDirty && local.localUpdatedAtMs === receipt.stamp;
    requireRoute(retry || (previous.route.writer === 'atlas' && route.writer === 'frankfurt'));
    requireRoute(!receipt.restricted && !revision(row, receipt.type).restricted);
    available.set(key(row), row);
    missing.push(receipt);
  }
  for (const receipt of missing) {
    checkGraph(active(available, receipt.type, receipt.id), available, route);
    const table = tables[receipt.type] as typeof schema.sessions;
    tx.update(table).set({ localDirty: true }).where(eq(table.id, receipt.id)).run();
  }
  markRecovery(missing, available);
}

// A fresh install or explicit sign-out may bootstrap only from a verified
// primary. Never let the generic account switch wipe an unrelated store.
async function bootstrapPrimary(db: LocalDatabase, route: Route, tools: Tools) {
  const local = db.select().from(schema.syncRuntimeState)
    .where(eq(schema.syncRuntimeState.id, PRIMARY_RUNTIME_STATE_ID)).get();
  if (local?.bootstrapCompletedAt != null) return;
  requireRoute(route.writer === 'atlas');
  if (!local?.accountUserId) {
    requireRoute(!hasSyncHistory(db) && countDirtyRows(db) === 0);
    stampLocalDataOwner(db, route.owner);
  } else {
    requireRoute(local.accountUserId === route.owner);
    const state = db.transaction(t => readRawCursorState(t as Transaction));
    requireRoute(!state.atlas_recovery && !state.atlas_seen);
  }
  await tools.bootstrap(db);
}

// The sync lock covers selection, reconciliation, cursor reset and the subsequent
// normal pull/push. Persist the highest observed epoch even if paging is interrupted.
export async function prepareRecovery(db: LocalDatabase, controls: Controls, tools: Tools) {
  const route = await controls.select();
  tools.selected(route.writer);
  await bootstrapPrimary(db, route, tools);
  const previous = db.transaction(t => {
    const tx = t as Transaction;
    const { previous, state } = checkStored(tx, route);
    if (previous && sameRoute(previous.route, route)) return null;
    writeRawCursorState(tx, { ...state, atlas_seen: route });
    return previous;
  });
  if (previous !== null) {
    const remote = previous?.receipts.length ? await snapshot(db, tools.pull, () => controls.assertCurrent(route)) : new Map<string, Row>();
    db.transaction(t => {
      const tx = t as Transaction;
      controls.assertCurrent(route);
      checkStored(tx, route);
      if (previous) requeue(tx, previous, route, remote, tools.serialize);
      tools.reset(tx);
      // A renewal does not prove a new standby copy. Keep matching receipts
      // through a handback so a later outage can still recover those rows.
      writeRawCursorState(tx, { ...readRawCursorState(tx), atlas_recovery: { route, receipts: previous?.receipts ?? [] } });
    });
  }
  controls.confirm(route, previous?.route.writer);
  return route.owner;
}
