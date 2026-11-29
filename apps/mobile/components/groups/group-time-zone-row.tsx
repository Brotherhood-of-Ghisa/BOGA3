import { useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';

import { ChoiceRow, Icon, ListRow, SearchField, Sheet, ValueRow, uiSpace } from '@/components/ui';
import { setCoWCalendar } from '@/src/groups/api';
import { deviceTimeZone, timeZoneChoices } from '@/src/groups/time-zones';
import { useCoWCalendar } from '@/src/groups/use-cow-calendar';
import { useGroupAction } from '@/src/groups/use-group-action';
import { GROUP_OFFLINE_ACTION_MESSAGE } from '@/src/groups';

import { SettingPendingRow, SettingRowError } from './group-setting-rows';

/**
 * The group calendar's `Time zone` ([[groups.cow-calendar]]): every member reads
 * it; an owner or admin taps the row for a searchable sheet of IANA zones, the
 * device's first. Picking one writes the calendar against the revision it read
 * (online only) and closes the sheet; it never moves a published CoW. A refusal
 * re-reads the calendar (`CONFLICT`) or the group (`FORBIDDEN`, `NOT_FOUND`).
 */
export function GroupTimeZoneRow({ groupId, userId, canEdit, onAccessChange, divider = false }: {
  groupId: string;
  userId: string;
  canEdit: boolean;
  onAccessChange: () => void;
  divider?: boolean;
}) {
  const calendar = useCoWCalendar(groupId, userId);
  const [open, setOpen] = useState(false);
  const action = useGroupAction((revision: number, timeZone: string) => setCoWCalendar(groupId, revision, timeZone));
  const page = calendar.firstPage;
  if (!page) {
    return <SettingPendingRow divider={divider} error={calendar.error} label="Time zone" offline={calendar.offline}
      onRetry={() => void calendar.refresh()} testID="group-settings-time-zone-status" />;
  }
  const current = page.time_zone;
  const choose = async (zone: string) => {
    if (action.pending) return;
    if (zone === current) { setOpen(false); return; }
    const result = await action.run(page.revision, zone);
    if (result.ok) { setOpen(false); await calendar.refresh(); return; }
    if (result.error.code === 'CONFLICT') await calendar.refresh();
    else if (result.error.code === 'FORBIDDEN' || result.error.code === 'NOT_FOUND') { setOpen(false); onAccessChange(); }
  };
  const errorMessage = !action.error ? null
    : action.offline || action.error.code === 'NETWORK' ? GROUP_OFFLINE_ACTION_MESSAGE
      : action.error.code === 'CONFLICT' ? 'The time zone changed while you were choosing. Pick again.'
        : 'Couldn’t save the time zone. Try again.';
  if (!canEdit) {
    return <ValueRow divider={divider} label="Time zone" testID="group-settings-time-zone" value={current ?? 'Not set'} />;
  }
  return (
    <>
      <ChoiceRow
        accessibilityLabel={`Time zone, ${current ?? 'not set'}`}
        divider={divider}
        label="Time zone"
        onPress={() => { action.reset(); setOpen(true); }}
        placeholder="Not set"
        testID="group-settings-time-zone"
        value={current}
      />
      <TimeZoneSheet
        current={current}
        errorMessage={errorMessage}
        onChoose={(zone) => void choose(zone)}
        onDismiss={() => { if (!action.pending) setOpen(false); }}
        pending={action.pending}
        visible={open}
      />
    </>
  );
}

function TimeZoneSheet({ visible, current, pending, errorMessage, onChoose, onDismiss }: {
  visible: boolean;
  current: string | null;
  pending: boolean;
  errorMessage: string | null;
  onChoose: (zone: string) => void;
  onDismiss: () => void;
}) {
  const [query, setQuery] = useState('');
  const zones = timeZoneChoices(query, deviceTimeZone());
  return (
    <Sheet dismissLabel="Dismiss time zones" keyboardAvoiding onDismiss={onDismiss} onDismissed={() => setQuery('')}
      testID="group-time-zone-sheet" title="Time zone" visible={visible}>
      <View style={styles.search}>
        <SearchField accessibilityLabel="Search time zones" autoCapitalize="none" autoCorrect={false}
          onChangeText={setQuery} placeholder="Search time zones" testID="group-time-zone-search" value={query} />
      </View>
      <SettingRowError message={errorMessage} testID="group-time-zone-error" />
      <FlatList
        data={zones}
        initialNumToRender={20}
        keyboardShouldPersistTaps="handled"
        keyExtractor={(zone) => zone}
        ListEmptyComponent={<ListRow density="list" description="No zone matches." label="Nothing found" testID="group-time-zone-empty" />}
        renderItem={({ item, index }) => (
          <ListRow
            accessibilityLabel={item}
            checked={item === current}
            density="list"
            disabled={pending}
            divider={index > 0}
            label={item.replace(/_/g, ' ')}
            onPress={() => onChoose(item)}
            selected={item === current}
            testID={`group-time-zone-option-${item}`}
            trailing={item === current ? <Icon colorRole="accent" name="check" /> : undefined}
          />
        )}
        style={styles.list}
        testID="group-time-zone-list"
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  search: { paddingHorizontal: uiSpace.lg, paddingBottom: uiSpace.sm },
  list: { flexShrink: 1 },
});
