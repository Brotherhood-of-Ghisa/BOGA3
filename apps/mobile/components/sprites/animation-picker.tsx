import { useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';

import { ChoiceRow, Sheet, uiSpace } from '@/components/ui';
import {
  isBoGaAnimation, SPRITE_ANIMATION_LABELS, SPRITE_LIBRARIES, type SpriteAnimation,
} from '@/src/sprites/animations';
import { cardClipId } from '@/src/sprites/clips';

import { SpriteAnimationOptions } from './animation-options';

const EXERCISE_OPTIONS = SPRITE_LIBRARIES.flatMap(({ id, label: libraryLabel, animations }) => animations.map((value) => ({
  value, label: SPRITE_ANIMATION_LABELS[value], library: id, libraryLabel,
})));
const OPTIONS_WITH_CHOICE_LABELS = EXERCISE_OPTIONS.map((option) => {
  const sharedLabel = EXERCISE_OPTIONS.some(other => other.label === option.label && other.library !== option.library);
  return { ...option, choiceLabel: sharedLabel ? `${option.libraryLabel} · ${option.label}` : option.label };
});
const styles = StyleSheet.create({ options: { gap: uiSpace.md } });

/**
 * Options → Animation ([[sprites.settings]]): the exercise's animation, held
 * with the form and saved with the exercise, opening a sheet of None and each
 * animation with its preview. A stored animation this app does not list shows
 * as None and is kept unless one is picked.
 */
export function AnimationRow({ value, onChange, divider = false }: {
  value: string | null;
  onChange: (next: SpriteAnimation | null) => void;
  divider?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const shown = OPTIONS_WITH_CHOICE_LABELS.find((option) => option.value === value);
  const showLibrary = shown && shown.choiceLabel !== shown.label;
  return (
    <>
      <ChoiceRow
        accessibilityLabel={shown ? `Animation: ${shown.choiceLabel}` : undefined}
        description={showLibrary ? shown.label : undefined}
        divider={divider}
        label="Animation"
        onPress={() => setOpen(true)}
        testID="exercise-editor-animation"
        value={showLibrary ? shown.libraryLabel : shown?.label ?? 'None'}
      />
      <Sheet dismissLabel="Close animation picker" onDismiss={() => setOpen(false)} testID="exercise-editor-animation-sheet" title="Animation" visible={open}>
        <ScrollView contentContainerStyle={styles.options}>
          <SpriteAnimationOptions
            label="Animation"
            onChange={(next) => { onChange(next); setOpen(false); }}
            options={OPTIONS_WITH_CHOICE_LABELS}
            previewClip={(lift) => isBoGaAnimation(lift) ? cardClipId(lift, 'rep') : lift}
            testID="exercise-editor-animation"
            value={value}
          />
        </ScrollView>
      </Sheet>
    </>
  );
}
