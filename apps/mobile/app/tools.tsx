import { useRouter } from 'expo-router';

import { TabOwnedPage } from '@/components/navigation/tab-owned-page';
import { Card, Icon, ListRow, ScreenScroll } from '@/components/ui';

export default function ToolsRoute() {
  const router = useRouter();
  return (
    <TabOwnedPage>
      <ScreenScroll contentInsetAdjustmentBehavior="automatic" testID="tools-screen">
        <Card>
          <ListRow
            density="list"
            divider={false}
            label="Bench angle"
            leading={<Icon colorRole="inkMuted" name="gauge" />}
            trailing={<Icon colorRole="inkFaint" name="chevron-right" size="sm" />}
            onPress={() => router.push('/bench-angle')}
            testID="tools-bench-angle-row"
          />
        </Card>
      </ScreenScroll>
    </TabOwnedPage>
  );
}
