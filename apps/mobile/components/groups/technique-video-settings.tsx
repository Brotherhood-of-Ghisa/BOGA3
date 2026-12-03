import { SwitchRow } from '@/components/ui';
import { bootstrapLocalDataLayer } from '@/src/data/bootstrap';
import { describeGroupWriteError, groupCacheKeys, useGroupAction, writeGroupCache } from '@/src/groups';
import { setTechniqueVideoSettings } from '@/src/groups/api';
import { useTechniqueVideoSettings } from '@/src/groups/use-technique-videos';

import { useTechniqueVideo } from '../technique-video/playback-context';
import { SettingPendingRow, SettingRowError } from './group-setting-rows';

export function TechniqueVideoSettingRow({ groupId, userId }: { groupId: string; userId: string }) {
  const settings = useTechniqueVideoSettings(groupId, userId);
  const playback = useTechniqueVideo();
  const writer = useGroupAction(async (enabled: boolean) => {
    const result = await setTechniqueVideoSettings(groupId, enabled);
    if (!result.enabled) playback?.stop?.(groupId);
    try {
      const database = await bootstrapLocalDataLayer();
      writeGroupCache(database, { userId, cacheKey: groupCacheKeys.techniqueSettings(groupId),
        payload: result, fetchedAtMs: Date.now() });
    } catch { /* The resource below reads the confirmed setting again. */ }
    await settings.refreshAfterWrite().completed;
    return result;
  });

  if (!settings.data) {
    return <SettingPendingRow divider error={settings.error} label="Technique videos" offline={settings.offline}
      onRetry={() => void settings.refresh()} testID="group-technique-settings-status" />;
  }

  return (
    <>
      <SwitchRow density="list" disabled={settings.offline || writer.pending} divider label="Technique videos"
        onValueChange={enabled => void writer.run(enabled)} testID="group-technique-settings-toggle" value={settings.data.enabled} />
      <SettingRowError message={writer.error ? describeGroupWriteError(writer.error) : null} testID="group-technique-settings-error" />
    </>
  );
}
