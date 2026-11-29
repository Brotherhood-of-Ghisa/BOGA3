import { SwitchRow } from '@/components/ui';
import { describeGroupWriteError, type GroupSummary } from '@/src/groups';

import { SettingRowError } from './group-setting-rows';
import type { GroupDetailsWriter } from './use-group-details-writer';

/**
 * Owner/admin `Bodyweight calculations`: one press writes the switch alone onto
 * the newest group (`group_update`, online only, through the page's one
 * writer), then the group is read again. A failure leaves the switch where the
 * server has it.
 */
export function GroupBodyweightRow({ summary, writer, divider = false }: {
  summary: GroupSummary;
  writer: GroupDetailsWriter;
  divider?: boolean;
}) {
  const error = writer.errorFor('bodyweight');
  return (
    <>
      <SwitchRow
        density="list"
        disabled={writer.pending}
        divider={divider}
        label="Bodyweight calculations"
        onValueChange={(enabled) => void writer.write({ bodyweightCalculationsEnabled: enabled }, 'bodyweight')}
        testID="group-settings-bodyweight"
        value={summary.bodyweight_calculations_enabled}
      />
      <SettingRowError message={error ? describeGroupWriteError(error) : null} testID="group-settings-bodyweight-error" />
    </>
  );
}
