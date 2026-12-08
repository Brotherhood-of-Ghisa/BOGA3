import { isBoGaAnimation, isSeatedAnimation, type SpriteAnimation } from './animations';
import type { ClipId } from './clips';
import type { CompletionClipId } from './completion-clips';
import { isImportedReaction, type ImportedReaction } from './reaction-artwork';
import type { SpriteReactions } from './reactions';

export type CompletionOutcome = 'celebration' | 'toughDay';
export type CompletionReaction = CompletionClipId | ImportedReaction | 'seated/above' | 'seated/way-below';
type SavedReaction = NonNullable<SpriteReactions[keyof SpriteReactions]>;
type LiftCompletionClips = Partial<Record<CompletionOutcome, CompletionReaction>>;

// Entries are added only when a lift has its own authored completion.
export const LIFT_COMPLETION_CLIPS: Readonly<Partial<Record<SpriteAnimation, LiftCompletionClips>>> = {};

const REACTION_CLIPS = {
  'squat/pr': 'sunglasses',
  'bench/above': 'victory-selfie',
  'squat/below': 'seeing-ghosts',
  'deadlift/way-below': 'wipeout',
  'phone-scroll': 'resting',
  medal: 'medal',
  defeat: 'slump',
} as const satisfies Record<SavedReaction, ClipId | CompletionReaction>;

export const reactionPreview = (value: SavedReaction) => REACTION_CLIPS[value];

export function completionReaction(
  outcome: CompletionOutcome, reactions: SpriteReactions, animation: SpriteAnimation,
  lift = LIFT_COMPLETION_CLIPS[animation],
): CompletionReaction {
  if (isSeatedAnimation(animation)) return outcome === 'toughDay' ? 'seated/way-below' : 'seated/above';
  const saved = reactions[outcome];
  const imported = !isBoGaAnimation(animation);
  const authored = lift?.[outcome];
  if (authored && isImportedReaction(authored) === imported) return authored;
  if (imported) {
    return outcome === 'toughDay' ? 'defeat' : saved === 'medal' ? 'medal' : 'celebration';
  }
  if (saved && saved !== 'medal') return REACTION_CLIPS[saved];
  return outcome === 'toughDay' ? 'slump' : 'fist-pump';
}
