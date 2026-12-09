import NetInfo, { type NetInfoState } from '@react-native-community/netinfo';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ActionButton, Card, Icon, IconButton, ListRow, Sheet, makeStyles, uiGeometry, uiSpace, useUiText } from '@/components/ui';
import type { ConnectionDiagnostics, DeviceConnection } from '@/src/connectivity/diagnostics';

const DEVICE_LABEL: Record<DeviceConnection, string> = { online: 'Online', offline: 'Offline', unknown: 'Unknown' };

function deviceConnection(state: NetInfoState): DeviceConnection {
  if (state.isConnected === null) return 'unknown';
  return state.isConnected ? 'online' : 'offline';
}

function useDeviceConnection(diagnostics: ConnectionDiagnostics) {
  const current = useRef<DeviceConnection>('unknown');
  const wasOffline = useRef(false);
  const [device, setDevice] = useState<DeviceConnection>('unknown');
  useEffect(() => NetInfo.addEventListener(state => {
    const next = deviceConnection(state);
    if (current.current === next) return;
    const reconnected = wasOffline.current && next === 'online';
    if (next !== 'unknown') wasOffline.current = next === 'offline';
    current.current = next;
    setDevice(next);
    diagnostics.log(`Device network · ${DEVICE_LABEL[next]}`);
    if (reconnected) void diagnostics.retryReads();
  }), [diagnostics]);
  return device;
}

function useRetryConnection(diagnostics: ConnectionDiagnostics) {
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const pending = useRef(false);

  async function retry() {
    if (pending.current) return;
    pending.current = true;
    setChecking(true);
    setResult(null);
    diagnostics.log('Retry requested');
    try {
      const checked = deviceConnection(await NetInfo.refresh());
      if (checked === 'offline') {
        diagnostics.log('Retry paused · Device offline');
        setResult('The device is still offline.');
        return;
      }
      if (checked === 'unknown') {
        diagnostics.log('Retry paused · Device connection unknown');
        setResult('The device connection is unknown. Try again.');
        return;
      }
      const count = await diagnostics.retryReads();
      setResult(count ? 'Group refresh finished.' : 'Connection check finished.');
    } catch {
      diagnostics.log('Device connection check failed');
      setResult('Couldn’t check the device connection. Try again.');
    } finally {
      pending.current = false;
      setChecking(false);
    }
  }

  return { checking, result, retry };
}

function LastAttempt({ timestamp }: { timestamp: number | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (timestamp === null) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [timestamp]);
  const seconds = timestamp === null ? null : Math.max(0, Math.floor((now - timestamp) / 1000));
  return <ListRow divider={false} label="Last Groups attempt" description={seconds === null ? 'No attempts yet' : `${seconds} ${seconds === 1 ? 'second' : 'seconds'} ago`} />;
}

function ConnectionSheet({ diagnostics, device, onDismiss }: {
  diagnostics: ConnectionDiagnostics;
  device: DeviceConnection;
  onDismiss: () => void;
}) {
  const styles = useStyles();
  const text = useUiText();
  const [showLog, setShowLog] = useState(false);
  const { events, lastAttemptAt, lastError } = useSyncExternalStore(diagnostics.subscribe, diagnostics.getSnapshot);
  const { checking, result, retry } = useRetryConnection(diagnostics);
  const error = lastError === 'NETWORK' ? 'Couldn’t reach Groups (NETWORK)' : lastError ?? 'No errors recorded';

  return (
    <Sheet visible title={showLog ? 'Connection event log' : 'Connection status'}
      dismissLabel="Dismiss connection status" onDismiss={onDismiss} testID="connection-status-sheet"
      headerLeading={showLog ? <IconButton name="chevron-left" accessibilityLabel="Back to connection status"
        onPress={() => setShowLog(false)} /> : undefined}>
      {showLog ? (
        <ScrollView style={styles.scroll}>
          {events.length ? events.map(event =>
            <ListRow key={event.id} label={event.label} description={new Date(event.at).toLocaleTimeString(undefined, { hourCycle: 'h23' })} />
          ) : <ListRow divider={false} label="No connection events yet" />}
        </ScrollView>
      ) : <>
        <ScrollView style={styles.scroll}>
          <ListRow divider={false} label="Device network" description={DEVICE_LABEL[device]} />
          <LastAttempt timestamp={lastAttemptAt} />
          <ListRow label="Last Groups error" description={error} />
          <ListRow label="Event log" onPress={() => setShowLog(true)}
            trailing={<Icon name="chevron-right" colorRole="inkMuted" size="sm" />} />
        </ScrollView>
        <View style={styles.actions}>
          {result ? <Text allowFontScaling={false} accessibilityLiveRegion="polite" style={text.meta}>{result}</Text> : null}
          <ActionButton disabled={checking} label={checking ? 'Checking…' : 'Retry'} variant="primary"
            onPress={() => { void retry(); }} testID="connection-retry" />
        </View>
      </>}
    </Sheet>
  );
}

/** One status card in the app frame, with the visible route kept mounted during diagnostics. */
export function ConnectionStatus({ diagnostics }: { diagnostics: ConnectionDiagnostics }) {
  const styles = useStyles();
  const text = useUiText();
  const insets = useSafeAreaInsets();
  const device = useDeviceConnection(diagnostics);
  const { groupUnavailable } = useSyncExternalStore(diagnostics.subscribe, diagnostics.getSnapshot);
  const [open, setOpen] = useState(false);
  const message = device === 'offline' ? 'Offline' : groupUnavailable ? 'Can’t reach Groups' : null;

  return <>
    {message ? <View style={[styles.frame, { paddingBottom: Math.max(uiSpace.sm, insets.bottom) }]}
      accessibilityLiveRegion="polite">
      <Card accessibilityLabel={`${message}. Open connection status`} onPress={() => setOpen(true)}
        style={styles.card} testID="connection-status-card">
        <Icon name="offline" colorRole="inkMuted" size="sm" />
        <Text allowFontScaling={false} style={[text.bodyStrong, styles.label]}>{message}</Text>
        <Icon name="chevron-right" colorRole="inkMuted" size="sm" />
      </Card>
    </View> : null}
    {open ? <ConnectionSheet diagnostics={diagnostics} device={device} onDismiss={() => setOpen(false)} /> : null}
  </>;
}

const useStyles = makeStyles(roles => ({
  frame: { paddingHorizontal: uiSpace.lg, paddingTop: uiSpace.xs, backgroundColor: roles.paper },
  card: { flexDirection: 'row', alignItems: 'center', gap: uiSpace.sm, paddingHorizontal: uiSpace.md, minHeight: uiGeometry.tapTarget },
  label: { flex: 1 },
  scroll: { flexGrow: 0 },
  actions: { gap: uiSpace.sm, paddingTop: uiSpace.sm, paddingHorizontal: uiSpace.lg },
}));
