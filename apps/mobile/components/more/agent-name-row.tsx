import { useState } from 'react';
import { Text, View } from 'react-native';

import { InputRow, makeStyles, uiSpace, useUiText, useUiTextTone } from '@/components/ui';
import { AGENT_NAME_MAX_LENGTH, normalizeAgentName, setAgentName, type ConnectedAgent } from '@/src/auth/connected-agents';

/**
 * What the user calls one connected AI in groups: typed in place and saved when editing ends. Blank goes by the
 * client's name (`Claude`), shown faint as the placeholder. Group predictions name the AI by it.
 */
export function AgentNameRow({ agent, onSaved }: { agent: ConnectedAgent; onSaved: (clientId: string, name: string | null) => void }) {
  const styles = useStyles();
  const text = useUiText();
  const tone = useUiTextTone();
  const stored = agent.agentName === 'unavailable' ? null : agent.agentName;
  const [typed, setTyped] = useState(stored ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const unavailable = agent.agentName === 'unavailable';

  const save = () => {
    const next = normalizeAgentName(typed);
    setTyped(next);
    if (next === (stored ?? '')) return;
    setSaving(true);
    setError(null);
    setAgentName(agent.clientId, next).then(
      (saved) => { setSaving(false); onSaved(agent.clientId, saved); },
      (cause: unknown) => {
        setSaving(false);
        setTyped(stored ?? '');
        setError(cause instanceof Error ? cause.message : 'Unable to rename this agent right now.');
      },
    );
  };

  return <View testID={`connected-agent-name-${agent.clientId}`}>
    <InputRow label="Name in groups" kind="text" maxLength={AGENT_NAME_MAX_LENGTH} value={typed} placeholder={agent.name} editable={!saving && !unavailable}
      onChangeText={value => setTyped(value.slice(0, AGENT_NAME_MAX_LENGTH))} onEndEditing={save}
      accessibilityLabel={`Name in groups, ${typed || agent.name}`} testID={`connected-agent-name-input-${agent.clientId}`} />
    {error || unavailable ? <Text allowFontScaling={false} style={[text.meta, tone.danger, styles.note]} testID={`connected-agent-name-error-${agent.clientId}`}>
      {error ?? 'The name is unavailable. Retry loading connected agents.'}
    </Text> : <Text allowFontScaling={false} style={[text.meta, styles.note]}>
      {`What your group sees when this AI makes predictions. Blank uses ${agent.name}.`}
    </Text>}
  </View>;
}

const useStyles = makeStyles(() => ({
  note: { paddingHorizontal: uiSpace.md, paddingBottom: uiSpace.sm },
}));
