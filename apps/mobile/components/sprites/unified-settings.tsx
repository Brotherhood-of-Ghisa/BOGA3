import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ActionRow, FormSection, SegmentRow, SliderRow, uiSpace } from '@/components/ui';
import type { SpriteAnimation } from '@/src/sprites/animations';
import {
  activeRig, PROPORTION_RANGES, RIG_PRESETS, resizePart, rigPreset, rigResolution, SPRITE_RESOLUTIONS,
  type Proportion, type SpriteCharacter, type UnifiedLook,
} from '@/src/sprites/character';
import { cardClipId } from '@/src/sprites/clips';

import { SpriteView } from './sprite-view';

const lifts: { value: SpriteAnimation; label: string }[] = [
  { value: 'deadlift', label: 'Deadlift' },
  { value: 'pullup', label: 'Pull-up' },
  { value: 'seated-leg-extension-machine', label: 'Leg ext.' },
];
const builds = [
  { value: 'boga', label: RIG_PRESETS.boga.name }, { value: 'exercise', label: RIG_PRESETS.exercise.name },
] as const;
const resolutions = SPRITE_RESOLUTIONS.map(value => ({
  value, label: `${value}×${value}`, accessibilityLabel: `${value} by ${value} pixels`,
}));
const views = [{ value: 'auto', label: 'Auto' }, { value: 'side', label: 'Side' }] as const;
const groups = [{ value: 'size', label: 'Size' }, { value: 'length', label: 'Length' }] as const;
const parts = {
  size: [['head', 'Head size'], ['torsoWidth', 'Torso width'], ['armWidth', 'Arm width'], ['legWidth', 'Leg width']],
  length: [['torsoLength', 'Torso length'], ['armLength', 'Arm length'], ['legLength', 'Leg length']],
} as const;
const percent = (value: number) => `${value}%`;

type Save = (next: SpriteCharacter) => void;

/** A drag updates the live preview immediately. Save on release. */
export function UnifiedSettings({ character, save }: { character: SpriteCharacter; save: Save }) {
  const look = activeRig(character);
  const [lift, choose] = useState<SpriteAnimation>('deadlift');
  const [group, select] = useState<keyof typeof parts>('size');
  const [draft, preview] = useState<{ part: Proportion; value: number } | null>(null);
  const clip = cardClipId(lift, 'rep');
  const live = draft ? resizePart(look, draft.part, draft.value) : look;
  const preset = RIG_PRESETS[look.build];
  const change = (next: UnifiedLook) => {
    preview(null);
    save({ ...character, unified: next });
  };
  return (
    <FormSection title="Character">
      <SegmentRow label="Preview" layout="fit" onChange={choose} options={lifts} testIDPrefix="rig-lift" value={lift} />
      <View style={styles.sample}>
        <SpriteView character={{ ...character, unified: live }} clip={clip} floor loop size={128} testID="settings-sprites-character-preview" />
      </View>
      <SegmentRow divider label="Preset" options={builds} testIDPrefix="rig-build" value={look.build}
        onChange={build => change(rigPreset(build))} />
      <SegmentRow divider label="Resolution" options={resolutions} testIDPrefix="rig-resolution" value={rigResolution(look)}
        onChange={resolution => change({ ...look, resolution })} />
      <SegmentRow divider label="Default camera" onChange={view => change({ ...look, view })} options={views}
        testIDPrefix="rig-view" value={look.view} />
      <SegmentRow divider label="Proportions" options={groups} testIDPrefix="rig-group" value={group} onChange={select} />
      {parts[group].map(([part, label]) => (
        <SliderRow key={part} divider label={label} testID={`rig-${part}`} format={percent}
          {...PROPORTION_RANGES[part]} value={live.proportions?.[part] ?? 100}
          onChange={value => preview({ part, value })} onChangeEnd={value => change(resizePart(look, part, value))} />
      ))}
      <ActionRow divider kind="act" label={`Reset to ${preset.name}`} testID="rig-reset"
        disabled={!look.proportions && look.view === preset.view && rigResolution(look) === preset.resolution} onPress={() => change(rigPreset(look.build))} />
    </FormSection>
  );
}

const styles = StyleSheet.create({
  sample: { alignItems: 'center', paddingVertical: uiSpace.sm },
});
