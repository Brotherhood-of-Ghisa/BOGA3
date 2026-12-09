import { useContext, useEffect, useState, useSyncExternalStore } from 'react';

import { ConnectionDiagnosticsContext } from '@/src/connectivity/context';
import { EMPTY_CONNECTION_DIAGNOSTICS, type ConnectionError, type DeviceConnection } from '@/src/connectivity/diagnostics';
import { formatClockTime } from '@/src/utils/local-time';

const EMPTY_SNAPSHOT = () => EMPTY_CONNECTION_DIAGNOSTICS;
const NO_SUBSCRIPTION = () => () => undefined;
const DEVICE_LABEL: Record<DeviceConnection, string> = { online: 'Online', offline: 'Offline', unknown: 'Checking…' };
const SOURCE_LABEL: Record<ConnectionError['source'], string> = { device: 'Device', groups: 'Groups', sync: 'Sync' };

export function useConnectionDiagnostics() {
  const diagnostics = useContext(ConnectionDiagnosticsContext);
  const snapshot = useSyncExternalStore(diagnostics?.subscribe ?? NO_SUBSCRIPTION, diagnostics?.getSnapshot ?? EMPTY_SNAPSHOT);
  return { diagnostics, snapshot };
}

export function useConnectionClock(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

export function formatAge(timestamp: number, now: number) {
  const seconds = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (seconds < 60) return `${seconds} ${seconds === 1 ? 'second' : 'seconds'} ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  const days = Math.floor(hours / 24);
  return `${days} ${days === 1 ? 'day' : 'days'} ago`;
}

export function formatDeviceConnection(device: DeviceConnection, since: number | null) {
  const label = DEVICE_LABEL[device];
  return since === null ? label : `${label} · since ${formatClockTime(since)}`;
}

export function describeConnectionError(error: ConnectionError) {
  return `${SOURCE_LABEL[error.source]} · ${error.code}`;
}
