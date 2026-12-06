/** The device-local switch and anchor: per account, and unreadable values ignored. */
import { Storage } from 'expo-sqlite/kv-store';

import { healthImportStore } from '@/src/health-import/storage';

const SINCE = new Date('2026-08-12T12:00:00.000Z');

it('keeps the switch per account', () => {
  healthImportStore.writeEnabled('user-a', true);
  expect(healthImportStore.readEnabled('user-a')).toBe(true);
  expect(healthImportStore.readEnabled('user-b')).toBe(false);
  healthImportStore.writeEnabled('user-a', false);
  expect(healthImportStore.readEnabled('user-a')).toBe(false);
});

it('returns the anchor only to the account that saved it, and clears it', () => {
  healthImportStore.writeAnchor('user-a', 'anchor-1', SINCE);
  expect(healthImportStore.readAnchor('user-a')).toEqual({ anchor: 'anchor-1', since: SINCE });
  expect(healthImportStore.readAnchor('user-b')).toBeNull();
  healthImportStore.clearAnchor();
  expect(healthImportStore.readAnchor('user-a')).toBeNull();
});

it.each(['not json', '{"userId":"user-a","anchor":"x"}', '{"userId":"user-a","anchor":"x","since":"soon"}'])(
  'treats a stored anchor it cannot read (%s) as none, so the import backfills',
  (raw) => {
    healthImportStore.writeAnchor('user-a', 'anchor-1', SINCE);
    const [anchorKey] = (Storage.getAllKeysSync() as string[]).filter((entry) => entry.startsWith('boga-health-import-anchor:'));
    Storage.setItemSync(anchorKey, raw);
    expect(healthImportStore.readAnchor('user-a')).toBeNull();
  },
);

const STATUS = {
  at: '2026-11-10T12:00:00.000Z', outcome: 'imported' as const, upserted: 2,
  newestWorkout: { activityType: 'running', startedAt: '2026-11-09T07:00:00.000Z' },
};

it('returns the last sync status only to the account that saved it, and clears it', () => {
  healthImportStore.writeStatus('user-a', STATUS);
  expect(healthImportStore.readStatus('user-a')).toEqual(STATUS);
  expect(healthImportStore.readStatus('user-b')).toBeNull();
  healthImportStore.writeStatus('user-a', { ...STATUS, outcome: 'failed', upserted: 0, newestWorkout: null });
  expect(healthImportStore.readStatus('user-a')).toMatchObject({ outcome: 'failed', newestWorkout: null });
  healthImportStore.clearStatus();
  expect(healthImportStore.readStatus('user-a')).toBeNull();
});

it.each([
  'not json',
  '{"userId":"user-a","at":"soon","outcome":"imported","upserted":1,"newestWorkout":null}',
  '{"userId":"user-a","at":"2026-11-10T12:00:00.000Z","outcome":"maybe","upserted":1,"newestWorkout":null}',
  '{"userId":"user-a","at":"2026-11-10T12:00:00.000Z","outcome":"imported","upserted":"1","newestWorkout":null}',
  '{"userId":"user-a","at":"2026-11-10T12:00:00.000Z","outcome":"imported","upserted":1,"newestWorkout":{"activityType":"running"}}',
  '{"userId":"user-a","at":"2026-11-10T12:00:00.000Z","outcome":"imported","upserted":1}',
])('treats a stored status it cannot read (%s) as none', (raw) => {
  healthImportStore.writeStatus('user-a', STATUS);
  const [statusKey] = (Storage.getAllKeysSync() as string[]).filter((entry) => entry.startsWith('boga-health-import-status:'));
  Storage.setItemSync(statusKey, raw);
  expect(healthImportStore.readStatus('user-a')).toBeNull();
});
