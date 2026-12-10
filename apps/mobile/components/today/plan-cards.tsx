import { useAccountLocalPreferenceState, useDateFormat } from '@/src/preferences/hooks';
import type { ExerciseDateFormat } from '@/src/preferences/model';
import { useState, type ReactNode } from 'react';
import { Pressable, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { ActionButton } from '@/components/ui/action-button';
import { Card } from '@/components/ui/card';
import { FigureText } from '@/components/ui/figure-text';
import { uiCorner, uiHairline } from '@/components/ui/edge';
import { Icon } from '@/components/ui/icon';
import { uiMark } from '@/components/ui/marks';
import { SecondarySetsChip } from '@/components/stats/secondary-sets-chip';
import { StatsTableHeaderLabel, StatsTableSortHeader, statsTableColumnWidth, statsTableStyles } from '@/components/stats/stats-table';
import { uiTextEmphasis, useUiText, useUiTextTone } from '@/components/ui/text-roles';
import { makeStyles, useBarFills } from '@/components/ui/theme-context';
import { uiBorder, uiGeometry, uiIconSize, uiSpace } from '@/components/ui/tokens';
import { formatWholeSetCount, formatWorkingSetCount } from '@/src/exercise-calculations/format';
import { localDateKey } from '@/src/utils/calendar-weeks';
import { localWeekWindow } from '@/src/utils/local-calendar';
import { sumNumbers } from '@/src/utils/sum';
import { groupRecoveryRows, recoveryTargetMet, type NextPlannedSession, type PlanWeekDay, type RecoveryRow, type RecoverySection, type TodayPlan } from '@/src/today-plan';
import { formatClockTime, formatShortDate } from '@/src/utils/local-time';

export type TodayPlanCardsProps = {
  plan: TodayPlan;
  countSecondary: boolean;
  onChangeCountSecondary: (countSecondary: boolean) => void;
  /** Opens one muscle's progress history. */
  onOpenMuscle: (muscleGroupId: string) => void;
  onOpenPlan: (planId: string) => void;
  /** Opens the dedicated Planner space. */
  onOpenPlanner?: () => void;
  /** Opens Sessions. */
  onOpenSessions?: () => void;
};

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const weekdayLetter = (date: Date) => WEEKDAYS[date.getDay()].charAt(0);
const weekdayShort = (date: Date) => WEEKDAYS[date.getDay()].slice(0, 3);
const spokenDate = (date: Date, dateFormat: ExerciseDateFormat) => `${WEEKDAYS[date.getDay()]} ${formatShortDate(date, dateFormat)}`;
const sets = (count: number) => {
  const figure = formatWorkingSetCount(count);
  return `${figure} ${figure === '1' ? 'set' : 'sets'}`;
};
// A plan's rows are targets, never working sets ([[set.count-display]]).
const targetSets = (count: number) => `${count} ${count === 1 ? 'target set' : 'target sets'}`;
// The grid shows whole sets ([[muscle.set-count]]); spoken labels keep one decimal.
export const wholeSets = formatWholeSetCount;

// No sets that day reads as a rest day ([[copy.blank-history]]); none yet today, as none.
const recoveryRowLabel = (row: RecoveryRow, days: Date[], dateFormat: ExerciseDateFormat) =>
  [
    row.name,
    ...row.days.map((count, index) => `${spokenDate(days[index], dateFormat)}: ${count === null ? 'rest' : sets(count)}`),
    `today: ${row.today === null ? 'none yet' : sets(row.today)}`,
    `this week ${formatWorkingSetCount(row.weekSets)} of ${row.target} sets`,
  ].join(', ');

const recoveryGroupLabel = (section: RecoverySection, days: Date[], dateFormat: ExerciseDateFormat) =>
  [
    `${section.name}, this week ${formatWorkingSetCount(section.weekSets)} of ${section.weekTarget} sets`,
    `${section.targetsMet} of ${section.muscles.length} muscle targets met`,
    ...section.days.map((count, index) => `${spokenDate(days[index], dateFormat)}: ${sets(count)}`),
    `today: ${sets(section.today)}`,
  ].join(', ');

// A wider gutter only at the Monday boundary; the line stays centred in it.
function RecoveryDayColumn({ children, weekStart = false, heading = false, compact = false, edge, width }: {
  children: ReactNode; weekStart?: boolean; heading?: boolean; compact?: boolean; edge?: 'start' | 'end'; width?: number;
}) {
  const styles = useStyles();
  return (
    <View pointerEvents={heading ? 'none' : undefined}
      style={[styles.dayColumn, compact ? styles.compactDayColumn : null, weekStart ? styles.weekStartColumn : null, width === undefined ? null : { width }]}>
      {children}
      {edge ? <View pointerEvents="none" style={[styles.gridEdge, edge === 'start' ? styles.gridStart : styles.gridEnd]} /> : null}
      {weekStart ? (
        <View
          pointerEvents="none"
          style={[styles.weekDivider, heading ? styles.weekDividerHeading : null]}
          testID={heading ? 'today-plan-recovery-week-boundary' : undefined}
        />
      ) : null}
    </View>
  );
}

function DayCell({ count, weekStart, testID, aggregate = false, compact = false, edge, width }: {
  count: number | null; weekStart: boolean; testID: string; aggregate?: boolean; compact?: boolean; edge?: 'start' | 'end'; width?: number;
}) {
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  const bars = useBarFills();
  return (
    <RecoveryDayColumn compact={compact} edge={edge} weekStart={weekStart} width={width}>
      <View style={[styles.dayCell, compact ? styles.compactDayCell : null, aggregate ? (count ? styles.groupCellTrained : styles.groupCellZero)
        : count === null ? styles.dayCellRest : { backgroundColor: bars.viz2 }]} testID={testID}>
        <Text allowFontScaling={false} style={[text.figureSmall, tone.ink,
          aggregate ? [uiTextEmphasis.strong, count ? styles.groupFigureTrained : tone.accent] : null]}>
          {count === null ? '' : wholeSets(count)}
        </Text>
      </View>
    </RecoveryDayColumn>
  );
}

type RecoveryWeekStyle = { width: number; marginLeft: number; textAlign: 'right' };
type RecoverySortColumn = 'name' | 'target';
type RecoverySort = { column: RecoverySortColumn; descending: boolean };

const recoverySetsRemaining = (row: RecoveryRow): number => Math.max(0, row.target - row.weekSets);

function sortRecoveryEntries<T extends { name: string }>(entries: T[], sort: RecoverySort | null, figure: (entry: T) => number): T[] {
  if (sort === null) return entries;
  const direction = sort.descending ? -1 : 1;
  return [...entries].sort((left, right) => {
    const byName = left.name.localeCompare(right.name);
    return sort.column === 'name' ? direction * byName : direction * (figure(left) - figure(right)) || byName;
  });
}

function RecoveryMuscleRow({ row, days, weekStartIndex, grouped, onPress, dayWidths, weekStyle }: {
  row: RecoveryRow; days: Date[]; weekStartIndex: number; grouped: boolean; onPress: () => void; dayWidths?: number[];
  weekStyle: RecoveryWeekStyle;
}) {
  const dateFormat = useDateFormat();
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  const testID = `today-plan-muscle-${row.muscleGroupId}`;
  const met = recoveryTargetMet(row);
  const compact = days.length === 6;
  return (
    <Pressable
      accessibilityHint="Opens its progress"
      accessibilityLabel={recoveryRowLabel(row, days, dateFormat)}
      accessibilityRole="button"
      onPress={onPress}
      style={[styles.muscleRow, compact ? styles.compactRow : null]}
      testID={testID}>
      <Text allowFontScaling={false} style={[text.body, styles.nameCell, compact ? styles.compactName : null, grouped ? styles.childName : null]}>
        {row.name}
      </Text>
      {row.days.map((count, index) => (
        <DayCell compact={compact} count={count} edge={grouped && index === 0 ? 'start' : undefined} key={days[index].getTime()}
          testID={`${testID}-day-${index}`} weekStart={index === weekStartIndex} width={dayWidths?.[index]} />
      ))}
      <DayCell compact={compact} count={row.today} edge={grouped ? 'end' : undefined} testID={`${testID}-today`} weekStart={days.length === weekStartIndex} width={dayWidths?.[days.length]} />
      <View style={[weekStyle, styles.weekFigures]} testID={`${testID}-week`}>
        <Text allowFontScaling={false} style={[text.figure, met ? tone.gain : tone.ink]}>{wholeSets(row.weekSets)}</Text>
        <Text allowFontScaling={false} style={[text.figure, tone.muted, styles.targetFigure]}>{`/${row.target}`}</Text>
      </View>
      {grouped ? <View style={styles.chevronGutter} /> : null}
    </Pressable>
  );
}

// A full-width header owns expansion, never child navigation. Collapsed children
// unmount, so neither touch nor accessibility can reach them. All start collapsed.
function RecoveryRows({ days, rows, weekStartIndex, sections, onOpenMuscle, dayWidths, weekStyle }: {
  days: Date[]; rows: RecoveryRow[]; weekStartIndex: number; sections: RecoverySection[] | null;
  onOpenMuscle: TodayPlanCardsProps['onOpenMuscle']; dayWidths?: number[]; weekStyle: RecoveryWeekStyle;
}) {
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  const dateFormat = useDateFormat();
  const [expandedGroups, setExpandedGroups] = useState<ReadonlySet<string>>(new Set());
  const compact = days.length === 6;
  const renderRow = (row: RecoveryRow) => <RecoveryMuscleRow
    days={days} dayWidths={dayWidths} grouped={sections !== null} key={row.muscleGroupId}
    onPress={() => onOpenMuscle(row.muscleGroupId)} row={row} weekStartIndex={weekStartIndex} weekStyle={weekStyle} />;
  if (sections === null) return <>{rows.map(renderRow)}</>;
  return <>{sections.map(section => {
    const expanded = expandedGroups.has(section.name);
    const testID = `today-plan-group-${section.name}`;
    return <View key={section.name}>
      <Pressable accessibilityRole="button" accessibilityLabel={recoveryGroupLabel(section, days, dateFormat)}
        accessibilityState={{ expanded }} testID={testID}
        onPress={() => setExpandedGroups(previous => {
          const next = new Set(previous);
          if (next.has(section.name)) next.delete(section.name);
          else next.add(section.name);
          return next;
        })}
        style={[styles.groupHeader, compact ? styles.compactRow : null]}>
        <Text allowFontScaling={false} style={[text.label, tone.ink, styles.nameCell, compact ? styles.compactName : null]}>{section.name}</Text>
        {section.days.map((count, index) => <DayCell aggregate compact={compact} count={count} edge={index === 0 ? 'start' : undefined}
          key={days[index].getTime()} testID={`${testID}-day-${index}`} weekStart={index === weekStartIndex} width={dayWidths?.[index]} />)}
        <DayCell aggregate compact={compact} count={section.today} edge="end" testID={`${testID}-today`} weekStart={days.length === weekStartIndex} width={dayWidths?.[days.length]} />
        <Text allowFontScaling={false} ellipsizeMode="middle" numberOfLines={1}
          style={[text.figure, weekStyle]} testID={`${testID}-week`}>
          <Text allowFontScaling={false} style={section.targetsMet === section.muscles.length ? tone.gain : tone.ink}>{wholeSets(section.weekSets)}</Text>
          <Text allowFontScaling={false} style={tone.muted}>{`/${section.weekTarget}`}</Text>
        </Text>
        <Icon name={expanded ? 'chevron-down' : 'chevron-right'} size="sm" testID={`${testID}-${expanded ? 'expanded' : 'collapsed'}`} />
      </Pressable>
      {expanded ? <View>
        <View pointerEvents="none" style={styles.childConnector} />
        {section.muscles.map(renderRow)}
      </View> : null}
    </View>;
  })}</>;
}

function RecoverySortHeader({ column, sort, onSort, style, stacked = false, description }: {
  column: RecoverySortColumn; sort: RecoverySort | null; onSort: (sort: RecoverySort) => void;
  style: StyleProp<ViewStyle>; stacked?: boolean; description?: string;
}) {
  const styles = useStyles();
  const byName = column === 'name';
  const label = byName ? 'Muscle' : 'Target';
  const ascending = byName ? 'A to Z' : 'low to high';
  const descending = byName ? 'Z to A' : 'high to low';
  const active = sort !== null && sort.column === column;
  const isDescending = active && sort.descending;
  const nextDescending = active ? !isDescending : !byName;
  // In the seven-day layout, the name's tap target can extend over the passive date headings.
  return <StatsTableSortHeader active={active} compact={!stacked} descending={isDescending} label={label} wrapLabel={stacked}
    description={description ?? (byName ? label : 'Weekly set target')} currentSort={isDescending ? descending : ascending}
    nextSort={nextDescending ? descending : ascending} numeric={!byName}
    hitSlop={stacked ? { right: uiGeometry.tapTarget } : undefined}
    onPress={() => onSort({ column, descending: nextDescending })} style={[style, stacked && styles.stackedSortHeader]}
    testID={`today-plan-recovery-sort-${column}`} />;
}

// Each muscle's sets on the selected Recovery days, today so far, and this week
// against its weekly Target ([[muscle.weekly-targets]]). Ungrouped rows default
// to under target first, then fewest this week, with Muscle and Target sorts.
// With family grouping, Target orders by sets remaining ([[muscle.recovery-target-status]]).
// Family grouping adds initially collapsed sections. Family tiles sum
// unrounded daily child contributions, including numeric zeros, and stay when
// collapsed; the Target column uses [[muscle.recovery-target-status]].
// A neutral gutter divides last week's days from this week's, only when both
// appear. Today has an accent label and border-free cells. The theme's gain
// colour marks a muscle at target or a family with every muscle at target.
// The table grows with its rows and the Plan page owns vertical scrolling.
function RecoveryCard({ plan, countSecondary, onChangeCountSecondary, onOpenMuscle }: TodayPlanCardsProps) {
  const { accountRevision, values: { progressGrouped: grouped } } = useAccountLocalPreferenceState();
  const [sort, setSort] = useState<RecoverySort | null>(null);
  const [groupedDescending, setGroupedDescending] = useState(true);
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  const label = [text.label, tone.faint];
  const weekStart = localWeekWindow(plan.today).start;
  const firstCurrentDay = [...plan.recoveryDays, plan.today].findIndex((day) => day >= weekStart);
  const weekStartIndex = firstCurrentDay > 0 ? firstCurrentDay : -1;
  const compact = plan.recoveryDays.length === 6;
  const targetHeader = grouped ? {
    sort: { column: 'target' as const, descending: groupedDescending },
    onSort: (next: RecoverySort) => setGroupedDescending(next.descending),
    description: 'Target, sets remaining',
  } : { sort, onSort: setSort };
  const rows = sortRecoveryEntries(plan.muscles, targetHeader.sort, grouped ? recoverySetsRemaining : row => row.target);
  const sections = grouped ? sortRecoveryEntries(groupRecoveryRows(rows), targetHeader.sort,
    section => sumNumbers(section.muscles.map(recoverySetsRemaining))) : null;
  const nameStyle = [styles.nameCell, compact ? styles.compactName : null];
  const figureRows = [...rows, ...(sections ?? [])];
  const familyFigures = sections?.map(row => `${wholeSets(row.weekSets)}/${row.weekTarget}`) ?? [];
  // shortcut: exceptionally long ratios ellipsize to leave room for names and days, revisit if those targets are common.
  const weekStyle: RecoveryWeekStyle = {
    width: Math.max(WEEK_WIDTH, Math.min(WEEK_WIDTH + uiSpace.md, statsTableColumnWidth('', familyFigures))),
    marginLeft: compact ? uiSpace.xs : uiSpace.md,
    textAlign: 'right',
  };
  const dayWidths = compact ? [...plan.recoveryDays, plan.today].map((_, index) => {
    const figures = figureRows.map(row => wholeSets((index === plan.recoveryDays.length ? row.today : row.days[index]) ?? 0));
    // Reserve three-digit figures where needed, keeping the grid bounded on small phones.
    return Math.min(DAY_CELL, Math.max(20, statsTableColumnWidth('', figures)));
  }) : undefined;
  return (
    <Card style={styles.card} testID="today-plan-recovery-card">
      <View style={styles.header}>
        <Text accessibilityRole="header" allowFontScaling={false} style={[text.label, tone.ink]}>
          Recovery
        </Text>
        <SecondarySetsChip value={countSecondary} onChange={onChangeCountSecondary} testID="today-plan-recovery-secondary" />
      </View>
      <View style={[styles.columns, styles.muscleRowLayout, compact ? styles.compactRow : null]}>
        {grouped ? <View style={[statsTableStyles.headerCell, nameStyle]}>
          <StatsTableHeaderLabel label="Muscle" wrap={compact} />
        </View> : <RecoverySortHeader column="name" onSort={setSort} sort={sort} stacked={compact} style={nameStyle} />}
        {plan.recoveryDays.map((day, index) => (
          <RecoveryDayColumn compact={compact} edge={grouped && index === 0 ? 'start' : undefined} heading key={day.getTime()} weekStart={index === weekStartIndex} width={dayWidths?.[index]}>
            <Text allowFontScaling={false} style={[...label, styles.dayLabel]}>{weekdayLetter(day)}</Text>
            {compact ? <Text allowFontScaling={false} style={[text.figureSmall, tone.faint, styles.dayLabel]}>{day.getDate()}</Text> : null}
          </RecoveryDayColumn>
        ))}
        <RecoveryDayColumn compact={compact} edge={grouped ? 'end' : undefined} heading weekStart={plan.recoveryDays.length === weekStartIndex} width={dayWidths?.[plan.recoveryDays.length]}>
          <Text allowFontScaling={false} style={[...label, styles.dayLabel, tone.accent]} testID="today-plan-recovery-today">
            {weekdayLetter(plan.today)}
          </Text>
          {compact ? <Text allowFontScaling={false} style={[text.figureSmall, tone.accent, styles.dayLabel]}>{plan.today.getDate()}</Text> : null}
        </RecoveryDayColumn>
        <RecoverySortHeader column="target" {...targetHeader} style={weekStyle} />
        {grouped ? <View style={styles.chevronGutter} /> : null}
      </View>
      <View testID="today-plan-recovery-rows">
        <RecoveryRows sections={sections} key={`${accountRevision}-${grouped}`} onOpenMuscle={onOpenMuscle}
          days={plan.recoveryDays} dayWidths={dayWidths} rows={rows} weekStartIndex={weekStartIndex} weekStyle={weekStyle} />
      </View>
    </Card>
  );
}

function WeekDayCell({ day }: { day: PlanWeekDay }) {
  const dateFormat = useDateFormat();
  const styles = useStyles();
  const markStyles = useMarkStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  const state = day.trained ? 'trained' : day.planned ? 'planned' : 'nothing';
  const spoken = `${spokenDate(day.date, dateFormat)}${day.isToday ? ', today' : ''}: ${day.trained ? 'trained' : day.planned ? 'planned' : 'nothing'}`;
  return (
    <View accessibilityLabel={spoken} accessible style={[styles.weekDay, day.isToday ? styles.weekDayToday : null]} testID={`today-plan-week-day-${day.date.getDay()}`}>
      <Text allowFontScaling={false} style={[text.label, tone.faint]}>
        {weekdayLetter(day.date)}
      </Text>
      <Text allowFontScaling={false} style={[text.figure, day.isToday ? tone.accent : null]}>
        {day.date.getDate()}
      </Text>
      <View style={[styles.mark, markStyles[state]]} testID={`today-plan-week-day-${day.date.getDay()}-${state}`} />
    </View>
  );
}

const plannedDay = (session: NextPlannedSession, now: Date) =>
  localDateKey(session.scheduledFor) === localDateKey(now) ? 'Today' : weekdayShort(session.scheduledFor);

function PlannedRow({ session, now, onPress }: { session: NextPlannedSession; now: Date; onPress: () => void }) {
  const dateFormat = useDateFormat();
  const styles = useStyles();
  const text = useUiText();
  const testID = `today-plan-next-${session.planId}`;
  const day = plannedDay(session, now);
  const time = formatClockTime(session.scheduledFor.getTime());
  const figures = `${session.exerciseCount} ex · ${targetSets(session.setCount)}`;
  const muscles = session.muscles.join(' · ');
  return (
    <Pressable
      accessibilityHint="Opens the plan"
      accessibilityLabel={[session.title, `${day === 'Today' ? 'today' : spokenDate(session.scheduledFor, dateFormat)} ${time}`,
        `${session.exerciseCount} ${session.exerciseCount === 1 ? 'exercise' : 'exercises'}`, targetSets(session.setCount), ...session.muscles].join(', ')}
      accessibilityRole="button"
      onPress={onPress}
      style={styles.plannedRow}
      testID={testID}>
      <View style={styles.plannedWhen}>
        <Text allowFontScaling={false} style={text.bodyStrong} testID={`${testID}-day`}>{day}</Text>
        <Text allowFontScaling={false} style={text.figureSmall}>{time}</Text>
      </View>
      <View style={styles.plannedBody}>
        <View style={styles.plannedTop}>
          <Text allowFontScaling={false} ellipsizeMode="tail" numberOfLines={1} style={[text.bodyStrong, styles.plannedTitle]}>{session.title}</Text>
          <Text allowFontScaling={false} style={text.meta} testID={`${testID}-figures`}><FigureText>{figures}</FigureText></Text>
        </View>
        {muscles ? (
          <Text allowFontScaling={false} ellipsizeMode="tail" numberOfLines={1} style={text.meta} testID={`${testID}-muscles`}>
            {muscles}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

// This week's trained and planned days, then the next planned sessions; the
// Planner link opens the planning hub.
function PlanWeekCard({ plan, now, onOpenPlan, onOpenPlanner }: {
  plan: TodayPlan;
  now: Date;
  onOpenPlan: (planId: string) => void;
  onOpenPlanner: () => void;
}) {
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  return (
    <Card style={styles.card} testID="today-plan-week-card">
      <View style={[styles.header, styles.plannerHeader]}>
        <Text accessibilityRole="header" allowFontScaling={false} style={[text.label, tone.ink]}>
          Plan
        </Text>
        <ActionButton label="Planner" onPress={onOpenPlanner} testID="today-plan-sessions-button" variant="link" />
      </View>
      <View style={styles.week}>
        {plan.week.map((day) => (
          <WeekDayCell day={day} key={day.date.getTime()} />
        ))}
      </View>
      {plan.next.length === 0 ? (
        <Text allowFontScaling={false} style={[text.meta, styles.empty]} testID="today-plan-next-empty">
          Nothing planned this week.
        </Text>
      ) : (
        <View style={styles.planned}>
          {plan.next.map((session) => (
            <PlannedRow key={session.planId} now={now} onPress={() => onOpenPlan(session.planId)} session={session} />
          ))}
        </View>
      )}
    </Card>
  );
}

/** Today's Plan page: the recovery card over the week's plan. */
export function TodayPlanCards({ now, ...props }: TodayPlanCardsProps & { now: Date }) {
  const styles = useStyles();
  const openPlanner = props.onOpenPlanner ?? props.onOpenSessions ?? (() => {});
  return (
    <View style={styles.stack}>
      <RecoveryCard {...props} />
      <PlanWeekCard now={now} onOpenPlan={props.onOpenPlan} onOpenPlanner={openPlanner} plan={props.plan} />
    </View>
  );
}

const DAY_CELL = 26;
const DAY_CELL_HEIGHT = 22;
const WEEK_WIDTH = 64;
const ROW_HEIGHT = 32;
const MARK = 8;
const PLANNED_WHEN_WIDTH = 52;
const GROUP_BLEED = uiSpace.sm;

const useMarkStyles = makeStyles((roles) => ({
  trained: { backgroundColor: roles.ink },
  planned: uiMark.ring(roles.accent, MARK, uiBorder.width * 2),
  nothing: { backgroundColor: roles.ruleSoft },
}));

const useStyles = makeStyles((roles) => ({
  stack: {
    gap: uiSpace.sm,
  },
  card: {
    paddingHorizontal: uiSpace.md,
    paddingBottom: uiSpace.md,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: uiGeometry.tapTarget,
  },
  plannerHeader: { marginRight: -uiSpace.sm },
  columns: {
    paddingBottom: uiSpace.xs,
  },
  // Keep the indicator in the header's tap height when seven days narrow the name column.
  stackedSortHeader: { flexDirection: 'column', alignItems: 'stretch', justifyContent: 'center', gap: uiSpace.xs / 2 },
  muscleRowLayout: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: uiSpace.xs,
  },
  // Rows take no pressed fill: a tap goes straight to its destination.
  muscleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: uiSpace.xs,
    minHeight: ROW_HEIGHT,
    borderTopWidth: 1,
    borderTopColor: roles.ruleSoft,
  },
  groupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: uiSpace.xs,
    minHeight: ROW_HEIGHT,
    // The wash insets its name and chevron from its edges without moving a column;
    // the band itself separates the groups, so no hairline.
    marginHorizontal: -GROUP_BLEED,
    paddingHorizontal: GROUP_BLEED,
    ...uiCorner('card'),
    backgroundColor: roles.accentWash,
  },
  childName: { paddingLeft: uiSpace.md },
  childConnector: {
    position: 'absolute',
    left: 0,
    top: uiSpace.xs,
    bottom: uiSpace.xs,
    width: 2,
    backgroundColor: roles.accent,
    ...uiMark.bar,
  },
  chevronGutter: { width: uiIconSize.sm },
  // Gutters either side of the day grid keep it clear of the name and the target.
  nameCell: {
    flex: 1,
    minWidth: 0,
    marginRight: uiSpace.sm,
  },
  dayColumn: {
    width: DAY_CELL,
    alignSelf: 'stretch',
    justifyContent: 'center',
  },
  weekStartColumn: {
    marginLeft: uiSpace.sm,
  },
  gridEdge: {
    position: 'absolute',
    top: -1,
    bottom: -1,
    width: 1,
    backgroundColor: roles.ruleSoft,
  },
  gridStart: { left: -uiSpace.xs / 2 },
  gridEnd: { right: -uiSpace.md / 2 },
  weekDivider: {
    position: 'absolute',
    left: -(uiSpace.sm + uiSpace.xs) / 2,
    top: -1,
    bottom: 0,
    width: 1,
    backgroundColor: roles.rule,
  },
  weekDividerHeading: {
    bottom: -uiSpace.xs,
  },
  dayLabel: {
    textAlign: 'center',
  },
  dayCell: {
    width: DAY_CELL,
    height: DAY_CELL_HEIGHT,
    ...uiMark.bar,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // A trained day is filled in `viz2` (`useBarFills`).
  dayCellRest: {
    backgroundColor: roles.inset,
  },
  groupCellTrained: {
    backgroundColor: roles.accent,
  },
  groupCellZero: {
    backgroundColor: roles.surface,
    ...uiHairline(roles, { shape: 'control', tone: 'accent' }),
  },
  groupFigureTrained: { color: roles.onAccent },
  weekFigures: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end' },
  targetFigure: { flexShrink: 1 },
  // Seven days trade gutters for columns, retaining the existing type and full wrapping names/figures.
  compactRow: { gap: uiSpace.xs / 4 },
  compactName: { marginRight: uiSpace.xs / 2 },
  compactDayColumn: { width: 20 },
  compactDayCell: { width: '100%', height: 'auto', minHeight: DAY_CELL_HEIGHT },
  week: {
    flexDirection: 'row',
    gap: uiSpace.xs,
  },
  weekDay: {
    flex: 1,
    alignItems: 'center',
    gap: uiSpace.xs,
    paddingVertical: uiSpace.xs,
    ...uiCorner('control'),
  },
  weekDayToday: {
    backgroundColor: roles.accentWash,
  },
  mark: uiMark.round(MARK),
  empty: {
    paddingTop: uiSpace.md,
  },
  planned: {
    paddingTop: uiSpace.sm,
  },
  plannedRow: {
    flexDirection: 'row',
    gap: uiSpace.sm,
    paddingVertical: uiSpace.sm,
    borderTopWidth: 1,
    borderTopColor: roles.ruleSoft,
  },
  plannedWhen: {
    width: PLANNED_WHEN_WIDTH,
  },
  plannedBody: {
    flex: 1,
    minWidth: 0,
  },
  plannedTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: uiSpace.sm,
  },
  plannedTitle: {
    flexShrink: 1,
  },
}));
