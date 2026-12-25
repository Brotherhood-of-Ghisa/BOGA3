import { isAtlasTest } from '@/src/config/atlas';
import * as Linking from 'expo-linking';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useConnectedAgentNames } from '@/components/more/use-connected-agent-names';
import { useYearInReviewAvailability } from '@/components/year-in-review/use-year-in-review-entry';
import { YearInReviewEntryRow } from '@/components/year-in-review/year-in-review-banner';
import {
  Card,
  FormError,
  Icon,
  ListRow,
  ScreenScroll,
  uiSpace,
} from '@/components/ui';
import { useAuth } from '@/src/auth';
import { MORE_GROUPS, type MoreDestination } from '@/src/navigation/more-destinations';
import { yearInReviewHref } from '@/src/navigation/routes';
import { getAgentConnectUrl } from '@/src/utils/agent-connect';

// Like the other tabs, More has no title: two untitled cards of destinations.
export default function MoreScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const agentNames = useConnectedAgentNames(user?.id ?? null);
  const yearEntry = useYearInReviewAvailability();
  const [connectError, setConnectError] = useState<string | null>(null);
  // Connect an AI leaves the app for the setup instructions only when there is
  // no agent to show: signed out, or signed in with none connected.
  const connectsExternally = !user || agentNames?.length === 0;

  const groups = isAtlasTest()
    ? MORE_GROUPS.map(group => group.filter(item => item.key !== 'connect-ai'))
    : MORE_GROUPS;

  const openDestination = async (destination: MoreDestination) => {
    if (destination.action.type === 'route') {
      router.push(destination.action.href);
      return;
    }
    if (!connectsExternally) {
      router.push('/connected-agents');
      return;
    }

    setConnectError(null);
    try {
      await Linking.openURL(getAgentConnectUrl());
    } catch {
      setConnectError('Couldn’t open the setup page. Try again.');
    }
  };

  return (
    <ScreenScroll
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
      testID="more-screen">
      {groups.map((destinations, groupIndex) => (
        <Card key={groupIndex} testID={`more-group-${groupIndex + 1}`}>
          {groupIndex === 0 && yearEntry.available && yearEntry.reviewYear !== null ? (
            <YearInReviewEntryRow
              onPress={() => router.push(yearInReviewHref())}
              reviewYear={yearEntry.reviewYear}
              testID="more-year-in-review-row"
            />
          ) : null}
          {destinations.map((destination, index) => {
            const isConnect = destination.action.type === 'connect-ai';
            const external = isConnect && connectsExternally;
            const description = isConnect && agentNames?.length ? agentNames.join(', ') : undefined;
            const showDivider = index > 0 || (groupIndex === 0 && yearEntry.available && yearEntry.reviewYear !== null);
            return (
              <View key={destination.key}>
                <ListRow
                  accessibilityLabel={description ? `${destination.label}, ${description}` : destination.label}
                  accessibilityRole={external ? 'link' : 'button'}
                  density="list"
                  description={description}
                  divider={showDivider}
                  label={destination.label}
                  leading={<Icon colorRole="inkMuted" name={destination.icon} />}
                  onPress={() => {
                    void openDestination(destination);
                  }}
                  testID={destination.testID}
                  trailing={
                    <Icon
                      colorRole="inkFaint"
                      name={external ? 'arrow-up-right' : 'chevron-right'}
                      size="sm"
                    />
                  }
                />
                {isConnect && connectError ? (
                  <FormError message={connectError} style={styles.inlineError} testID="more-connect-ai-error" textRole="bodyStrong" />
                ) : null}
              </View>
            );
          })}
        </Card>
      ))}
    </ScreenScroll>
  );
}

const styles = StyleSheet.create({
  content: {
    gap: uiSpace.xl,
  },
  // Under the row it belongs to, inset to the row's text.
  inlineError: {
    paddingHorizontal: uiSpace.md,
    paddingBottom: uiSpace.md,
  },
});
