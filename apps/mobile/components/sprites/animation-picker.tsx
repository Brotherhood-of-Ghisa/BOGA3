import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { ActionButton, ChoiceRow, IconButton, Sheet, SliderRow, uiSpace, useUiText, useUiTextTone } from '@/components/ui';
import { useAccountLocalPreferenceState } from '@/src/preferences/hooks';
import {
  defaultAngle, readAssignment, SPRITE_ANIMATION_LABELS, SPRITE_ANIMATIONS, writeAssignment, type SpriteAnimation,
} from '@/src/sprites/animations';
import { activeRig, atAngle, type SpriteCharacter } from '@/src/sprites/character';
import { cardClipId } from '@/src/sprites/clips';

import { SpriteAnimationOptions } from './animation-options';
import { SpriteView } from './sprite-view';

const options = SPRITE_ANIMATIONS.map(value => ({ value, label: SPRITE_ANIMATION_LABELS[value] }))
  .sort((a, b) => a.label.localeCompare(b.label));
const styles = StyleSheet.create({
  options: { gap: uiSpace.md },
  controls: { paddingHorizontal: uiSpace.lg, gap: uiSpace.md },
  sample: { alignItems: 'center', paddingVertical: uiSpace.md },
  ends: { flexDirection: 'row', justifyContent: 'space-between' },
});
const degrees = (angle: number) => `${angle}°`;
type Draft = { lift: SpriteAnimation; angle: number };

function AngleEditor({ initial, character, done }: {
  initial: Draft;
  character: SpriteCharacter;
  done: (choice: string) => void;
}) {
  const [angle, setAngle] = useState(initial.angle);
  const text = useUiText();
  const tone = useUiTextTone();
  return (
    <ScrollView contentContainerStyle={styles.controls}>
      <View style={styles.sample}>
        <SpriteView character={atAngle(character, angle)} clip={cardClipId(initial.lift, 'rep')} floor loop
          size={160} testID="exercise-editor-angle-preview" />
      </View>
      <View>
        <SliderRow label="View angle" max={90} value={angle} format={degrees} spoken={v => `${v} degrees`}
          onChange={setAngle} onChangeEnd={setAngle} testID="exercise-editor-angle" />
        <View style={styles.ends}>
          <Text allowFontScaling={false} style={[text.label, tone.muted]}>0° Side</Text>
          <Text allowFontScaling={false} style={[text.label, tone.muted]}>90° Front</Text>
        </View>
      </View>
      <ActionButton label="Done" variant="primary" testID="exercise-editor-angle-done"
        onPress={() => done(writeAssignment(initial.lift, angle))} />
    </ScrollView>
  );
}

/** One sheet for the animation and its angle. Only Done updates the form.
 * Unrecognised IDs survive opening the picker and unrelated edits. */
export function AnimationRow({ value, onChange, divider = false }: {
  value: string | null;
  onChange: (next: string | null) => void;
  divider?: boolean;
}) {
  const [panel, show] = useState<'list' | Draft | null>(null);
  const { values, pending } = useAccountLocalPreferenceState();
  const character = pending.spriteCharacter ?? values.spriteCharacter;
  const assignment = readAssignment(value);
  const selected = assignment?.lift ?? null;
  const label = selected ? SPRITE_ANIMATION_LABELS[selected] : 'None';
  const angleFor = (lift: SpriteAnimation) =>
    (assignment?.lift === lift ? assignment.angle : undefined) ?? defaultAngle(lift, activeRig(character).view);
  const done = (choice: string | null) => {
    onChange(choice);
    show(null);
  };
  const draft = panel === 'list' ? null : panel;
  return (
    <>
      <ChoiceRow accessibilityLabel={`Animation: ${label}`} divider={divider} label="Animation"
        onPress={() => show('list')} testID="exercise-editor-animation" value={label} />
      {selected && (
        <ChoiceRow divider label="View angle" testID="exercise-editor-view-angle" value={degrees(angleFor(selected))}
          onPress={() => show({ lift: selected, angle: angleFor(selected) })} />
      )}
      <Sheet dismissLabel="Close animation picker" onDismiss={() => show(null)} testID="exercise-editor-animation-sheet"
        title={draft ? SPRITE_ANIMATION_LABELS[draft.lift] : 'Animation'} visible={panel !== null}
        headerLeading={draft ? <IconButton name="chevron-left" accessibilityLabel="Back to animations" onPress={() => show('list')} /> : undefined}>
        {draft ? <AngleEditor initial={draft} character={character} done={done} /> : (
          <ScrollView contentContainerStyle={styles.options}>
            <SpriteAnimationOptions
              label="Animation"
              onChange={lift => lift ? show({ lift, angle: angleFor(lift) }) : done(null)}
              options={options}
              previewClip={lift => cardClipId(lift, 'rep')}
              testID="exercise-editor-animation"
              selectedAngle={assignment?.angle}
              value={selected}
            />
          </ScrollView>
        )}
      </Sheet>
    </>
  );
}
