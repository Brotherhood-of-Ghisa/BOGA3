import { Stack } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { IconButton } from '@/components/ui/icon-button';
import { useUiText, useUiTextTone } from '@/components/ui/text-roles';
import { uiSpace } from '@/components/ui/tokens';

import { GroupSwitchSheet, type GroupSwitchOption } from './group-switch-sheet';

/** The Groups screen's views of one group, in page order. `predictions` joins only when the group has it on. */
export type GroupsSection = 'stream' | 'glance' | 'exercises' | 'leaderboards' | 'cows' | 'meets' | 'predictions';

export const GROUP_SECTIONS: readonly GroupsSection[] = ['stream', 'glance', 'exercises', 'leaderboards', 'cows', 'meets', 'predictions'];

/** The pages a group shows: all but `Predictions` unless the group's Predictions setting is on. */
export const groupSectionsFor = (predictionsOn: boolean): readonly GroupsSection[] =>
  predictionsOn ? GROUP_SECTIONS : GROUP_SECTIONS.filter(section => section !== 'predictions');

export const GROUP_SECTION_LABELS: Record<GroupsSection, string> = {
  glance: 'Home',
  exercises: 'Exercises',
  stream: 'Stream',
  leaderboards: 'Boards',
  cows: 'CoW',
  meets: 'Meets',
  predictions: 'Preds',
};

export type GroupScreenHeaderProps = {
  /** My groups; one group leaves the title with no switch. */
  groups: GroupSwitchOption[];
  selectedGroupId: string | null;
  /** The selected group's name, or `Groups` before one is known. */
  groupName: string;
  onSelectGroup: (groupId: string) => void;
  onOpenManage: () => void;
  /** A control before the manage button: the stream's dev-only event-type menu. */
  headerAction?: ReactNode;
};

// Clear of the back arrow and the manage button on a 375pt phone; narrower beside a page action too.
const TITLE_MAX_WIDTH = 200;
const TITLE_MAX_WIDTH_WITH_ACTION = 150;

/**
 * The Groups screen's native header: the group's name as the title — with
 * two or more groups a button, a chevron after the name, that opens the group
 * switch — and the manage button on the right, the way into joining, creating and each
 * group's page.
 */
export function GroupScreenHeader({ groups, selectedGroupId, groupName, onSelectGroup, onOpenManage, headerAction }: GroupScreenHeaderProps) {
  const [switching, setSwitching] = useState(false);
  const canSwitch = groups.length > 1;
  // Down to one group with the switch open: it closes, and stays closed.
  if (!canSwitch && switching) setSwitching(false);
  return (
    <>
      <Stack.Screen
        options={{
          title: groupName,
          headerTitle: () => (
            <GroupsTitle
              canSwitch={canSwitch}
              maxWidth={headerAction ? TITLE_MAX_WIDTH_WITH_ACTION : TITLE_MAX_WIDTH}
              name={groupName}
              onPress={() => setSwitching(true)}
            />
          ),
          headerRight: () => (
            <View style={styles.actions}>
              {headerAction}
              <IconButton
                accessibilityHint="Join, create and manage your groups"
                accessibilityLabel="Manage groups"
                name="settings"
                onPress={onOpenManage}
                testID="groups-manage-button"
              />
            </View>
          ),
        }}
      />
      {canSwitch ? (
        <GroupSwitchSheet
          groups={groups}
          onDismiss={() => setSwitching(false)}
          onSelect={onSelectGroup}
          selectedGroupId={selectedGroupId}
          testIDPrefix="groups-switch"
          title="Show this group"
          visible={switching}
        />
      ) : null}
    </>
  );
}

export function GroupsTitle({ name, canSwitch, maxWidth, onPress }: { name: string; canSwitch: boolean; maxWidth: number; onPress: () => void }) {
  const text = useUiText();
  const tone = useUiTextTone();
  // A long name shrinks before it truncates.
  const label = (
    <Text
      adjustsFontSizeToFit
      allowFontScaling={false}
      ellipsizeMode="tail"
      minimumFontScale={0.75}
      numberOfLines={1}
      style={[text.sheetTitle, tone.page, styles.text]}
      testID="groups-title-name">
      {name}
    </Text>
  );
  if (!canSwitch) {
    return (
      <View accessibilityLabel={`${name}, group`} accessibilityRole="header" accessible style={[styles.title, { maxWidth }]} testID="groups-title">
        {label}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityHint="Chooses which group to show"
      accessibilityLabel={`${name}, group`}
      accessibilityRole="button"
      hitSlop={uiSpace.sm}
      onPress={onPress}
      style={({ pressed }) => [styles.title, { maxWidth }, pressed ? styles.pressed : null]}
      testID="groups-title">
      {label}
      <Icon colorRole="pageInkMuted" name="chevron-down" size="sm" />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  title: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: uiSpace.xs,
  },
  pressed: {
    opacity: 0.6,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  text: {
    flexShrink: 1,
  },
});
