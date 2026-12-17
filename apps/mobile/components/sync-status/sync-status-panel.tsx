import { useDateFormat } from '@/src/preferences/hooks';
import type { ExerciseDateFormat } from '@/src/preferences/model';
import { formatLocalDateTime } from '@/src/utils/local-time';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';

import { OpenConnectionLogContext } from '@/components/connectivity/connection-status-context';
import { describeConnectionError, formatAge, formatDeviceConnection, useConnectionClock, useConnectionDiagnostics } from '@/components/connectivity/connection-summary';
import { ActionRow, FormSection, StatePanel, ValueRow } from '@/components/ui';
import { BackendRows } from './backend-rows';
import { refreshDeviceConnection } from '@/src/connectivity/device';
import type { ConnectionError } from '@/src/connectivity/diagnostics';
import { SETTINGS_SUB_PAGES } from '@/src/navigation/routes';
import { requestSync } from '@/src/sync/scheduler';
import {
  getSyncStatus,
  type SyncNetworkState,
  type SyncStatusSnapshot,
} from '@/src/sync/sync-status';

// How often the panel re-reads the status snapshot while the Settings screen is
// focused. Refresh triggers, in order of how a user sees fresh values:
//   1. On screen focus — every time Settings comes into view (useFocusEffect).
//   2. On this interval while focused — so a cycle that finishes while the user
//      is looking at the panel updates without a manual action.
//   3. On the manual "Refresh" press — which also nudges a sync cycle.
// The interval is cleared when the screen blurs so a backgrounded panel does no
// work.
const STATUS_REFRESH_INTERVAL_MS = 5000;

/** Formats an epoch-ms timestamp as a human-readable local time, or "Never". */
const formatLastSuccess = (lastSuccessAtMs: number | null, dateFormat: ExerciseDateFormat): string => {
  if (lastSuccessAtMs == null) {
    return 'Never';
  }
  return formatLocalDateTime(lastSuccessAtMs, dateFormat);
};

/**
 * The Network row's word per state. An unknown network (NetInfo has not
 * reported yet, or no snapshot has loaded) is "Checking…": never "Offline",
 * which it may not be, and never "Online", which it may not be either.
 */
const NETWORK_LABELS: Record<SyncNetworkState, string> = {
  unknown: 'Checking…',
  online: 'Online',
  offline: 'Offline',
};

/**
 * Reads the current sync-status snapshot from the local sources. Injectable so
 * the panel can be unit-tested against a stubbed status source.
 */
export type SyncStatusReader = () => Promise<SyncStatusSnapshot>;

type SyncStatusPanelProps = {
  /** Override the status source in tests; defaults to the real composer. */
  readStatus?: SyncStatusReader;
  /** Override the manual-sync nudge in tests; defaults to the scheduler. */
  onRequestSync?: () => void;
  isSignedIn?: boolean;
  preferenceError?: string | null;
  onRefreshPreferences?: () => Promise<void>;
};

/**
 * Data & Sync owns preference-storage and sync errors in its existing Error row.
 * Refresh retries preferences and, when signed in, nudges sync and reads status.
 */
export function SyncStatusPanel(props: SyncStatusPanelProps) {
  return <SyncStatusPanelContent key={props.isSignedIn === false ? 'local' : 'signed-in'} {...props} />;
}

function SyncStatusPanelContent({
  readStatus = getSyncStatus,
  onRequestSync = requestSync,
  isSignedIn = true,
  preferenceError = null,
  onRefreshPreferences,
}: SyncStatusPanelProps) {
  const [status, setStatus] = useState<SyncStatusSnapshot | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const openConnectionLog = useContext(OpenConnectionLogContext);
  const { diagnostics, snapshot: connection } = useConnectionDiagnostics();
  const now = useConnectionClock(connection.lastError !== null || connection.lastAttemptAt !== null);
  const router = useRouter();
  const lifetimeRef = useRef({ active: true });
  const refreshTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const lifetime = { active: true };
    lifetimeRef.current = lifetime;
    return () => {
      lifetime.active = false;
      if (refreshTimeoutRef.current !== null) {
        clearTimeout(refreshTimeoutRef.current);
        refreshTimeoutRef.current = null;
      }
    };
  }, []);

  const refresh = useCallback(async () => {
    if (!isSignedIn) return;
    const lifetime = lifetimeRef.current;
    if (!lifetime.active) return;
    try {
      const next = await readStatus();
      if (lifetime.active) {
        setStatus(next);
      }
    } catch {
      // A failed status read leaves the previous snapshot in place rather than
      // blanking the panel; the next refresh tick retries.
    }
  }, [isSignedIn, readStatus]);

  // Refresh on focus and poll on an interval while the screen is in view.
  useFocusEffect(
    useCallback(() => {
      if (!isSignedIn) return;
      void refresh();
      const handle = setInterval(() => {
        void refresh();
      }, STATUS_REFRESH_INTERVAL_MS);
      return () => {
        clearInterval(handle);
      };
    }, [isSignedIn, refresh])
  );

  const handleManualRefresh = useCallback(async () => {
    const lifetime = lifetimeRef.current;
    setIsRefreshing(true);
    try {
      await onRefreshPreferences?.();
      if (!lifetime.active) return;
      if (diagnostics) void refreshDeviceConnection(diagnostics);
      if (isSignedIn) await Promise.resolve(onRequestSync());
      if (lifetime.active) await refresh();
    } finally {
      if (lifetime.active) {
        if (refreshTimeoutRef.current !== null) {
          clearTimeout(refreshTimeoutRef.current);
        }
        refreshTimeoutRef.current = setTimeout(async () => {
          try {
            await refresh();
          } finally {
            if (lifetime.active) setIsRefreshing(false);
          }
        }, 1500);
      }
    }
  }, [diagnostics, isSignedIn, onRefreshPreferences, onRequestSync, refresh]);

  const syncError = isSignedIn ? resolveErrorText(status) : 'None';
  const syncErrorCode = status?.authRequired ? 'AUTH_REQUIRED' : status?.cycleErrorCode;
  const errorText = formatErrorText(connection.lastError, syncError, syncErrorCode, preferenceError, now);
  const hasActiveError = syncError !== 'None' || Boolean(preferenceError) || connection.groupUnavailable;

  return (
    <FormSection testID={isSignedIn ? 'settings-sync-status-card' : 'settings-sync-signed-out-card'} title="Sync status">
      {isSignedIn ? <SyncStatusDetails status={status} /> :
        <StatePanel body="Sign in through Account to sync your training data." fill={false} />}

      {isSignedIn || diagnostics ? <NetworkStatusRow connection={diagnostics ? connection : null} status={status} /> : null}
      {isSignedIn
        ? <BackendRows userId={diagnostics?.userId} /> : null}
      {connection.lastAttemptAt === null ? null : <ValueRow divider label="Last Groups attempt"
        value={formatAge(connection.lastAttemptAt, now)} />}
      {(isSignedIn || preferenceError || connection.lastError) ? <ValueRow
        divider={Boolean(isSignedIn || diagnostics)}
        label="Last error"
        testID="settings-sync-status-error-row"
        tone={hasActiveError ? 'danger' : 'default'}
        value={errorText}
        valueTestID="settings-sync-status-error"
      /> : null}

      {isSignedIn && (status?.mergeReviewCount ?? 0) > 0 ? <ActionRow divider kind="navigate" label="Review changes"
        onPress={() => router.push(SETTINGS_SUB_PAGES.reviewChanges)} testID="settings-merge-review" /> : null}
      {(isSignedIn || preferenceError || diagnostics) ? <ActionRow
        accessibilityLabel={isRefreshing ? 'Refreshing data status…' : 'Refresh data and sync status'}
        divider
        disabled={isRefreshing}
        kind="act"
        label={isRefreshing ? 'Refreshing…' : 'Refresh'}
        onPress={() => { void handleManualRefresh(); }}
        testID="settings-sync-status-refresh-button"
      /> : null}
      {openConnectionLog ? <ActionRow divider label="Event log" onPress={openConnectionLog}
        testID="settings-connection-event-log-row" /> : null}
    </FormSection>
  );
}

function SyncStatusDetails({ status }: { status: SyncStatusSnapshot | null }) {
  const dateFormat = useDateFormat();
  return <>
    <ValueRow
      label="Last successful sync"
      testID="settings-sync-status-last-success-row"
      value={formatLastSuccess(status?.lastSuccessAtMs ?? null, dateFormat)}
      valueTestID="settings-sync-status-last-success"
    />
    <ValueRow
      divider
      label="Pending changes"
      testID="settings-sync-status-dirty-count-row"
      value={String(status?.dirtyCount ?? 0)}
      valueTestID="settings-sync-status-dirty-count"
    />
  </>;
}

function NetworkStatusRow({ connection, status }: {
  connection: ReturnType<typeof useConnectionDiagnostics>['snapshot'] | null;
  status: SyncStatusSnapshot | null;
}) {
  const networkState = connection?.device ?? status?.networkState ?? 'unknown';
  return <ValueRow
      divider
      label="Network"
      testID="settings-sync-status-network-row"
      value={connection ? formatDeviceConnection(networkState, connection.deviceSince) : NETWORK_LABELS[networkState]}
      valueIcon={networkState === 'offline' ? 'offline' : undefined}
      valueIconTestID="settings-sync-status-network-offline-glyph"
      valueTestID="settings-sync-status-network"
    />;
}

function formatErrorText(lastError: ConnectionError | null, syncError: string, syncErrorCode: string | undefined, preferenceError: string | null, now: number) {
  const age = lastError ? formatAge(lastError.at, now) : null;
  const matchingError = lastError?.source === 'sync' && lastError.code === syncErrorCode && syncError !== 'None';
  const recorded = lastError ? `${matchingError ? syncError : describeConnectionError(lastError)}\n${age}` : null;
  const current = !matchingError && syncError !== 'None' ? (recorded ? `Current sync · ${syncError}` : syncError) : null;
  return [recorded, current, preferenceError].filter(Boolean).join('\n') || 'None';
}

/**
 * Maps the snapshot's error fields to the one line the user sees. A pending
 * sign-in is its own message (retrying will not help — the user must sign in);
 * a cycle error shows its message; otherwise the latest cycle was clean.
 */
const resolveErrorText = (status: SyncStatusSnapshot | null): string => {
  if (status == null) {
    return 'None';
  }
  if (status.authRequired) {
    return 'Sign-in required';
  }
  if (status.errorMessage != null) {
    return status.errorMessage;
  }
  return 'None';
};
