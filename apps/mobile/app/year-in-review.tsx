import { Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';

import { ActionButton } from '@/components/ui/action-button';
import { IconButton } from '@/components/ui/icon-button';
import { Screen, ScreenScroll } from '@/components/ui/screen';
import { StatePanel } from '@/components/ui/state-panel';
import { uiSpace } from '@/components/ui/tokens';
import {
  YearConsistencyCard,
  YearHeroCard,
  YearInReviewShareSheet,
  YearRecordsCard,
  YearTopExercisesCard,
  YearTopMusclesCard,
} from '@/components/year-in-review';
import { useAccountLocalPreferenceState } from '@/src/preferences/hooks';
import type { SpriteCharacter } from '@/src/sprites/character';
import { isDevMode } from '@/src/utils/isDevMode';
import {
  loadYearInReview,
  parseReviewYearParam,
  resolveYearInReviewWindow,
  type YearInReviewSummary,
} from '@/src/year-in-review';

type LoadResult =
  | { key: string; status: 'error'; message: string }
  | { key: string; status: 'loaded'; summary: YearInReviewSummary };

export type YearInReviewScreenShellProps = {
  now?: () => Date;
  yearParam?: string | string[];
  allowDevOverride?: boolean;
  load?: (year: number, isPartial: boolean) => Promise<YearInReviewSummary>;
};

const systemNow = () => new Date();
const defaultLoad = (year: number, isPartial: boolean) => loadYearInReview({ year, isPartial });

function resolveTarget(now: Date, yearParam: string | string[] | undefined, allowDevOverride: boolean) {
  const activeWindow = resolveYearInReviewWindow(now);
  const devYear = allowDevOverride ? parseReviewYearParam(yearParam) : null;
  const targetYear = devYear ?? activeWindow?.reviewYear ?? null;
  const isPartial = devYear !== null
    ? devYear >= now.getFullYear()
    : (activeWindow?.isPartial ?? false);
  return { targetYear, isPartial };
}

function YearInReviewBody({
  targetYear,
  result,
  character,
  showSprites,
  onRetry,
  onShare,
}: {
  targetYear: number | null;
  result: LoadResult | null;
  character: SpriteCharacter;
  showSprites: boolean;
  onRetry: () => void;
  onShare: () => void;
}) {
  if (targetYear === null) {
    return (
      <StatePanel
        body="Year in review is available during December and January."
        kind="message"
        testID="year-in-review-unavailable"
        title="Not available right now"
      />
    );
  }
  if (result === null) {
    return (
      <StatePanel
        kind="loading"
        testID="year-in-review-loading"
        title={`Loading ${targetYear} in review…`}
      />
    );
  }
  if (result.status === 'error') {
    return (
      <StatePanel
        action={{ label: 'Retry', onPress: onRetry, testID: 'year-in-review-retry' }}
        body={result.message}
        kind="error"
        testID="year-in-review-error"
        title="Couldn’t load your year in review"
      />
    );
  }
  if (result.summary.status === 'empty') {
    return (
      <StatePanel
        body={`No completed workouts recorded in ${targetYear}.`}
        kind="message"
        testID="year-in-review-empty"
        title={`No ${targetYear} workouts`}
      />
    );
  }
  return (
    <ScreenScroll contentContainerStyle={styles.content} testID="year-in-review-scroll">
      <YearHeroCard character={character} showSprites={showSprites} summary={result.summary} />
      <YearConsistencyCard consistency={result.summary.consistency} />
      <YearTopExercisesCard
        character={character}
        exercises={result.summary.topExercises}
        showSprites={showSprites}
      />
      <YearTopMusclesCard muscles={result.summary.topMuscles} />
      <YearRecordsCard
        character={character}
        records={result.summary.records}
        showSprites={showSprites}
      />
      <ActionButton
        label="Share summary"
        onPress={onShare}
        testID="year-in-review-share-button"
        variant="primary"
      />
    </ScreenScroll>
  );
}

export function YearInReviewScreenShell({
  now = systemNow,
  yearParam,
  allowDevOverride = isDevMode(),
  load = defaultLoad,
}: YearInReviewScreenShellProps) {
  const { values } = useAccountLocalPreferenceState();
  // Anchor the clock for this visit so a midnight rollover never unmounts an open share sheet.
  const [anchorNow] = useState(() => now());
  const { targetYear, isPartial } = resolveTarget(anchorNow, yearParam, allowDevOverride);
  const [reloadToken, setReloadToken] = useState(0);
  const [result, setResult] = useState<LoadResult | null>(null);
  const [shareVisible, setShareVisible] = useState(false);

  const requestKey = targetYear !== null ? `${targetYear}:${isPartial}:${reloadToken}` : null;

  useEffect(() => {
    if (targetYear === null || requestKey === null) return;
    let cancelled = false;
    void load(targetYear, isPartial)
      .then((summary) => {
        if (!cancelled) setResult({ key: requestKey, status: 'loaded', summary });
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setResult({
            key: requestKey,
            status: 'error',
            message: error instanceof Error ? error.message : 'Could not load your year in review.',
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [targetYear, isPartial, load, requestKey]);

  const retry = useCallback(() => {
    setReloadToken((token) => token + 1);
  }, []);

  const currentResult = requestKey !== null && result?.key === requestKey ? result : null;
  const readySummary =
    currentResult?.status === 'loaded' && currentResult.summary.status === 'ready'
      ? currentResult.summary
      : null;
  const headerTitle = targetYear !== null ? `${targetYear} in review` : 'Year in review';

  return (
    <Screen testID="year-in-review-screen">
      <Stack.Screen
        options={{
          title: headerTitle,
          headerRight: readySummary
            ? () => (
                <IconButton
                  accessibilityLabel={`Share ${readySummary.reviewYear} in review`}
                  name="share"
                  nativeHeader
                  onPress={() => setShareVisible(true)}
                  testID="year-in-review-header-share"
                />
              )
            : undefined,
        }}
      />

      <YearInReviewBody
        character={values.spriteCharacter}
        onRetry={retry}
        onShare={() => setShareVisible(true)}
        result={currentResult}
        showSprites={values.spritesEnabled}
        targetYear={targetYear}
      />

      {readySummary ? (
        <YearInReviewShareSheet
          character={values.spriteCharacter}
          onClose={() => setShareVisible(false)}
          showSprites={values.spritesEnabled}
          summary={readySummary}
          visible={shareVisible}
        />
      ) : null}
    </Screen>
  );
}

export default function YearInReviewRoute() {
  const { year } = useLocalSearchParams<{ year?: string | string[] }>();
  return <YearInReviewScreenShell yearParam={year} />;
}

const styles = StyleSheet.create({
  content: {
    gap: uiSpace.md,
    paddingBottom: uiSpace.xxl,
  },
});
