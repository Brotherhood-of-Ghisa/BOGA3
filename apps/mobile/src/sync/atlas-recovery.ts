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
type Receipt = { type: Kind; id: string; stamp: number; restricted: boolean; recovering?: string };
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

// Record only identities and revision stamps, in the dirty-bit transaction. A failed
// write or concurrent edit must retain the ordinary dirty retry path instead.
export function rememberAcceptedWorkout(tx: Transaction, row: Row) {
  if (!isWorkout(row.type)) return;
  const state = readRawCursorState(tx);
  const journal = state.atlas_recovery as Journal | undefined;
  requireRoute(journal);
  const prior = journal.receipts.find(r => key(r) === key(row));
  const receipts = journal.receipts.filter(r => key(r) !== key(row));
  // A clean local deletion is still a change the standby must account for.
  const restricted = row.fields.deleted_at != null || !!row.lifecycle_action || !!row.fields.merge_revision;
  receipts.push({ type: row.type, id: row.id, stamp: row.client_updated_at_ms, restricted });
  // Never discard an acknowledged revision or stall primary sync at a lifetime row count.
  // A new edit cannot prove recovery of the earlier revision.
  const pending = prior?.recovering;
  const unchanged = prior?.stamp === row.client_updated_at_ms && !restricted;
  if (pending && !unchanged) {
    for (const r of receipts) if (r.recovering === pending) delete r.recovering;
  }
  state.atlas_recovery = { ...journal, receipts };
  writeRawCursorState(tx, state);
  return pending && unchanged && !receipts.some(r => r.recovering === pending);
}

// Read all layers from one stable server revision. A missing page, concurrent
// snapshot change or truncated scan cannot establish that a row is absent.
async function snapshot(db: LocalDatabase, pull: Pull) {
  const rows = new Map<string, Row>();
  let cursors: Record<string, Cursor> = Object.fromEntries(TOPO_LAYERS.map((_, i) => [i, null]));
  let version: string | undefined;
  for (let count = 0; count < 50; count++) {
    const result = await pull(db, cursors, version ? { expected_version: version } : {});
    requireRoute(result && !result.restart && !result.unchanged && (!version || result.version === version));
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
      requireRoute(page.next_cursor && page.entities.length && JSON.stringify(page.next_cursor) !== JSON.stringify(cursors[i]));
      next[i] = page.next_cursor;
    }
    if (!Object.keys(next).length) return rows;
    cursors = next;
  }
  throw new Error('Incomplete recovery snapshot.');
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

function checkGraph(row: Row, available: Map<string, Row>, route: Route) {
  const f = row.fields;
  if (row.type === 'sessions') {
    requireRoute(Number(f.started_at) >= route.checkpoint && !f.source_plan_id && !f.source_plan_use_id);
    if (f.gym_id) active(available, 'gyms', f.gym_id);
  } else if (row.type === 'session_exercises') {
    active(available, 'sessions', f.session_id);
    active(available, 'exercise_definitions', f.exercise_definition_id);
    requireRoute(!f.source_plan_exercise_id && !f.source_plan_use_id);
  } else {
    active(available, 'session_exercises', f.session_exercise_id);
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
      requireRoute(existing.client_updated_at_ms === receipt.stamp);
      if (!local.localDirty) requireRoute(Object.entries(row.fields).every(([name, value]) => existing.fields[name] === value));
      else requireRoute(!receipt.restricted && existing.fields.deleted_at == null && !local.deletedAt);
      continue;
    }
    // Handback requires the operator to have reconciled the two databases first.
    // A new permission for the identical checkpoint may resume only the
    // previously validated, still-dirty revision after a lost response.
    const retry = renewing && receipt.recovering && local.localDirty && local.localUpdatedAtMs === receipt.stamp;
    requireRoute(retry || (previous.route.writer === 'atlas' && route.writer === 'frankfurt'));
    requireRoute(!receipt.restricted && !local.deletedAt && !local.mergeRevision);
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
    const remote = previous?.receipts.length ? await snapshot(db, tools.pull) : new Map<string, Row>();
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
