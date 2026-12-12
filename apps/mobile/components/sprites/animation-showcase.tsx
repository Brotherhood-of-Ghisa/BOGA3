import { Stack, useRouter, type Href } from 'expo-router';
import { useState, useSyncExternalStore } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { ActionRow, ChoiceRow, FigureText, FormSection, RadioRow, Screen, ScreenScroll, SegmentRow, SliderRow, uiSpace, useUiText } from '@/components/ui';
import { SubPage } from '@/components/settings/sub-page';
import { SETTINGS_SUB_PAGES } from '@/src/navigation/routes';
import { useAccountLocalPreferenceState } from '@/src/preferences/hooks';
import type { BoGaAnimation } from '@/src/sprites/animations';
import type { SpriteCharacter } from '@/src/sprites/character';
import {
  describeShown, INITIAL_SHOWCASE, SHOWCASE_DEFAULT_REPS, SHOWCASE_GROUPS, SHOWCASE_LIFTS, SHOWCASE_MAX_REPS, SHOWCASE_SPEEDS,
  showcaseLiftLabel, SPEED_LABELS, triggerShowcase, type ShowcaseRequest, type ShowcaseShown, type ShowcaseSpeed,
  type ShowcaseState,
} from '@/src/sprites/showcase';

import { BoGaRoutinePlayer } from './boga-routine-player';
import type { SpriteClock } from './sprite-view';

const SIZE = 128;

// The showcase and its lift picker page share the chosen lift for this app run;
// `choice` counts the choices, so each one (even of a lift chosen before) starts over.
type Chosen = { lift: BoGaAnimation; choice: number };
let chosen: Chosen = { lift: SHOWCASE_LIFTS[0], choice: 0 };
const liftListeners = new Set<() => void>();
const readLift = () => chosen;
const subscribeLift = (listener: () => void) => {
  liftListeners.add(listener);
  return () => { liftListeners.delete(listener); };
};
const chooseLift = (lift: BoGaAnimation) => {
  chosen = { lift, choice: chosen.choice + 1 };
  liftListeners.forEach((listener) => listener());
};
const useShowcaseLift = () => useSyncExternalStore(subscribeLift, readLift, readLift);
export const __resetShowcaseLiftForTests = () => chooseLift(SHOWCASE_LIFTS[0]);
export const SHOWCASE_LIFT_PICKER = `${SETTINGS_SUB_PAGES.spritesShowcase}?pick=lift`;

/** Animation showcase → Lift: the 14 BoGa Sprites lifts; a choice goes back to the showcase. */
export function ShowcaseLiftPickerScreen() {
  const router = useRouter();
  const { lift } = useShowcaseLift();
  return (
    <>
      <Stack.Screen options={{ title: 'Lift' }} />
      <SubPage testID="sprites-showcase-lift-picker">
        <FormSection>
          {SHOWCASE_LIFTS.map((option, index) => (
            <RadioRow
              checked={option === lift} divider={index > 0} key={option} label={showcaseLiftLabel(option)}
              onPress={() => { chooseLift(option); router.back(); }} testID={`sprites-showcase-lift-${option}`}
            />
          ))}
        </FormSection>
      </SubPage>
    </>
  );
}
const SPEED_OPTIONS = SHOWCASE_SPEEDS.map((speed) => ({ value: speed, label: SPEED_LABELS[speed] }));
const REPS: ShowcaseState = { kind: 'reps' };
const repsLabel = (reps: number) => `${reps} rep${reps === 1 ? '' : 's'}`;

/** The player, the inspector's line, the speed and the step: fixed above the triggers, so it stays in view. */
function ShowcaseStage({ character, lift, request, onEquipmentSec }: {
  character: SpriteCharacter; lift: BoGaAnimation; request: ShowcaseRequest; onEquipmentSec: number;
}) {
  const textRoles = useUiText();
  const reduced = useReducedMotion();
  const [shown, setShown] = useState<ShowcaseShown | null>(null);
  const [speed, setSpeed] = useState<ShowcaseSpeed>(1);
  const [steps, setSteps] = useState(0);
  const paused = speed === 0;
  const clock: SpriteClock = { paused, step: steps, speed: paused ? 1 : speed };
  return (
    <View style={styles.fixed}>
      <FormSection footnote={reduced ? 'Reduce Motion is on: still frames only' : undefined}>
        <View style={styles.stage}>
          <BoGaRoutinePlayer
            character={character} clock={clock} cue={request.cue} key={lift} lift={lift} onEquipmentSec={onEquipmentSec}
            onShown={setShown} rest={request.rest} seed={`showcase:${lift}`} size={SIZE} testID="sprites-showcase-sprite"
          />
          <Text allowFontScaling={false} style={textRoles.meta} testID="sprites-showcase-shown">
            {shown ? <FigureText>{describeShown(shown)}</FigureText> : ' '}
          </Text>
        </View>
        <SegmentRow
          divider label="Speed" layout="fit" onChange={setSpeed} options={SPEED_OPTIONS} testIDPrefix="sprites-showcase-speed"
          value={speed}
        />
        <ActionRow
          disabled={!paused} divider kind="act" label="Step one frame" onPress={() => setSteps((count) => count + 1)}
          testID="sprites-showcase-step"
        />
      </FormSection>
    </View>
  );
}

/**
 * Settings → Sprites → Animation showcase ([[sprites.showcase]]): one BoGa
 * Sprites lift, any state of its routine triggered from the frame on screen,
 * paused, stepped or slowed.
 */
export function AnimationShowcaseScreen() {
  const { values, pending } = useAccountLocalPreferenceState();
  const { spriteCharacter, spriteOnEquipmentSec } = { ...values, ...pending };
  const router = useRouter();
  const { lift, choice } = useShowcaseLift();
  // A request belongs to one choice of lift: a new choice starts over, waiting.
  const [asked, setAsked] = useState({ choice, request: INITIAL_SHOWCASE });
  const request = asked.choice === choice ? asked.request : INITIAL_SHOWCASE;
  const [reps, setReps] = useState(SHOWCASE_DEFAULT_REPS);
  const [draggedReps, setDraggedReps] = useState<number | null>(null);
  const trigger = (state: ShowcaseState) => setAsked({ choice, request: triggerShowcase(request, lift, state, reps) });
  return (
    <Screen testID="settings-sprites-showcase-screen">
      <ShowcaseStage character={spriteCharacter} lift={lift} onEquipmentSec={spriteOnEquipmentSec} request={request} />
      <ScreenScroll testID="sprites-showcase-triggers">
        <FormSection>
          <ChoiceRow
            label="Lift" onPress={() => router.push(SHOWCASE_LIFT_PICKER as Href)} testID="sprites-showcase-lift"
            value={showcaseLiftLabel(lift)}
          />
        </FormSection>
        <FormSection>
          <SliderRow
            format={String} label="Reps" max={SHOWCASE_MAX_REPS} min={1} onChange={setDraggedReps}
            onChangeEnd={(value) => { setReps(value); setDraggedReps(null); }} spoken={repsLabel}
            testID="sprites-showcase-reps" value={draggedReps ?? reps}
          />
          <ActionRow
            divider kind="act" label={`Play ${repsLabel(reps)}`} onPress={() => trigger(REPS)}
            testID="sprites-showcase-play-reps"
          />
        </FormSection>
        {SHOWCASE_GROUPS.map(({ key, title, options }) => (
          <FormSection key={key} title={title}>
            {options.map(({ value, label, state }, index) => (
              <ActionRow
                divider={index > 0} key={value} kind="act" label={label} onPress={() => trigger(state)}
                testID={`sprites-showcase-${key}-${value}`}
              />
            ))}
          </FormSection>
        ))}
      </ScreenScroll>
    </Screen>
  );
}

const styles = StyleSheet.create({
  fixed: { paddingHorizontal: uiSpace.lg, paddingTop: uiSpace.lg },
  stage: { alignItems: 'center', gap: uiSpace.xs, paddingVertical: uiSpace.sm },
});
