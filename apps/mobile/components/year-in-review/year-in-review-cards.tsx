import { Text, View } from 'react-native';

import { SpriteView } from '@/components/sprites/sprite-view';
import { Card } from '@/components/ui/card';
import { changeToneColourIn } from '@/components/ui/change-tone';
import { uiCorner, uiWell } from '@/components/ui/edge';
import { SectionHeader } from '@/components/ui/page-header';
import { Stat } from '@/components/ui/stat';
import { Tag } from '@/components/ui/tag';
import { useUiText } from '@/components/ui/text-roles';
import { makeStyles, useUiRoles } from '@/components/ui/theme-context';
import { uiBorder, uiFonts, uiSpace, uiTypography } from '@/components/ui/tokens';
import type { SpriteCharacter } from '@/src/sprites/character';
import { cardClipId } from '@/src/sprites/clips';
import type {
  YearInReviewConsistency,
  YearInReviewPreviousYear,
  YearInReviewRecords,
  YearInReviewSummary,
  YearInReviewTopExercise,
  YearInReviewTopMuscle,
} from '@/src/year-in-review';

import {
  FULL_MONTHS,
  FULL_WEEKDAYS,
  SHORT_MONTHS,
  formatCount,
  formatMuscleSetLabel,
  formatRecordFactLabel,
  formatSignedCountDelta,
  formatTonnes,
  formatTotalDuration,
  formatVolumeDelta,
  type YearDeltaDisplay,
} from './format';

type ReadySummary = Extract<YearInReviewSummary, { status: 'ready' }>;

function YearDeltaLine({ delta, previousYear }: { delta: YearDeltaDisplay; previousYear: number }) {
  const text = useUiText();
  const roles = useUiRoles();
  return (
    <Text allowFontScaling={false} style={[text.meta, { color: changeToneColourIn(roles, delta.tone) }]}>
      {`${delta.text} vs ${previousYear}`}
    </Text>
  );
}

export function YearHeroCard({
  summary,
  character,
  showSprites,
}: {
  summary: ReadySummary;
  character: SpriteCharacter;
  showSprites: boolean;
}) {
  const styles = useStyles();
  const { totals, previousYear, reviewYear, isPartial } = summary;
  const heroClip = totals.prCount > 0 ? 'medal' : 'celebration';
  const sessionDelta = previousYear
    ? formatSignedCountDelta(totals.sessionCount, previousYear.sessionCount)
    : null;
  const setDelta = previousYear
    ? formatSignedCountDelta(totals.workingSetCount, previousYear.workingSetCount)
    : null;

  return (
    <Card style={styles.card} testID="year-in-review-hero-card">
      <View style={styles.heroHeader}>
        <View style={styles.heroTitleBlock}>
          <Text allowFontScaling={false} style={styles.heroYear}>
            {String(reviewYear)}
          </Text>
          {isPartial ? <Tag label="So far" tone="accent" /> : null}
        </View>
        {showSprites ? (
          <SpriteView
            character={character}
            clip={heroClip}
            floor
            size={96}
            testID="year-in-review-hero-sprite"
          />
        ) : null}
      </View>

      <View style={styles.statGrid}>
        <View style={styles.statCell}>
          <Stat
            label="Sessions"
            testID="year-in-review-stat-sessions"
            value={String(totals.sessionCount)}
          />
          {previousYear && sessionDelta ? (
            <YearDeltaLine delta={sessionDelta} previousYear={previousYear.year} />
          ) : null}
        </View>

        <View style={styles.statCell}>
          <Stat
            label="Sets"
            testID="year-in-review-stat-sets"
            value={String(totals.workingSetCount)}
          />
          {previousYear && setDelta ? (
            <YearDeltaLine delta={setDelta} previousYear={previousYear.year} />
          ) : null}
        </View>

        <View style={styles.statCell}>
          <Stat
            label="Volume"
            testID="year-in-review-stat-volume"
            value={formatTonnes(totals.totalVolume)}
          />
          {previousYear ? (
            <YearVolumeDelta current={totals.totalVolume} previous={previousYear} />
          ) : null}
        </View>

        <View style={styles.statCell}>
          <Stat
            label="Time"
            testID="year-in-review-stat-duration"
            value={formatTotalDuration(totals.totalDurationSec)}
          />
        </View>

        <View style={styles.statCell}>
          <Stat
            emphasis={totals.prCount > 0 ? 'record' : undefined}
            label="PRs"
            testID="year-in-review-stat-prs"
            value={String(totals.prCount)}
          />
        </View>

        <View style={styles.statCell}>
          <Stat
            label="Exercises"
            testID="year-in-review-stat-exercises"
            value={String(totals.uniqueExerciseCount)}
          />
        </View>
      </View>
    </Card>
  );
}

function YearVolumeDelta({
  current,
  previous,
}: {
  current: number | null;
  previous: YearInReviewPreviousYear;
}) {
  const delta = formatVolumeDelta(current, previous.totalVolume);
  if (!delta) return null;
  return <YearDeltaLine delta={delta} previousYear={previous.year} />;
}

export function YearConsistencyCard({ consistency }: { consistency: YearInReviewConsistency }) {
  const styles = useStyles();
  const text = useUiText();
  const maxMonth = Math.max(1, ...consistency.monthlySessions);

  return (
    <Card style={styles.card} testID="year-in-review-consistency-card">
      <SectionHeader title="Consistency" />
      <View style={styles.statGrid}>
        <View style={styles.statCell}>
          <Stat label="Active weeks" value={String(consistency.activeWeeks)} />
        </View>
        <View style={styles.statCell}>
          <Stat
            label="Longest streak"
            value={formatCount(consistency.longestWeeklyStreak, 'week')}
          />
        </View>
        {consistency.busiestMonth ? (
          <View style={styles.statCell}>
            <Stat
              label="Busiest month"
              value={FULL_MONTHS[consistency.busiestMonth.monthIndex]}
            />
            <Text allowFontScaling={false} style={text.meta}>
              {formatCount(consistency.busiestMonth.sessionCount, 'session')}
            </Text>
          </View>
        ) : null}
        {consistency.favouriteWeekday ? (
          <View style={styles.statCell}>
            <Stat
              label="Top training day"
              value={FULL_WEEKDAYS[consistency.favouriteWeekday.weekdayIndex]}
            />
            <Text allowFontScaling={false} style={text.meta}>
              {formatCount(consistency.favouriteWeekday.sessionCount, 'session')}
            </Text>
          </View>
        ) : null}
      </View>

      <View style={styles.monthChart} testID="year-in-review-monthly-chart">
        {consistency.monthlySessions.map((count, index) => {
          const ratio = count / maxMonth;
          return (
            <View
              key={SHORT_MONTHS[index]}
              accessible
              accessibilityLabel={`${FULL_MONTHS[index]}: ${formatCount(count, 'session')}`}
              style={styles.monthColumn}>
              <View
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                style={styles.monthBarTrack}>
                {count > 0 ? (
                  <View
                    style={[
                      styles.monthBarFill,
                      { height: `${Math.max(12, Math.round(ratio * 100))}%` },
                    ]}
                  />
                ) : null}
              </View>
              <Text
                accessibilityElementsHidden
                allowFontScaling={false}
                importantForAccessibility="no"
                style={styles.monthLabel}>
                {SHORT_MONTHS[index].slice(0, 1)}
              </Text>
            </View>
          );
        })}
      </View>
    </Card>
  );
}

export function YearTopExercisesCard({
  exercises,
  character,
  showSprites,
}: {
  exercises: readonly YearInReviewTopExercise[];
  character: SpriteCharacter;
  showSprites: boolean;
}) {
  const styles = useStyles();
  const text = useUiText();
  if (exercises.length === 0) return null;

  const leader = exercises[0];
  const leaderClip = leader.animation ? cardClipId(leader.animation, 'rep') : 'fist-pump';

  return (
    <Card style={styles.card} testID="year-in-review-top-exercises-card">
      <View style={styles.sectionWithSprite}>
        <SectionHeader title="Top exercises" />
        {showSprites ? (
          <SpriteView
            character={character}
            clip={leaderClip}
            floor
            loop
            size={48}
            testID="year-in-review-top-exercise-sprite"
          />
        ) : null}
      </View>
      <View style={styles.rankList}>
        {exercises.map((exercise, index) => (
          <View
            key={exercise.exerciseDefinitionId}
            style={[styles.rankRow, index > 0 && styles.rankRowDivider]}
            testID={`year-in-review-exercise-${index + 1}`}>
            <Text allowFontScaling={false} style={styles.rankNumber}>
              {String(index + 1)}
            </Text>
            <View style={styles.rankBody}>
              <Text allowFontScaling={false} numberOfLines={1} style={text.bodyStrong}>
                {exercise.name}
              </Text>
              <Text allowFontScaling={false} style={text.meta}>
                {`${formatCount(exercise.sessionCount, 'session')} · ${formatCount(exercise.workingSetCount, 'set')} · ${formatTonnes(exercise.totalVolume)}`}
              </Text>
            </View>
          </View>
        ))}
      </View>
    </Card>
  );
}

export function YearTopMusclesCard({ muscles }: { muscles: readonly YearInReviewTopMuscle[] }) {
  const styles = useStyles();
  const text = useUiText();
  if (muscles.length === 0) return null;

  const maxSets = Math.max(1, muscles[0].workingSetCount);

  return (
    <Card style={styles.card} testID="year-in-review-top-muscles-card">
      <SectionHeader title="Top muscles" />
      <View style={styles.rankList}>
        {muscles.map((muscle, index) => {
          const widthPct = Math.max(8, Math.round((muscle.workingSetCount / maxSets) * 100));
          return (
            <View
              key={muscle.muscleGroupId}
              style={styles.muscleRow}
              testID={`year-in-review-muscle-${index + 1}`}>
              <View style={styles.muscleLabelRow}>
                <Text allowFontScaling={false} numberOfLines={1} style={text.bodyStrong}>
                  {muscle.displayName}
                </Text>
                <Text allowFontScaling={false} style={text.meta}>
                  {`${formatMuscleSetLabel(muscle.workingSetCount)} · ${formatTonnes(muscle.totalVolume)}`}
                </Text>
              </View>
              <View style={styles.muscleBarTrack}>
                <View style={[styles.muscleBarFill, { width: `${widthPct}%` }]} />
              </View>
            </View>
          );
        })}
      </View>
    </Card>
  );
}

export function YearRecordsCard({
  records,
  character,
  showSprites,
}: {
  records: YearInReviewRecords;
  character: SpriteCharacter;
  showSprites: boolean;
}) {
  const styles = useStyles();
  const text = useUiText();
  const roles = useUiRoles();
  if (records.totalCount === 0) return null;

  return (
    <Card style={styles.card} testID="year-in-review-records-card">
      <View style={styles.sectionWithSprite}>
        <View style={styles.recordsHeading}>
          <SectionHeader title="Personal records" />
          <Text allowFontScaling={false} style={text.meta}>
            {`${records.e1rmCount} 1RM · ${records.weightCount} weight · ${records.volumeCount} volume`}
          </Text>
        </View>
        {showSprites ? (
          <SpriteView
            character={character}
            clip="medal"
            floor
            size={48}
            testID="year-in-review-records-sprite"
          />
        ) : null}
      </View>

      <View style={styles.rankList}>
        {records.highlights.map((fact, index) => {
          const { kindLabel, valueLabel } = formatRecordFactLabel(fact);
          return (
            <View
              key={`${fact.sessionId}-${fact.exerciseDefinitionId}-${fact.kind}`}
              style={[styles.rankRow, index > 0 && styles.rankRowDivider]}
              testID={`year-in-review-pr-${index + 1}`}>
              <View style={styles.rankBody}>
                <Text allowFontScaling={false} numberOfLines={1} style={text.bodyStrong}>
                  {fact.exerciseName}
                </Text>
                <Text allowFontScaling={false} style={text.meta}>
                  {kindLabel}
                </Text>
              </View>
              <Text allowFontScaling={false} style={[styles.recordValue, { color: roles.record }]}>
                {valueLabel}
              </Text>
            </View>
          );
        })}
      </View>
    </Card>
  );
}

const useStyles = makeStyles((roles, mode) => ({
  card: {
    padding: uiSpace.md,
    gap: uiSpace.md,
  },
  heroHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: uiSpace.md,
  },
  heroTitleBlock: {
    flex: 1,
    alignItems: 'flex-start',
    gap: uiSpace.xs,
  },
  heroYear: {
    fontFamily: uiFonts.display.family,
    fontWeight: '700',
    fontSize: uiTypography.size.xxl,
    lineHeight: uiTypography.lineHeight.xxl,
    color: roles.ink,
    fontVariant: ['tabular-nums'],
  },
  statGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: uiSpace.md,
  },
  statCell: {
    width: '46%',
    gap: uiSpace.xs,
  },
  sectionWithSprite: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: uiSpace.sm,
  },
  recordsHeading: {
    flex: 1,
    gap: uiSpace.xs,
  },
  monthChart: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    height: 84,
    paddingTop: uiSpace.sm,
    gap: uiSpace.xs,
  },
  monthColumn: {
    flex: 1,
    alignItems: 'center',
    gap: uiSpace.xs,
    height: '100%',
  },
  monthBarTrack: {
    flex: 1,
    width: '100%',
    justifyContent: 'flex-end',
    overflow: 'hidden',
    ...uiWell(roles, mode, { shape: 'pill' }),
  },
  monthBarFill: {
    width: '100%',
    backgroundColor: roles.accent,
    ...uiCorner('pill'),
  },
  monthLabel: {
    fontFamily: uiFonts.display.family,
    fontWeight: '600',
    fontSize: uiTypography.size.xs,
    lineHeight: uiTypography.lineHeight.xs,
    color: roles.inkMuted,
  },
  rankList: {
    gap: uiSpace.sm,
  },
  rankRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: uiSpace.sm,
    paddingTop: uiSpace.xs,
  },
  rankRowDivider: {
    paddingTop: uiSpace.sm,
    borderTopWidth: uiBorder.width,
    borderTopColor: roles.ruleSoft,
  },
  rankNumber: {
    fontFamily: uiFonts.figure.family,
    fontWeight: '600',
    fontSize: uiTypography.size.md,
    lineHeight: uiTypography.lineHeight.md,
    color: roles.inkMuted,
    width: 20,
    textAlign: 'center',
  },
  rankBody: {
    flex: 1,
    minWidth: 0,
    gap: uiSpace.xs,
  },
  muscleRow: {
    gap: uiSpace.xs,
  },
  muscleLabelRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: uiSpace.sm,
  },
  muscleBarTrack: {
    height: 8,
    overflow: 'hidden',
    ...uiWell(roles, mode, { shape: 'pill' }),
  },
  muscleBarFill: {
    height: '100%',
    backgroundColor: roles.accent,
    ...uiCorner('pill'),
  },
  recordValue: {
    fontFamily: uiFonts.figure.family,
    fontWeight: '600',
    fontSize: uiTypography.size.md,
    lineHeight: uiTypography.lineHeight.md,
  },
}));
