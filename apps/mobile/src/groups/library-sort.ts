import type { GroupExerciseVoteTally } from './exercise-vote-wire';

export type LibrarySort = { field: 'name' | 'rating'; descending: boolean };

export function exerciseRating(tally: GroupExerciseVoteTally | undefined): number | null {
  return tally && (tally.keep_count || tally.review_count) ? tally.keep_count - tally.review_count : null;
}

export function sortLibraryRows<Row extends { name: string; inactive: boolean; tally?: GroupExerciseVoteTally }>(
  rows: readonly Row[], sort: LibrarySort,
): Row[] {
  const direction = sort.descending ? -1 : 1;
  return [...rows].sort((first, second) => {
    const lifecycle = Number(first.inactive) - Number(second.inactive);
    if (lifecycle) return lifecycle;
    const alphabetical = first.name.localeCompare(second.name);
    if (sort.field === 'name') return direction * alphabetical;
    const a = exerciseRating(first.tally);
    const b = exerciseRating(second.tally);
    if (a === null || b === null) return Number(a === null) - Number(b === null) || alphabetical;
    return direction * (a - b) || alphabetical;
  });
}
