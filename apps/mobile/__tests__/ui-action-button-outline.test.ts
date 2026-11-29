import { contrastRatio } from '@/components/ui/lch';
import { generateRoles, type ThemeMode } from '@/components/ui/theme';
import { seedsFromHue } from '@/components/ui/theme-hue';
import { presetRoles, themePresets } from '@/components/ui/theme-presets';

// The secondary button draws its `accent` label on `accent-wash`
// (`action-button.tsx`): it must clear text contrast on every theme.
const MODES: readonly ThemeMode[] = ['light', 'dark'];
const cases = [
  ...themePresets.flatMap((preset) => MODES.map((mode) => [`${preset.id} ${mode}`, presetRoles(preset, mode)] as const)),
  ...Array.from({ length: 12 }, (_, index) => index * 30).flatMap((hue) =>
    MODES.map((mode) => [`hue ${hue}° ${mode}`, generateRoles(seedsFromHue(hue), mode)] as const)),
];

describe('the secondary button label', () => {
  it.each(cases)('clears 4.5:1 on accent-wash: %s', (_name, roles) => {
    expect(contrastRatio(roles.accent, roles.accentWash)).toBeGreaterThanOrEqual(4.5);
  });
});
