import { useRef, useState } from 'react';
import { ScrollView, Text, View, type LayoutChangeEvent, type ViewInstance } from 'react-native';

import { SpriteView } from '@/components/sprites/sprite-view';
import { ActionButton } from '@/components/ui/action-button';
import { uiHairline } from '@/components/ui/edge';
import { PageSheet } from '@/components/ui/page-sheet';
import { makeStyles } from '@/components/ui/theme-context';
import { uiBorder, uiFonts, uiSpace, uiTypography } from '@/components/ui/tokens';
import type { SpriteCharacter } from '@/src/sprites/character';
import {
  captureYearShareImage,
  releaseYearShareImage,
  shareYearImage,
  type YearInReviewSummary,
  type YearShareCaptureDimensions,
} from '@/src/year-in-review';

import {
  FULL_MONTHS,
  formatCount,
  formatMuscleSetLabel,
  formatTonnes,
  formatTotalDuration,
} from './format';

type ReadySummary = Extract<YearInReviewSummary, { status: 'ready' }>;

type CaptureAction = (target: ViewInstance, dimensions: YearShareCaptureDimensions) => Promise<string>;

export type YearInReviewShareSheetProps = {
  visible: boolean;
  summary: ReadySummary;
  character: SpriteCharacter;
  showSprites: boolean;
  onClose: () => void;
  captureImageAction?: CaptureAction;
  shareImageAction?: (fileUri: string, reviewYear: number) => Promise<void>;
  releaseImageAction?: (fileUri: string) => void;
};

/**
 * Privacy-limited shareable PNG summary card for Year in Review.
 * Omits gyms and location details.
 */
export function YearInReviewShareCard({
  summary,
  character,
  showSprites,
}: {
  summary: ReadySummary;
  character: SpriteCharacter;
  showSprites: boolean;
}) {
  const styles = useStyles();
  const { reviewYear, isPartial, totals, consistency, topExercises, topMuscles } = summary;
  const clip = totals.prCount > 0 ? 'medal' : 'celebration';
  const topExercise = topExercises[0];
  const topMuscle = topMuscles[0];

  return (
    <View style={styles.shareCard} testID="year-in-review-share-card">
      <View style={styles.brandRow}>
        <Text allowFontScaling={false} style={styles.brand}>BOGA</Text>
        <Text allowFontScaling={false} style={styles.tagline}>Progress builds you</Text>
      </View>

      <View style={styles.headerRow}>
        <View style={styles.headerTitle}>
          <Text allowFontScaling={false} style={styles.shareTitle}>
            {`${reviewYear} in review`}
          </Text>
          {isPartial ? (
            <Text allowFontScaling={false} style={styles.meta}>So far</Text>
          ) : null}
        </View>
        {showSprites ? (
          <SpriteView
            character={character}
            clip={clip}
            floor
            paused
            size={80}
            testID="year-in-review-share-sprite"
          />
        ) : null}
      </View>

      <View style={styles.metricsGrid}>
        <ShareMetric label="Sessions" value={String(totals.sessionCount)} />
        <ShareMetric label="Sets" value={String(totals.workingSetCount)} />
        <ShareMetric label="Volume" value={formatTonnes(totals.totalVolume)} />
        <ShareMetric label="Time" value={formatTotalDuration(totals.totalDurationSec)} />
        <ShareMetric label="PRs" tone="record" value={String(totals.prCount)} />
        <ShareMetric
          label="Longest streak"
          value={formatCount(consistency.longestWeeklyStreak, 'wk', 'wks')}
        />
      </View>

      {topExercise || topMuscle || consistency.busiestMonth ? (
        <View style={styles.highlights}>
          {topExercise ? (
            <ShareHighlightRow
              label="Top exercise"
              value={`${topExercise.name} · ${formatCount(topExercise.sessionCount, 'session')}`}
            />
          ) : null}
          {topMuscle ? (
            <ShareHighlightRow
              label="Top muscle"
              value={`${topMuscle.displayName} · ${formatMuscleSetLabel(topMuscle.workingSetCount)}`}
            />
          ) : null}
          {consistency.busiestMonth ? (
            <ShareHighlightRow
              label="Busiest month"
              value={`${FULL_MONTHS[consistency.busiestMonth.monthIndex]} · ${formatCount(consistency.busiestMonth.sessionCount, 'session')}`}
            />
          ) : null}
        </View>
      ) : null}

      <Text allowFontScaling={false} style={styles.madeWith}>Made with BOGA</Text>
    </View>
  );
}

function ShareMetric({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: 'record';
}) {
  const styles = useStyles();
  return (
    <View style={styles.metricCell}>
      <Text allowFontScaling={false} style={styles.metricLabel}>{label}</Text>
      <Text
        allowFontScaling={false}
        style={[styles.metricValue, tone === 'record' && styles.metricValueRecord]}>
        {value}
      </Text>
    </View>
  );
}

function ShareHighlightRow({ label, value }: { label: string; value: string }) {
  const styles = useStyles();
  return (
    <View style={styles.highlightRow}>
      <Text allowFontScaling={false} style={styles.highlightLabel}>{label}</Text>
      <Text allowFontScaling={false} numberOfLines={1} style={styles.highlightValue}>
        {value}
      </Text>
    </View>
  );
}

export function YearInReviewShareSheet({
  visible,
  summary,
  character,
  showSprites,
  onClose,
  captureImageAction = captureYearShareImage,
  shareImageAction = shareYearImage,
  releaseImageAction = releaseYearShareImage,
}: YearInReviewShareSheetProps) {
  const styles = useStyles();
  const cardRef = useRef<ViewInstance>(null);
  const [dimensions, setDimensions] = useState<YearShareCaptureDimensions>({ width: 0, height: 0 });
  const [sharing, setSharing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleDismiss = () => {
    setErrorMessage(null);
    onClose();
  };

  const handleLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setDimensions({ width, height });
  };

  const handleShare = async () => {
    if (!cardRef.current || sharing) return;
    setSharing(true);
    setErrorMessage(null);
    let capturedUri: string | null = null;
    try {
      capturedUri = await captureImageAction(cardRef.current, dimensions);
      await shareImageAction(capturedUri, summary.reviewYear);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Could not share your review.');
    } finally {
      if (capturedUri) {
        try {
          releaseImageAction(capturedUri);
        } catch {
          // Best-effort temp-file cleanup.
        }
      }
      setSharing(false);
    }
  };

  const notReady = dimensions.width <= 0 || dimensions.height <= 0;

  return (
    <PageSheet
      closeLabel="Close share sheet"
      dismissDisabled={sharing}
      onDismiss={handleDismiss}
      testID="year-in-review-share-sheet"
      title={`Share ${summary.reviewYear} in review`}
      visible={visible}>
      <ScrollView contentContainerStyle={styles.sheetBody}>
        <View collapsable={false} onLayout={handleLayout} ref={cardRef}>
          <YearInReviewShareCard
            character={character}
            showSprites={showSprites}
            summary={summary}
          />
        </View>
        {errorMessage ? (
          <Text
            accessibilityLiveRegion="polite"
            allowFontScaling={false}
            style={styles.errorText}
            testID="year-in-review-share-error">
            {errorMessage}
          </Text>
        ) : null}
        <ActionButton
          disabled={sharing || notReady}
          label={sharing ? 'Preparing image…' : 'Share image'}
          onPress={() => {
            void handleShare();
          }}
          testID="year-in-review-share-submit"
          variant="primary"
        />
      </ScrollView>
    </PageSheet>
  );
}

const useStyles = makeStyles((roles) => ({
  sheetBody: {
    padding: uiSpace.lg,
    gap: uiSpace.lg,
  },
  shareCard: {
    backgroundColor: roles.surface,
    padding: uiSpace.lg,
    gap: uiSpace.md,
    ...uiHairline(roles, { shape: 'card' }),
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
  },
  brand: {
    fontFamily: uiFonts.display.family,
    fontWeight: '700',
    fontSize: uiTypography.size.md,
    lineHeight: uiTypography.lineHeight.md,
    letterSpacing: 1.5,
    color: roles.accent,
  },
  tagline: {
    fontFamily: uiFonts.display.family,
    fontWeight: '600',
    fontSize: uiTypography.size.xs,
    lineHeight: uiTypography.lineHeight.xs,
    color: roles.inkMuted,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: uiSpace.md,
  },
  headerTitle: {
    flex: 1,
    gap: uiSpace.xs,
  },
  shareTitle: {
    fontFamily: uiFonts.display.family,
    fontWeight: '700',
    fontSize: uiTypography.size.xl,
    lineHeight: uiTypography.lineHeight.xl,
    color: roles.ink,
  },
  meta: {
    fontFamily: uiFonts.display.family,
    fontWeight: '600',
    fontSize: uiTypography.size.xs,
    lineHeight: uiTypography.lineHeight.xs,
    color: roles.inkMuted,
  },
  metricsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: uiSpace.md,
    paddingTop: uiSpace.sm,
    borderTopWidth: uiBorder.width,
    borderTopColor: roles.ruleSoft,
  },
  metricCell: {
    width: '45%',
    gap: uiSpace.xs,
  },
  metricLabel: {
    fontFamily: uiFonts.display.family,
    fontWeight: '600',
    fontSize: uiTypography.size.xs,
    lineHeight: uiTypography.lineHeight.xs,
    color: roles.inkMuted,
  },
  metricValue: {
    fontFamily: uiFonts.figure.family,
    fontWeight: '600',
    fontSize: uiTypography.size.lg,
    lineHeight: uiTypography.lineHeight.lg,
    color: roles.ink,
  },
  metricValueRecord: {
    color: roles.record,
  },
  highlights: {
    gap: uiSpace.xs,
    paddingTop: uiSpace.sm,
    borderTopWidth: uiBorder.width,
    borderTopColor: roles.ruleSoft,
  },
  highlightRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: uiSpace.sm,
  },
  highlightLabel: {
    fontFamily: uiFonts.display.family,
    fontWeight: '600',
    fontSize: uiTypography.size.xs,
    lineHeight: uiTypography.lineHeight.xs,
    color: roles.inkMuted,
  },
  highlightValue: {
    fontFamily: uiFonts.body.family,
    fontWeight: '400',
    fontSize: uiTypography.size.sm,
    lineHeight: uiTypography.lineHeight.sm,
    color: roles.ink,
    flexShrink: 1,
    textAlign: 'right',
  },
  madeWith: {
    fontFamily: uiFonts.display.family,
    fontWeight: '600',
    fontSize: uiTypography.size.xs,
    lineHeight: uiTypography.lineHeight.xs,
    color: roles.inkFaint,
    textAlign: 'center',
    paddingTop: uiSpace.xs,
  },
  errorText: {
    fontFamily: uiFonts.body.family,
    fontWeight: '400',
    fontSize: uiTypography.size.sm,
    lineHeight: uiTypography.lineHeight.sm,
    color: roles.danger,
  },
}));
