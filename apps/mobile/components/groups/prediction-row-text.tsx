import { Text, View } from 'react-native';
import { makeStyles, uiSpace, useUiText, useUiTextTone } from '@/components/ui';

/**
 * A prediction row's words: the line that says what it is (a market statement, what an AI did), then its
 * detail (`plain` draws the title in body weight, as a thread entry reads). Both wrap, so a long statement is never cut to its first words (a `ListRow` label is one line).
 */
export function PredictionRowText({ title, detail, plain = false }: { title: string; detail?: string | null; plain?: boolean }) {
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  return <View style={styles.text}>
    <Text allowFontScaling={false} style={[plain ? text.body : text.option, tone.ink]}>{title}</Text>
    {detail ? <Text allowFontScaling={false} style={[text.body, tone.muted]}>{detail}</Text> : null}
  </View>;
}

const useStyles = makeStyles(() => ({
  text: { gap: uiSpace.xs },
}));
