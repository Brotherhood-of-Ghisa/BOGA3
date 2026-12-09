import { useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { Card } from '@/components/ui/card';
import { SwipePages, type SwipePageFrame } from '@/components/ui/swipe-pages';
import { ConnectionReadVisibleContext } from '@/src/connectivity/context';

export { pageAtOffset } from '@/components/ui/swipe-pages';

export type TodayCardPage = {
  key: string;
  /** The page's tab label: `Plan`, `You` or `Groups`. */
  label: string;
  /** The page's body. It draws its own cards, unless `framed`. */
  content: ReactNode;
  /** A panel (loading, empty, an error): the page draws one card around it, which scrolls only if it cannot fit. */
  framed: boolean;
  testID: string;
};

/**
 * Today: one full-height page per tab, swiped between (`SwipePages`), the
 * cards using the full width. You stacks the week, period chart and session;
 * a framed panel gets one card. Each page fills the height between the tabs
 * and the tab bar and scrolls if its cards cannot fit.
 */
export function TodayCards({ pages, initialPage = 0, onSelectPage, testID }: {
  pages: TodayCardPage[];
  initialPage?: number;
  onSelectPage?: (page: number) => void;
  testID: string;
}) {
  const [page, setPage] = useState(initialPage);
  return (
    <SwipePages
      onPageChange={next => { setPage(next); onSelectPage?.(next); }}
      page={page}
      pages={pages.map((candidate, index) => ({
        key: candidate.key,
        label: candidate.label,
        tabTestID: `${candidate.testID}-tab`,
        render: (frame) => (
          <ConnectionReadVisibleContext.Provider value={index === page}>
            <TodayPage frame={frame} page={candidate} />
          </ConnectionReadVisibleContext.Provider>
        ),
      }))}
      testID={testID}
    />
  );
}

function TodayPage({ page, frame }: { page: TodayCardPage; frame: SwipePageFrame }) {
  const size = { width: frame.width, height: frame.height };
  if (page.framed) {
    return (
      <Card style={size} testID={page.testID}>
        <ScrollView alwaysBounceVertical={false} contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
          {page.content}
        </ScrollView>
      </Card>
    );
  }
  // Its cards fill the page; on a phone too short for their floors the page scrolls rather than clips.
  return (
    <View style={size} testID={page.testID}>
      <ScrollView
        alwaysBounceVertical={false}
        contentContainerStyle={styles.body}
        showsVerticalScrollIndicator={false}
        testID={`${page.testID}-scroll`}>
        {page.content}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  body: {
    flexGrow: 1,
  },
});
