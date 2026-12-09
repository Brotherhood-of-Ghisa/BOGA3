import { useFocusEffect } from 'expo-router';
import { useCallback, useContext } from 'react';

import { ConnectionDiagnosticsContext, ConnectionReadVisibleContext } from '@/src/connectivity/context';
import type { ConnectionDiagnostics } from '@/src/connectivity/diagnostics';

import { toGroupApiError } from './api';

export function useGroupReadDiagnostics(userId: string | null) {
  const diagnostics = useContext(ConnectionDiagnosticsContext);
  return userId && diagnostics?.userId === userId ? diagnostics : null;
}

export async function trackGroupRead<T>(diagnostics: ConnectionDiagnostics | null, label: string, read: () => Promise<T>): Promise<T> {
  const finish = diagnostics?.startRead(label);
  try {
    const result = await read();
    finish?.();
    return result;
  } catch (error) {
    finish?.(toGroupApiError(error).code);
    throw error;
  }
}

export function useGroupReadRetry(diagnostics: ConnectionDiagnostics | null, refresh: (connectionChecked?: true) => Promise<void>,
  networkFailed: boolean, enabled: boolean) {
  const visible = useContext(ConnectionReadVisibleContext);
  useFocusEffect(useCallback(() => {
    if (!enabled || !visible) return;
    return diagnostics?.registerRead({ failed: networkFailed, retry: () => refresh(true) });
  }, [diagnostics, enabled, networkFailed, refresh, visible]));
}
