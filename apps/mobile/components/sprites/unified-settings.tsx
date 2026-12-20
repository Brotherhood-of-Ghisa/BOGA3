import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { FormSection, SegmentRow, SwitchRow, uiSpace, useUiText } from '@/components/ui';
import type { ExerciseSpriteAnimation } from '@/src/sprites/animations';
import { DEFAULT_UNIFIED_LOOK, type SpriteCharacter, type UnifiedLook } from '@/src/sprites/character';
import { cardClipId } from '@/src/sprites/clips';
import type { UnifiedLift } from '@/src/sprites/unified-motion';

import { ExerciseRepSprite } from './exercise-rep-sprite';
import { SpriteView } from './sprite-view';

const lifts: { value: UnifiedLift; label: string; reference: Exclude<ExerciseSpriteAnimation, 'kettlebell-swing'> }[] = [
  { value: 'deadlift', label: 'Deadlift', reference: 'barbell-deadlift' },
  { value: 'pullup', label: 'Pull-up', reference: 'pull-up' },
  { value: 'seated-leg-extension-machine', label: 'Leg ext.', reference: 'seated-leg-extension-machine-exercise-sprites' },
];
const builds = [{ value: 'boga', label: 'BoGa' }, { value: 'exercise', label: 'Exercise' }] as const;
const views = [{ value: 'auto', label: 'Per lift' }, { value: 'side', label: 'Side' }] as const;

/** Compare both original clips with the same character on the new rig.
 * This setting only changes the three named BoGa lifts ([[sprites.libraries]]). */
export function UnifiedSettings({ character, save }: {
  character: SpriteCharacter; save: (next: SpriteCharacter) => void;
}) {
  const [lift, choose] = useState<UnifiedLift>('deadlift');
  const { unified, ...original } = character;
  const text = useUiText();
  const clip = cardClipId(lift, 'rep');
  const reference = lifts.find(item => item.value === lift)!.reference;
  const change = (next: UnifiedLook) => save({ ...original, unified: next });
  return (
    <FormSection title="BoGa Sprites">
      <SwitchRow density="list" label="Unified rig" onValueChange={on => save(on ? { ...original, unified: DEFAULT_UNIFIED_LOOK } : original)}
        testID="settings-sprites-unified" value={!!unified} />
      {unified ? (
        <>
          <SegmentRow divider label="Compare" layout="fit" onChange={choose} options={lifts} testIDPrefix="rig-lift" value={lift} />
          <View style={styles.row}>
            <View style={styles.sample}>
              <SpriteView character={original} clip={clip} floor loop size={80} testID="rig-original" />
              <Text allowFontScaling={false} style={text.meta}>BoGa</Text>
            </View>
            <View style={styles.sample}>
              <ExerciseRepSprite animation={reference} character={original} loop size={80} testID="rig-exercise" />
              <Text allowFontScaling={false} style={text.meta}>Exercise</Text>
            </View>
            <View style={styles.sample}>
              <SpriteView character={character} clip={clip} floor loop size={80} testID="rig-unified" />
              <Text allowFontScaling={false} style={text.meta}>Unified</Text>
            </View>
          </View>
          <SegmentRow divider label="Character build" options={builds} testIDPrefix="rig-build" value={unified.build}
            onChange={build => change({ build, view: build === 'boga' ? 'side' : 'auto' })} />
          <SegmentRow divider label="Camera" onChange={view => change({ ...unified, view })} options={views}
            testIDPrefix="rig-view" value={unified.view} />
        </>
      ) : null}
    </FormSection>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', paddingVertical: uiSpace.sm },
  sample: { flex: 1, alignItems: 'center', gap: uiSpace.xs },
});
