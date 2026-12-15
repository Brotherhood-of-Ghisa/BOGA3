import { useId, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, Ellipse, Mask, RadialGradient, Stop } from 'react-native-svg';

import { Card } from '@/components/ui/card';
import { FigureText } from '@/components/ui/figure-text';
import { Icon } from '@/components/ui/icon';
import { useUiText } from '@/components/ui/text-roles';
import { useUiRoles } from '@/components/ui/theme-context';
import { uiSpace } from '@/components/ui/tokens';
import type { IncognitoBlock } from '@/src/groups/incognito';

const height = { short: 96, medium: 136, tall: 200 };

type Mark = { cx: number; cy: number; rx: number; ry: number; opacity: number };

// Always draw a full sheet, in a fixed coordinate system. Neither the number
// of rows nor the choice of columns depends on the session or the height.
export function incognitoPattern(variant: number): Mark[] {
  let seed = Math.imul(variant + 1, 0x9e3779b1);
  const next = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const softness = 16 + next() * 3;
  const title = 82 + next() * 44;
  const marks = [
    { cx: 14 + title / 2, cy: 23, rx: title * 0.68, ry: softness * 1.2, opacity: 0.23 },
    { cx: 326, cy: 24, rx: 31, ry: softness, opacity: 0.1 },
  ];
  for (let cy = 54; cy < height.tall; cy += 24 + next() * 6) {
    for (const x of [30, 87, 120, 217, 252, 293, 327]) {
      if (next() < 0.14) continue;
      marks.push({ cx: x + next() * 8 - 4, cy: cy + next() * 5 - 2,
        rx: 19 + next() * 18, ry: softness + next() * 3, opacity: 0.08 + next() * 0.075 });
    }
  }
  return marks;
}

export function IncognitoExerciseCard({ block }: { block: IncognitoBlock }) {
  const roles = useUiRoles();
  const text = useUiText();
  const marks = useMemo(() => incognitoPattern(block.variant), [block.variant]);
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const label = block.name
    ? `${block.name}, Incognito, sets hidden, ${block.size} block`
    : `Incognito exercise, ${block.size} block`;
  return (
    <Card testID="incognito-exercise-card">
      <View accessible accessibilityLabel={label}>
        {block.name ? (
          <Text accessible={false} allowFontScaling={false} style={[text.title, styles.name]}>
            <FigureText strong>{block.name}</FigureText>
          </Text>
        ) : null}
        <View style={[styles.frame, { height: height[block.size] }]}>
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
            pointerEvents="none" style={StyleSheet.absoluteFill}>
            <Svg width="100%" height={height.tall} viewBox={`0 0 360 ${height.tall}`} preserveAspectRatio="none">
              <Defs>
                <RadialGradient id={`ink${id}`}>
                  <Stop offset="0" stopColor={roles.ink} />
                  <Stop offset="0.45" stopColor={roles.ink} stopOpacity={0.65} />
                  <Stop offset="1" stopColor={roles.ink} stopOpacity={0} />
                </RadialGradient>
                <RadialGradient id={`clear${id}`}>
                  <Stop offset="0.38" stopColor={roles.ink} />
                  <Stop offset="0.7" stopColor={roles.ink} stopOpacity={0.82} />
                  <Stop offset="1" stopColor={roles.ink} stopOpacity={0} />
                </RadialGradient>
                <Mask id={`centre${id}`} maskType="alpha" maskUnits="userSpaceOnUse" width={360} height={height.tall}>
                  <Ellipse cx={180} cy={height[block.size] / 2} rx={88} ry={64} fill={`url(#clear${id})`} />
                </Mask>
              </Defs>
              {marks.map((mark, index) => <Ellipse key={index} {...mark} fill={`url(#ink${id})`} />)}
              {/* The card ground gently clears the centre around the moving label. */}
              <Ellipse cx={180} cy={height[block.size] / 2} rx={88} ry={64} fill={roles.surface} mask={`url(#centre${id})`} />
            </Svg>
          </View>
          <Icon name="incognito" size="lg" style={styles.glyph} />
          <Text accessible={false} allowFontScaling={false} style={text.title}>Incognito</Text>
        </View>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  name: { paddingHorizontal: uiSpace.md, paddingTop: uiSpace.sm, paddingBottom: uiSpace.xs },
  frame: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden', gap: uiSpace.sm },
  glyph: { transform: [{ scale: 1.7 }] },
});
