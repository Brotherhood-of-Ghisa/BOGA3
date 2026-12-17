import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { ConnectionEventLog } from '@/components/connectivity/connection-event-log';
import { BackendRows } from '@/components/sync-status/backend-rows';
import { BackendStatus } from '@/src/connectivity/backend-status';
import { createConnectionDiagnostics } from '@/src/connectivity/diagnostics';
import { subscribeToSyncEvents } from '@/src/connectivity/sync-events';
import { __resetLogBufferForTests, getRecentLogs, pushLog } from '@/src/logging/buffer';
import { buildRecord } from '@/src/logging/record';

let mockStatus: BackendStatus;
let mockMode: 'fixed' | 'recovery' | 'direct';
jest.mock('@/src/config/atlas', () => ({ backendProfile: () => ({ mode: mockMode }) }));
jest.mock('@/src/auth/supabase', () => ({ getAtlasBackendStatus: () => mockStatus }));
jest.mock('@/src/preferences/hooks', () => ({ useDateFormat: () => 'DD-MM-YYYY' }));

beforeEach(() => {
  jest.useFakeTimers();
  mockMode = 'recovery';
  mockStatus = new BackendStatus('owner');
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => {
  __resetLogBufferForTests();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('refreshes verification and renders a hold, both switches and expiry without a manual refresh', () => {
  render(<BackendRows userId="owner" />);
  expect(screen.getByTestId('settings-active-backend')).toHaveTextContent(/Awaiting verification$/);
  expect(screen.getByTestId('settings-last-verified')).toHaveTextContent(/Never$/);
  act(() => mockStatus.verified('atlas', Date.now() + 15_000));
  expect(screen.getByTestId('settings-active-backend')).toHaveTextContent(/Atlas NAS$/);
  expect(screen.getByTestId('settings-standby')).toHaveTextContent(/Frankfurt$/);
  act(() => jest.advanceTimersByTime(4000));
  expect(screen.getByTestId('settings-last-verified')).toHaveTextContent(/4 seconds ago$/);
  act(() => mockStatus.verified('atlas', Date.now() + 15_000));
  expect(screen.getByTestId('settings-last-verified')).toHaveTextContent(/0 seconds ago$/);
  expect(screen.getByTestId('settings-last-switch')).toHaveTextContent(/None$/);
  act(() => mockStatus.unavailable());
  expect(screen.getByTestId('settings-active-backend')).toHaveTextContent(/Awaiting verification$/);
  act(() => mockStatus.verified('frankfurt', Date.now() + 15_000));
  expect(screen.getByTestId('settings-active-backend')).toHaveTextContent(/Frankfurt$/);
  expect(screen.getByTestId('settings-standby')).toHaveTextContent(/None$/);
  expect(screen.getByTestId('settings-last-switch')).toHaveTextContent(/\d\d:\d\d:\d\d/);
  act(() => jest.advanceTimersByTime(15_000));
  expect(screen.getByTestId('settings-active-backend')).toHaveTextContent(/Awaiting verification$/);
  act(() => mockStatus.verified('atlas', Date.now() + 15_000));
  expect(screen.getByTestId('settings-active-backend')).toHaveTextContent(/Atlas NAS$/);
});

it('isolates the owner and distinguishes the fixed Atlas launcher', () => {
  mockStatus.verified('frankfurt', Date.now() + 10_000, 'atlas');
  const { rerender } = render(<BackendRows userId="other" />);
  expect(screen.queryByTestId('settings-active-backend')).toBeNull();
  mockMode = 'fixed';
  rerender(<BackendRows userId="owner" />);
  expect(screen.getByTestId('settings-active-backend')).toHaveTextContent(/Atlas NAS$/);
  expect(screen.queryByTestId('settings-standby')).toBeNull();
  mockMode = 'direct';
  rerender(<BackendRows userId="owner" />);
  expect(screen.queryByTestId('settings-active-backend')).toBeNull();
});

it('keeps the original backend per sync and replays only safe current-account changes once', () => {
  const diagnostics = createConnectionDiagnostics('owner');
  const listen = () => subscribeToSyncEvents('owner', diagnostics.reportSync, diagnostics.reportBackend);
  const stop = listen();
  const event = (change: string, backend: string, count?: number, userId = 'owner') => pushLog(buildRecord({
    userId, source: 'sync', level: 'info', event: 'sync.backend', context: { change, backend, count },
  }));
  event('switched', 'atlas', undefined, 'someone-else');
  event('switched', 'https://private.invalid');
  event('recovered', 'frankfurt', -1);
  mockStatus.verified('atlas', Date.now() + 4000);
  mockStatus.unavailable();
  mockStatus.unavailable();
  mockStatus.verified('atlas', Date.now() + 5000);
  mockStatus.verified('frankfurt', Date.now() + 6000);
  mockStatus.verified('frankfurt', Date.now() + 7000);
  pushLog(buildRecord({
    source: 'sync', event: 'sync.cycle_result', userId: 'owner', level: 'info',
    context: { outcome: 'converged', error_code: null, backend: 'frankfurt', pushed_rows: 3, pulled_rows: 0, duration_ms: 200 },
  }));
  event('recovered', 'frankfurt', 1);
  mockStatus.verified('atlas', Date.now() + 8000);
  stop();
  listen()();
  const { events } = diagnostics.getSnapshot();
  expect(events.map(e => e.kind === 'backend' ? e.data.change : e.kind))
    .toEqual(['switched', 'recovered', 'sync', 'switched', 'resumed', 'paused']);
  render(<ConnectionEventLog events={events} />);
  expect(screen.getByText('Atlas NAS access paused')).toBeTruthy();
  expect(screen.getByText('Atlas NAS access restored')).toBeTruthy();
  expect(screen.getByText('Switched to Frankfurt')).toBeTruthy();
  expect(screen.getByText('Recovered 1 workout')).toBeTruthy();
  expect(screen.getByText('Returned to Atlas NAS')).toBeTruthy();
  fireEvent.press(screen.getByLabelText(/Sync completed, .*Frankfurt/));
  expect(screen.getByText('200 ms')).toBeTruthy();
  expect(getRecentLogs().at(-1)?.context).toEqual({ change: 'switched', backend: 'atlas' });
});
