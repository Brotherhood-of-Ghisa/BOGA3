import { Pressable, Text, View } from 'react-native';

import { SpriteView } from '@/components/sprites/sprite-view';
import { Card } from '@/components/ui/card';
import { Icon } from '@/components/ui/icon';
import { IconButton } from '@/components/ui/icon-button';
import { ListRow } from '@/components/ui/list-row';
import { useUiText } from '@/components/ui/text-roles';
import { makeStyles } from '@/components/ui/theme-context';
import { uiGeometry, uiSpace } from '@/components/ui/tokens';
import { useAccountLocalPreferenceState } from '@/src/preferences/hooks';

export type YearInReviewBannerProps = {
  reviewYear: number;
  isPartial: boolean;
  onOpen: () => void;
  onDismiss: () => void;
};

/** Dismissible seasonal entry card shown on Today during December and January. */
export function YearInReviewBanner({ reviewYear, isPartial, onOpen, onDismiss }: YearInReviewBannerProps) {
  const styles = useStyles();
  const text = useUiText();
  const { values } = useAccountLocalPreferenceState();

  return (
    <Card style={styles.card} testID="year-in-review-banner">
      <Pressable
        accessibilityLabel={`Open ${reviewYear} in review`}
        accessibilityRole="button"
        onPress={onOpen}
        style={styles.pressable}
        testID="year-in-review-banner-open">
        {values.spritesEnabled ? (
          <SpriteView
            character={values.spriteCharacter}
            clip="celebration"
            floor
            size={48}
            testID="year-in-review-banner-sprite"
          />
        ) : (
          <Icon colorRole="accent" name="sparkles" />
        )}
        <View style={styles.body}>
          <Text allowFontScaling={false} style={text.title}>
            {`${reviewYear} in review`}
          </Text>
          {isPartial ? (
            <Text allowFontScaling={false} style={text.meta}>
              So far
            </Text>
          ) : null}
        </View>
        <Icon colorRole="inkFaint" name="chevron-right" size="sm" />
      </Pressable>
      <IconButton
        accessibilityLabel={`Dismiss ${reviewYear} in review`}
        name="x"
        onPress={onDismiss}
        size="sm"
        testID="year-in-review-banner-dismiss"
      />
    </Card>
  );
}

export type YearInReviewEntryRowProps = {
  reviewYear: number;
  onPress: () => void;
  testID: string;
  divider?: boolean;
};

/** Compact row entry point for Progress and More during December and January. */
export function YearInReviewEntryRow({ reviewYear, onPress, testID, divider = false }: YearInReviewEntryRowProps) {
  return (
    <ListRow
      accessibilityLabel={`Open ${reviewYear} in review`}
      accessibilityRole="button"
      density="list"
      divider={divider}
      label={`${reviewYear} in review`}
      leading={<Icon colorRole="accent" name="sparkles" />}
      onPress={onPress}
      testID={testID}
      trailing={<Icon colorRole="inkFaint" name="chevron-right" size="sm" />}
    />
  );
}

const useStyles = makeStyles(() => ({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: uiSpace.sm,
    paddingLeft: uiSpace.md,
    paddingRight: uiSpace.xs,
    gap: uiSpace.xs,
  },
  pressable: {
    flex: 1,
    minHeight: uiGeometry.tapTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: uiSpace.md,
  },
  body: {
    flex: 1,
    minWidth: 0,
    gap: uiSpace.xs,
  },
}));
