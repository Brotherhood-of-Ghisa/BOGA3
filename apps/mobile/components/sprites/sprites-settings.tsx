import { Stack, useRouter, type Href } from 'expo-router';

import { SubPage } from '@/components/settings/sub-page';
import { ChoiceRow, FormSection, SegmentRow, SwitchRow } from '@/components/ui';
import { SETTINGS_SUB_PAGES } from '@/src/navigation/routes';
import { updatePreferences, useAccountLocalPreferenceState } from '@/src/preferences/hooks';
import type { SpriteSessionSize } from '@/src/preferences/model';
import type { SpriteCharacter } from '@/src/sprites/character';
import { SPRITE_REACTION_PICKERS, type SpriteReactions } from '@/src/sprites/reactions';

import { SpriteAnimationOptions } from './animation-options';
import { SpritePreview } from './sprite-preview';

const PREVIEW_CLIPS = ['squat/pr', 'squat/below', 'squat/way-below'] as const;

const HAIR_LABELS: Readonly<Record<SpriteCharacter['hairStyle'], string>> = {
  short: 'Short', ponytail: 'Ponytail', buzz: 'Buzz', bald: 'Bald',
};
const ACCESSORY_LABELS: Readonly<Record<SpriteCharacter['accessory'], string>> = {
  headband: 'Headband', cap: 'Cap', belt: 'Belt', wraps: 'Wraps', none: 'No accessory',
};

const SIZE_OPTIONS: readonly { value: SpriteSessionSize; label: string }[] = [
  { value: 32, label: 'Small' }, { value: 48, label: 'Medium' }, { value: 64, label: 'Large' },
];

export const characterSummary = (character: SpriteCharacter): string =>
  `${HAIR_LABELS[character.hairStyle]} · ${ACCESSORY_LABELS[character.accessory]}`;


/**
 * Settings → Sprites ([[sprites.settings]]): the master switch, then a switch
 * per place, which keeps its value but is disabled while the master is off,
 * with the session cards' sprite size under the session's; and the character,
 * edited on its own page.
 */
export function SpritesSettingsScreen() {
  const router = useRouter();
  const { values, pending } = useAccountLocalPreferenceState();
  const current = { ...values, ...pending };
  const inMini = current.spritesEnabled && current.spritesInMini;
  return (
    <SubPage testID="settings-sprites-screen">
      <FormSection>
        <SpritePreview character={current.spriteCharacter} clips={PREVIEW_CLIPS} testID="settings-sprites-preview" />
      </FormSection>
      <FormSection footnote="Off by default while we try it" title="Show sprites">
        <SwitchRow
          density="list"
          label="Sprites"
          onValueChange={(spritesEnabled) => updatePreferences({ spritesEnabled })}
          testID="settings-sprites-enabled"
          value={current.spritesEnabled}
        />
        <SwitchRow
          density="list"
          disabled={!current.spritesEnabled || inMini}
          divider
          label="In the session"
          onValueChange={(spritesInSession) => updatePreferences({ spritesInSession })}
          testID="settings-sprites-in-session"
          value={current.spritesInSession && !inMini}
        />
        <SegmentRow
          disabled={!current.spritesEnabled || !current.spritesInSession || inMini}
          divider
          label="Size in the session"
          onChange={(spriteSessionSize) => updatePreferences({ spriteSessionSize })}
          options={SIZE_OPTIONS}
          testIDPrefix="settings-sprites-size"
          value={current.spriteSessionSize}
        />
        <SwitchRow
          density="list"
          disabled={!current.spritesEnabled || inMini}
          divider
          label="In the timer"
          onValueChange={(spritesInTimer) => updatePreferences({ spritesInTimer })}
          testID="settings-sprites-in-timer"
          value={current.spritesInTimer && !inMini}
        />
        <SwitchRow
          density="list"
          disabled={!current.spritesEnabled}
          divider
          label="Workout Mini"
          onValueChange={(spritesInMini) => updatePreferences({ spritesInMini })}
          testID="settings-sprites-in-mini"
          value={current.spritesInMini}
        />
      </FormSection>
      <FormSection title="Character">
        <ChoiceRow
          label="Customise"
          onPress={() => router.push(SETTINGS_SUB_PAGES.spritesCharacter as Href)}
          testID="settings-sprites-character-row"
          value={characterSummary(current.spriteCharacter)}
        />
      </FormSection>
      <FormSection title="Workout reactions">
        {SPRITE_REACTION_PICKERS.map(({ key, label, options }, index) => (
          <ChoiceRow
            divider={index > 0}
            key={key}
            label={label}
            onPress={() => router.push({ pathname: SETTINGS_SUB_PAGES.sprites, params: { reaction: key } })}
            testID={`settings-sprites-${key}`}
            value={options.find((option) => option.value === current.spriteReactions[key])?.label ?? 'None'}
          />
        ))}
      </FormSection>
    </SubPage>
  );
}

export function SpriteReactionSettingsScreen({ picker }: { picker: (typeof SPRITE_REACTION_PICKERS)[number] }) {
  const { values, pending } = useAccountLocalPreferenceState();
  const current = pending.spriteReactions ?? values.spriteReactions;
  const { key, label, options } = picker;
  return (
    <>
      <Stack.Screen options={{ title: label }} />
      <SubPage testID="settings-sprite-reaction-screen">
        <FormSection footnote={key === 'toughDay' ? 'Preview only for now' : undefined}>
          <SpriteAnimationOptions<NonNullable<SpriteReactions[keyof SpriteReactions]>>
            label={label}
            onChange={(clip) => updatePreferences({ spriteReactions: { ...current, [key]: clip } })}
            options={options}
            previewClip={(clip) => clip}
            testID={`settings-sprites-${key}`}
            value={current[key]}
          />
        </FormSection>
      </SubPage>
    </>
  );
}
