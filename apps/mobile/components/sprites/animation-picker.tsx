import { useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';

import { ChoiceRow, Sheet, uiSpace } from '@/components/ui';
import { resolveAnimation, SPRITE_ANIMATION_LABELS, SPRITE_ANIMATIONS, type SpriteAnimation } from '@/src/sprites/animations';
import { cardClipId } from '@/src/sprites/clips';

import { SpriteAnimationOptions } from './animation-options';

const options = SPRITE_ANIMATIONS.map(value => ({ value, label: SPRITE_ANIMATION_LABELS[value] }))
  .sort((a, b) => a.label.localeCompare(b.label));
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
  const selected = resolveAnimation(value);
  const label = selected ? SPRITE_ANIMATION_LABELS[selected] : 'None';
  return (
    <>
      <ChoiceRow
        accessibilityLabel={`Animation: ${label}`}
        divider={divider}
        label="Animation"
        onPress={() => setOpen(true)}
        testID="exercise-editor-animation"
        value={label}
      />
      <Sheet dismissLabel="Close animation picker" onDismiss={() => setOpen(false)} testID="exercise-editor-animation-sheet" title="Animation" visible={open}>
        <ScrollView contentContainerStyle={styles.options}>
          <SpriteAnimationOptions
            label="Animation"
            onChange={(next) => { onChange(next); setOpen(false); }}
            options={options}
            previewClip={(lift) => cardClipId(lift, 'rep')}
            testID="exercise-editor-animation"
            value={selected}
          />
        </ScrollView>
      </Sheet>
    </>
  );
}
