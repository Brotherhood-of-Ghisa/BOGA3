import { SPRITE_LIBRARIES, isBoGaAnimation, type SpriteAnimation, type SpriteLibrary } from './animations.ts';

export const SPRITE_REACTION_PICKERS = [
  {
    key: 'celebration',
    label: 'Celebration',
    options: [
      { value: 'sunglasses', library: 'boga', label: 'Sunglasses' },
      { value: 'victory-selfie', library: 'boga', label: 'Victory selfie' },
      { value: 'fist-pump', library: 'boga', label: 'Fist pump' },
      { value: 'medal', library: 'exercise-sprites', label: 'Medal' },
      { value: 'celebration', library: 'exercise-sprites', label: 'Cheer' },
    ],
  },
  {
    key: 'toughDay',
    label: 'Tough Day',
    options: [
      { value: 'seeing-ghosts', library: 'boga', label: 'Seeing ghosts' },
      { value: 'wipeout', library: 'boga', label: 'Wipeout' },
      { value: 'slump', library: 'boga', label: 'Slump' },
      { value: 'defeat', library: 'exercise-sprites', label: 'Defeat' },
    ],
  },
  {
    key: 'idle',
    label: 'Idle',
    options: [
      { value: 'resting', library: 'boga', label: 'Phone scroll' },
      { value: 'scrolling-phone', library: 'exercise-sprites', label: 'Phone scroll' },
      { value: 'mirror-check', library: 'exercise-sprites', label: 'Mirror check' },
    ],
  },
] as const satisfies readonly {
  key: string; label: string;
  options: readonly { value: string; label: string; library: SpriteLibrary }[];
}[];

export type SpriteReactionPicker = (typeof SPRITE_REACTION_PICKERS)[number];
type ReactionKind = SpriteReactionPicker['key'];
export type ReactionClip = SpriteReactionPicker['options'][number]['value'];
export type CompletionOutcome = Exclude<ReactionKind, 'idle'>;

type LibraryReactions = Readonly<Record<ReactionKind, ReactionClip | null>>;
export type SpriteReactions = Readonly<Record<SpriteLibrary, LibraryReactions>>;

const NO_REACTIONS: LibraryReactions = { celebration: null, toughDay: null, idle: null };
export const DEFAULT_SPRITE_REACTIONS: SpriteReactions = { boga: NO_REACTIONS, 'exercise-sprites': NO_REACTIONS };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function validChoices(value: unknown, library: SpriteLibrary) {
  return isRecord(value) && SPRITE_REACTION_PICKERS.every(({ key, options }) =>
    value[key] === null || options.some(option => option.library === library && option.value === value[key]));
}

export function isSpriteReactions(value: unknown): value is SpriteReactions {
  return isRecord(value) && SPRITE_LIBRARIES.every(({ id }) => validChoices(value[id], id));
}

const LEGACY_CLIPS: Readonly<Partial<Record<string, ReactionClip>>> = {
  'squat/pr': 'sunglasses',
  'bench/above': 'victory-selfie',
  'squat/below': 'seeing-ghosts',
  'deadlift/way-below': 'wipeout',
  'phone-scroll': 'resting',
  medal: 'medal',
  defeat: 'defeat',
  'scrolling-phone': 'scrolling-phone',
  'mirror-check': 'mirror-check',
};

export function readLegacySpriteReactions(value: unknown): SpriteReactions | undefined {
  if (!isRecord(value) || !SPRITE_REACTION_PICKERS.every(({ key }) => Object.hasOwn(value, key))) return;
  const forLibrary = (library: SpriteLibrary) => {
    const choices = { ...NO_REACTIONS };
    for (const { key, options } of SPRITE_REACTION_PICKERS) {
      const saved = value[key === 'idle' && library === 'exercise-sprites' ? 'exerciseIdle' : key];
      const clip = typeof saved === 'string' && Object.hasOwn(LEGACY_CLIPS, saved) ? LEGACY_CLIPS[saved] : null;
      choices[key] = options.find(option => option.library === library && option.value === clip)?.value ?? null;
    }
    return choices;
  };
  return { boga: forLibrary('boga'), 'exercise-sprites': forLibrary('exercise-sprites') };
}

export function spriteReaction(reactions: SpriteReactions, animation: SpriteAnimation, kind: ReactionKind): ReactionClip | null {
  return reactions[isBoGaAnimation(animation) ? 'boga' : 'exercise-sprites'][kind];
}
