import type { ReactNode } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { FigureText } from '@/components/ui/figure-text';
import { Icon, type IconName } from '@/components/ui/icon';
import { ListRow } from '@/components/ui/list-row';
import { SegmentedControl, type SegmentedControlLayout, type SegmentedControlOption } from '@/components/ui/segmented-control';
import { uiHairline } from '@/components/ui/edge';
import { useUiText, useUiTextTone } from '@/components/ui/text-roles';
import { useUiRoles } from '@/components/ui/theme-context';
import { uiGeometry, uiSpace } from '@/components/ui/tokens';

// The rest of the Settings row vocabulary (`ux-rules.md` "Forms"), beside the
// rows of `form-section.tsx`: all at `ListRow`'s list density, label left,
// control right, inside a `FormSection` card.

export type SegmentRowProps<TValue extends string | number> = {
  label: string;
  options: readonly SegmentedControlOption<TValue>[];
  value: TValue;
  onChange: (next: TValue) => void;
  controlStyle?: StyleProp<ViewStyle>;
  // `fit` when a fourth option would truncate an equal share (Settings → Sprites' session overview).
  layout?: SegmentedControlLayout;
  // `<prefix>-row` on the control, `<prefix>-<value>` on each segment.
  testIDPrefix: string;
  divider?: boolean;
  disabled?: boolean;
  testID?: string;
};

/** One of up to three short options (four with `layout="fit"`): the label, with its segmented control under it in the row. */
export function SegmentRow<TValue extends string | number>({
  label, options, value, onChange, controlStyle, layout, testIDPrefix, divider = false, disabled = false, testID,
}: SegmentRowProps<TValue>) {
  return (
    <ListRow density="list" disabled={disabled} divider={divider} label={label} testID={testID}>
      <View style={styles.segment}>
        <SegmentedControl
          accessibilityLabel={label}
          disabled={disabled}
          layout={layout}
          onChange={onChange}
          options={options}
          style={controlStyle}
          testIDPrefix={testIDPrefix}
          value={value}
        />
      </View>
    </ListRow>
  );
}

type ChoiceFlagProps = {
  label: string;
  checked: boolean;
  onPress: () => void;
  divider?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
  testID?: string;
};

export type RadioRowProps = ChoiceFlagProps & {
  labelLines?: number;
  // A second line under the label (a combined muscle's members).
  description?: string;
  // Detail at the row's end (a theme's swatch).
  meta?: ReactNode;
};

/** The one chosen option among several, inline in its own section: a radio glyph, the label, optional detail. */
export function RadioRow({ label, labelLines, description, checked, meta, onPress, divider = false, disabled, accessibilityLabel, testID }: RadioRowProps) {
  return (
    <ListRow
      accessibilityLabel={accessibilityLabel ?? (description ? `${label}, ${description}` : label)}
      checked={checked}
      density="list"
      description={description}
      disabled={disabled}
      divider={divider}
      label={label}
      labelLines={labelLines}
      leading={<Icon colorRole={disabled ? 'inkFaint' : 'ink'} name={checked ? 'radio-on' : 'radio-off'} />}
      meta={meta}
      onPress={onPress}
      testID={testID}
    />
  );
}

export type CheckRowProps = ChoiceFlagProps & {
  // A short note at the row's end, muted (`in Back`: where the option is now).
  note?: string;
};

/** One of several options that can each be on: the label, and a check at the row's end while chosen. */
export function CheckRow({ label, note, checked, onPress, divider = false, disabled, accessibilityLabel, testID }: CheckRowProps) {
  const textRoles = useUiText();
  const textTones = useUiTextTone();
  return (
    <ListRow
      accessibilityLabel={accessibilityLabel ?? (note ? `${label}, ${note}` : label)}
      accessibilityRole="checkbox"
      checked={checked}
      density="list"
      disabled={disabled}
      divider={divider}
      label={label}
      meta={note ? <Text allowFontScaling={false} numberOfLines={1} style={[textRoles.meta, textTones.muted]}>{note}</Text> : undefined}
      onPress={onPress}
      testID={testID}
      trailing={checked ? <Icon colorRole={disabled ? 'inkFaint' : 'accent'} name="check" size="md" /> : null}
    />
  );
}

export type ValueRowProps = {
  label: string;
  value: string;
  // A glyph before the value (offline), muted.
  valueIcon?: IconName;
  // On the value text itself, for a figure a flow reads by id. The row then no
  // longer reads as one element, which would hide the value from the flow.
  valueTestID?: string;
  valueIconTestID?: string;
  // A colour shown as a swatch before the value (a colour picker's choice,
  // the value its hex), on a hairline so a colour like the ground still shows.
  valueSwatch?: string;
  valueSwatchTestID?: string;
  // `danger`: the value is a failure (an error row), in `danger` words.
  tone?: 'default' | 'danger';
  divider?: boolean;
  accessibilityLabel?: string;
  testID?: string;
};

/** A read-only figure or status: the label and its value (a sentence wraps), no chevron, read as one element. */
export function ValueRow({
  label, value, valueIcon, valueTestID, valueIconTestID, valueSwatch, valueSwatchTestID, tone = 'default', divider = false, accessibilityLabel, testID,
}: ValueRowProps) {
  const roles = useUiRoles();
  const textRoles = useUiText();
  const textTones = useUiTextTone();
  return (
    <ListRow
      accessibilityLabel={accessibilityLabel ?? `${label}: ${value}`}
      accessible={valueTestID ? undefined : true}
      density="list"
      divider={divider}
      label={label}
      meta={
        <View style={styles.valueGroup}>
          {valueIcon ? <Icon colorRole="inkMuted" name={valueIcon} size="sm" testID={valueIconTestID} /> : null}
          {valueSwatch ? (
            <View style={[styles.swatch, { backgroundColor: valueSwatch, ...uiHairline(roles, { shape: 'control' }) }]} testID={valueSwatchTestID} />
          ) : null}
          <Text
            allowFontScaling={false}
            accessibilityLiveRegion={tone === 'danger' ? 'polite' : undefined}
            style={[textRoles.body, tone === 'danger' ? textTones.danger : textTones.muted, styles.value]}
            testID={valueTestID}>
            <FigureText>{value}</FigureText>
          </Text>
        </View>
      }
      testID={testID}
    />
  );
}

const styles = StyleSheet.create({
  segment: {
    paddingBottom: uiSpace.sm,
    paddingTop: uiSpace.xs,
  },
  valueGroup: {
    alignItems: 'center',
    flexDirection: 'row',
    flexShrink: 1,
    gap: uiSpace.xs,
    maxWidth: '60%',
  },
  swatch: {
    width: uiGeometry.tapTarget * 2,
    height: (uiGeometry.tapTarget * 2) / 3,
  },
  value: {
    flexShrink: 1,
    textAlign: 'right',
  },
});
