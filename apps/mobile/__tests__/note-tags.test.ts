import { suggestNoteTags } from '@/src/notes/note-tags';

describe('note tag suggestions', () => {
  it('ranks recent tags first, deduplicates the starters and caps the row', () => {
    expect(suggestNoteTags('', null, ['#sleep', '#coffee', '#gym', '#meal', '#walk'], 100))
      .toEqual(['#sleep', '#coffee', '#gym', '#meal', '#walk'].map((tag) =>
        ({ tag, body: `${tag} `, caret: tag.length + 1 })));
  });

  it('completes a partial tag at the cursor and preserves the surrounding text', () => {
    expect(suggestNoteTags('Before #COld, then after', { start: 10, end: 10 }, [], 100))
      .toEqual([{ tag: '#coffee', body: 'Before #coffee, then after', caret: 14 }]);
  });

  it('matches letters with accents and excludes tags already in the draft, ignoring case', () => {
    expect(suggestNoteTags('#COFFEE then #é', null, ['#énergie'], 100))
      .toEqual([{ tag: '#énergie', body: '#COFFEE then #énergie ', caret: 22 }]);
    expect(suggestNoteTags('#COFFEE', null, [], 100)).toEqual([]);
  });

  it('completes a tag after an em dash and matches either form of Greek sigma', () => {
    expect(suggestNoteTags('Today—#ος', null, ['#οσα'], 100))
      .toEqual([{ tag: '#οσα', body: 'Today—#οσα ', caret: 11 }]);
  });

  it('keeps selected prose and inserts the tag after it', () => {
    expect(suggestNoteTags('Before after', { start: 0, end: 6 }, [], 100)[0])
      .toEqual({ tag: '#coffee', body: 'Before #coffee after', caret: 15 });
  });

  it('moves the caret past a space already following a completed tag', () => {
    expect(suggestNoteTags('Before #co after', { start: 10, end: 10 }, [], 100))
      .toEqual([{ tag: '#coffee', body: 'Before #coffee after', caret: 15 }]);
  });

  it('offers tags that fit and preserves the existing text at the length limit', () => {
    expect(suggestNoteTags('a #c', null, [], 9))
      .toEqual([
        { tag: '#coffee', body: 'a #coffee', caret: 9 },
        { tag: '#cacca', body: 'a #cacca ', caret: 9 },
      ]);
    expect(suggestNoteTags('a #c rest', { start: 4, end: 4 }, [], 13))
      .toEqual([{ tag: '#cacca', body: 'a #cacca rest', caret: 9 }]);
  });
});
