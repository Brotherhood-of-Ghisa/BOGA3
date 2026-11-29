import { useRouter } from 'expo-router';
import { Alert, Text } from 'react-native';

import { IconButton, ListRow, useUiText, useUiTextTone } from '@/components/ui';
import {
  GROUP_ROLE_LABELS,
  OWNER_LEAVE_NOTICE,
  canLeaveGroup,
  describeGroupWriteError,
  evictGroupFromDevice,
  leaveGroup,
  useGroupAction,
  type GroupSummary,
} from '@/src/groups';

import { SettingRowError } from './group-setting-rows';

/**
 * `Your membership`: my role on the row and, for anyone but the owner, a small
 * square Leave (danger) at its end. Leave confirms first; on success the group
 * leaves this device and the app returns to the Groups tab. The owner gets the
 * transfer notice instead of the button.
 */
export function GroupMembershipRow({ summary, divider = false }: { summary: GroupSummary; divider?: boolean }) {
  const router = useRouter();
  const text = useUiText();
  const tone = useUiTextTone();
  const leave = useGroupAction(leaveGroup);
  const canLeave = canLeaveGroup(summary.my_role);

  const performLeave = async () => {
    const result = await leave.run(summary.group_id);
    if (!result.ok) return;
    await evictGroupFromDevice(summary.group_id);
    // Back to the Groups tab, whose focus refresh drops this group from the chips and Manage groups.
    router.dismissTo('/groups');
  };
  const confirmLeave = () => {
    Alert.alert(`Leave ${summary.name}?`, "You'll stop seeing its stream. Sessions you already shared stay in the group.", [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Leave', style: 'destructive', onPress: () => void performLeave() },
    ]);
  };

  return (
    <>
      <ListRow
        density="list"
        description={canLeave ? undefined : `${OWNER_LEAVE_NOTICE}. Open Members to make someone else the owner.`}
        divider={divider}
        label="Your membership"
        meta={
          <Text allowFontScaling={false} style={[text.body, tone.muted]} testID="group-membership-role">
            {GROUP_ROLE_LABELS[summary.my_role]}
          </Text>
        }
        testID="group-membership-row"
        trailing={canLeave ? (
          <IconButton
            accessibilityHint="Asks before you leave"
            accessibilityLabel={`Leave ${summary.name}`}
            disabled={leave.pending}
            framed
            name="leave"
            onPress={confirmLeave}
            testID="group-membership-leave-button"
            tone="danger"
          />
        ) : undefined}
      />
      <SettingRowError message={leave.error ? describeGroupWriteError(leave.error) : null} testID="group-membership-leave-error" />
    </>
  );
}
