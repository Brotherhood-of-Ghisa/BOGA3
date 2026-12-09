import NetInfo, { type NetInfoState } from '@react-native-community/netinfo';

import type { ConnectionDiagnostics, DeviceConnection } from './diagnostics';

let pendingDeviceCheck: Promise<DeviceConnection> | null = null;

function deviceConnection(state: NetInfoState): DeviceConnection {
  if (state.isConnected === null) return 'unknown';
  return state.isConnected ? 'online' : 'offline';
}

export function watchDeviceConnection(diagnostics: ConnectionDiagnostics) {
  return NetInfo.addEventListener(state => {
    if (diagnostics.setDevice(deviceConnection(state))) void diagnostics.retryReads();
  });
}

export async function refreshDeviceConnection(diagnostics: ConnectionDiagnostics): Promise<DeviceConnection> {
  try {
    // Share a native check if the user opens the footer after a Settings refresh.
    pendingDeviceCheck ??= NetInfo.refresh().then(deviceConnection).finally(() => { pendingDeviceCheck = null; });
    const device = await pendingDeviceCheck;
    diagnostics.setDevice(device);
    return device;
  } catch {
    diagnostics.reportError('device', 'CHECK_FAILED');
    return 'unknown';
  }
}
