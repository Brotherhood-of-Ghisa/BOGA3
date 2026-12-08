import { useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { CompactCard, CompactHeader, FigureText, Icon, Tag, uiIconSize, uiSpace, useUiText, useUiTextTone } from '@/components/ui';
import { meetCaption, meetCardStatus, meetDate, meetHref, meetState, meetTitle, meetWhen } from '@/src/groups/meet-presentation';
import type { MeetWire } from '@/src/groups/meet-wire';
import { useMeetClock } from '@/src/groups/use-meets';
import { useDateFormat } from '@/src/preferences/hooks';

/** Today's meet summary with its date, venue and clock-driven status. */
export function MeetSummaryCard({ meet, now }: { meet: MeetWire; now: number }) {
  const router = useRouter();
  const format = useDateFormat();
  const text = useUiText();
  const state = meetState(meet, now);
  const label = state === 'scheduled' ? 'Next meet' : state === 'live' ? 'Current meet' : 'Recent meet';
  const status = state === 'live' ? 'In progress' : meetCaption(meet, format, now);
  const spokenStatus = state === 'live' ? status : meetCaption(meet, format, now, true);
  const name = meetTitle(meet);
  const spokenDate = meetDate(meet.starts_at_ms, format, true);
  return <CompactCard testID={`meet-summary-${meet.meet_id}`} onPress={() => router.push(meetHref(meet.group_id, meet.meet_id))}
    accessibilityLabel={`Meets, ${label}, ${name}, ${spokenDate}, ${meet.venue_name}, ${spokenStatus}`}>
    <View style={summaryStyles.heading}>
      <CompactHeader label="Meets" accessibilityRole="header" />
      <Icon name="chevron-right" colorRole="inkMuted" size="sm" />
    </View>
    <View style={summaryStyles.meetRow}>
      <Text allowFontScaling={false} style={text.meta}>{label}</Text>
      <Text allowFontScaling={false} style={[text.bodyStrong, summaryStyles.name]}>{name}</Text>
      <Text accessibilityLabel={spokenDate} allowFontScaling={false} style={[text.meta, summaryStyles.date]}>
        <FigureText>{meetDate(meet.starts_at_ms, format)}</FigureText>
      </Text>
    </View>
    <Text allowFontScaling={false} style={text.body}>{meet.venue_name}</Text>
    <Text allowFontScaling={false} style={text.meta}>{status}</Text>
  </CompactCard>;
}

const summaryStyles = StyleSheet.create({
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  meetRow: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', gap: uiSpace.xs },
  name: { flexShrink: 1 },
  date: { flexShrink: 1, marginLeft: 'auto', textAlign: 'right' },
});

/**
 * The Meets page's meet row, a custom CompactCard composition: the title, then
 * its window in device time (`Sat 14 Dec · 18:00 – 21:00`), then the venue. A
 * live meet leads with the `set-current` ring, as an active session does, over
 * an accent `Live · ends 21:00`; a cancelled or settling meet carries a Tag; a
 * scheduled or final one names no state, since its section does. `alignToMark`
 * indents a card without the ring so it lines up with a live one above it.
 */
export function MeetListCard({ meet, alignToMark = false }: { meet: MeetWire; alignToMark?: boolean }) {
  const router = useRouter(); const text = useUiText(); const tone = useUiTextTone(); const format = useDateFormat(); const now = useMeetClock();
  const status = meetCardStatus(meet, format, now);
  const live = status?.kind === 'live';
  // A live card speaks what it shows, `Live · ends 21:00`.
  const spokenState = live ? status.label : meetCaption(meet, format, now, true);
  return <CompactCard testID={`meet-summary-${meet.meet_id}`} onPress={() => router.push(meetHref(meet.group_id, meet.meet_id))}
    accessibilityLabel={`${meetTitle(meet)}, ${meetWhen(meet, format, now, true)}, ${meet.venue_name}, ${spokenState}`}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: uiSpace.sm }}>
      {live ? <View style={{ alignSelf: 'flex-start', paddingTop: uiSpace.xs / 2 }} testID={`meet-summary-${meet.meet_id}-live-mark`}>
        <Icon name="set-current" size="sm" />
      </View> : alignToMark ? <View style={{ width: uiIconSize.sm }} /> : null}
      <View style={{ flex: 1, gap: uiSpace.xs }}>
        <Text allowFontScaling={false} style={text.bodyStrong}>{meetTitle(meet)}</Text>
        <Text allowFontScaling={false} style={[text.meta, tone.muted]}>{meetWhen(meet, format, now)}</Text>
        <Text allowFontScaling={false} style={[text.meta, tone.muted]}>{meet.venue_name}</Text>
        {live ? <Text allowFontScaling={false} style={[text.label, tone.accent]} testID={`meet-summary-${meet.meet_id}-live`}>{status.label}</Text> : null}
        {status?.kind === 'tag' ? <Tag label={status.label} testID={`meet-summary-${meet.meet_id}-tag`} /> : null}
      </View><Icon name="chevron-right" colorRole="inkMuted" size="sm" />
    </View>
  </CompactCard>;
}
