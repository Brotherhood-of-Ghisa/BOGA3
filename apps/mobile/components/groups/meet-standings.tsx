import { Text, View } from 'react-native';
import { Icon, makeStyles, uiSpace, uiWell, useUiText, useUiTextTone } from '@/components/ui';
import { buildMeetStandingRows, splitMeetStandings } from '@/src/groups/meet-results-view-model';
import type { MeetResultsWire } from '@/src/groups/meet-results-wire';
import type { MeetChallengeWire } from '@/src/groups/meet-wire';
import { useDateFormat } from '@/src/preferences/hooks';
import { GroupBoardRow } from './group-board-row';

/**
 * One challenge's standings in a sunken box: the podium (places 1–3, ties
 * kept together) over the rest of the standings, in the board row; before any
 * results load, the box alone. Rows
 * show the ✓ of a certified set; a hidden figure reads "Unavailable" with its
 * place kept.
 */
export function MeetStandings({ results, challenge, userId }: { results: MeetResultsWire | null; challenge: MeetChallengeWire; userId: string }) {
  const text = useUiText(); const tone = useUiTextTone(); const format = useDateFormat(); const styles = useStyles();
  const standings = results?.challenges.find(entry => entry.challenge.challenge_id === challenge.challenge_id)?.standings ?? [];
  const testID = `meet-standings-${challenge.challenge_id}`;
  let body;
  if (!results) body = null;
  else if (!standings.length) body = <View style={styles.empty}>
    {results.results.state === 'scheduled' ? <Icon name="timer" colorRole="inkFaint" size="sm" /> : null}
    <Text allowFontScaling={false} style={[text.meta, tone.muted]} testID={`${testID}-empty`}>{emptyLabel(results)}</Text>
  </View>;
  else {
    const { podium, rest } = splitMeetStandings(buildMeetStandingRows(results, standings, challenge.metric, userId, format));
    body = <View style={{ gap: uiSpace.sm }} testID={testID}>
      <View testID={`${testID}-podium`}>{podium.map((row, index) => <GroupBoardRow key={row.key} row={row} index={index} count={podium.length} />)}</View>
      {rest.length ? <>
        <Text allowFontScaling={false} style={[text.label, tone.muted]}>Full standings</Text>
        <View testID={`${testID}-rest`}>{rest.map((row, index) => <GroupBoardRow key={row.key} row={row} index={index} count={rest.length} />)}</View>
      </> : null}
    </View>;
  }
  // The sunken box says where standings go, before the meet starts as after.
  return <View style={styles.box} testID={`${testID}-box`}>
    <Text allowFontScaling={false} style={[text.label, tone.muted]}>Standings</Text>
    {body}
  </View>;
}

const useStyles = makeStyles((roles, mode) => ({
  box: { ...uiWell(roles, mode, { shape: 'card' }), padding: uiSpace.md, gap: uiSpace.sm },
  empty: { flexDirection: 'row', alignItems: 'center', gap: uiSpace.sm },
}));

const emptyLabel = (results: MeetResultsWire) => results.results.state === 'scheduled' ? 'Appear once the meet starts'
  : results.results.state === 'cancelled' ? 'This meet was cancelled' : 'No qualifying sets yet';
