import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { ActionRow, FormSection, SegmentRow, SliderRow, SwitchRow, uiSpace, useUiText } from '@/components/ui';
import type { ExerciseSpriteAnimation } from '@/src/sprites/animations';
import {
  DEFAULT_UNIFIED_LOOK, PROPORTION_RANGES, RIG_PRESETS, resizePart, rigPreset,
  type Proportion, type SpriteCharacter, type UnifiedLook,
} from '@/src/sprites/character';
import { cardClipId } from '@/src/sprites/clips';
import type { UnifiedLift } from '@/src/sprites/unified-motion';

import { ExerciseRepSprite } from './exercise-rep-sprite';
import { SpriteView } from './sprite-view';

const lifts: { value: UnifiedLift; label: string; reference: Exclude<ExerciseSpriteAnimation, 'kettlebell-swing'> }[] = [
  { value: 'deadlift', label: 'Deadlift', reference: 'barbell-deadlift' },
  { value: 'pullup', label: 'Pull-up', reference: 'pull-up' },
  { value: 'seated-leg-extension-machine', label: 'Leg ext.', reference: 'seated-leg-extension-machine-exercise-sprites' },
];
const builds = [
  { value: 'boga', label: RIG_PRESETS.boga.name }, { value: 'exercise', label: RIG_PRESETS.exercise.name },
] as const;
const views = [{ value: 'auto', label: 'Per lift' }, { value: 'side', label: 'Side' }] as const;
const groups = [{ value: 'size', label: 'Size' }, { value: 'length', label: 'Length' }] as const;
const parts = {
  size: [['head', 'Head size'], ['torsoWidth', 'Torso width'], ['armWidth', 'Arm width'], ['legWidth', 'Leg width']],
  length: [['torsoLength', 'Torso length'], ['armLength', 'Arm length'], ['legLength', 'Leg length']],
} as const;
const percent = (value: number) => `${value}%`;

type Save = (next: SpriteCharacter) => void;

/** Turning off the pilot keeps the saved character for the next opt-in ([[sprites.libraries]]). */
export function UnifiedSettings({ character, save }: { character: SpriteCharacter; save: Save }) {
  const { unified, ...original } = character;
  const { disabled, ...look }: NonNullable<SpriteCharacter['unified']> = unified ?? DEFAULT_UNIFIED_LOOK;
  const enabled = !!unified && !disabled;
  return (
    <FormSection title="BoGa Sprites">
      <SwitchRow density="list" label="Unified rig" testID="settings-sprites-unified" value={enabled}
        onValueChange={on => save({ ...original, unified: on ? look : { ...look, disabled: true } })} />
      {enabled ? <RigEditor original={original} look={look} save={save} /> : null}
    </FormSection>
  );
}

/** Both references keep the saved styling. A drag changes only the live sample until release. */
function RigEditor({ original, look, save }: { original: SpriteCharacter; look: UnifiedLook; save: Save }) {
  const [lift, choose] = useState<UnifiedLift>('deadlift');
  const [group, select] = useState<keyof typeof parts>('size');
  const [draft, preview] = useState<{ part: Proportion; value: number } | null>(null);
  const text = useUiText();
  const clip = cardClipId(lift, 'rep');
  const reference = lifts.find(item => item.value === lift)!.reference;
  const live = draft ? resizePart(look, draft.part, draft.value) : look;
  const preset = RIG_PRESETS[look.build];
  const change = (next: UnifiedLook) => {
    preview(null);
    save({ ...original, unified: next });
  };
  return (
    <>
      <SegmentRow divider label="Compare" layout="fit" onChange={choose} options={lifts} testIDPrefix="rig-lift" value={lift} />
      <View style={styles.row}>
        <View style={styles.sample}>
          <SpriteView character={original} clip={clip} floor loop size={80} testID="rig-original" />
          <Text allowFontScaling={false} style={text.meta}>{RIG_PRESETS.boga.name}</Text>
        </View>
        <View style={styles.sample}>
          <ExerciseRepSprite animation={reference} character={original} loop size={80} testID="rig-exercise" />
          <Text allowFontScaling={false} style={text.meta}>{RIG_PRESETS.exercise.name}</Text>
        </View>
        <View style={styles.sample}>
          <SpriteView character={{ ...original, unified: live }} clip={clip} floor loop size={80} testID="rig-unified" />
          <Text allowFontScaling={false} style={text.meta}>Unified</Text>
        </View>
      </View>
      <SegmentRow divider label="Preset" options={builds} testIDPrefix="rig-build" value={look.build}
        onChange={build => change(rigPreset(build))} />
      <SegmentRow divider label="Camera" onChange={view => change({ ...look, view })} options={views}
        testIDPrefix="rig-view" value={look.view} />
      <SegmentRow divider label="Proportions" options={groups} testIDPrefix="rig-group" value={group} onChange={select} />
      {parts[group].map(([part, label]) => (
        <SliderRow key={part} divider label={label} testID={`rig-${part}`} format={percent}
          {...PROPORTION_RANGES[part]} value={live.proportions?.[part] ?? 100}
          onChange={value => preview({ part, value })} onChangeEnd={value => change(resizePart(look, part, value))} />
      ))}
      <ActionRow divider kind="act" label={`Reset to ${preset.name}`} testID="rig-reset"
        disabled={!look.proportions && look.view === preset.view} onPress={() => change(rigPreset(look.build))} />
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', paddingVertical: uiSpace.sm },
  sample: { flex: 1, alignItems: 'center', gap: uiSpace.xs },
});
