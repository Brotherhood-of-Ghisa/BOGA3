import { FormSection, RadioRow } from '@/components/ui';
import { useAccountLocalPreferenceState } from '@/src/preferences/hooks';
import { BACK_SQUAT_ANIMATION, KETTLEBELL_SWING_ANIMATION, isExerciseSpriteAnimation, SPRITE_LIBRARIES, type ExerciseSpriteAnimation, type SpriteLibrary } from '@/src/sprites/animations';
import type { ClipId } from '@/src/sprites/clips';
import { isImportedReaction, type ImportedReaction } from '@/src/sprites/reaction-artwork';

import { ExerciseRepSprite } from './exercise-rep-sprite';
import { KettlebellSwingSprite } from './kettlebell-swing-sprite';
import { ReactionSprite } from './reaction-sprite';
import { SpriteView } from './sprite-view';

/** One choice at a time, with the current character in each decorative preview. */
export function SpriteAnimationOptions<T extends string>({
  label, options, onChange, previewClip, testID, value, defaultLabel = 'None',
}: {
  label: string;
  options: readonly { value: T; label: string; library: SpriteLibrary; choiceLabel?: string }[];
  defaultLabel?: string;
  onChange: (value: T | null) => void;
  previewClip: (value: T) => ClipId | ImportedReaction | ExerciseSpriteAnimation;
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
    const artwork = { character, size: 64, testID: clip === BACK_SQUAT_ANIMATION ? 'back-squat-preview' : `${rowID}-preview` };
    const preview = clip === KETTLEBELL_SWING_ANIMATION
      ? <KettlebellSwingSprite {...artwork} loop />
      : isExerciseSpriteAnimation(clip)
        ? <ExerciseRepSprite {...artwork} animation={clip} loop />
        : isImportedReaction(clip)
          ? <ReactionSprite {...artwork} clip={clip} preview />
          : clip && <SpriteView {...artwork} clip={clip} loop />;
    return (
      <RadioRow
        accessibilityLabel={`${label} ${option?.choiceLabel ?? optionLabel}`}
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
