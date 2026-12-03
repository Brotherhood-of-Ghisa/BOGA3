/**
 * The Groups and Sessions pieces on the shared text roles
 * (`design-language.md` §3, "Text roles"): row names are `bodyStrong`, titles
 * `title`, controls and headings `label`; words never take Plex Mono, only
 * the figures inside them do (`FigureText`).
 */
import { screen, within } from '@testing-library/react-native';
import { StyleSheet, type TextStyle } from 'react-native';
import { Text as SvgText } from 'react-native-svg';

import { GroupCycleButton } from '@/components/groups/group-cycle-button';
import { GroupLibraryTable } from '@/components/groups/group-library-table';
import { GroupHeaderCard } from '@/components/groups/group-header-card';
import { GroupRankChart } from '@/components/groups/group-rank-chart';
import { GroupSummaryRow } from '@/components/groups/group-summary-row';
import { PickerGroupSectionList } from '@/components/groups/picker-group-section';
import { SessionSummaryLine } from '@/components/session-list/session-summary-line';
import { SessionSummaryRow } from '@/components/today/session-summary-row';
import { WeekFigure } from '@/components/today/week-figures';
import { uiFonts, uiTypography } from '@/components/ui/tokens';
import type { PickerGroupRow } from '@/src/groups';
import { DEFAULT_APPEARANCE } from '@/components/ui/theme-presets';

import { renderWithTheme, rolesFor } from './helpers/theme';

const roles = rolesFor(DEFAULT_APPEARANCE);

const style = (node: { props: { style?: unknown } }): TextStyle => StyleSheet.flatten(node.props.style as never) as TextStyle;

const BODY_STRONG = { fontFamily: uiFonts.body.family, fontWeight: '600', fontSize: uiTypography.size.base, lineHeight: uiTypography.lineHeight.base };
const META = { fontFamily: uiFonts.body.family, fontWeight: '400', fontSize: uiTypography.size.sm, lineHeight: uiTypography.lineHeight.sm };
const LABEL = { fontFamily: uiFonts.display.family, fontWeight: '700', fontSize: uiTypography.size.xxs, textTransform: 'uppercase' };

describe('Groups: names and titles', () => {
  it('names a My groups row in bodyStrong, not Archivo', () => {
    renderWithTheme(
      <GroupSummaryRow
        divider={false}
        group={{ group_id: 'g1', name: 'Garage Gym', description: null, member_count: 5, my_role: 'owner', bodyweight_calculations_enabled: false }}
        onPress={jest.fn()}
      />,
    );
    expect(style(screen.getByText('Garage Gym'))).toMatchObject(BODY_STRONG);
  });

  it('names a library exercise in bodyStrong and draws the net rating in the figure face', () => {
    renderWithTheme(
      <GroupLibraryTable sort={{ field: 'name', descending: false }} onSort={jest.fn()} testID="exercise-table"
        rows={[{ id: 'ge1', name: 'Bench Press', inactive: false, description: 'Not linked',
          open: jest.fn(), options: jest.fn(), tally: { exercise_id: 'ge1', keep_count: 4, review_count: 1, my_vote: null } }]} />,
    );
    expect(style(screen.getByText('Bench Press'))).toMatchObject(BODY_STRONG);
    expect(style(screen.getByText('+3')).fontFamily).toBe(uiFonts.figure.family);
  });

  it('names a picker group row in bodyStrong, its group and status quieter in full roles of their own', () => {
    const row = {
      key: 'g1:ge1',
      groupId: 'g1',
      groupName: 'Garage Gym',
      groupExercise: { group_exercise_id: 'ge1', name: 'Bench Press' } as PickerGroupRow['groupExercise'],
      linkedExercises: [],
      statusLabel: 'not linked',
    };
    renderWithTheme(<PickerGroupSectionList onPressRow={jest.fn()} sections={[{ groupId: 'g1', groupName: 'Garage Gym', rows: [row] }]} />);
    const name = screen.getByText(/^Bench Press/);
    expect(style(name)).toMatchObject(BODY_STRONG);
    // The nested group name resets the weight its parent would hand down.
    expect(style(within(name).getByText(/Garage Gym/))).toMatchObject({ fontFamily: uiFonts.body.family, fontWeight: '400', color: roles.inkMuted });
    expect(style(screen.getByText('not linked'))).toMatchObject(META);
  });

  it('titles the group header card at the title size, its counts in the figure face', () => {
    renderWithTheme(<GroupHeaderCard meta="5 members · Owner" metaTestID="meta" name="Garage Gym" nameTestID="name" />);
    expect(style(screen.getByTestId('name'))).toMatchObject({ fontFamily: uiFonts.display.family, fontWeight: '700', fontSize: uiTypography.size.lg });
    const meta = screen.getByTestId('meta');
    expect(style(meta).fontFamily).toBe(uiFonts.body.family);
    expect(style(within(meta).getByText('5'))).toMatchObject({ fontFamily: uiFonts.figure.family });
  });

  it('labels a filter pill as a micro-label in ink', () => {
    renderWithTheme(
      <GroupCycleButton
        accessibilityLabel="Section"
        onChange={jest.fn()}
        options={[{ value: 'a', label: 'Stream' }, { value: 'b', label: 'Leaderboards' }]}
        testID="pill"
        value="a"
      />,
    );
    expect(style(screen.getByText('Stream'))).toMatchObject({ ...LABEL, color: roles.ink });
  });

  it('draws the rank chart\'s initials in Archivo, not Plex Mono: they are letters', () => {
    const view = renderWithTheme(
      <GroupRankChart
        accessibilityLabel="Place"
        columnLabels={['5 Oct']}
        onSelect={jest.fn()}
        selectedIndex={0}
        series={{ periods: [], lines: [{ userId: 'u', name: 'Marco', initial: 'M', isMe: false, ranks: [1] }], depth: 1 }}
      />,
    );
    const initials = view.UNSAFE_getAllByType(SvgText);
    expect(initials.length).toBeGreaterThan(0);
    initials.forEach((node) => expect(node.props).toMatchObject({ fontFamily: uiFonts.display.family, fontWeight: '700' }));
  });

  it('labels a selected marker in the colour its fill carries: on-ink on yours, `ink` on a `viz4` one', () => {
    const view = renderWithTheme(
      <GroupRankChart
        accessibilityLabel="Place"
        columnLabels={['28 Sep', '5 Oct']}
        onSelect={jest.fn()}
        selectedIndex={1}
        series={{
          periods: [],
          lines: [
            { userId: 'me', name: 'Dino', initial: 'D', isMe: true, ranks: [2, 1] },
            { userId: 'u', name: 'Marco', initial: 'M', isMe: false, ranks: [1, 2] },
          ],
          depth: 2,
        }}
      />,
    );
    const fills = view.UNSAFE_getAllByType(SvgText).map((node) => node.props.fill);
    // Per line, per period: Dino's then Marco's; period 1 is selected.
    expect(fills).toEqual([roles.inkMuted, roles.onInk, roles.inkMuted, roles.ink]);
  });
});

describe('Sessions and week figures: words out of Plex Mono', () => {
  it('reads an active session\'s counts as words, with only the figures in Plex Mono', () => {
    renderWithTheme(
      <SessionSummaryLine
        dateFormat="DD-MM-YYYY"
        session={{
          id: 's1',
          startedAt: '2026-10-27T07:00:00.000Z',
          status: 'completed',
          completedAt: null,
          durationSec: 3600,
          durationDisplay: '1h',
          gymName: 'Canal Street Gym',
          exerciseCount: 4,
          setCount: 12,
          totalWeight: 0,
          deletedAt: null,
          records: [],
        }}
        testIdPrefix="row"
      />,
    );
    const sets = screen.getByTestId('row-sets');
    expect(style(sets)).toMatchObject(META);
    expect(style(within(sets).getByText('12'))).toMatchObject({ fontFamily: uiFonts.figure.family });
    expect(style(screen.getByTestId('row-start'))).toMatchObject({ fontFamily: uiFonts.figure.family, fontSize: uiTypography.size.sm, color: roles.ink });
    expect(style(screen.getByTestId('row-gym'))).toMatchObject({ ...META, fontWeight: '600', color: roles.ink });
  });

  it('reads a history row\'s `sets · exercises` line as words, its figures in Plex Mono', () => {
    renderWithTheme(
      <SessionSummaryRow
        accessibilityHint=""
        accessibilityLabel=""
        duration="1h"
        figures="18 sets · 6 exercises"
        gym={null}
        onPress={jest.fn()}
        record={null}
        stamp="27-10-2026 07:00"
        testID="row"
      />,
    );
    const figures = screen.getByTestId('row-figures');
    expect(style(figures)).toMatchObject(META);
    expect(style(within(figures).getByText('18'))).toMatchObject({ fontFamily: uiFonts.figure.family });
  });

  it('keeps `vs … last wk` in words, the previous figure alone in Plex Mono', () => {
    renderWithTheme(<WeekFigure current={3} label="Sets" previous={4} testID="fig" />);
    const previous = screen.getByTestId('fig-previous');
    expect(style(previous)).toMatchObject(META);
    expect(previous).toHaveTextContent('vs 4 last wk');
    expect(style(within(previous).getByText('4'))).toMatchObject({ fontFamily: uiFonts.figure.family });
  });
});
