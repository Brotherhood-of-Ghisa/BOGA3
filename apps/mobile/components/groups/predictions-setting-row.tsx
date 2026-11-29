import { SwitchRow } from '@/components/ui';
import { describeGroupWriteError } from '@/src/groups';
import { setPredictionSetting } from '@/src/groups/api';
import { useGroupAction } from '@/src/groups/use-group-action';
import { usePredictionSetting } from '@/src/groups/use-predictions';

import { SettingPendingRow, SettingRowError } from './group-setting-rows';

/**
 * The group page's `Predictions` row for owners and admins, a row of its
 * settings card: an online write through the setting RPC, read back after it.
 */
export function PredictionsSettingRow({ groupId, userId, divider = false }: { groupId: string; userId: string; divider?: boolean }) {
  const setting = usePredictionSetting(groupId, userId);
  const action = useGroupAction((enabled: boolean) => setPredictionSetting(groupId, enabled));
  const change = async (enabled: boolean) => {
    const result = await action.run(enabled);
    if (result.ok || result.error.code === 'FORBIDDEN' || result.error.code === 'CONFLICT') await setting.refresh();
  };
  if (!setting.data) {
    return <SettingPendingRow divider={divider} error={setting.error} label="Predictions" offline={setting.offline}
      onRetry={() => void setting.refresh()} testID="group-settings-predictions-status" />;
  }
  return (
    <>
      <SwitchRow density="list" disabled={action.pending} divider={divider} label="Predictions" onValueChange={enabled => void change(enabled)}
        testID="group-settings-predictions" value={setting.data.enabled} />
      <SettingRowError message={action.error ? describeGroupWriteError(action.error) : null} testID="group-settings-predictions-error" />
    </>
  );
}
