import { Text } from 'react-native';
import { changeToneColourIn, useUiRoles, useUiText } from '@/components/ui';
import type { PredictionTone } from '@/src/groups/prediction-view-model';

const CHANGE_TONE = { gain: 'positive', loss: 'negative', even: 'neutral' } as const;

/** The ink a profit's tone takes; the sign still speaks without the hue. */
export function usePredictionToneColour(tone: PredictionTone): string {
  return changeToneColourIn(useUiRoles(), CHANGE_TONE[tone]);
}

/** A signed profit figure in its gain or loss ink, right-aligned in a fixed width. */
export function ProfitFigure({ label, tone, width }: { label: string; tone: PredictionTone; width: number }) {
  const text = useUiText();
  const colour = usePredictionToneColour(tone);
  return <Text allowFontScaling={false} style={[text.figure, { width, textAlign: 'right', color: colour }]}>{label}</Text>;
}
