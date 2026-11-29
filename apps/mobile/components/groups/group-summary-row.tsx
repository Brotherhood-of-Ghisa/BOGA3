import { StyleSheet, Text, View } from 'react-native';

import { Icon, ListRow, uiSpace, useUiText, useUiTextTone } from '@/components/ui';
import { GROUP_ROLE_LABELS, formatMemberCount, type GroupSummary } from '@/src/groups';

type GroupSummaryRowProps = {
  group: GroupSummary;
  onPress: (group: GroupSummary) => void;
  /** A hairline above the row: every row but the card's first. */
  divider: boolean;
};

/**
 * A My groups row, one `ListRow` in the list's `Card`: the name, the
 * description in `ink-muted`, the member count and my role as a micro-label,
 * and a chevron. A tap opens the group.
 */
export function GroupSummaryRow({ group, onPress, divider }: GroupSummaryRowProps) {
  const text = useUiText();
  const tone = useUiTextTone();
  const meta = `${formatMemberCount(group.member_count)} · ${GROUP_ROLE_LABELS[group.my_role]}`;
  return (
    <ListRow
      accessibilityLabel={`${group.name}, ${meta}`}
      density="list"
      divider={divider}
      onPress={() => onPress(group)}
      testID={`group-summary-row-${group.group_id}`}
      trailing={<Icon colorRole="inkMuted" name="chevron-right" />}>
      <View style={styles.content}>
        <Text allowFontScaling={false} numberOfLines={1} style={text.bodyStrong}>
          {group.name}
        </Text>
        {group.description ? (
          <Text allowFontScaling={false} numberOfLines={2} style={[text.body, tone.muted]}>
            {group.description}
          </Text>
        ) : null}
        <Text allowFontScaling={false} style={text.label}>
          {meta}
        </Text>
      </View>
    </ListRow>
  );
}

const styles = StyleSheet.create({
  content: {
    gap: uiSpace.xs,
    paddingVertical: uiSpace.sm,
  },
});
