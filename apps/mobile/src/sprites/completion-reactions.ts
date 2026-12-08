import type { SpriteAnimation } from './animations';
import type { CompletionClipId } from './completion-clips';
import type { ImportedReaction } from './reaction-artwork';
import type { SpriteReactions } from './reactions';

export type CompletionOutcome = 'celebration' | 'toughDay';
export type CompletionReaction = CompletionClipId | Exclude<ImportedReaction, 'phone-scroll'>;
type SavedReaction = NonNullable<SpriteReactions[keyof SpriteReactions]>;
type LiftCompletionClips = Partial<Record<CompletionOutcome, CompletionReaction>>;

// Entries are added only when a lift has its own authored completion.
export const LIFT_COMPLETION_CLIPS: Readonly<Partial<Record<SpriteAnimation, LiftCompletionClips>>> = {};

const REACTION_CLIPS = {
  'squat/pr': 'sunglasses',
  'bench/above': 'victory-selfie',
  'squat/below': 'seeing-ghosts',
  'deadlift/way-below': 'wipeout',
  'phone-scroll': 'phone-scroll',
  medal: 'medal',
  defeat: 'defeat',
} as const satisfies Record<SavedReaction, CompletionReaction | 'phone-scroll'>;

export const reactionPreview = (value: SavedReaction) => REACTION_CLIPS[value];

export function completionReaction(
  outcome: CompletionOutcome, reactions: SpriteReactions, lift?: LiftCompletionClips,
): CompletionReaction {
  const saved = reactions[outcome];
  return lift?.[outcome] ?? (saved ? REACTION_CLIPS[saved] : outcome === 'toughDay' ? 'defeat' : 'celebration');
}
