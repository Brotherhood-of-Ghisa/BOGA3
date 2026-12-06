/**
 * Data & sync's Apple Health switch (`components/settings/apple-health-section.tsx`):
 * shown on iPhone while signed in, it reflects the person's choice only, turns
 * the import on and off, shows the last sync and newest workout read while on,
 * and shows an import failure with Retry.
 */
import { fireEvent, render, screen } from '@testing-library/react-native';

import { AppleHealthSection } from '@/components/settings/apple-health-section';
import type { HealthImportSnapshot } from '@/src/health-import';
import { formatCompactDateTime } from '@/src/utils/local-time';

const mockState: { snapshot: HealthImportSnapshot } = {
  snapshot: { supported: true, signedIn: true, enabled: false, busy: false, enabling: false, error: null, lastSync: null },
};
const mockEnable = jest.fn(async () => undefined);
const mockDisable = jest.fn();
const mockImportNow = jest.fn(async () => undefined);
jest.mock('@/src/health-import', () => ({
  useHealthImport: () => mockState.snapshot,
  enableHealthImport: () => mockEnable(),
  disableHealthImport: () => mockDisable(),
  importHealthActivitiesNow: () => mockImportNow(),
  activityTypeLabel: jest.requireActual('@/src/health-import/mapping').activityTypeLabel,
}));
jest.mock('@/src/preferences/hooks', () => ({ useDateFormat: () => 'DD-MM-YYYY' }));

const show = (snapshot: Partial<HealthImportSnapshot>) => {
  mockState.snapshot = { supported: true, signedIn: true, enabled: false, busy: false, enabling: false, error: null, lastSync: null, ...snapshot };
  return render(<AppleHealthSection />);
};

beforeEach(() => jest.clearAllMocks());

it('turns the import on and off with one switch', () => {
  show({ enabled: false });
  fireEvent.press(screen.getByTestId('settings-apple-health'));
  expect(mockEnable).toHaveBeenCalledTimes(1);

  show({ enabled: true });
  expect(screen.getByTestId('settings-apple-health')).toHaveProp('accessibilityState', { checked: true });
  fireEvent.press(screen.getByTestId('settings-apple-health'));
  expect(mockDisable).toHaveBeenCalledTimes(1);
});

it.each([
  ['off iPhone', { supported: false }],
  ['signed out', { signedIn: false }],
])('is hidden %s', (_case, snapshot) => {
  show(snapshot);
  expect(screen.queryByTestId('settings-health')).toBeNull();
});

it('shows an import failure with Retry, which imports again', () => {
  show({ enabled: true, error: 'Workouts could not be sent.' });
  expect(screen.getByText('Workouts could not be sent.')).toBeTruthy();
  fireEvent.press(screen.getByText('Retry'));
  expect(mockImportNow).toHaveBeenCalledTimes(1);
});

it('retries turning on when the permission sheet failed, since nothing is enabled to import', () => {
  show({ enabled: false, error: 'Apple Health could not be opened.' });
  fireEvent.press(screen.getByText('Retry'));
  expect(mockEnable).toHaveBeenCalledTimes(1);
  expect(mockImportNow).not.toHaveBeenCalled();
});

it('holds the switch while the permission sheet is open', () => {
  show({ enabling: true });
  expect(screen.getByTestId('settings-apple-health')).toHaveProp('accessibilityState', { checked: false, disabled: true });
  fireEvent.press(screen.getByTestId('settings-apple-health'));
  expect(mockEnable).not.toHaveBeenCalled();
});

it('shows no failure notice without an error', () => {
  show({ enabled: true });
  expect(screen.queryByTestId('settings-apple-health-error')).toBeNull();
});

const at = (iso: string) => new Date(iso).getTime();

describe('the status line while on', () => {
  const sync = {
    at: '2026-11-10T12:00:00.000Z', outcome: 'imported' as const, upserted: 2,
    newestWorkout: { activityType: 'traditional_strength_training', startedAt: '2026-11-09T18:05:00.000Z' },
  };

  it('gives the last sync time and outcome, then the newest workout read', () => {
    show({ enabled: true, lastSync: sync });
    expect(screen.getByText(
      `Last synced ${formatCompactDateTime(at(sync.at), 'DD-MM-YYYY')} · 2 workouts sent\n`
      + `Last workout read: Traditional strength training, ${formatCompactDateTime(at(sync.newestWorkout.startedAt), 'DD-MM-YYYY')}`,
    )).toBeTruthy();
  });

  it.each([
    [{ ...sync, upserted: 1 }, /· 1 workout sent\sLast workout/],
    [{ ...sync, upserted: 0 }, /· no new workouts\sLast workout/],
    [{ ...sync, outcome: 'failed' as const, upserted: 0 }, /^Last sync failed /],
    [{ ...sync, newestWorkout: null }, /\sLast workout read: none$/],
  ])('reads %o', (lastSync, text) => {
    show({ enabled: true, lastSync });
    expect(screen.getByText(text)).toBeTruthy();
  });

  it('says not synced yet before the first sync, and shows nothing while off', () => {
    show({ enabled: true, lastSync: null });
    expect(screen.getByText('Not synced yet')).toBeTruthy();
    show({ enabled: false, lastSync: sync });
    expect(screen.queryByText(/Last synced/)).toBeNull();
  });
});
