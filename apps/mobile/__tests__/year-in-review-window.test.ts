import {
  isYearInReviewActive,
  parseReviewYearParam,
  resolveYearInReviewWindow,
  yearBounds,
} from '@/src/year-in-review';

describe('year-in-review window', () => {
  it('activates in December for the current year (partial)', () => {
    const dec1 = resolveYearInReviewWindow(new Date(2026, 11, 1, 0, 0, 0));
    expect(dec1).toEqual({
      reviewYear: 2026,
      start: new Date(2026, 0, 1),
      end: new Date(2027, 0, 1),
      isPartial: true,
    });

    const dec31 = resolveYearInReviewWindow(new Date(2026, 11, 31, 23, 59, 59));
    expect(dec31?.reviewYear).toBe(2026);
    expect(dec31?.isPartial).toBe(true);
    expect(isYearInReviewActive(new Date(2026, 11, 25, 12, 0))).toBe(true);
  });

  it('activates in January for the previous year (complete)', () => {
    const jan1 = resolveYearInReviewWindow(new Date(2027, 0, 1, 0, 0, 0));
    expect(jan1).toEqual({
      reviewYear: 2026,
      start: new Date(2026, 0, 1),
      end: new Date(2027, 0, 1),
      isPartial: false,
    });

    const jan31 = resolveYearInReviewWindow(new Date(2027, 0, 31, 23, 59, 59));
    expect(jan31?.reviewYear).toBe(2026);
    expect(jan31?.isPartial).toBe(false);
  });

  it('returns null from February through November', () => {
    expect(resolveYearInReviewWindow(new Date(2026, 1, 1, 0, 0, 0))).toBeNull();
    expect(resolveYearInReviewWindow(new Date(2026, 5, 15, 12, 0, 0))).toBeNull();
    expect(resolveYearInReviewWindow(new Date(2026, 10, 30, 23, 59, 59))).toBeNull();
    expect(isYearInReviewActive(new Date(2026, 7, 10, 12, 0))).toBe(false);
  });

  it('rejects invalid dates and out-of-range years', () => {
    expect(() => resolveYearInReviewWindow(new Date(Number.NaN))).toThrow();
    expect(() => yearBounds(1999)).toThrow();
    expect(() => yearBounds(2101)).toThrow();
    expect(() => yearBounds(2026.5)).toThrow();
  });

  it('parses valid 4-digit year params and rejects malformed values', () => {
    expect(parseReviewYearParam('2026')).toBe(2026);
    expect(parseReviewYearParam(['2025', '2024'])).toBe(2025);
    expect(parseReviewYearParam(' 2024 ')).toBe(2024);
    expect(parseReviewYearParam('1999')).toBeNull();
    expect(parseReviewYearParam('26')).toBeNull();
    expect(parseReviewYearParam('abc')).toBeNull();
    expect(parseReviewYearParam(undefined)).toBeNull();
  });
});
