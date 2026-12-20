/**
 * Sprite colours. Every material draws from a four-step ramp built from one
 * base colour: a warmer highlight, the base, a cooler shadow and a deep shade
 * used as that material's own outline. The character's five chosen colours
 * become five ramps; props (plates, phone, cigar…) use fixed ones.
 */

export type RampStep = 0 | 1 | 2 | 3;
export type Ramp = readonly [string, string, string, string];

export type CharacterMaterial = 'hair' | 'skin' | 'top' | 'bottoms' | 'acc';
export type FixedMaterial = 'plate' | 'gold' | 'bar' | 'shoe' | 'phone' | 'paper' | 'floor' | 'bench';
export type Material = CharacterMaterial | FixedMaterial | 'flush' | keyof typeof MACHINE_RAMPS;
export type Ramps = Readonly<Record<Material, Ramp>>;

const FIXED_COLOURS: Readonly<Record<FixedMaterial, string>> = {
  plate: '#3e4350',
  gold: '#d9a21b',
  bar: '#c9ced8',
  shoe: '#2b2e37',
  phone: '#1c1e24',
  paper: '#ece3cb',
  floor: '#2a2e38',
  bench: '#6b2f3a',
};

const FLUSH = '#d8463c';
export const MIRROR_COLOURS = {
  frame: '#3e425b', edge: '#6d7489', glass: '#aec7ca', shine: '#bdd3d4', floor: '#bfc9c1',
} as const;

export const SPRITE_EFFECT_COLOURS = { sparkle: '#e0a325', sweat: '#7fd3ff' } as const;

type Hsl = { h: number; s: number; l: number };

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

const channels = (hex: string): [number, number, number] => {
  const value = parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
};

const hueOf = (r: number, g: number, b: number, max: number, delta: number): number => {
  if (max === r) return ((g - b) / delta + (g < b ? 6 : 0)) * 60;
  if (max === g) return ((b - r) / delta + 2) * 60;
  return ((r - g) / delta + 4) * 60;
};

export const hexToHsl = (hex: string): Hsl => {
  const [r, g, b] = channels(hex).map((channel) => channel / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const delta = max - min;
  const s = l > 0.5 ? delta / (2 - max - min) : delta / (max + min);
  return { h: hueOf(r, g, b, max, delta), s, l };
};

const toHex = (value: number) => Math.round(value * 255).toString(16).padStart(2, '0');

export const hslToHex = ({ h, s, l }: Hsl): string => {
  const hue = ((h % 360) + 360) % 360;
  const saturation = clamp01(s);
  const lightness = clamp01(l);
  const a = saturation * Math.min(lightness, 1 - lightness);
  const f = (n: number) => {
    const k = (n + hue / 30) % 12;
    return lightness - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)));
  };
  return `#${toHex(f(0))}${toHex(f(8))}${toHex(f(4))}`;
};

/** Turns `hue` toward `target` by at most `amount` degrees, the short way round. */
export const hueToward = (hue: number, target: number, amount: number): number => {
  const difference = ((target - hue + 540) % 360) - 180;
  return hue + Math.sign(difference) * Math.min(Math.abs(difference), amount);
};

/** Highlights lean warm (toward yellow), shadows cool (toward blue-violet). */
export const buildRamp = (hex: string): Ramp => {
  const { h, s, l } = hexToHsl(hex);
  return [
    hslToHex({ h: hueToward(h, 55, 10), s: s * 0.95, l: Math.min(0.92, l + 0.13) }),
    hex,
    hslToHex({ h: hueToward(h, 250, 14), s: Math.min(1, s + 0.06), l: l - 0.15 }),
    hslToHex({ h: hueToward(h, 250, 24), s: Math.min(1, s + 0.08), l: Math.max(0.06, l - 0.33) }),
  ];
};

export const mixHex = (from: string, to: string, amount: number): string => {
  const a = channels(from);
  const b = channels(to);
  return `#${a.map((channel, index) => Math.round(channel + (b[index] - channel) * amount).toString(16).padStart(2, '0')).join('')}`;
};

export type CharacterColours = Readonly<Record<CharacterMaterial, string>>;

// Keep BoGa's machine colours independent of the rig's bar and plate
// colours, which also draw the mirror, belt buckle and shoe outlines.
const MACHINE_RAMPS = {
  machineFrame: buildRamp(FIXED_COLOURS.bar),
  weightStack: buildRamp(FIXED_COLOURS.plate),
  machinePad: buildRamp(FIXED_COLOURS.bench),
};

export const buildRamps = (colours: CharacterColours): Ramps => ({
  ...MACHINE_RAMPS,
  plate: MACHINE_RAMPS.weightStack,
  gold: buildRamp(FIXED_COLOURS.gold),
  bar: MACHINE_RAMPS.machineFrame,
  shoe: buildRamp(FIXED_COLOURS.shoe),
  phone: buildRamp(FIXED_COLOURS.phone),
  paper: buildRamp(FIXED_COLOURS.paper),
  floor: buildRamp(FIXED_COLOURS.floor),
  bench: MACHINE_RAMPS.machinePad,
  hair: buildRamp(colours.hair),
  skin: buildRamp(colours.skin),
  top: buildRamp(colours.top),
  bottoms: buildRamp(colours.bottoms),
  acc: buildRamp(colours.acc),
  flush: buildRamp(mixHex(colours.skin, FLUSH, 0.5)),
});
