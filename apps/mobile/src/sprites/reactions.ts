export const SPRITE_REACTION_PICKERS = [
  {
    key: 'celebration', label: 'Celebration',
    options: [
      { value: 'sunglasses', label: 'Sunglasses' }, { value: 'victory-selfie', label: 'Victory selfie' },
      { value: 'fist-pump', label: 'Fist pump' }, { value: 'medal', label: 'Medal' }, { value: 'celebration', label: 'Cheer' },
    ],
  },
  {
    key: 'toughDay', label: 'Tough Day',
    options: [
      { value: 'seeing-ghosts', label: 'Seeing ghosts' }, { value: 'wipeout', label: 'Wipeout' },
      { value: 'slump', label: 'Slump' }, { value: 'defeat', label: 'Defeat' },
    ],
  },
  {
    key: 'idle', label: 'Idle',
    options: [{ value: 'idle/phone-scroll', label: 'Phone scroll' }, { value: 'idle/mirror-check', label: 'Mirror check' }],
  },
] as const;

export type SpriteReactionPicker = typeof SPRITE_REACTION_PICKERS[number];
type ReactionKind = SpriteReactionPicker['key'];
export type ReactionClip = SpriteReactionPicker['options'][number]['value'];
export type CompletionOutcome = Exclude<ReactionKind, 'idle'>;
export type SpriteReactions = {
  readonly [K in ReactionKind]: Extract<SpriteReactionPicker, { key: K }>['options'][number]['value'] | null;
};
export const DEFAULT_SPRITE_REACTIONS: SpriteReactions = { celebration: null, toughDay: null, idle: null };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function isSpriteReactions(value: unknown): value is SpriteReactions {
  return isRecord(value) && SPRITE_REACTION_PICKERS.every(({ key, options }) =>
    value[key] === null || options.some(option => option.value === value[key]));
}

const legacy: Record<string, ReactionClip> = {
  'squat/pr': 'sunglasses', 'bench/above': 'victory-selfie', 'squat/below': 'seeing-ghosts', 'deadlift/way-below': 'wipeout',
  'phone-scroll': 'idle/phone-scroll', resting: 'idle/phone-scroll', 'scrolling-phone': 'idle/phone-scroll',
  'mirror-check': 'idle/mirror-check',
};

/** Read both generations of account preferences without rewriting unrelated settings.
 * Prefer an explicit BoGa reaction on conflict. Only Exercise exposed the idle picker. */
export function readLegacySpriteReactions(value: unknown): SpriteReactions | undefined {
  if (!isRecord(value)) return;
  const a = value.boga;
  const b = value['exercise-sprites'];
  const previousIdle = value.exerciseIdle;
  if (isSpriteReactions(value) && !Object.hasOwn(value, 'exerciseIdle')) return;
  const paired = isRecord(a) && isRecord(b);
  if (!paired && !SPRITE_REACTION_PICKERS.every(({ key }) => Object.hasOwn(value, key))) return;
  const chosen = Object.fromEntries(SPRITE_REACTION_PICKERS.map(({ key, options }) => {
    const saved = paired ? [key === 'idle' ? b[key] : a[key], b[key]]
      : [key === 'idle' ? previousIdle : undefined, value[key]];
    for (const item of saved) {
      const clip = typeof item === 'string' && Object.hasOwn(legacy, item) ? legacy[item] : item;
      if (options.some(option => option.value === clip)) return [key, clip];
    }
    return [key, null];
  }));
  return isSpriteReactions(chosen) ? chosen : undefined;
}
