import { SwitchRow } from '@/components/ui';
import { describeGroupWriteError, updateGroup, useGroupAction, type GroupSummary } from '@/src/groups';

import { SettingRowError } from './group-setting-rows';

/**
 * Owner/admin `Bodyweight calculations`: one press writes the group's switch
 * (`group_update`, online only) with its saved name and description, then the
 * group is read again. A failure leaves the switch where the server has it.
 */
export function GroupBodyweightRow({ summary, onSaved, divider = false }: {
  summary: GroupSummary;
  onSaved: () => Promise<void>;
  divider?: boolean;
}) {
  const update = useGroupAction((enabled: boolean) => updateGroup(summary.group_id, {
    name: summary.name, description: summary.description, bodyweightCalculationsEnabled: enabled,
  }));
  const change = async (enabled: boolean) => {
    const result = await update.run(enabled);
    if (result.ok || result.error.code === 'FORBIDDEN') await onSaved();
  };
  return (
    <>
      <SwitchRow
        density="list"
        disabled={update.pending}
        divider={divider}
        label="Bodyweight calculations"
        onValueChange={(enabled) => void change(enabled)}
        testID="group-settings-bodyweight"
        value={summary.bodyweight_calculations_enabled}
      />
      <SettingRowError message={update.error ? describeGroupWriteError(update.error) : null} testID="group-settings-bodyweight-error" />
    </>
  );
}
