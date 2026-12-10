import celebration from './celebration.reaction.json';
import defeat from './defeat.reaction.json';
import medal from './medal.reaction.json';
import mirror from './mirror-check.reaction.json';
import phone from './scrolling-phone.reaction.json';

export const REACTION_ARTWORK = { medal, celebration, defeat, 'scrolling-phone': phone, 'mirror-check': mirror } as const;
export type ImportedReaction = keyof typeof REACTION_ARTWORK;

export function isImportedReaction(clip: string | null): clip is ImportedReaction {
  return clip !== null && Object.hasOwn(REACTION_ARTWORK, clip);
}
