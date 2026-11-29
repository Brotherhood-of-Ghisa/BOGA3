import { View } from 'react-native';

import { ActionButton, ListRow, Notice, makeStyles, uiSpace } from '@/components/ui';
import type { GroupApiError } from '@/src/groups';

import { publicGroupReadError } from './group-state-view';

/**
 * A setting row that has nothing to show yet, inside the group page's settings
 * card: its label with `Loading…`, `Offline` or the read's failure and a Retry.
 */
export function SettingPendingRow({ label, offline, error, onRetry, divider = false, testID }: {
  label: string;
  offline: boolean;
  error: GroupApiError | null;
  onRetry: () => void;
  divider?: boolean;
  testID: string;
}) {
  const description = offline ? 'Offline' : error ? publicGroupReadError(error) : 'Loading…';
  return (
    <ListRow
      density="list"
      description={description}
      divider={divider}
      label={label}
      testID={testID}
      trailing={!offline && error ? (
        <ActionButton label="Retry" onPress={onRetry} size="compact" testID={`${testID}-retry`} variant="outline" />
      ) : undefined}
    />
  );
}

/** A setting write's failure, under its row inside the card: nothing changed. */
export function SettingRowError({ message, testID }: { message: string | null; testID: string }) {
  const styles = useStyles();
  if (!message) return null;
  return (
    <View style={styles.feedback}>
      <Notice icon="warning" live message={message} testID={testID} tone="danger" />
    </View>
  );
}

const useStyles = makeStyles(() => ({
  feedback: { paddingHorizontal: uiSpace.lg, paddingBottom: uiSpace.md },
}));
