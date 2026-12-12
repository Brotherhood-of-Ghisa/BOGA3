import { Stack, useRouter, type Href } from 'expo-router';
import { useState } from 'react';

import { SubPage } from '@/components/settings/sub-page';
import { ActionButton, ActionRow, ChoiceRow, FormSection, Notice, SegmentRow, SliderRow, SwitchRow } from '@/components/ui';
import { SETTINGS_SUB_PAGES } from '@/src/navigation/routes';
import { updatePreferences, useAccountLocalPreferenceState } from '@/src/preferences/hooks';
import type { AccountLocalPreferences, ExerciseSpriteMode, SessionSpriteMode, SpriteSessionSize } from '@/src/preferences/model';
import type { SpriteCharacter } from '@/src/sprites/character';
import type { ReactionClip, SpriteReactionPicker } from '@/src/sprites/reactions';
import {
  MAX_IDLE_MIN, MAX_ON_EQUIPMENT_SEC, MAX_SPRITE_REPS, MIN_IDLE_MIN, MIN_SLEEP_MIN, ON_EQUIPMENT_STEP_SEC, SLEEP_UNTIL_WOKEN,
  SPRITE_REPS_AS_LOGGED,
} from '@/src/sprites/routine-settings';

import { SpriteAnimationOptions } from './animation-options';
import { SpritePreview, useSpriteLibrary } from './sprite-preview';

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
  { value: 'bottom', label: 'Bottom' },
];
const EXERCISE_OPTIONS: readonly { value: ExerciseSpriteMode; label: string }[] = [
  { value: 'off', label: 'Off' }, { value: 'default', label: 'Default' }, { value: 'mini', label: 'Geezer' },
];

export const characterSummary = (character: SpriteCharacter): string =>
  `${HAIR_LABELS[character.hairStyle]} · ${ACCESSORY_LABELS[character.accessory]}`;

type RoutineField = 'spriteReps' | 'spriteOnEquipmentSec' | 'spriteIdleMin' | 'spriteSleepMin';

// The BoGa routine's sliders (`src/sprites/routine-settings.ts`): each value is the slider's position.
// Spoken in full ([[copy.hold-duration]]): `10 seconds`, `1 minute`.
const counted = (count: number, unit: string) => `${count} ${unit}${count === 1 ? '' : 's'}`;
const sleepFor = (min: number, short: boolean) =>
  (min === SLEEP_UNTIL_WOKEN ? 'Until woken' : short ? `${min} min` : counted(min, 'minute'));
const ROUTINE_SLIDERS: readonly {
  field: RoutineField; label: string; min: number; max: number; step?: number; testID: string;
  format: (value: number) => string; spoken: (value: number) => string;
}[] = [
  {
    field: 'spriteReps', label: 'Reps', min: SPRITE_REPS_AS_LOGGED, max: MAX_SPRITE_REPS, testID: 'settings-sprites-reps',
    format: (reps) => (reps === SPRITE_REPS_AS_LOGGED ? 'As logged' : String(reps)),
    spoken: (reps) => (reps === SPRITE_REPS_AS_LOGGED ? 'As logged' : counted(reps, 'rep')),
  },
  {
    field: 'spriteOnEquipmentSec', label: 'On equipment', min: 0, max: MAX_ON_EQUIPMENT_SEC, step: ON_EQUIPMENT_STEP_SEC,
    testID: 'settings-sprites-on-equipment', format: (sec) => `${sec} s`, spoken: (sec) => counted(sec, 'second'),
  },
  {
    field: 'spriteIdleMin', label: 'Idle', min: MIN_IDLE_MIN, max: MAX_IDLE_MIN, testID: 'settings-sprites-idle',
    format: (min) => `${min} min`, spoken: (min) => counted(min, 'minute'),
  },
  {
    field: 'spriteSleepMin', label: 'Sleep', min: MIN_SLEEP_MIN, max: SLEEP_UNTIL_WOKEN, testID: 'settings-sprites-sleep',
    format: (min) => sleepFor(min, true), spoken: (min) => sleepFor(min, false),
  },
];
// Wide enough for `Until woken` and `As logged`.
const ROUTINE_VALUE_WIDTH = 84;

/** The BoGa routine's four sliders ([[sprites.settings]]): the value follows a drag, and is saved where it is let go. */
function RoutineSliders({ current }: { current: AccountLocalPreferences }) {
  const [dragging, setDragging] = useState<Partial<Record<RoutineField, number>>>({});
  return (
    <FormSection title="Routine">
      {ROUTINE_SLIDERS.map(({ field, testID, ...slider }, index) => (
        <SliderRow
          {...slider}
          divider={index > 0}
          key={field}
          onChange={(value) => setDragging((values) => ({ ...values, [field]: value }))}
          onChangeEnd={(value) => {
            updatePreferences({ [field]: value });
            setDragging(({ [field]: _done, ...values }) => values);
          }}
          testID={testID}
          value={dragging[field] ?? current[field]}
          valueWidth={ROUTINE_VALUE_WIDTH}
        />
      ))}
    </FormSection>
  );
}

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
          layout="fit"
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
      {current.spritesEnabled && <RoutineSliders current={current} />}
      <FormSection title="Character">
        <ChoiceRow
          label="Customise"
          onPress={() => router.push(SETTINGS_SUB_PAGES.spritesCharacter as Href)}
          testID="settings-sprites-character-row"
          value={characterSummary(current.spriteCharacter)}
        />
        <ActionRow
          divider
          label="Animation showcase"
          onPress={() => router.push(SETTINGS_SUB_PAGES.spritesShowcase as Href)}
          testID="settings-sprites-showcase-row"
        />
      </FormSection>
    </SubPage>
  );
}

export function SpriteReactionSettingsScreen({ picker }: { picker: SpriteReactionPicker }) {
  const { values, pending, error, retry } = useAccountLocalPreferenceState();
  const current = pending.spriteReactions ?? values.spriteReactions;
  const library = useSpriteLibrary();
  const { key, label, options } = picker;
  return (
    <>
      <Stack.Screen options={{ title: label }} />
      <SubPage testID="settings-sprite-reaction-screen">
        <SpriteAnimationOptions<ReactionClip>
          label={label}
          onChange={(clip) => updatePreferences({
            spriteReactions: { ...current, [library]: { ...current[library], [key]: clip } },
          })}
          options={options.filter(option => option.library === library)}
          previewClip={(clip) => clip}
          testID={`settings-sprites-${key}`}
          value={current[library][key]}
        />
        {error && <Notice tone="danger" message={error} action={<ActionButton label="Retry" onPress={retry} variant="text" />} />}
      </SubPage>
    </>
  );
}
