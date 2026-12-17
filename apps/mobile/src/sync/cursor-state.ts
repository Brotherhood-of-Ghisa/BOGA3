import { eq } from 'drizzle-orm';
import { PRIMARY_RUNTIME_STATE_ID, type Transaction } from '@/src/data/clock';
import * as schema from '@/src/data/schema';

export const readRawCursorState = (tx: Transaction): Record<string, unknown> => {
  const row = tx
    .select({ pullCursor: schema.syncRuntimeState.pullCursor })
    .from(schema.syncRuntimeState)
    .where(eq(schema.syncRuntimeState.id, PRIMARY_RUNTIME_STATE_ID))
    .get();

  const raw = row?.pullCursor;
  if (!raw) {
    return {};
  }
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return raw as Record<string, unknown>;
};

export const writeRawCursorState = (tx: Transaction, state: Record<string, unknown>): void => {
  tx.insert(schema.syncRuntimeState)
    .values({ id: PRIMARY_RUNTIME_STATE_ID, pullCursor: state as never })
    .onConflictDoUpdate({
      target: schema.syncRuntimeState.id,
      set: { pullCursor: state as never },
    })
    .run();
};
