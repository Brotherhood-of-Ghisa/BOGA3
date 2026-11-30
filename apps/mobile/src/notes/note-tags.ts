import type { TrainingNoteView } from '@/src/data/training-notes';

const STARTER_TAGS = ['#coffee', '#cacca'];
const MAX_SUGGESTIONS = 5;
const MAX_SUGGESTED_TAG_LENGTH = 33; // Including the #.
const TAG_START = /[\s([{'"“‘,:;–—]/;
const HASHTAG = /(^|[\s([{'"“‘,:;–—])#([\p{L}\p{M}\p{N}_-]*)/gu;
const NEEDS_SPACE_BEFORE = /^[\p{L}\p{M}\p{N}_#-]/u;

const hashtagsIn = (body: string) =>
  Array.from(body.matchAll(HASHTAG), (match) => ({
    tag: `#${match[2].toLowerCase()}`,
    start: match.index + match[1].length,
    end: match.index + match[0].length,
  }));

export function recentNoteTags(notes: readonly TrainingNoteView[]): string[] {
  const eligible = notes.filter((note) =>
    note.author === 'user' && !note.sessionId && !note.setId && !note.activitySource
  );
  eligible.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

  const tags = new Map<string, string>();
  for (const note of eligible) {
    for (const { tag } of hashtagsIn(note.body)) {
      const key = tag.toUpperCase();
      if (tag.length > 1 && tag.length <= MAX_SUGGESTED_TAG_LENGTH && !tags.has(key)) {
        tags.set(key, tag);
      }
    }
  }
  return [...tags.values()];
}

type Selection = { start: number; end: number };
type Suggestion = { tag: string; body: string; caret: number };

export function suggestNoteTags(
  body: string,
  selection: Selection | null,
  recentTags: readonly string[],
  maxBodyLength: number,
): Suggestion[] {
  const caret = Math.min(selection?.end ?? body.length, body.length);
  const hashtags = hashtagsIn(body);
  const active = selection?.start === caret || selection === null
    ? hashtags.find(({ start, end }) => start < caret && caret <= end)
    : undefined;
  const prefix = active ? body.slice(active.start, caret).toUpperCase() : '#';
  const before = body.slice(0, active?.start ?? caret);
  const after = body.slice(active?.end ?? caret);
  const leftSpace = before && !TAG_START.test(before.slice(-1)) ? ' ' : '';
  const rightSpace = !after || NEEDS_SPACE_BEFORE.test(after) ? ' ' : '';
  const existingSpace = after.startsWith(' ') ? 1 : 0;
  const used = new Set(hashtags.map(({ tag }) => tag.toUpperCase()));

  const suggestions: Suggestion[] = [];
  for (const tag of new Set([...recentTags, ...STARTER_TAGS])) {
    const key = tag.toUpperCase();
    if (!key.startsWith(prefix) || used.has(key)) continue;
    const inserted = `${before}${leftSpace}${tag}`;
    const space = !after && inserted.length === maxBodyLength ? '' : rightSpace;
    const nextBody = `${inserted}${space}${after}`;
    if (nextBody.length > maxBodyLength) continue;
    suggestions.push({ tag, body: nextBody, caret: inserted.length + space.length + existingSpace });
    if (suggestions.length === MAX_SUGGESTIONS) break;
  }
  return suggestions;
}
