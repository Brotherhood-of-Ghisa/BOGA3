import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ActionButton, Card, Icon, IconButton, ListRow, Sheet, makeStyles, uiGeometry, uiSpace, useUiText } from '@/components/ui';
import { ConnectionDiagnosticsContext } from '@/src/connectivity/context';
import { refreshDeviceConnection, watchDeviceConnection } from '@/src/connectivity/device';
import type { ConnectionDiagnostics } from '@/src/connectivity/diagnostics';
import { subscribeToSyncEvents } from '@/src/connectivity/sync-events';

import { ConnectionEventLog } from './connection-event-log';
import { OpenConnectionLogContext } from './connection-status-context';
import { describeConnectionError, formatAge, formatDeviceConnection, useConnectionClock } from './connection-summary';

type ConnectionView = 'summary' | 'log';

function useRetryConnection(diagnostics: ConnectionDiagnostics) {
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const pending = useRef(false);

  async function retry() {
    if (pending.current) return;
    pending.current = true;
    setChecking(true);
    setResult(null);
    try {
      const checked = await refreshDeviceConnection(diagnostics);
      if (checked === 'offline') {
        setResult('The device is still offline.');
        return;
      }
      if (checked === 'unknown') {
        setResult('The device connection is unknown. Try again.');
        return;
      }
      const count = await diagnostics.retryReads();
      setResult(count ? 'Group refresh finished.' : 'Connection check finished.');
    } finally {
      pending.current = false;
      setChecking(false);
    }
  }

  return { checking, result, retry };
}

function ConnectionSheet({ diagnostics, initialView, onDismiss }: {
  diagnostics: ConnectionDiagnostics;
  initialView: ConnectionView;
  onDismiss: () => void;
}) {
  const [view, setView] = useState(initialView);
  const snapshot = useSyncExternalStore(diagnostics.subscribe, diagnostics.getSnapshot);
  const retryState = useRetryConnection(diagnostics);
  const showLog = view === 'log';
  return (
    <Sheet visible title={showLog ? 'Connection event log' : 'Connection status'}
      dismissLabel="Dismiss connection diagnostics" onDismiss={onDismiss} testID="connection-status-sheet"
      headerLeading={showLog && initialView === 'summary' ? (
        <IconButton name="chevron-left" accessibilityLabel="Back to connection status" onPress={() => setView('summary')} />
      ) : undefined}>
      {showLog ? <ConnectionEventLog events={snapshot.events} /> : (
        <ConnectionOverview retryState={retryState} snapshot={snapshot} onOpenLog={() => setView('log')} />
      )}
    </Sheet>
  );
}

function ConnectionOverview({ retryState, snapshot, onOpenLog }: {
  retryState: ReturnType<typeof useRetryConnection>;
  snapshot: ReturnType<ConnectionDiagnostics['getSnapshot']>;
  onOpenLog: () => void;
}) {
  const styles = useStyles();
  const text = useUiText();
  const { checking, result, retry } = retryState;
  const { device, deviceSince, lastAttemptAt, lastError } = snapshot;
  const now = useConnectionClock(lastAttemptAt !== null || lastError !== null);
  const error = lastError ? `${describeConnectionError(lastError)} · ${formatAge(lastError.at, now)}` : 'No errors recorded';
  return <>
    <ScrollView style={styles.scroll}>
      <ListRow divider={false} label="Device network" description={formatDeviceConnection(device, deviceSince)} />
      <ListRow label="Last Groups attempt" description={lastAttemptAt === null ? 'No attempts yet' : formatAge(lastAttemptAt, now)} />
      <ListRow label="Last error" description={error} />
      <ListRow label="Event log" onPress={onOpenLog} trailing={<Icon name="chevron-right" colorRole="inkMuted" size="sm" />} />
    </ScrollView>
    <View style={styles.actions}>
      {result ? <Text allowFontScaling={false} accessibilityLiveRegion="polite" style={text.meta}>{result}</Text> : null}
      <ActionButton disabled={checking} label={checking ? 'Checking…' : 'Retry'} variant="primary"
        onPress={() => { void retry(); }} testID="connection-retry" />
    </View>
  </>;
}

/** Settings shows the summary inline and opens this host's shared event log. */
export function ConnectionStatus({ diagnostics, enabled = true, children }: {
  diagnostics: ConnectionDiagnostics;
  enabled?: boolean;
  children?: ReactNode;
}) {
  const [opened, setOpened] = useState<{ view: ConnectionView; diagnostics: ConnectionDiagnostics } | null>(null);
  const openLog = useCallback(() => setOpened({ view: 'log', diagnostics }), [diagnostics]);
  const openSummary = useCallback(() => setOpened({ view: 'summary', diagnostics }), [diagnostics]);
  const close = useCallback(() => setOpened(null), []);

  useEffect(() => watchDeviceConnection(diagnostics), [diagnostics]);
  useEffect(() => {
    if (!diagnostics.userId) return;
    return subscribeToSyncEvents(diagnostics.userId, diagnostics.reportSync, diagnostics.reportBackend);
  }, [diagnostics]);

  return (
    <ConnectionDiagnosticsContext.Provider value={diagnostics}>
      <OpenConnectionLogContext.Provider value={enabled ? openLog : null}>
        {children}
        {enabled ? <ConnectionStatusOverlay key={diagnostics.userId} diagnostics={diagnostics}
          view={opened?.diagnostics === diagnostics ? opened.view : null} onOpen={openSummary} onClose={close} /> : null}
      </OpenConnectionLogContext.Provider>
    </ConnectionDiagnosticsContext.Provider>
  );
}

function ConnectionStatusOverlay({ diagnostics, view, onOpen, onClose }: {
  diagnostics: ConnectionDiagnostics;
  view: ConnectionView | null;
  onOpen: () => void;
  onClose: () => void;
}) {
  const styles = useStyles();
  const text = useUiText();
  const insets = useSafeAreaInsets();
  const { device, groupUnavailable } = useSyncExternalStore(diagnostics.subscribe, diagnostics.getSnapshot);
  const message = device === 'offline' ? 'Offline' : groupUnavailable ? 'Can’t reach Groups' : null;

  return <>
    {message ? <View style={[styles.frame, { paddingBottom: Math.max(uiSpace.sm, insets.bottom) }]}
      accessibilityLiveRegion="polite">
      <Card accessibilityLabel={`${message}. Open connection status`} onPress={onOpen}
        style={styles.card} testID="connection-status-card">
        <Icon name="offline" colorRole="inkMuted" size="sm" />
        <Text allowFontScaling={false} style={[text.bodyStrong, styles.label]}>{message}</Text>
        <Icon name="chevron-right" colorRole="inkMuted" size="sm" />
      </Card>
    </View> : null}
    {view ? <ConnectionSheet key={view} initialView={view} diagnostics={diagnostics} onDismiss={onClose} /> : null}
  </>;
}

const useStyles = makeStyles(roles => ({
  frame: { paddingHorizontal: uiSpace.lg, paddingTop: uiSpace.xs, backgroundColor: roles.paper },
  card: { flexDirection: 'row', alignItems: 'center', gap: uiSpace.sm, paddingHorizontal: uiSpace.md, minHeight: uiGeometry.tapTarget },
  label: { flex: 1 },
  scroll: { flexGrow: 0 },
  actions: { gap: uiSpace.sm, paddingTop: uiSpace.sm, paddingHorizontal: uiSpace.lg },
}));
