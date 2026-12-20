import type { CharacterMaterial } from './palette.ts';

/** The one sprite character: five colours (a swatch or custom) and two styles. */

export const HAIR_STYLES = ['short', 'ponytail', 'buzz', 'bald'] as const;
export type HairStyle = (typeof HAIR_STYLES)[number];

export const ACCESSORIES = ['headband', 'cap', 'belt', 'wraps', 'none'] as const;
export type Accessory = (typeof ACCESSORIES)[number];

export const SPRITE_RESOLUTIONS = [32, 48, 64] as const;
export type SpriteResolution = typeof SPRITE_RESOLUTIONS[number];

// Keep the build IDs and the two-field profiles saved by the first pilot.
export const RIG_PRESETS = {
  boga: { name: 'Bogus', view: 'side', resolution: 32 },
  exercise: { name: 'Geezer', view: 'auto', resolution: 64 },
} as const;
const width = { min: 75, max: 145, step: 5 };
const length = { min: 85, max: 115, step: 5 };
export const PROPORTION_RANGES = {
  head: { min: 85, max: 130, step: 5 },
  torsoWidth: width, armWidth: width, legWidth: width,
  torsoLength: length, armLength: length, legLength: length,
};
export type Proportion = keyof typeof PROPORTION_RANGES;
export const PROPORTIONS = Object.keys(PROPORTION_RANGES) as Proportion[];
export type UnifiedLook = {
  build: keyof typeof RIG_PRESETS;
  view: 'side' | 'auto';
  // Runtime only. The exercise owns its angle, never the saved profile.
  angle?: number;
  resolution?: SpriteResolution;
  // Percentages relative to this preset. Missing parts are at 100%.
  proportions?: Partial<Record<Proportion, number>>;
};
export const rigPreset = (build: UnifiedLook['build']): UnifiedLook => ({ build, view: RIG_PRESETS[build].view });
export const rigResolution = (look: UnifiedLook): SpriteResolution =>
  look.resolution ?? RIG_PRESETS[look.build].resolution;
export const DEFAULT_UNIFIED_LOOK = rigPreset('boga');

export function resizePart(look: UnifiedLook, part: Proportion, value: number): UnifiedLook {
  const { proportions, ...base } = look;
  const next = { ...proportions, [part]: value };
  if (value === 100) delete next[part];
  return Object.keys(next).length ? { ...base, proportions: next } : base;
}

export type SpriteCharacter = {
  // Older profiles lack proportions or have a retired opt-out flag.
  unified?: UnifiedLook & { disabled?: true };
  hair: string;
  skin: string;
  top: string;
  bottoms: string;
  acc: string;
  hairStyle: HairStyle;
  accessory: Accessory;
};

export function activeRig({ unified }: SpriteCharacter): UnifiedLook {
  if (!unified) return DEFAULT_UNIFIED_LOOK;
  if (!unified.disabled) return unified;
  const { disabled: _disabled, ...look } = unified;
  return look;
}

export function atAngle(character: SpriteCharacter, angle?: number): SpriteCharacter {
  if (angle === undefined) return character;
  return { ...character, unified: { ...activeRig(character), angle } };
}

export type Swatch = { hex: string; name: string };

const swatch = (hex: string, name: string): Swatch => ({ hex, name });

/** The colours each part offers, in display order. */
export const CHARACTER_SWATCHES: Readonly<Record<CharacterMaterial, readonly Swatch[]>> = {
  hair: [
    swatch('#2b2230', 'Black'), swatch('#6b3e22', 'Brown'), swatch('#b5762f', 'Auburn'),
    swatch('#d9b26a', 'Blond'), swatch('#8c8f96', 'Grey'), swatch('#ff4fd8', 'Pink'),
  ],
  skin: [
    swatch('#f1d4c4', 'Pale'), swatch('#e8b48a', 'Light'), swatch('#c98e64', 'Medium'),
    swatch('#a5703f', 'Tan'), swatch('#8d5a3c', 'Brown'), swatch('#5e3b26', 'Dark'),
  ],
  top: [
    swatch('#4f7cff', 'Blue'), swatch('#1d1a22', 'Black'), swatch('#5d7d4a', 'Olive'),
    swatch('#1ee3a0', 'Mint'), swatch('#e07a1f', 'Orange'), swatch('#d93a4a', 'Red'),
  ],
  bottoms: [
    swatch('#3a4058', 'Navy'), swatch('#121115', 'Black'), swatch('#3b4a63', 'Denim'),
    swatch('#7a6a58', 'Khaki'), swatch('#c2611a', 'Rust'), swatch('#8c8f96', 'Grey'),
  ],
  acc: [
    swatch('#ff5d73', 'Pink'), swatch('#b31d3a', 'Crimson'), swatch('#ffe14f', 'Yellow'),
    swatch('#7a4b2a', 'Leather'), swatch('#f4f4f4', 'White'), swatch('#1d1a22', 'Black'),
  ],
};

export const DEFAULT_SPRITE_CHARACTER: SpriteCharacter = {
  hair: '#2b2230',
  skin: '#e8b48a',
  top: '#4f7cff',
  bottoms: '#3a4058',
  acc: '#ff5d73',
  hairStyle: 'short',
  accessory: 'headband',
};

// A listed swatch or a custom colour, as `#rrggbb`.
const isColour = (value: unknown): boolean => typeof value === 'string' && /^#[0-9a-f]{6}$/.test(value);

const isOneOf = <T extends string>(options: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (options as readonly string[]).includes(value);

function validProportions(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.entries(value).every(([key, percent]) => {
    if (!Object.hasOwn(PROPORTION_RANGES, key) || !Number.isInteger(percent)) return false;
    const { min, max, step } = PROPORTION_RANGES[key as Proportion];
    return percent >= min && percent <= max && (percent - min) % step === 0;
  });
}

function validRig(record: Record<string, unknown>) {
  if (!Object.hasOwn(record, 'unified')) return Object.keys(record).length === 7;
  const rig = record.unified;
  return Object.keys(record).length === 8 && !!rig && typeof rig === 'object' &&
    Object.keys(rig).every(k => ['build', 'view', 'resolution', 'proportions', 'disabled'].includes(k)) &&
    (!('resolution' in rig) || SPRITE_RESOLUTIONS.some(size => size === rig.resolution)) &&
    (!('proportions' in rig) || validProportions(rig.proportions)) &&
    (!('disabled' in rig) || rig.disabled === true) && 'build' in rig && 'view' in rig &&
    (rig.build === 'boga' || rig.build === 'exercise') && (rig.view === 'side' || rig.view === 'auto');
}

/** A stored character: five `#rrggbb` colours, a listed hair style and accessory, and optionally the unified rig. */
export const isSpriteCharacter = (value: unknown): value is SpriteCharacter => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  const materials: CharacterMaterial[] = ['hair', 'skin', 'top', 'bottoms', 'acc'];
  return materials.every((material) => isColour(record[material])) &&
    isOneOf(HAIR_STYLES, record.hairStyle) &&
    isOneOf(ACCESSORIES, record.accessory) &&
    validRig(record);
};

/** The swatch's name for a part's colour, for labels; `Custom` when it is not a swatch. */
export const swatchName = (material: CharacterMaterial, hex: string): string =>
  CHARACTER_SWATCHES[material].find((entry) => entry.hex === hex)?.name ?? 'Custom';
