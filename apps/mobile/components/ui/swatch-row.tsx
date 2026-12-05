import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { ListRow } from '@/components/ui/list-row';
import { uiMark } from '@/components/ui/marks';
import { useUiText, useUiTextTone } from '@/components/ui/text-roles';
import { makeStyles } from '@/components/ui/theme-context';
import { uiGeometry, uiSpace } from '@/components/ui/tokens';

export type SwatchRowSwatch = { hex: string; name: string };

export type SwatchRowProps = {
  label: string;
  swatches: readonly SwatchRowSwatch[];
  // The chosen colour; one off the list selects the custom chip.
  value: string;
  onChange: (hex: string) => void;
  // A last chip that opens a custom colour; selected while `value` is off the list.
  onCustom?: () => void;
  // `<prefix>-<swatch name, lower case>` on each chip, `<prefix>-custom` on the custom one, `<prefix>-chips` on the group.
  testIDPrefix: string;
  divider?: boolean;
};

const CHIP = Math.round(uiGeometry.tapTarget * 0.62);
// Each chip keeps a full tap target by hit slop; the gap lets neighbours' slops meet without overlapping.
export const SWATCH_HIT_SLOP = (uiGeometry.tapTarget - CHIP) / 2;
const CHIP_GAP = uiGeometry.tapTarget - CHIP;

/**
 * One colour from a short palette, inline in its row: the label and the
 * chosen colour's name, with a round chip per colour under them; the chosen
 * chip is ringed. Read as a radio group.
 */
export function SwatchRow({ label, swatches, value, onChange, onCustom, testIDPrefix, divider = false }: SwatchRowProps) {
  const styles = useStyles();
  const textRoles = useUiText();
  const textTones = useUiTextTone();
  const chosen = swatches.find((swatch) => swatch.hex === value);
  const meta = <Text allowFontScaling={false} numberOfLines={1} style={[textRoles.body, textTones.muted]}>{chosen?.name ?? 'Custom'}</Text>;
  return (
    <ListRow density="list" divider={divider} label={label} meta={meta}>
      <View accessibilityLabel={label} accessibilityRole="radiogroup" style={styles.chips} testID={`${testIDPrefix}-chips`}>
        {swatches.map((swatch) => (
          <Chip
            key={swatch.hex}
            label={`${label} ${swatch.name}`}
            onPress={() => onChange(swatch.hex)}
            selected={swatch === chosen}
            style={{ backgroundColor: swatch.hex }}
            testID={`${testIDPrefix}-${swatch.name.toLowerCase()}`}
          />
        ))}
        {onCustom ? (
          <Chip
            label={`${label} custom colour`}
            onPress={onCustom}
            selected={!chosen}
            style={chosen ? null : { backgroundColor: value }}
            testID={`${testIDPrefix}-custom`}>
            {chosen ? <Icon colorRole="inkMuted" name="palette" size="sm" /> : null}
          </Chip>
        ) : null}
      </View>
    </ListRow>
  );
}

function Chip({ label, selected, onPress, style, testID, children }: {
  label: string; selected: boolean; onPress: () => void; style: { backgroundColor: string } | null; testID: string; children?: ReactNode;
}) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      hitSlop={SWATCH_HIT_SLOP}
      onPress={onPress}
      style={[styles.chip, style, selected ? styles.selected : null]}
      testID={testID}>
      {children}
    </Pressable>
  );
}

const useStyles = makeStyles((roles) => ({
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: CHIP_GAP,
    paddingBottom: uiSpace.sm,
    paddingTop: uiSpace.xs,
  },
  chip: {
    ...uiMark.ring(roles.ruleSoft, CHIP),
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: roles.well,
  },
  selected: {
    ...uiMark.ring(roles.ink, CHIP, uiSpace.xs / 1.5),
  },
}));
