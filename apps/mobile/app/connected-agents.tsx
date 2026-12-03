import { useDateFormat } from '@/src/preferences/hooks';
import { formatLocalDateTime } from '@/src/utils/local-time';
import type { ExerciseDateFormat } from '@/src/preferences/model';
import { useEffect, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';

import {
  ActionButton,
  Card,
  FigureText,
  ListRow,
  ScreenScroll,
  StatePanel,
  SwitchRow,
  Tag,
  uiSpace,
  useUiText, useUiTextTone,
} from '@/components/ui';
import { useAuth } from '@/src/auth';
import {
  listConnectedAgents,
  revokeConnectedAgent,
  setAgentPlanEditEnabled,
  setAgentPlanPermission,
  setAgentWorkoutLoggingEnabled,
  type ConnectedAgent,
} from '@/src/auth/connected-agents';
import { AgentNameRow } from '@/components/more/agent-name-row';

const formatTimestamp = (value: string | null, dateFormat: ExerciseDateFormat): string => {
  if (!value) return 'Never';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'Unavailable';
  return formatLocalDateTime(date.getTime(), dateFormat);
};

type ConnectedAgentCardProps = {
  agent: ConnectedAgent;
  onRevoke: (agent: ConnectedAgent) => void;
  onTogglePlanAccess: (agent: ConnectedAgent, next: boolean) => void;
  onTogglePlanEdit: (agent: ConnectedAgent, next: boolean) => void;
  onToggleWorkoutLogging: (agent: ConnectedAgent, next: boolean) => void;
  onNameSaved: (clientId: string, name: string | null) => void;
  revokeDisabled: boolean;
  revoking: boolean;
  savingAccess: boolean;
  savingEdit: boolean;
  savingWorkoutLogging: boolean;
};

function ConnectedAgentCard({
  agent,
  onRevoke,
  onTogglePlanAccess,
  onTogglePlanEdit,
  onToggleWorkoutLogging,
  onNameSaved,
  revokeDisabled,
  revoking,
  savingAccess,
  savingEdit,
  savingWorkoutLogging,
}: ConnectedAgentCardProps) {
  const text = useUiText();
  const tone = useUiTextTone();
  const dateFormat = useDateFormat();
  const isAccessUnavailable = agent.planAccessEnabled === 'unavailable';
  const isEditUnavailable = agent.planEditEnabled === 'unavailable';
  const isUnavailable = isAccessUnavailable || isEditUnavailable;
  const isAccessSwitchDisabled = savingAccess || isAccessUnavailable;
  const isEditSwitchDisabled = savingEdit || isEditUnavailable;
  const accessSwitchValue = agent.planAccessEnabled === true;
  const editSwitchValue = agent.planEditEnabled === true;

  return (
    <Card testID={`connected-agent-${agent.clientId}`}>
      <View style={styles.agentHeader}>
        <View style={styles.agentTitle}>
          <Text allowFontScaling={false} style={text.title}>{agent.name}</Text>
          <Text allowFontScaling={false} style={text.meta}>Read training data</Text>
        </View>
        <Tag label="AI" />
      </View>
      {/* Keyed on the stored name, so a reload that brings a different name resets the field. */}
      <AgentNameRow key={String(agent.agentName)} agent={agent} onSaved={onNameSaved} />
      <ListRow
        density="list"
        meta={
          <Text allowFontScaling={false} style={[text.meta, tone.ink]} testID={`connected-agent-granted-${agent.clientId}`}>
            <FigureText>{formatTimestamp(agent.grantedAt, dateFormat)}</FigureText>
          </Text>
        }>
        <Text allowFontScaling={false} style={text.body}>Access granted</Text>
      </ListRow>
      <ListRow
        density="list"
        meta={
          <Text allowFontScaling={false} style={[text.meta, tone.ink]} testID={`connected-agent-last-access-${agent.clientId}`}>
            <FigureText>{formatTimestamp(agent.lastAccessAt, dateFormat)}</FigureText>
          </Text>
        }>
        <Text allowFontScaling={false} style={text.body}>Last access</Text>
      </ListRow>
      {/* A separate, opt-in authorization: the base OAuth grant stays read-only. */}
      <View style={styles.permission}>
        <SwitchRow
          disabled={isAccessSwitchDisabled}
          label="Allow changes"
          onValueChange={(value) => {
            onTogglePlanAccess(agent, value);
          }}
          testID={`connected-agent-plan-access-${agent.clientId}`}
          value={accessSwitchValue}
        />
        {isUnavailable ? (
          <Text
            allowFontScaling={false}
            style={[text.meta, tone.danger, styles.permissionUnavailable]}
            testID={`connected-agent-plan-unavailable-${agent.clientId}`}>
            Change settings are temporarily unavailable for this coach.
          </Text>
        ) : null}
        <Text
          allowFontScaling={false}
          style={[text.meta, styles.permissionDisclosure]}
          testID={`connected-agent-plan-disclosure-${agent.clientId}`}>
          {`Lets ${agent.name} read your upcoming and unscheduled plans, create new plans and programmes, set weekly muscle targets, and add, edit, delete or restore exercises and their muscles. Exercise changes also recalculate your past figures. It can also share technique videos visible to members of groups that enable the library. This setting does not allow workout logging.`}
        </Text>
        <SwitchRow
          disabled={isEditSwitchDisabled}
          label="Allow plan edits"
          onValueChange={(value) => {
            onTogglePlanEdit(agent, value);
          }}
          testID={`connected-agent-plan-edit-${agent.clientId}`}
          value={editSwitchValue}
        />
        <Text
          allowFontScaling={false}
          style={[text.meta, styles.permissionDisclosure]}
          testID={`connected-agent-plan-edit-disclosure-${agent.clientId}`}>
          {`Lets ${agent.name} edit pending session plans and training programmes. This setting does not allow workout logging.`}
        </Text>
        <SwitchRow
          disabled={savingWorkoutLogging || agent.workoutLoggingEnabled === 'unavailable'}
          label="Allow workout logging"
          onValueChange={value => onToggleWorkoutLogging(agent, value)}
          testID={`connected-agent-workout-logging-${agent.clientId}`}
          value={agent.workoutLoggingEnabled === true}
        />
        {agent.workoutLoggingEnabled === 'unavailable' ? <Text allowFontScaling={false}
          style={[text.meta, tone.danger, styles.permissionUnavailable]}
          testID={`connected-agent-workout-unavailable-${agent.clientId}`}>
          Workout logging settings are unavailable. Retry loading connected agents.
        </Text> : null}
        <Text allowFontScaling={false} style={[text.meta, styles.permissionDisclosure]}
          testID={`connected-agent-workout-disclosure-${agent.clientId}`}>
          {`Lets ${agent.name} start and finish workouts without a plan, and record, correct or remove their sets while active. It cannot edit finished or plan-backed workouts.`}
        </Text>
      </View>
      {/* An outline in `danger`, behind the unchanged Alert confirm. */}
      <View style={styles.agentActions}>
        <ActionButton
          accessibilityLabel={`Revoke access for ${agent.name}`}
          disabled={revokeDisabled}
          label={revoking ? 'Revoking…' : 'Revoke access'}
          onPress={() => onRevoke(agent)}
          testID={`connected-agent-revoke-${agent.clientId}`}
          tone="danger"
          variant="outline"
        />
      </View>
    </Card>
  );
}

function useWorkoutLoggingPermission(
  setAgents: (update: (current: ConnectedAgent[]) => ConnectedAgent[]) => void,
  setError: (message: string | null) => void,
) {
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const toggle = async (agent: ConnectedAgent, next: boolean) => {
    if (saving.has(agent.clientId)) return;
    setSaving(current => new Set([...current, agent.clientId]));
    setError(null);
    const setValue = (value: ConnectedAgent['workoutLoggingEnabled']) => setAgents(current => current.map(candidate =>
      candidate.clientId === agent.clientId && candidate.grantedAt === agent.grantedAt
        ? { ...candidate, workoutLoggingEnabled: value } : candidate));
    try {
      await setAgentWorkoutLoggingEnabled(agent.clientId, next, agent.grantedAt);
      setValue(next);
    } catch {
      setValue('unavailable');
      setError('Could not confirm workout logging access. Reload to check.');
    } finally {
      setSaving(current => {
        const remaining = new Set(current); remaining.delete(agent.clientId); return remaining;
      });
    }
  };
  return { savingWorkoutClientIds: saving, toggleWorkoutLogging: toggle };
}

function useConnectedAgents(userId: string | null) {
  const [agents, setAgents] = useState<ConnectedAgent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [revokingClientId, setRevokingClientId] = useState<string | null>(null);
  const [savingAccessClientIds, setSavingAccessClientIds] = useState<ReadonlySet<string>>(new Set());
  const [savingEditClientIds, setSavingEditClientIds] = useState<ReadonlySet<string>>(new Set());
  const workoutLogging = useWorkoutLoggingPermission(setAgents, setError);

  // Fetches and applies the agents; the caller has already shown loading.
  const fetchAgents = () =>
    listConnectedAgents()
      .then(setAgents, (loadError: unknown) => {
        setError(
          loadError instanceof Error
            ? loadError.message
            : 'Unable to load connected agents right now.',
        );
      })
      .finally(() => {
        setIsLoading(false);
      });

  const loadAgents = () => {
    setIsLoading(true);
    setError(null);
    return fetchAgents();
  };

  // A session change reloads this data boundary through its user ID: shown
  // in the render that sees it, fetched by the effect below.
  const [shownUserId, setShownUserId] = useState<string | null | undefined>(undefined);
  if (shownUserId !== userId) {
    setShownUserId(userId);
    if (userId) {
      setIsLoading(true);
    } else {
      setAgents([]);
    }
    setError(null);
  }

  useEffect(() => {
    if (!userId) return;
    void fetchAgents();
  }, [userId]);

  const revoke = async (agent: ConnectedAgent) => {
    setRevokingClientId(agent.clientId);
    setError(null);
    try {
      await revokeConnectedAgent(agent.clientId);
      setAgents((current) =>
        current.filter((candidate) => candidate.clientId !== agent.clientId)
      );
    } catch (revokeError) {
      setError(
        revokeError instanceof Error
          ? revokeError.message
          : 'Unable to revoke this agent right now.',
      );
    } finally {
      setRevokingClientId(null);
    }
  };

  const confirmRevoke = (agent: ConnectedAgent) => {
    Alert.alert(
      `Revoke ${agent.name}?`,
      'The agent will immediately lose access to your BoGa training data. You can reconnect it later.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Revoke access',
          style: 'destructive',
          onPress: () => {
            void revoke(agent);
          },
        },
      ],
    );
  };

  // Optimistic only because a failed write reverts to the server value and
  // surfaces a retryable error. Plan access stays off until the server agrees.
  // Writes are serialized per client ID so concurrent toggles across distinct
  // coaches settle independently without clobbering each other.
  const togglePlanAccess = async (agent: ConnectedAgent, next: boolean) => {
    if (savingAccessClientIds.has(agent.clientId)) return;
    setSavingAccessClientIds((current) => new Set([...current, agent.clientId]));
    setError(null);
    setAgents((current) =>
      current.map((candidate) =>
        candidate.clientId === agent.clientId
          ? { ...candidate, planAccessEnabled: next }
          : candidate
      )
    );
    try {
      await setAgentPlanPermission(agent.clientId, next, agent.grantedAt);
    } catch (toggleError) {
      setAgents((current) =>
        current.map((candidate) =>
          candidate.clientId === agent.clientId
            ? { ...candidate, planAccessEnabled: agent.planAccessEnabled }
            : candidate
        )
      );
      setError(
        toggleError instanceof Error
          ? toggleError.message
          : 'Unable to update access for this coach right now.',
      );
    } finally {
      setSavingAccessClientIds((current) => {
        const nextSet = new Set(current);
        nextSet.delete(agent.clientId);
        return nextSet;
      });
    }
  };

  const togglePlanEdit = async (agent: ConnectedAgent, next: boolean) => {
    if (savingEditClientIds.has(agent.clientId)) return;
    setSavingEditClientIds((current) => new Set([...current, agent.clientId]));
    setError(null);
    setAgents((current) =>
      current.map((candidate) =>
        candidate.clientId === agent.clientId
          ? { ...candidate, planEditEnabled: next }
          : candidate
      )
    );
    try {
      await setAgentPlanEditEnabled(agent.clientId, next, agent.grantedAt);
    } catch (toggleError) {
      setAgents((current) =>
        current.map((candidate) =>
          candidate.clientId === agent.clientId
            ? { ...candidate, planEditEnabled: agent.planEditEnabled }
            : candidate
        )
      );
      setError(
        toggleError instanceof Error
          ? toggleError.message
          : 'Unable to update access for this coach right now.',
      );
    } finally {
      setSavingEditClientIds((current) => {
        const nextSet = new Set(current);
        nextSet.delete(agent.clientId);
        return nextSet;
      });
    }
  };

  const nameSaved = (clientId: string, name: string | null) =>
    setAgents(current => current.map(candidate => (candidate.clientId === clientId ? { ...candidate, agentName: name } : candidate)));

  return {
    ...workoutLogging,
    nameSaved,
    agents,
    error,
    isLoading,
    revokingClientId,
    savingAccessClientIds,
    savingEditClientIds,
    loadAgents,
    confirmRevoke,
    togglePlanAccess,
    togglePlanEdit,
  };
}

export default function ConnectedAgentsScreen() {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const {
    agents,
    error,
    isLoading,
    revokingClientId,
    savingAccessClientIds,
    savingEditClientIds,
    savingWorkoutClientIds,
    toggleWorkoutLogging,
    loadAgents,
    confirmRevoke,
    togglePlanAccess,
    togglePlanEdit,
    nameSaved,
  } = useConnectedAgents(userId);

  // The native header carries the title (G4).
  return (
    <ScreenScroll contentInsetAdjustmentBehavior="automatic" testID="connected-agents-screen">
      {!user ? (
        <Card>
          <StatePanel
            body="Sign in to review and revoke connected agents."
            fill={false}
            testID="connected-agents-signed-out"
            title="Sign in required"
          />
        </Card>
      ) : null}

      {user && isLoading && agents.length === 0 ? (
        <Card>
          <StatePanel
            body="Loading connected agents…"
            fill={false}
            kind="loading"
            testID="connected-agents-loading"
          />
        </Card>
      ) : null}

      {user && !isLoading && agents.length === 0 && !error ? (
        <Card>
          <StatePanel
            body="Connections you authorize will appear here."
            fill={false}
            testID="connected-agents-empty"
            title="No agents connected"
          />
        </Card>
      ) : null}

      {agents.map((agent) => (
        <ConnectedAgentCard
          agent={agent}
          key={agent.clientId}
          onRevoke={confirmRevoke}
          onTogglePlanAccess={togglePlanAccess}
          onTogglePlanEdit={togglePlanEdit}
          revokeDisabled={revokingClientId !== null}
          revoking={revokingClientId === agent.clientId}
          savingAccess={savingAccessClientIds.has(agent.clientId)}
          savingEdit={savingEditClientIds.has(agent.clientId)}
          savingWorkoutLogging={savingWorkoutClientIds.has(agent.clientId)}
          onToggleWorkoutLogging={toggleWorkoutLogging}
          onNameSaved={nameSaved}
        />
      ))}

      {error ? (
        <Card>
          <StatePanel body={error} fill={false} kind="error" testID="connected-agents-error">
            <ActionButton
              accessibilityLabel="Retry loading connected agents"
              disabled={isLoading}
              label={isLoading ? 'Retrying…' : 'Retry'}
              onPress={() => {
                void loadAgents();
              }}
              variant="outline"
            />
          </StatePanel>
        </Card>
      ) : null}
    </ScreenScroll>
  );
}

const styles = StyleSheet.create({
  agentHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: uiSpace.md,
    paddingHorizontal: uiSpace.lg,
    paddingTop: uiSpace.md,
    paddingBottom: uiSpace.sm,
  },
  agentTitle: {
    flex: 1,
    gap: uiSpace.xs,
  },
  permission: {
    paddingBottom: uiSpace.sm,
  },
  permissionUnavailable: {
    paddingHorizontal: uiSpace.lg,
    paddingBottom: uiSpace.xs,
  },
  permissionDisclosure: {
    paddingHorizontal: uiSpace.lg,
    paddingBottom: uiSpace.xs,
  },
  agentActions: {
    padding: uiSpace.lg,
    paddingTop: uiSpace.sm,
  },
});
