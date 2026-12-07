import { useState } from 'react';
import { ScrollView } from 'react-native';

import { ChoiceRow, Icon, ListRow, Sheet } from '@/components/ui';
import { useAccountLocalPreferenceState } from '@/src/preferences/hooks';
import {
  BACK_SQUAT_ANIMATION, isSpriteAnimation, SPRITE_ANIMATION_LABELS, SPRITE_ANIMATIONS, type SpriteAnimation,
} from '@/src/sprites/animations';
import { cardClipId } from '@/src/sprites/clips';

import { BackSquatSprite } from './back-squat-sprite';
import { SpriteView } from './sprite-view';

const labelOf = (value: SpriteAnimation | null) => (value ? SPRITE_ANIMATION_LABELS[value] : 'None');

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
  const { values } = useAccountLocalPreferenceState();
  const shown = isSpriteAnimation(value) ? value : null;
  const pick = (next: SpriteAnimation | null) => {
    onChange(next);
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
        value={labelOf(shown)}
      />
      <Sheet dismissLabel="Close animation picker" onDismiss={() => setOpen(false)} testID="exercise-editor-animation-sheet" title="Animation" visible={open}>
        <ScrollView>
          {options.map((option, index) => {
            const isOn = shown === option;
            return (
              <ListRow
                accessibilityLabel={`Animation ${labelOf(option)}`}
                divider={index > 0}
                key={option ?? 'none'}
                label={labelOf(option)}
                leading={<Icon colorRole={isOn ? 'accent' : 'inkMuted'} name={isOn ? 'check' : 'circle'} size="md" />}
                meta={option === BACK_SQUAT_ANIMATION
                  ? <BackSquatSprite character={values.spriteCharacter} loop size={64} testID="back-squat-preview" />
                  : option && <SpriteView character={values.spriteCharacter} clip={cardClipId(option, 'rep')} loop size={64} />}
                onPress={() => pick(option)}
                selected={isOn}
                testID={`exercise-editor-animation-${option ?? 'none'}`}
              />
            );
          })}
        </ScrollView>
      </Sheet>
    </>
  );
}
