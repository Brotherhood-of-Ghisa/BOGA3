import { useSyncExternalStore } from 'react';

import { formatAge, useConnectionClock } from '@/components/connectivity/connection-summary';
import { ValueRow } from '@/components/ui';
import { getAtlasBackendStatus } from '@/src/auth/supabase';
import { backendProfile } from '@/src/config/atlas';
import { BACKEND_NAME, type BackendStatus } from '@/src/connectivity/backend-status';
import { useDateFormat } from '@/src/preferences/hooks';
import { formatLocalDateTime } from '@/src/utils/local-time';

export function BackendRows({ userId }: { userId?: string | null }) {
  const profile = backendProfile();
  if (profile.mode === 'direct') return null;
  if (profile.mode === 'fixed') {
    return <ValueRow divider label="Active backend" value={BACKEND_NAME.atlas} testID="settings-active-backend" />;
  }
  const status = getAtlasBackendStatus();
  if (!status || status.owner !== userId) return null;
  return <RecoveryRows status={status} />;
}

function RecoveryRows({ status }: { status: BackendStatus }) {
  const { active, expires, verifiedAt, switchedAt } = useSyncExternalStore(status.subscribe, status.getSnapshot);
  const now = useConnectionClock(verifiedAt !== null);
  const dateFormat = useDateFormat();
  const backend = active && now < expires ? active : null;
  const lastSwitch = switchedAt === null ? 'None'
    : formatLocalDateTime(switchedAt, dateFormat) + ':' + String(new Date(switchedAt).getSeconds()).padStart(2, '0');
  return <>
    <ValueRow divider label="Active backend" testID="settings-active-backend"
      value={backend ? BACKEND_NAME[backend] : 'Awaiting verification'} />
    <ValueRow divider label="Standby" testID="settings-standby"
      value={backend === 'atlas' ? BACKEND_NAME.frankfurt : backend ? 'None' : 'Unverified'} />
    <ValueRow divider label="Last verified" testID="settings-last-verified"
      value={verifiedAt === null ? 'Never' : formatAge(verifiedAt, now)} />
    <ValueRow divider label="Last switch" testID="settings-last-switch" value={lastSwitch} />
  </>;
}
