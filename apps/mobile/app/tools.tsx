import { useRouter } from 'expo-router';
import { Platform } from 'react-native';

import { TabOwnedPage } from '@/components/navigation/tab-owned-page';
import { ToolTimerRow } from '@/components/session-recorder/tool-timer-row';
import { Card, Icon, ListRow, ScreenScroll } from '@/components/ui';

export default function ToolsRoute() {
  const router = useRouter();
  return (
    <TabOwnedPage>
      <ScreenScroll contentInsetAdjustmentBehavior="automatic" testID="tools-screen">
        <Card>
          <ToolTimerRow mode="repeat" testID="tools-repeat-timer-row" />
          <ToolTimerRow divider mode="countdown" testID="tools-countdown-timer-row" />
          {Platform.OS === 'ios' ? (
            <ListRow
              density="list"
              divider
              label="Bench angle"
              leading={<Icon colorRole="inkMuted" name="gauge" />}
              trailing={<Icon colorRole="inkFaint" name="chevron-right" size="sm" />}
              onPress={() => router.push('/bench-angle')}
              testID="tools-bench-angle-row"
            />
          ) : null}
        </Card>
      </ScreenScroll>
    </TabOwnedPage>
  );
}
