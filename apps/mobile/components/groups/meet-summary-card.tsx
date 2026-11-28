import { useRouter } from 'expo-router';
import { Text, View } from 'react-native';
import { CompactCard, CompactHeader, Icon, Tag, uiIconSize, uiSpace, useUiText, useUiTextTone } from '@/components/ui';
import { meetCaption, meetCardStatus, meetDate, meetHref, meetTitle } from '@/src/groups/meet-presentation';
import type { MeetWire } from '@/src/groups/meet-wire';
import { useMeetClock } from '@/src/groups/use-meets';
import { useDateFormat } from '@/src/preferences/hooks';

function useMeetCardText(meet: MeetWire) {
  const format = useDateFormat(); const now = useMeetClock();
  const zone = meet.time_zone ?? 'UTC';
  const date = meetDate(meet.starts_at_ms, meet.time_zone, format);
  const spokenDate = meetDate(meet.starts_at_ms, meet.time_zone, format, true);
  const label = (state: string) => `${meetTitle(meet)}, ${spokenDate}, ${zone}, ${meet.venue_name}, ${state}`;
  return { format, now, zone, date, spokenDate, label, accessibilityLabel: label(meetCaption(meet, format, now, true)) };
}

/** Custom CompactCard composition: one destination, title and chronological meet metadata. */
export function MeetSummaryCard({ meet }: { meet: MeetWire }) {
  const router = useRouter(); const text = useUiText();
  const card = useMeetCardText(meet);
  const caption = meetCaption(meet, card.format, card.now);
  return <CompactCard testID={`meet-summary-${meet.meet_id}`} onPress={() => router.push(meetHref(meet.group_id, meet.meet_id))}
    accessibilityLabel={card.accessibilityLabel}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: uiSpace.sm }}>
      <View style={{ flex: 1, gap: uiSpace.xs }}>
        <CompactHeader label={caption} metadata={`${card.date} · ${card.zone}`} metadataAccessibilityLabel={`${card.spokenDate} · ${card.zone}`} />
        <Text allowFontScaling={false} style={text.bodyStrong}>{meetTitle(meet)}</Text>
        <Text allowFontScaling={false} style={text.body}>{meet.venue_name}</Text>
      </View><Icon name="chevron-right" colorRole="inkMuted" size="sm" />
    </View>
  </CompactCard>;
}

/**
 * The Meets page's meet row, a custom CompactCard composition: the title, then
 * `date · time · zone`, then the venue. A live meet leads with the
 * `set-current` ring, as an active session does, over an accent
 * `Live · ends 13:00`; a cancelled or settling meet carries a Tag; a scheduled
 * or final one names no state, since its section does. `alignToMark` indents
 * a card without the ring so it lines up with a live one above it.
 */
export function MeetListCard({ meet, alignToMark = false }: { meet: MeetWire; alignToMark?: boolean }) {
  const router = useRouter(); const text = useUiText(); const tone = useUiTextTone();
  const card = useMeetCardText(meet);
  const status = meetCardStatus(meet, card.format, card.now);
  const live = status?.kind === 'live';
  // A live card speaks what it shows, `Live · ends 13:00`.
  return <CompactCard testID={`meet-summary-${meet.meet_id}`} onPress={() => router.push(meetHref(meet.group_id, meet.meet_id))}
    accessibilityLabel={live ? card.label(status.label) : card.accessibilityLabel}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: uiSpace.sm }}>
      {live ? <View style={{ alignSelf: 'flex-start', paddingTop: uiSpace.xs / 2 }} testID={`meet-summary-${meet.meet_id}-live-mark`}>
        <Icon name="set-current" size="sm" />
      </View> : alignToMark ? <View style={{ width: uiIconSize.sm }} /> : null}
      <View style={{ flex: 1, gap: uiSpace.xs }}>
        <Text allowFontScaling={false} style={text.bodyStrong}>{meetTitle(meet)}</Text>
        <Text allowFontScaling={false} style={[text.meta, tone.muted]}>{`${card.date} · ${card.zone}`}</Text>
        <Text allowFontScaling={false} style={[text.meta, tone.muted]}>{meet.venue_name}</Text>
        {live ? <Text allowFontScaling={false} style={[text.label, tone.accent]} testID={`meet-summary-${meet.meet_id}-live`}>{status.label}</Text> : null}
        {status?.kind === 'tag' ? <Tag label={status.label} testID={`meet-summary-${meet.meet_id}-tag`} /> : null}
      </View><Icon name="chevron-right" colorRole="inkMuted" size="sm" />
    </View>
  </CompactCard>;
}
