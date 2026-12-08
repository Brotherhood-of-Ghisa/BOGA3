import { FormSection, RadioRow } from '@/components/ui';
import { useAccountLocalPreferenceState } from '@/src/preferences/hooks';
import { BACK_SQUAT_ANIMATION, isSeatedAnimation, SPRITE_LIBRARIES, type SeatedAnimation, type SpriteLibrary } from '@/src/sprites/animations';
import type { SpriteCharacter } from '@/src/sprites/character';
import type { ClipId } from '@/src/sprites/clips';
import { isImportedReaction, type ImportedReaction } from '@/src/sprites/reaction-artwork';

import { BackSquatSprite } from './back-squat-sprite';
import { ReactionSprite } from './reaction-sprite';
import { SeatedSprite } from './seated-sprite';
import { SpriteView } from './sprite-view';

type PreviewClip = ClipId | ImportedReaction | typeof BACK_SQUAT_ANIMATION | SeatedAnimation;

function AnimationPreview({ character, clip, testID }: { character: SpriteCharacter; clip: PreviewClip; testID: string }) {
  if (clip === BACK_SQUAT_ANIMATION) {
    return <BackSquatSprite character={character} loop size={64} testID="back-squat-preview" />;
  }
  if (isSeatedAnimation(clip)) {
    return <SeatedSprite animation={clip} character={character} clip="rep" loop size={64} testID={testID} />;
  }
  if (isImportedReaction(clip)) {
    return <ReactionSprite character={character} clip={clip} preview size={64} testID={testID} />;
  }
  return <SpriteView character={character} clip={clip} loop size={64} testID={testID} />;
}

/** One choice at a time, with the current character in each decorative preview. */
export function SpriteAnimationOptions<T extends string>({
  label, options, onChange, previewClip, testID, value, defaultLabel = 'None',
}: {
  label: string;
  options: readonly { value: T; label: string; library: SpriteLibrary }[];
  defaultLabel?: string;
  onChange: (value: T | null) => void;
  previewClip: (value: T) => PreviewClip;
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
    return (
      <RadioRow
        accessibilityLabel={`${label} ${optionLabel}`}
        checked={selected === optionValue}
        divider={index > 0}
        key={rowID}
        label={optionLabel}
        meta={clip && <AnimationPreview character={character} clip={clip} testID={`${rowID}-preview`} />}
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
