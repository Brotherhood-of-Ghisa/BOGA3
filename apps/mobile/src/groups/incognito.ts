import { parseGroupPerformedSet, type GroupRawSetValues } from './set-facts.ts';

export type IncognitoSize = 'short' | 'medium' | 'tall';
export type IncognitoBlock = { visibility: 'incognito'; size: IncognitoSize; variant: number; name?: string };
export type IncognitoSet = GroupRawSetValues & { session_exercise_id: string };

// Only the service worker sees these live rows. Reuse the confirmed performance
// rule, including holds and non-working efforts, without producing set facts.
export function incognitoBands(rows: readonly IncognitoSet[]): Record<string, IncognitoSize> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (!parseGroupPerformedSet(row)) continue;
    const id = row.session_exercise_id;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return Object.fromEntries(Array.from(counts, ([id, n]) => [id, n < 3 ? 'short' : n < 6 ? 'medium' : 'tall']));
}
