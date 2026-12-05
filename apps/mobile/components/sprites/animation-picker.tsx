import { useState } from 'react';

import { ChoiceRow, Icon, ListRow, Sheet } from '@/components/ui';
import { updatePreferences, useAccountLocalPreferenceState } from '@/src/preferences/hooks';
import {
  assignSpriteAnimation, SPRITE_ANIMATION_LABELS, SPRITE_ANIMATIONS, type SpriteAnimation,
} from '@/src/sprites/assignments';
import { cardClipId } from '@/src/sprites/clips';

import { SpriteView } from './sprite-view';

export type SpriteAnimationChoice = {
  value: SpriteAnimation | null;
  change: (next: SpriteAnimation | null) => void;
  // Writes the choice for the saved exercise; an unsaved editor writes nothing.
  commit: (exerciseDefinitionId: string) => void;
};

/**
 * The editor's animation choice ([[sprites.settings]]): held with the form
 * and written to this device's assignments when the exercise saves, so a new
 * exercise gets its choice under the id it is saved with.
 */
export function useSpriteAnimationChoice(exerciseDefinitionId: string | null): SpriteAnimationChoice {
  const { values, pending } = useAccountLocalPreferenceState();
  const assignments = pending.spriteAssignments ?? values.spriteAssignments;
  const stored = exerciseDefinitionId ? assignments[exerciseDefinitionId] ?? null : null;
  // Untouched, the row shows what is stored now and Save writes nothing.
  const [chosen, setChosen] = useState<{ value: SpriteAnimation | null } | null>(null);
  const value = chosen ? chosen.value : stored;
  return {
    value,
    change: (next) => setChosen({ value: next }),
    commit: (savedId) => {
      if (!chosen || (assignments[savedId] ?? null) === chosen.value) return;
      updatePreferences({ spriteAssignments: assignSpriteAnimation(assignments, savedId, chosen.value) });
    },
  };
}

const labelOf = (value: SpriteAnimation | null) => (value ? SPRITE_ANIMATION_LABELS[value] : 'None');

/** Options → Animation: the chosen animation, opening a sheet of None and each animation with its preview. */
export function AnimationRow({ choice, divider = false }: { choice: SpriteAnimationChoice; divider?: boolean }) {
  const [open, setOpen] = useState(false);
  const { values } = useAccountLocalPreferenceState();
  const pick = (next: SpriteAnimation | null) => {
    choice.change(next);
    setOpen(false);
  };
  const options: (SpriteAnimation | null)[] = [null, ...SPRITE_ANIMATIONS];
  return (
    <>
      <ChoiceRow
        divider={divider}
        label="Animation"
        onPress={() => setOpen(true)}
        testID="exercise-editor-animation"
        value={labelOf(choice.value)}
      />
      <Sheet dismissLabel="Close animation picker" onDismiss={() => setOpen(false)} testID="exercise-editor-animation-sheet" title="Animation" visible={open}>
        {options.map((option, index) => {
          const isOn = choice.value === option;
          return (
            <ListRow
              accessibilityLabel={`Animation ${labelOf(option)}`}
              divider={index > 0}
              key={option ?? 'none'}
              label={labelOf(option)}
              leading={<Icon colorRole={isOn ? 'accent' : 'inkMuted'} name={isOn ? 'check' : 'circle'} size="md" />}
              meta={option ? <SpriteView character={values.spriteCharacter} clip={cardClipId(option, 'rep')} loop size={64} /> : undefined}
              onPress={() => pick(option)}
              selected={isOn}
              testID={`exercise-editor-animation-${option ?? 'none'}`}
            />
          );
        })}
      </Sheet>
    </>
  );
}
