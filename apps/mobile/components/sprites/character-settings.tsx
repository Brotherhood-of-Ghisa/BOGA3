import { Stack, useRouter } from 'expo-router';
import { useState } from 'react';

import { SubPage } from '@/components/settings/sub-page';
import { ChoiceRow, FormSection, RadioRow, SegmentRow, SliderRow, StatePanel, SwatchRow } from '@/components/ui';
import { SETTINGS_SUB_PAGES, spritesColourHref } from '@/src/navigation/routes';
import { updatePreferences, useAccountLocalPreferenceState } from '@/src/preferences/hooks';
import { CHARACTER_SWATCHES, type Accessory, type HairStyle, type SpriteCharacter } from '@/src/sprites/character';
import { hexToHsl, hslToHex, type CharacterMaterial } from '@/src/sprites/palette';
import { reactionPickers } from '@/src/sprites/reactions';
import { UMARELL_OPTIONS, type UmarellStyle } from '@/src/sprites/umarell';

import { SpritePreview, useSpriteLibrary } from './sprite-preview';
import { UmarellSprite } from './umarell-sprite';
import { UnifiedSettings } from './unified-settings';

const PREVIEW_CLIPS = ['squat/pr', 'squat/above'] as const;

export const CHARACTER_PARTS: readonly { material: CharacterMaterial; label: string }[] = [
  { material: 'hair', label: 'Hair' },
  { material: 'skin', label: 'Skin' },
  { material: 'top', label: 'Top' },
  { material: 'bottoms', label: 'Bottoms' },
  { material: 'acc', label: 'Accessory' },
];

const HAIR_OPTIONS: readonly { value: HairStyle; label: string }[] = [
  { value: 'short', label: 'Short' }, { value: 'ponytail', label: 'Tail' },
  { value: 'buzz', label: 'Buzz' }, { value: 'bald', label: 'Bald' },
];
const EXTRA_OPTIONS: readonly { value: Accessory; label: string }[] = [
  { value: 'headband', label: 'Band' }, { value: 'cap', label: 'Cap' }, { value: 'belt', label: 'Belt' },
  { value: 'wraps', label: 'Wraps' }, { value: 'none', label: 'None' },
];

const saveCharacter = (character: SpriteCharacter, patch: Partial<SpriteCharacter>) =>
  updatePreferences({ spriteCharacter: { ...character, ...patch } });

/**
 * Settings → Sprites → Customise ([[sprites.settings]], [[sprites.workout-reactions]]).
 */
export function CharacterSettingsScreen() {
  const router = useRouter();
  const { values, pending } = useAccountLocalPreferenceState();
  const character = pending.spriteCharacter ?? values.spriteCharacter;
  const library = useSpriteLibrary();
  const reactions = (pending.spriteReactions ?? values.spriteReactions)[library];
  return (
    <SubPage testID="settings-sprites-character-screen">
      <FormSection>
        <SpritePreview character={character} clips={PREVIEW_CLIPS} libraryLabel="Library" testID="settings-sprites-character-preview" />
      </FormSection>
      <UnifiedSettings character={character} save={(spriteCharacter) => updatePreferences({ spriteCharacter })} />
      <FormSection title="Workout reactions">
        {reactionPickers(library).map(({ key, label, options }, index) => (
          <ChoiceRow
            divider={index > 0}
            key={key}
            label={label}
            onPress={() => router.push({ pathname: SETTINGS_SUB_PAGES.sprites, params: { reaction: key } })}
            testID={`settings-sprites-${key}`}
            value={options.find(option => option.library === library && option.value === reactions[key])?.label ?? 'None'}
          />
        ))}
      </FormSection>
      <FormSection title="Colours">
        {CHARACTER_PARTS.map((part, index) => (
          <SwatchRow
            divider={index > 0}
            key={part.material}
            label={part.label}
            onChange={(hex) => saveCharacter(character, { [part.material]: hex })}
            onCustom={() => router.push(spritesColourHref(part.material))}
            swatches={CHARACTER_SWATCHES[part.material]}
            testIDPrefix={`settings-sprites-colour-${part.material}`}
            value={character[part.material]}
          />
        ))}
      </FormSection>
      <FormSection title="Style">
        <SegmentRow
          label="Hair"
          onChange={(hairStyle) => saveCharacter(character, { hairStyle })}
          options={HAIR_OPTIONS}
          testIDPrefix="settings-sprites-hair"
          value={character.hairStyle}
        />
        <SegmentRow
          divider
          label="Extra"
          onChange={(accessory) => saveCharacter(character, { accessory })}
          options={EXTRA_OPTIONS}
          testIDPrefix="settings-sprites-accessory"
          value={character.accessory}
        />
      </FormSection>
      <UmarellOptions selected={pending.umarellStyle ?? values.umarellStyle} />
    </SubPage>
  );
}

function UmarellOptions({ selected }: { selected: UmarellStyle }) {
  return (
    <FormSection title="Umarell">
      {UMARELL_OPTIONS.map(({ value, label }, index) => (
        <RadioRow
          accessibilityLabel={`Umarell ${label}`}
          checked={selected === value}
          divider={index > 0}
          key={value}
          label={label}
          meta={<UmarellSprite size={64} testID={`settings-umarell-preview-${value}`} variant={value} />}
          onPress={() => updatePreferences({ umarellStyle: value })}
          testID={`settings-umarell-${value}`}
        />
      ))}
    </FormSection>
  );
}

const isMaterial = (value: unknown): value is CharacterMaterial =>
  CHARACTER_PARTS.some((part) => part.material === value);

const HUE_TRACK = Array.from({ length: 7 }, (_, index) => hslToHex({ h: index * 60, s: 0.8, l: 0.55 }));
const percent = (value: number) => `${Math.round(value)}%`;

type Hsl = { h: number; s: number; l: number };
const colourOf = (hsl: Hsl) => hslToHex({ h: hsl.h, s: hsl.s / 100, l: hsl.l / 100 });

/** A part's custom colour as hue, saturation and lightness; the preview follows the drag, each release saves. */
function CustomColour({ part, label, character }: { part: CharacterMaterial; label: string; character: SpriteCharacter }) {
  const [hsl, setHsl] = useState<Hsl>(() => {
    const start = hexToHsl(character[part]);
    return { h: Math.round(start.h), s: Math.round(start.s * 100), l: Math.round(start.l * 100) };
  });
  const change = (patch: Partial<Hsl>) => setHsl((current) => ({ ...current, ...patch }));
  const save = (patch: Partial<Hsl>) => saveCharacter(character, { [part]: colourOf({ ...hsl, ...patch }) });
  return (
    <>
      <FormSection>
        <SpritePreview character={{ ...character, [part]: colourOf(hsl) }} clips={PREVIEW_CLIPS} testID="settings-sprites-colour-preview" />
      </FormSection>
      <FormSection title={label}>
        <SliderRow
          format={(h) => `${h}°`} label="Hue" max={359} onChange={(h) => change({ h })} onChangeEnd={(h) => save({ h })}
          testID="settings-sprites-colour-hue" trackColours={HUE_TRACK} value={hsl.h}
        />
        <SliderRow
          divider format={percent} label="Saturation" max={100} onChange={(s) => change({ s })} onChangeEnd={(s) => save({ s })}
          testID="settings-sprites-colour-saturation" value={hsl.s}
        />
        <SliderRow
          divider format={percent} label="Lightness" max={100} onChange={(l) => change({ l })} onChangeEnd={(l) => save({ l })}
          testID="settings-sprites-colour-lightness" value={hsl.l}
        />
      </FormSection>
    </>
  );
}

/** Settings → Sprites → Customise → a part's custom colour, titled by the part. */
export function CharacterColourScreen({ part }: { part: unknown }) {
  const { values, pending } = useAccountLocalPreferenceState();
  const character = pending.spriteCharacter ?? values.spriteCharacter;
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
      <CustomColour character={character} label={label} part={part} />
    </SubPage>
  );
}
