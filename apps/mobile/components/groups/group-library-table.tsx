import { Text, View, type ViewInstance } from 'react-native';
import type { Ref } from 'react';

import {
  StatsTable, StatsTableHeader, StatsTableRow, StatsTableSortHeader, statsTableStyles,
} from '@/components/stats/stats-table';
import { IconButton, Tag, uiGeometry, useUiText, useUiTextTone } from '@/components/ui';
import type { GroupExerciseVoteTally } from '@/src/groups/exercise-vote-wire';
import { exerciseRating, sortLibraryRows, type LibrarySort } from '@/src/groups/library-sort';

export type LibraryListOptions = {
  query: string;
  sort: LibrarySort;
  setSort: (sort: LibrarySort) => void;
  inactive: boolean;
  active: boolean;
  offline: boolean;
  refreshGroup: () => Promise<void>;
  registerRefresh: (refresh: (() => Promise<void>) | null) => void;
};

export type LibraryTableRow = {
  id: string;
  name: string;
  inactive: boolean;
  status?: 'Archived' | 'Deleted';
  description?: string;
  tally?: GroupExerciseVoteTally;
  open: () => void;
  focusRef?: Ref<ViewInstance>;
  disabled?: boolean;
  options: () => void;
};

const ratingWidth = 76;

export function GroupLibraryTable({ rows, sort, onSort, testID }: {
  rows: readonly LibraryTableRow[];
  sort: LibrarySort;
  onSort: (sort: LibrarySort) => void;
  testID: string;
}) {
  return (
    <StatsTable testID={testID}>
      <StatsTableHeader compact>
        <LibrarySortHeader field="name" sort={sort} onSort={onSort} />
        <LibrarySortHeader field="rating" sort={sort} onSort={onSort} />
        <View style={{ width: uiGeometry.tapTarget }} />
      </StatsTableHeader>
      {sortLibraryRows(rows, sort).map(row => <LibraryRow key={row.id} row={row} />)}
    </StatsTable>
  );
}

function LibrarySortHeader({ field, sort, onSort }: {
  field: LibrarySort['field']; sort: LibrarySort; onSort: (sort: LibrarySort) => void;
}) {
  const rating = field === 'rating';
  const active = field === sort.field;
  const nextDescending = active ? !sort.descending : rating;
  const order = (descending: boolean) => rating
    ? (descending ? 'highest first' : 'lowest first')
    : (descending ? 'Z to A' : 'A to Z');
  return <StatsTableSortHeader active={active} compact currentSort={order(sort.descending)} descending={sort.descending}
    description={rating ? 'Sort by rating' : 'Sort by exercise name'} label={rating ? 'Rating' : 'Exercise'} numeric={rating}
    nextSort={order(nextDescending)} onPress={() => onSort({ field, descending: nextDescending })}
    style={rating ? { width: ratingWidth } : statsTableStyles.nameCell} testID={`group-library-sort-${field}`} />;
}

function LibraryRow({ row }: { row: LibraryTableRow }) {
  const text = useUiText();
  const tone = useUiTextTone();
  const score = exerciseRating(row.tally);
  const rating = score === null ? '—' : score > 0 ? `+${score}` : String(score);
  return (
    <StatsTableRow disabled={row.disabled}
      contentAction={{ accessibilityLabel: [row.name, row.status, row.description,
        score === null ? 'No rating' : `Rating ${score}`].filter(Boolean).join(', '), onPress: row.open, ref: row.focusRef, testID: `${row.id}-open` }}
      meta={<Text allowFontScaling={false} style={[text.figure, statsTableStyles.figure, { width: ratingWidth },
        (row.inactive || score === null) && tone.muted]}>{rating}</Text>}
      testID={row.id}
      trailing={<IconButton accessibilityLabel={`${row.name} options`} name="more-vertical" onPress={row.options}
        size="sm" testID={`${row.id}-options`} tone="muted" />}>
      <Text allowFontScaling={false} numberOfLines={2} style={[text.bodyStrong, row.inactive && tone.muted]}>{row.name}</Text>
      {row.status ? <View style={{ alignItems: 'flex-start' }}><Tag label={row.status} tone="faint" testID={`${row.id}-status`} /></View>
        : row.description ? <Text allowFontScaling={false} numberOfLines={1} style={text.meta} testID={`${row.id}-description`}>{row.description}</Text> : null}
    </StatsTableRow>
  );
}
