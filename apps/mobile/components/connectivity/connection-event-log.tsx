import { useState } from 'react';
import { ScrollView } from 'react-native';

import { Icon, ListRow, ValueRow, makeStyles } from '@/components/ui';
import { BACKEND_NAME, type BackendEvent } from '@/src/connectivity/backend-status';
import { CONNECTION_EVENT_LIMIT, type ConnectionEvent } from '@/src/connectivity/diagnostics';
import { useDateFormat } from '@/src/preferences/hooks';
import { formatLocalDateTime } from '@/src/utils/local-time';

import { describeConnectionError } from './connection-summary';

function backendTitle(data: BackendEvent) {
  switch (data.change) {
    case 'paused': return BACKEND_NAME[data.backend] + ' access paused';
    case 'resumed': return BACKEND_NAME[data.backend] + ' access restored';
    case 'switched': return data.backend === 'atlas' ? 'Returned to Atlas NAS' : 'Switched to Frankfurt';
    case 'recovered': return 'Recovered ' + data.count + (data.count === 1 ? ' workout' : ' workouts');
  }
}

function syncTitle(outcome: string) {
  switch (outcome) {
    case 'converged': return 'Sync completed';
    case 'auth-required': return 'Sync needs sign-in';
    case 'update-required': return 'Sync needs an update';
    default: return 'Sync failed';
  }
}

export function ConnectionEventLog({ events }: { events: readonly ConnectionEvent[] }) {
  const styles = useStyles();
  const [expanded, setExpanded] = useState<number | null>(null);
  return (
    <ScrollView style={styles.scroll} testID="connection-event-log">
      <ListRow label={`${events.length} recent events · ${CONNECTION_EVENT_LIMIT} max`} divider={false} />
      {events.length === 0 ? <ListRow label="No connection events yet" /> : null}
      {events.map(event => <EventRow key={event.id} event={event} open={expanded === event.id}
        onToggle={() => setExpanded(expanded === event.id ? null : event.id)} />)}
    </ScrollView>
  );
}

function EventRow({ event, open, onToggle }: { event: ConnectionEvent; open: boolean; onToggle: () => void }) {
  const dateFormat = useDateFormat();
  const time = `${formatLocalDateTime(event.at, dateFormat)}:${String(new Date(event.at).getSeconds()).padStart(2, '0')}`;
  if (event.kind === 'backend') {
    return <ListRow label={backendTitle(event.data)} description={time} />;
  }
  if (event.kind === 'connection') {
    return <ListRow label={event.state === 'online' ? 'Connected' : 'Disconnected'} description={time} />;
  }
  if (event.kind === 'error') return <ListRow label={describeConnectionError(event.error)}
    description={event.operation ? `${time} · ${event.operation}` : time} />;
  const { data } = event;
  const title = syncTitle(data.outcome);
  const detail = data.backend ? time + ' · ' + BACKEND_NAME[data.backend] : time;
  const code = data.errorCode ?? (data.outcome === 'auth-required' ? 'AUTH_REQUIRED' : null);
  const error = data.errorMessage && code ? `${data.errorMessage} (${code})` : code;
  return <>
    <ListRow label={title} description={detail} accessibilityLabel={`${title}, ${detail}`}
      expanded={open} onPress={onToggle} testID={`connection-sync-event-${event.id}`}
      trailing={<Icon name={open ? 'chevron-up' : 'chevron-down'} size="sm" colorRole="inkMuted" />} />
    {open ? <>
      <ValueRow label="Rows sent" value={String(data.pushed)} testID={`connection-sync-event-${event.id}-sent`} />
      <ValueRow label="Rows received" value={String(data.pulled)} />
      <ValueRow label="Duration" value={`${data.durationMs} ms`} />
      {error ? <ValueRow label="Error" value={error} /> : null}
    </> : null}
  </>;
}

const useStyles = makeStyles(() => ({ scroll: { flexGrow: 0 } }));
