import { FormSection, RadioRow } from '@/components/ui';
import { useAccountLocalPreferenceState } from '@/src/preferences/hooks';
import { BACK_SQUAT_ANIMATION, KETTLEBELL_SWING_ANIMATION, SPRITE_LIBRARIES, type SpriteLibrary } from '@/src/sprites/animations';
import type { ClipId } from '@/src/sprites/clips';
import { isImportedReaction, type ImportedReaction } from '@/src/sprites/reaction-artwork';

import { BackSquatSprite } from './back-squat-sprite';
import { KettlebellSwingSprite } from './kettlebell-swing-sprite';
import { ReactionSprite } from './reaction-sprite';
import { SpriteView } from './sprite-view';

/** One choice at a time, with the current character in each decorative preview. */
export function SpriteAnimationOptions<T extends string>({
  label, options, onChange, previewClip, testID, value, defaultLabel = 'None',
}: {
  label: string;
  options: readonly { value: T; label: string; library: SpriteLibrary }[];
  defaultLabel?: string;
  onChange: (value: T | null) => void;
  previewClip: (value: T) => ClipId | ImportedReaction | typeof BACK_SQUAT_ANIMATION | typeof KETTLEBELL_SWING_ANIMATION;
  testID: string;
  value: string | null;
}) {
  const { values, pending } = useAccountLocalPreferenceState();
  const character = pending.spriteCharacter ?? values.spriteCharacter;
  const selected = options.find((option) => option.value === value)?.value ?? null;
  const row = (option: (typeof options)[number] | null, index: number) => {
    const optionValue = option?.value ?? null;
    const optionLabel = option?.label ?? defaultLabel;
    const rowID = `${testID}-${optionValue ?? 'none'}`;
    const clip = option ? previewClip(option.value) : null;
    const preview = clip === BACK_SQUAT_ANIMATION
      ? <BackSquatSprite character={character} loop size={64} testID="back-squat-preview" />
      : clip === KETTLEBELL_SWING_ANIMATION
        ? <KettlebellSwingSprite character={character} loop size={64} testID={`${rowID}-preview`} />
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
  };
  return (
    <>
      <FormSection>{row(null, 0)}</FormSection>
      {SPRITE_LIBRARIES.map(({ id, label: title }) => {
        const listed = options.filter((option) => option.library === id);
        return listed.length ? <FormSection key={id} title={title}>{listed.map(row)}</FormSection> : null;
      })}
    </>
  );
}
