import { Stack, useRouter } from 'expo-router';
import { View } from 'react-native';

import { SubPage } from '@/components/settings/sub-page';
import { ChoiceRow, FormSection, RadioRow, StatePanel, makeStyles, uiSpace } from '@/components/ui';
import { uiMark } from '@/components/ui/marks';
import { spritesColourHref } from '@/src/navigation/routes';
import { updatePreferences, useAccountLocalPreferenceState } from '@/src/preferences/hooks';
import {
  ACCESSORIES, CHARACTER_SWATCHES, HAIR_STYLES, swatchName, type SpriteCharacter,
} from '@/src/sprites/character';
import type { CharacterMaterial } from '@/src/sprites/palette';

import { SpritePreview } from './sprite-preview';
import { ACCESSORY_LABELS, HAIR_LABELS } from './sprites-settings';

const PREVIEW_CLIPS = ['pr', 'above'] as const;
const SWATCH_SIZE = 24;

export const CHARACTER_PARTS: readonly { material: CharacterMaterial; label: string }[] = [
  { material: 'hair', label: 'Hair' },
  { material: 'skin', label: 'Skin' },
  { material: 'top', label: 'Top' },
  { material: 'bottoms', label: 'Bottoms' },
  { material: 'acc', label: 'Accessory' },
];

const saveCharacter = (character: SpriteCharacter, patch: Partial<SpriteCharacter>) =>
  updatePreferences({ spriteCharacter: { ...character, ...patch } });

function useCharacter(): SpriteCharacter {
  const { values, pending } = useAccountLocalPreferenceState();
  return pending.spriteCharacter ?? values.spriteCharacter;
}

/**
 * Settings → Sprites → Character: one character for every sprite. Each part's
 * colour opens its own list; hair and accessory choose in place. Saved as it
 * changes.
 */
export function CharacterSettingsScreen() {
  const router = useRouter();
  const character = useCharacter();
  return (
    <SubPage testID="settings-sprites-character-screen">
      <FormSection>
        <SpritePreview character={character} clips={PREVIEW_CLIPS} testID="settings-sprites-character-preview" />
      </FormSection>
      <FormSection title="Colours">
        {CHARACTER_PARTS.map((part, index) => (
          <ChoiceRow
            divider={index > 0}
            key={part.material}
            label={part.label}
            onPress={() => router.push(spritesColourHref(part.material))}
            testID={`settings-sprites-colour-${part.material}`}
            value={swatchName(part.material, character[part.material])}
          />
        ))}
      </FormSection>
      <FormSection title="Hair">
        {HAIR_STYLES.map((hairStyle, index) => (
          <RadioRow
            checked={character.hairStyle === hairStyle}
            divider={index > 0}
            key={hairStyle}
            label={HAIR_LABELS[hairStyle]}
            onPress={() => saveCharacter(character, { hairStyle })}
            testID={`settings-sprites-hair-${hairStyle}`}
          />
        ))}
      </FormSection>
      <FormSection title="Accessory">
        {ACCESSORIES.map((accessory, index) => (
          <RadioRow
            checked={character.accessory === accessory}
            divider={index > 0}
            key={accessory}
            label={ACCESSORY_LABELS[accessory]}
            onPress={() => saveCharacter(character, { accessory })}
            testID={`settings-sprites-accessory-${accessory}`}
          />
        ))}
      </FormSection>
    </SubPage>
  );
}

const isMaterial = (value: unknown): value is CharacterMaterial =>
  CHARACTER_PARTS.some((part) => part.material === value);

/** One part's colours as radio rows, each with its swatch; the page is titled by the part. */
export function CharacterColourScreen({ part }: { part: unknown }) {
  const styles = useStyles();
  const character = useCharacter();
  if (!isMaterial(part)) {
    return (
      <SubPage testID="settings-sprites-colour-screen">
        <StatePanel body="This colour isn't available." testID="settings-sprites-colour-missing" />
      </SubPage>
    );
  }
  const label = CHARACTER_PARTS.find((entry) => entry.material === part)?.label ?? part;
  return (
    <SubPage testID="settings-sprites-colour-screen">
      <Stack.Screen options={{ title: label }} />
      <FormSection title={label}>
        {CHARACTER_SWATCHES[part].map((swatch, index) => (
          <RadioRow
            checked={character[part] === swatch.hex}
            divider={index > 0}
            key={swatch.hex}
            label={swatch.name}
            meta={<View style={[styles.swatch, { backgroundColor: swatch.hex }]} />}
            onPress={() => saveCharacter(character, { [part]: swatch.hex })}
            testID={`settings-sprites-colour-${part}-${swatch.name.toLowerCase()}`}
          />
        ))}
      </FormSection>
    </SubPage>
  );
}

// A filled disc with a hairline ring, so a colour like the card's still shows.
const useStyles = makeStyles((roles) => ({
  swatch: {
    ...uiMark.ring(roles.ruleSoft, SWATCH_SIZE),
    marginRight: uiSpace.xs,
  },
}));
