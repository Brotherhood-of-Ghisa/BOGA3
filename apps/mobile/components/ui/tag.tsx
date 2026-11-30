import { Text, View } from 'react-native';

import { uiHairline } from '@/components/ui/edge';
import { useUiText } from '@/components/ui/text-roles';
import { makeStyles } from '@/components/ui/theme-context';
import { uiGeometry, uiSpace } from '@/components/ui/tokens';

// `neutral`: a fact about the row (`Archived`, a role). `faint`: a row that has
// stepped back (`Deleted`), drawn fainter still. `accent` (filled) and
// `accentOutline`: a kind the reader must tell apart at a glance (a prediction's
// `Bet` against its `Offer`).
export type TagTone = 'neutral' | 'faint' | 'accent' | 'accentOutline';

export type TagProps = {
  label: string;
  tone?: TagTone;
  testID?: string;
};

// A static pill naming a state in words (`Archived`, `Deleted`, `Admin`), so
// the state never rides colour alone. Not pressable, so it takes the edge's
// hairline without the lift: a lifted pill would read as a control.
export function Tag({ label, tone = 'neutral', testID }: TagProps) {
  const styles = useStyles();
  const textRoles = useUiText();
  return (
    <View style={[styles.tag, TAG_STYLE[tone] ? styles[TAG_STYLE[tone]] : null]} testID={testID}>
      <Text allowFontScaling={false} style={[textRoles.label, LABEL_STYLE[tone] ? styles[LABEL_STYLE[tone]] : null]}>{label}</Text>
    </View>
  );
}

const TAG_STYLE = { neutral: null, faint: 'tagFaint', accent: 'tagAccent', accentOutline: 'tagAccentOutline' } as const;
const LABEL_STYLE = { neutral: null, faint: 'labelFaint', accent: 'labelOnAccent', accentOutline: 'labelAccent' } as const;

const useStyles = makeStyles((roles) => ({
  tag: {
    alignSelf: 'flex-start',
    paddingHorizontal: uiSpace.sm,
    ...uiHairline(roles),
    borderRadius: uiGeometry.radius.pill,
    backgroundColor: roles.surface,
  },
  tagFaint: {
    borderColor: roles.ruleSoft,
  },
  labelFaint: {
    color: roles.inkFaint,
  },
  tagAccent: {
    borderColor: roles.accent,
    backgroundColor: roles.accent,
  },
  tagAccentOutline: {
    borderColor: roles.accent,
  },
  labelOnAccent: {
    color: roles.onAccent,
  },
  labelAccent: {
    color: roles.accent,
  },
}));
