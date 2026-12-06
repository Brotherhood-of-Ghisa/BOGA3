import { ActionButton, FormSection, Notice, SwitchRow } from '@/components/ui';
import {
  activityTypeLabel, disableHealthImport, enableHealthImport, importHealthActivitiesNow, useHealthImport,
  type HealthImportStatus,
} from '@/src/health-import';
import type { ExerciseDateFormat } from '@/src/preferences/model';
import { useDateFormat } from '@/src/preferences/hooks';
import { formatCompactDateTime } from '@/src/utils/local-time';

const sentLabel = (upserted: number): string =>
  upserted === 0 ? 'no new workouts' : `${upserted} workout${upserted === 1 ? '' : 's'} sent`;

/** The switch's status lines while on: the last sync's time and outcome, then the newest workout read. */
export const appleHealthStatus = (lastSync: HealthImportStatus | null, dateFormat: ExerciseDateFormat): string => {
  if (lastSync === null) return 'Not synced yet';
  const at = formatCompactDateTime(Date.parse(lastSync.at), dateFormat);
  const sync = lastSync.outcome === 'imported' ? `Last synced ${at} · ${sentLabel(lastSync.upserted)}` : `Last sync failed ${at}`;
  const workout = lastSync.newestWorkout;
  const last = workout === null
    ? 'Last workout read: none'
    : `Last workout read: ${activityTypeLabel(workout.activityType)}, ${formatCompactDateTime(Date.parse(workout.startedAt), dateFormat)}`;
  return `${sync}\n${last}`;
};

/**
 * Data & sync's Apple Health switch: the person's choice to import workouts
 * on this phone. iOS never says whether reading was allowed, so the switch
 * shows the choice only, never a verified connection. Shown on iPhone while
 * signed in; while on, a muted line gives the last sync's time and outcome
 * and the newest workout read. A failure is a Notice with Retry (the import
 * again, or the permission sheet when turning on failed) until one succeeds.
 */
export function AppleHealthSection() {
  const health = useHealthImport();
  const dateFormat = useDateFormat();
  if (!health.supported || !health.signedIn) return null;
  return (
    <>
      <FormSection testID="settings-health" title="Health">
        <SwitchRow
          density="list"
          {...(health.enabled ? { description: appleHealthStatus(health.lastSync, dateFormat) } : {})}
          disabled={health.enabling}
          label="Apple Health"
          onValueChange={(next) => {
            if (next) void enableHealthImport();
            else disableHealthImport();
          }}
          testID="settings-apple-health"
          value={health.enabled}
        />
      </FormSection>
      {health.error ? (
        <Notice
          action={<ActionButton disabled={health.busy || health.enabling} label="Retry" onPress={() => void (health.enabled ? importHealthActivitiesNow() : enableHealthImport())} variant="text" />}
          icon="warning" live message={health.error} testID="settings-apple-health-error" tone="danger" />
      ) : null}
    </>
  );
}
