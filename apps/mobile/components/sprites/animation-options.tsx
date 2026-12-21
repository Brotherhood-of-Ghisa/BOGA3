import { FormSection, RadioRow } from '@/components/ui';
import { useAccountLocalPreferenceState } from '@/src/preferences/hooks';
import { atAngle } from '@/src/sprites/character';
import type { ClipId } from '@/src/sprites/clips';

import { SpriteView } from './sprite-view';

/** One choice at a time, with the current character in each decorative preview. */
export function SpriteAnimationOptions<T extends string>({
  label, options, onChange, previewClip, testID, value, selectedAngle, emptyLabel = 'None',
}: {
  label: string;
  emptyLabel?: string;
  options: readonly { value: T; label: string }[];
  onChange: (value: T | null) => void;
  previewClip: (value: T) => ClipId;
  testID: string;
  value: string | null;
  selectedAngle?: number;
}) {
  const { values, pending } = useAccountLocalPreferenceState();
  const character = pending.spriteCharacter ?? values.spriteCharacter;
  const selected = options.find((option) => option.value === value)?.value ?? null;
  const row = (option: (typeof options)[number] | null, index: number) => {
    const optionValue = option?.value ?? null;
    const optionLabel = option?.label ?? emptyLabel;
    const rowID = `${testID}-${optionValue ?? 'none'}`;
    const clip = option ? previewClip(option.value) : null;
    return (
      <RadioRow
        accessibilityLabel={`${label} ${optionLabel}`}
        checked={selected === optionValue}
        divider={index > 0}
        key={rowID}
        label={optionLabel}
        labelLines={2}
        meta={clip && <SpriteView character={optionValue === selected ? atAngle(character, selectedAngle) : character}
          clip={clip} loop size={64} testID={`${rowID}-preview`} />}
        onPress={() => onChange(optionValue)}
        testID={rowID}
      />
    );
  };
  return <FormSection>{[null, ...options].map(row)}</FormSection>;
}
