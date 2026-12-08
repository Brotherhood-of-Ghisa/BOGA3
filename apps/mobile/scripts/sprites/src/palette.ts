const roles = [
  'outline',
  'slateShadow', 'slateBase', 'slateHighlight',
  'jerseyShadow', 'jerseyBase', 'jerseyHighlight',
  'skinShadow', 'skinBase', 'skinHighlight',
  'hairBase', 'hairHighlight', 'headbandShadow',
  'goldAccent', 'paleNeutral', 'plateShadow', 'plateBase', 'ground',
] as const;

export type PaletteRole = typeof roles[number];
export type Palette = Readonly<Record<PaletteRole, string>>;

export function parsePalette(input: unknown): Palette {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new Error('Expected an object of named colours');
  }
  const palette = input as Record<string, unknown>;
  const unexpected = Object.keys(palette).find(role => !roles.some(known => known === role));
  if (unexpected !== undefined) throw new Error('Unknown colour role: ' + unexpected);
  for (const role of roles) {
    if (!Object.hasOwn(palette, role)) throw new Error('Missing colour role: ' + role);
    const colour = palette[role];
    if (typeof colour !== 'string' || colour.length !== 7 || !/^#[0-9a-f]{6}$/i.test(colour)) {
      throw new Error(role + ' must be a six-digit hex colour');
    }
  }
  return palette as Palette;
}
