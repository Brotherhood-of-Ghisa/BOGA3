import { Storage } from '@/src/config/device-storage';

import { getAppFlavor } from '@/src/utils/app-flavor';

// Device-local and per account. The switch is the account's choice on this
// phone; the anchor is the store's change-feed position and the backfill start,
// and belongs to one account only: a different account, or the same one after
// signing out, starts over with a fresh backfill.

export type HealthImportAnchor = { userId: string; anchor: string; since: string };

/** The newest workout an import has read: its server activity type and start. */
export type HealthImportWorkoutSummary = { activityType: string; startedAt: string };

/**
 * The last import's result, for the settings row: when it finished, whether it
 * succeeded (and how many workouts it sent), and the newest workout ever read.
 */
export type HealthImportStatus = {
  at: string;
  outcome: 'imported' | 'failed';
  upserted: number;
  newestWorkout: HealthImportWorkoutSummary | null;
};

export type HealthImportStore = {
  readEnabled(userId: string): boolean;
  writeEnabled(userId: string, enabled: boolean): void;
  /** The saved position, only when it belongs to `userId`. */
  readAnchor(userId: string): { anchor: string; since: Date } | null;
  writeAnchor(userId: string, anchor: string, since: Date): void;
  clearAnchor(): void;
  /** The last import's result, only when it belongs to `userId`. */
  readStatus(userId: string): HealthImportStatus | null;
  writeStatus(userId: string, status: HealthImportStatus): void;
  clearStatus(): void;
};

const enabledKey = (userId: string) => `boga-health-import-enabled:${getAppFlavor()}:${userId}`;
const anchorKey = () => `boga-health-import-anchor:${getAppFlavor()}`;
const statusKey = () => `boga-health-import-status:${getAppFlavor()}`;

const parseAnchor = (raw: string | null): HealthImportAnchor | null => {
  if (raw === null) return null;
  try {
    const value = JSON.parse(raw) as Partial<HealthImportAnchor>;
    return typeof value.userId === 'string' && typeof value.anchor === 'string' && typeof value.since === 'string'
      && Number.isFinite(Date.parse(value.since))
      ? { userId: value.userId, anchor: value.anchor, since: value.since }
      : null;
  } catch {
    return null;
  }
};

const isTime = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));

const parseWorkout = (value: unknown): HealthImportWorkoutSummary | null | undefined => {
  if (value === null) return null;
  const workout = value as Partial<HealthImportWorkoutSummary> | undefined;
  return workout && typeof workout.activityType === 'string' && isTime(workout.startedAt)
    ? { activityType: workout.activityType, startedAt: workout.startedAt }
    : undefined;
};

const parseStatus = (raw: string | null): (HealthImportStatus & { userId: string }) | null => {
  if (raw === null) return null;
  try {
    const value = JSON.parse(raw) as Partial<HealthImportStatus & { userId: string }>;
    const newestWorkout = parseWorkout(value.newestWorkout);
    return typeof value.userId === 'string' && isTime(value.at)
      && (value.outcome === 'imported' || value.outcome === 'failed')
      && typeof value.upserted === 'number' && newestWorkout !== undefined
      ? { userId: value.userId, at: value.at, outcome: value.outcome, upserted: value.upserted, newestWorkout }
      : null;
  } catch {
    return null;
  }
};

export const healthImportStore: HealthImportStore = {
  readEnabled: (userId) => Storage.getItemSync(enabledKey(userId)) === 'true',
  writeEnabled: (userId, enabled) => {
    if (enabled) Storage.setItemSync(enabledKey(userId), 'true');
    else Storage.removeItemSync(enabledKey(userId));
  },
  readAnchor: (userId) => {
    const saved = parseAnchor(Storage.getItemSync(anchorKey()));
    return saved && saved.userId === userId ? { anchor: saved.anchor, since: new Date(saved.since) } : null;
  },
  writeAnchor: (userId, anchor, since) => {
    Storage.setItemSync(anchorKey(), JSON.stringify({ userId, anchor, since: since.toISOString() }));
  },
  clearAnchor: () => {
    Storage.removeItemSync(anchorKey());
  },
  readStatus: (userId) => {
    const saved = parseStatus(Storage.getItemSync(statusKey()));
    if (!saved || saved.userId !== userId) return null;
    const { userId: _owner, ...status } = saved;
    return status;
  },
  writeStatus: (userId, status) => {
    Storage.setItemSync(statusKey(), JSON.stringify({ userId, ...status }));
  },
  clearStatus: () => {
    Storage.removeItemSync(statusKey());
  },
};
