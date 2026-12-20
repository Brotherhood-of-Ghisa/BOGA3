import type { CharacterMaterial } from './palette.ts';

/** The one sprite character: five colours (a swatch or custom) and two styles. */

export const HAIR_STYLES = ['short', 'ponytail', 'buzz', 'bald'] as const;
export type HairStyle = (typeof HAIR_STYLES)[number];

export const ACCESSORIES = ['headband', 'cap', 'belt', 'wraps', 'none'] as const;
export type Accessory = (typeof ACCESSORIES)[number];

export type UnifiedLook = { build: 'boga' | 'exercise'; view: 'side' | 'auto' };
export const DEFAULT_UNIFIED_LOOK: UnifiedLook = { build: 'exercise', view: 'auto' };

export type SpriteCharacter = {
  // Absent in existing profiles. The two original libraries keep their own defaults.
  unified?: UnifiedLook;
  hair: string;
  skin: string;
  top: string;
  bottoms: string;
  acc: string;
  hairStyle: HairStyle;
  accessory: Accessory;
};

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

function validRig(record: Record<string, unknown>) {
  if (!Object.hasOwn(record, 'unified')) return Object.keys(record).length === 7;
  const rig = record.unified;
  return Object.keys(record).length === 8 && !!rig && typeof rig === 'object' &&
    Object.keys(rig).length === 2 && 'build' in rig && 'view' in rig &&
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
