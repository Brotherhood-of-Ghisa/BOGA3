import { Stack, useRouter, type Href } from 'expo-router';
import { useState } from 'react';

import { SubPage } from '@/components/settings/sub-page';
import { ChoiceRow, FormSection, SegmentRow, SwitchRow } from '@/components/ui';
import { SETTINGS_SUB_PAGES } from '@/src/navigation/routes';
import { updatePreferences, useAccountLocalPreferenceState } from '@/src/preferences/hooks';
import type { ExerciseSpriteMode, SessionSpriteMode, SpriteSessionSize } from '@/src/preferences/model';
import { SPRITE_LIBRARIES, type SpriteLibrary } from '@/src/sprites/animations';
import type { SpriteCharacter } from '@/src/sprites/character';
import { reactionPreview } from '@/src/sprites/completion-reactions';
import { BOGA_SPRITE_IDLES, EXERCISE_SPRITE_IDLES, SPRITE_REACTION_PICKERS, type SpriteReactions } from '@/src/sprites/reactions';

import { SpriteAnimationOptions } from './animation-options';
import { SpritePreview } from './sprite-preview';

const LIBRARIES = SPRITE_LIBRARIES.map(({ id, label }) => ({ value: id, label }));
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
const SESSION_OPTIONS: readonly { value: SessionSpriteMode; label: string }[] = [
  { value: 'off', label: 'Off' }, { value: 'cards', label: 'Cards' }, { value: 'platform', label: 'Platform' },
];
const EXERCISE_OPTIONS: readonly { value: ExerciseSpriteMode; label: string }[] = [
  { value: 'off', label: 'Off' }, { value: 'default', label: 'Default' }, { value: 'mini', label: 'Geezer' },
];

export const characterSummary = (character: SpriteCharacter): string =>
  `${HAIR_LABELS[character.hairStyle]} · ${ACCESSORY_LABELS[character.accessory]}`;


/**
 * Settings → Sprites ([[sprites.settings]]): independent placement choices
 * retain their values while the master switch is off.
 */
export function SpritesSettingsScreen() {
  const router = useRouter();
  const { values, pending } = useAccountLocalPreferenceState();
  const current = { ...values, ...pending };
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
        <SegmentRow
          disabled={!current.spritesEnabled}
          divider
          label="Session overview"
          onChange={(sessionSpriteMode) => updatePreferences({ sessionSpriteMode })}
          options={SESSION_OPTIONS}
          testIDPrefix="settings-sprites-session"
          value={current.sessionSpriteMode}
        />
        <SegmentRow
          disabled={!current.spritesEnabled || current.sessionSpriteMode !== 'cards'}
          divider
          label="Card sprite size"
          onChange={(spriteSessionSize) => updatePreferences({ spriteSessionSize })}
          options={SIZE_OPTIONS}
          testIDPrefix="settings-sprites-size"
          value={current.spriteSessionSize}
        />
        <SegmentRow
          disabled={!current.spritesEnabled}
          divider
          label="Exercise logger"
          onChange={(exerciseSpriteMode) => updatePreferences({ exerciseSpriteMode })}
          options={EXERCISE_OPTIONS}
          testIDPrefix="settings-sprites-logger"
          value={current.exerciseSpriteMode}
        />
        <SwitchRow
          density="list"
          disabled={!current.spritesEnabled}
          divider
          label="In the timer"
          onValueChange={(spritesInTimer) => updatePreferences({ spritesInTimer })}
          testID="settings-sprites-in-timer"
          value={current.spritesInTimer}
        />
        <SwitchRow
          density="list"
          disabled={!current.spritesEnabled}
          divider
          label="Umarell"
          onValueChange={(spritesInUmarell) => updatePreferences({ spritesInUmarell })}
          testID="settings-sprites-in-umarell"
          value={current.spritesInUmarell}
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
        {key === 'idle' ? <IdleOptions reactions={current} /> : (
          <SpriteAnimationOptions<NonNullable<SpriteReactions['celebration' | 'toughDay']>>
            defaultLabel="Default"
            label={label}
            onChange={(clip) => updatePreferences({ spriteReactions: { ...current, [key]: clip } })}
            options={options}
            previewClip={reactionPreview}
            testID={`settings-sprites-${key}`}
            value={current[key]}
          />
        )}
      </SubPage>
    </>
  );
}

function IdleOptions({ reactions }: { reactions: SpriteReactions }) {
  const [library, setLibrary] = useState<SpriteLibrary>('boga');
  return (
    <>
      <FormSection>
        <SegmentRow label="Library" onChange={setLibrary} options={LIBRARIES} testIDPrefix="settings-idle-library" value={library} />
      </FormSection>
      {library === 'boga' ? (
        <SpriteAnimationOptions
          defaultLabel="Default"
          label="Idle"
          onChange={(idle) => updatePreferences({ spriteReactions: { ...reactions, idle } })}
          options={BOGA_SPRITE_IDLES}
          previewClip={reactionPreview}
          testID="settings-sprites-idle"
          value={reactions.idle}
        />
      ) : (
        <SpriteAnimationOptions
          defaultLabel="Default"
          label="Idle"
          onChange={(exerciseIdle) => updatePreferences({ spriteReactions: { ...reactions, exerciseIdle } })}
          options={EXERCISE_SPRITE_IDLES}
          previewClip={(clip) => clip}
          testID="settings-sprites-idle"
          value={reactions.exerciseIdle ?? null}
        />
      )}
    </>
  );
}
