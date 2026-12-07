import { RadioRow } from '@/components/ui';
import { useAccountLocalPreferenceState } from '@/src/preferences/hooks';
import { BACK_SQUAT_ANIMATION } from '@/src/sprites/animations';
import type { ClipId } from '@/src/sprites/clips';
import { isImportedReaction, type ImportedReaction } from '@/src/sprites/reaction-artwork';

import { BackSquatSprite } from './back-squat-sprite';
import { ReactionSprite } from './reaction-sprite';
import { SpriteView } from './sprite-view';

/** One choice at a time, with the current character in each decorative preview. */
export function SpriteAnimationOptions<T extends string>({
  label, options, onChange, previewClip, testID, value,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  onChange: (value: T | null) => void;
  previewClip: (value: T) => ClipId | ImportedReaction | typeof BACK_SQUAT_ANIMATION;
  testID: string;
  value: string | null;
}) {
  const { values, pending } = useAccountLocalPreferenceState();
  const character = pending.spriteCharacter ?? values.spriteCharacter;
  const selected = options.find((option) => option.value === value)?.value ?? null;
  return [null, ...options].map((option, index) => {
    const optionValue = option?.value ?? null;
    const optionLabel = option?.label ?? 'None';
    const rowID = `${testID}-${optionValue ?? 'none'}`;
    const clip = option ? previewClip(option.value) : null;
    const preview = clip === BACK_SQUAT_ANIMATION
      ? <BackSquatSprite character={character} loop size={64} testID="back-squat-preview" />
      : isImportedReaction(clip)
        ? <ReactionSprite character={character} clip={clip} preview size={64} testID={`${rowID}-preview`} />
        : clip && <SpriteView character={character} clip={clip} loop size={64} testID={`${rowID}-preview`} />;
    return (
      <RadioRow
        accessibilityLabel={`${label} ${optionLabel}`}
        checked={selected === optionValue}
        divider={index > 0}
        key={rowID}
        label={optionLabel}
        meta={preview}
        onPress={() => onChange(optionValue)}
        testID={rowID}
      />
    );
  });
}
