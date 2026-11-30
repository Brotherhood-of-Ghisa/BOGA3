/* eslint-disable import/first */

const mockUseAuth = jest.fn();
const mockListConnectedAgents = jest.fn();
const mockRevokeConnectedAgent = jest.fn();
const mockSetAgentPlanPermission = jest.fn();
const mockSetAgentPlanEditEnabled = jest.fn();
const mockAlert = jest.fn();
const mockSetAgentWorkoutLoggingEnabled = jest.fn();
const mockSetAgentName = jest.fn();

jest.mock('@/src/auth', () => ({
  useAuth: () => mockUseAuth(),
}));

jest.mock('@/src/auth/connected-agents', () => ({
  listConnectedAgents: (...args: unknown[]) => mockListConnectedAgents(...args),
  revokeConnectedAgent: (...args: unknown[]) => mockRevokeConnectedAgent(...args),
  setAgentWorkoutLoggingEnabled: (...args: unknown[]) => mockSetAgentWorkoutLoggingEnabled(...args),
  setAgentPlanPermission: (...args: unknown[]) => mockSetAgentPlanPermission(...args),
  setAgentPlanEditEnabled: (...args: unknown[]) => mockSetAgentPlanEditEnabled(...args),
  setAgentName: (...args: unknown[]) => mockSetAgentName(...args),
  normalizeAgentName: (typed: string) => jest.requireActual('@/src/auth/connected-agents').normalizeAgentName(typed),
  clipAgentName: (typed: string) => jest.requireActual('@/src/auth/connected-agents').clipAgentName(typed),
}));

import { act, fireEvent, renderHook, screen, waitFor } from '@testing-library/react-native';
import { Alert, StyleSheet } from 'react-native';

import { uiFonts } from '@/components/ui';
import { useUiText } from '@/components/ui/text-roles';
import { AppThemeProvider } from '@/components/ui/theme-context';
import { DEFAULT_APPEARANCE } from '@/components/ui/theme-presets';
import { renderWithTheme, rolesFor } from './helpers/theme';

const roles = rolesFor(DEFAULT_APPEARANCE);
// The live text roles. Read before the render under test: `renderHook` would
// otherwise take over `screen`.
const liveText = () => renderHook(() => useUiText(), { wrapper: AppThemeProvider }).result.current;

import ConnectedAgentsScreen from '../app/connected-agents';

const agent = {
  clientId: 'client-a',
  grantedAt: '2026-07-24T12:00:00.000Z',
  lastAccessAt: '2026-07-25T13:00:00.000Z',
  name: 'Coach Agent',
  agentName: null,
  planAccessEnabled: false,
  planEditEnabled: false,
        workoutLoggingEnabled: false,
  scopes: ['openid', 'profile'],
};

describe('Connected agents screen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseAuth.mockReturnValue({ user: { id: 'user-a' } });
    mockListConnectedAgents.mockResolvedValue([agent]);
    mockRevokeConnectedAgent.mockResolvedValue(undefined);
    mockSetAgentPlanPermission.mockResolvedValue(undefined);
    mockSetAgentPlanEditEnabled.mockResolvedValue(undefined);
    mockSetAgentWorkoutLoggingEnabled.mockResolvedValue(undefined);
    jest.spyOn(Alert, 'alert').mockImplementation((...args: unknown[]) => mockAlert(...args));
  });

  it('confirms the independent workout grant and leaves plan permissions unchanged', async () => {
    renderWithTheme(<ConnectedAgentsScreen />);
    await screen.findByTestId('connected-agent-client-a');
    expect(screen.getByLabelText('Allow workout logging')).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByTestId('connected-agent-workout-logging-client-a')));
    expect(mockSetAgentWorkoutLoggingEnabled).toHaveBeenCalledWith('client-a', true, agent.grantedAt);
    expect(screen.getByTestId('connected-agent-workout-logging-client-a').props.accessibilityState).toEqual({ checked: true });
    expect(screen.getByTestId('connected-agent-plan-access-client-a').props.accessibilityState).toEqual({ checked: false });
    expect(mockSetAgentPlanPermission).not.toHaveBeenCalled();
    expect(mockSetAgentPlanEditEnabled).not.toHaveBeenCalled();
  });

  it('marks an unconfirmed workout save unavailable and reloads its actual value before allowing another change', async () => {
    mockSetAgentWorkoutLoggingEnabled.mockRejectedValueOnce(new Error('Lost response'));
    mockListConnectedAgents.mockResolvedValueOnce([agent]).mockResolvedValueOnce([{ ...agent, workoutLoggingEnabled: true }]);
    renderWithTheme(<ConnectedAgentsScreen />);
    await screen.findByTestId('connected-agent-client-a');
    await act(async () => fireEvent.press(screen.getByTestId('connected-agent-workout-logging-client-a')));
    expect(screen.getByTestId('connected-agent-workout-logging-client-a').props.accessibilityState)
      .toEqual({ checked: false, disabled: true });
    expect(screen.getByText('Could not confirm workout logging access. Reload to check.')).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByLabelText('Retry loading connected agents')));
    expect(screen.getByTestId('connected-agent-workout-logging-client-a').props.accessibilityState).toEqual({ checked: true });
  });

  it('names the agent for groups: blank shows the client name, a typed name saves on end of editing', async () => {
    mockSetAgentName.mockResolvedValue('Squat Oracle');
    renderWithTheme(<ConnectedAgentsScreen />);
    const input = await screen.findByTestId('connected-agent-name-input-client-a');
    expect(input.props.placeholder).toBe('Coach Agent');
    expect(screen.queryByText(/What your group sees/)).toBeNull();
    fireEvent.changeText(input, '  Squat Oracle\u200b  ');
    await act(async () => { fireEvent(input, 'endEditing'); });
    expect(mockSetAgentName).toHaveBeenCalledWith('client-a', 'Squat Oracle');
    expect(screen.getByTestId('connected-agent-name-input-client-a').props.value).toBe('Squat Oracle');
    // Unchanged: nothing is written again.
    await act(async () => { fireEvent(input, 'endEditing'); });
    expect(mockSetAgentName).toHaveBeenCalledTimes(1);
  });

  it('caps a name at 24 characters, and restores the stored name with the error when a save fails', async () => {
    mockListConnectedAgents.mockResolvedValue([{ ...agent, agentName: 'Coach Bob' }]);
    mockSetAgentName.mockRejectedValue(new Error('Offline'));
    renderWithTheme(<ConnectedAgentsScreen />);
    const input = await screen.findByTestId('connected-agent-name-input-client-a');
    expect(input.props.value).toBe('Coach Bob');
    fireEvent.changeText(input, 'x'.repeat(30));
    expect(screen.getByTestId('connected-agent-name-input-client-a').props.value).toBe('x'.repeat(24));
    await act(async () => { fireEvent(input, 'endEditing'); });
    expect(screen.getByTestId('connected-agent-name-error-client-a')).toHaveTextContent('Offline');
    expect(screen.getByTestId('connected-agent-name-input-client-a').props.value).toBe('Coach Bob');
  });

  it('locks the name and says so when names could not be read', async () => {
    mockListConnectedAgents.mockResolvedValue([{ ...agent, agentName: 'unavailable' }]);
    renderWithTheme(<ConnectedAgentsScreen />);
    expect(await screen.findByTestId('connected-agent-name-error-client-a')).toHaveTextContent('The name is unavailable. Retry loading connected agents.');
    expect(screen.getByTestId('connected-agent-name-input-client-a').props.editable).toBe(false);
  });

  it('shows agent name, read-only access, grant time, and last access', async () => {
    renderWithTheme(<ConnectedAgentsScreen />);

    expect(await screen.findByTestId('connected-agent-client-a')).toBeTruthy();
    expect(screen.getByText('Coach Agent')).toBeTruthy();
    expect(screen.getByText('Read training data')).toBeTruthy();
    expect(screen.getByTestId('connected-agent-granted-client-a')).toBeTruthy();
    expect(screen.getByTestId('connected-agent-last-access-client-a')).toBeTruthy();
    expect(screen.queryByText(/email|billing/i)).toBeNull();
  });

  it('takes every text from the shared roles, with the dates in words and figures', async () => {
    mockListConnectedAgents.mockResolvedValue([{ ...agent, lastAccessAt: null, planAccessEnabled: 'unavailable' }]);
    const uiText = liveText();
    renderWithTheme(<ConnectedAgentsScreen />);
    await screen.findByTestId('connected-agent-client-a');

    const role = (name: keyof typeof uiText) => StyleSheet.flatten(uiText[name]);
    expect(screen.getByText('Coach Agent')).toHaveStyle(role('title'));
    expect(screen.getByText('Read training data')).toHaveStyle(role('meta'));
    expect(screen.getByText('Access granted')).toHaveStyle(role('body'));
    expect(screen.getByText('Last access')).toHaveStyle(role('body'));

    // A date's words stay in the line's face; only its digits take Plex Mono.
    const granted = screen.getByTestId('connected-agent-granted-client-a');
    expect(granted).toHaveStyle({ ...role('meta'), color: roles.ink });
    const digits = granted.findAll((node) => String(node.type) === 'Text' && node !== granted && /^\d/.test(String(node.props.children)));
    expect(digits.length).toBeGreaterThan(0);
    for (const digit of digits) expect(digit).toHaveStyle({ fontFamily: uiFonts.figure.family });
    const never = screen.getByTestId('connected-agent-last-access-client-a');
    expect(never).toHaveTextContent('Never');
    expect(never).toHaveStyle({ ...role('meta'), color: roles.ink });

    expect(screen.getByTestId('connected-agent-plan-unavailable-client-a')).toHaveStyle({ ...role('meta'), color: roles.danger });
    expect(screen.getByTestId('connected-agent-plan-disclosure-client-a')).toHaveStyle(role('meta'));
  });

  it('leaves the title to the native header, with no intro under it', async () => {
    renderWithTheme(<ConnectedAgentsScreen />);

    await screen.findByTestId('connected-agent-client-a');
    expect(screen.queryByText('Connected agents')).toBeNull();
    expect(screen.queryByText(/^Agents can read training data only/)).toBeNull();
  });

  it('confirms and revokes a grant, then removes it from the list', async () => {
    renderWithTheme(<ConnectedAgentsScreen />);
    await screen.findByTestId('connected-agent-client-a');

    fireEvent.press(screen.getByTestId('connected-agent-revoke-client-a'));
    expect(mockAlert).toHaveBeenCalledTimes(1);
    const [, , buttons] = mockAlert.mock.calls[0] as [
      string,
      string,
      { text: string; onPress?: () => void }[],
    ];

    await act(async () => {
      buttons.find((button) => button.text === 'Revoke access')?.onPress?.();
    });

    await waitFor(() => {
      expect(mockRevokeConnectedAgent).toHaveBeenCalledWith('client-a');
    });
    expect(screen.queryByTestId('connected-agent-client-a')).toBeNull();
  });

  it('shows a retryable inline failure without exposing account data', async () => {
    mockListConnectedAgents.mockRejectedValue(new Error('Connection list unavailable.'));
    renderWithTheme(<ConnectedAgentsScreen />);

    expect(await screen.findByTestId('connected-agents-error')).toBeTruthy();
    expect(screen.getByText('Connection list unavailable.')).toBeTruthy();
    expect(screen.getByText('Retry')).toBeTruthy();
  });

  it('shows change access and edit access off by default with the client named in disclosures', async () => {
    renderWithTheme(<ConnectedAgentsScreen />);
    await screen.findByTestId('connected-agent-client-a');

    expect(
      screen.getByTestId('connected-agent-plan-access-client-a').props.accessibilityState,
    ).toEqual({ checked: false });
    const disclosure = screen.getByTestId('connected-agent-plan-disclosure-client-a');
    expect(String(disclosure.props.children)).toContain('Coach Agent');
    expect(String(disclosure.props.children)).toMatch(/upcoming and unscheduled plans/);
    expect(String(disclosure.props.children)).toMatch(/create new plans and programmes/);
    expect(String(disclosure.props.children)).toMatch(/add, edit, delete or restore exercises and their muscles/);
    expect(String(disclosure.props.children)).toMatch(/recalculate your past figures/);
    expect(String(disclosure.props.children)).toMatch(/This setting does not allow workout logging/);
    expect(String(disclosure.props.children)).toContain('set weekly muscle targets');
    expect(String(disclosure.props.children)).not.toMatch(/never edit or delete plans/);

    expect(
      screen.getByTestId('connected-agent-plan-edit-client-a').props.accessibilityState,
    ).toEqual({ checked: false });
    const editDisclosure = screen.getByTestId('connected-agent-plan-edit-disclosure-client-a');
    expect(String(editDisclosure.props.children)).toContain('Coach Agent');
    expect(String(editDisclosure.props.children)).toMatch(/edit pending session plans and training programmes/);
    expect(String(editDisclosure.props.children)).toMatch(/This setting does not allow workout logging/);
  });

  it('enables plan access optimistically and persists it for the live grant', async () => {
    renderWithTheme(<ConnectedAgentsScreen />);
    await screen.findByTestId('connected-agent-client-a');

    await act(async () => {
      fireEvent.press(screen.getByTestId('connected-agent-plan-access-client-a'));
    });

    expect(mockSetAgentPlanPermission).toHaveBeenCalledWith(
      'client-a',
      true,
      '2026-07-24T12:00:00.000Z',
    );
    await waitFor(() => {
      expect(
        screen.getByTestId('connected-agent-plan-access-client-a').props.accessibilityState,
      ).toEqual({ checked: true });
    });
  });

  it('enables plan edit optimistically and persists it for the live grant', async () => {
    renderWithTheme(<ConnectedAgentsScreen />);
    await screen.findByTestId('connected-agent-client-a');

    await act(async () => {
      fireEvent.press(screen.getByTestId('connected-agent-plan-edit-client-a'));
    });

    expect(mockSetAgentPlanEditEnabled).toHaveBeenCalledWith(
      'client-a',
      true,
      '2026-07-24T12:00:00.000Z',
    );
    await waitFor(() => {
      expect(
        screen.getByTestId('connected-agent-plan-edit-client-a').props.accessibilityState,
      ).toEqual({ checked: true });
    });
  });

  it('reverts the edit toggle and shows a retryable error when the write fails', async () => {
    mockSetAgentPlanEditEnabled.mockRejectedValue(
      new Error('Unable to update access for this coach right now.'),
    );
    renderWithTheme(<ConnectedAgentsScreen />);
    await screen.findByTestId('connected-agent-client-a');

    await act(async () => {
      fireEvent.press(screen.getByTestId('connected-agent-plan-edit-client-a'));
    });

    expect(await screen.findByTestId('connected-agents-error')).toBeTruthy();
    expect(screen.getByText('Unable to update access for this coach right now.')).toBeTruthy();
    expect(
      screen.getByTestId('connected-agent-plan-edit-client-a').props.accessibilityState,
    ).toEqual({ checked: false });
  });

  it('reverts the toggle and shows a retryable error when the write fails', async () => {
    mockSetAgentPlanPermission.mockRejectedValue(
      new Error('Unable to update access for this coach right now.'),
    );
    renderWithTheme(<ConnectedAgentsScreen />);
    await screen.findByTestId('connected-agent-client-a');

    await act(async () => {
      fireEvent.press(screen.getByTestId('connected-agent-plan-access-client-a'));
    });

    expect(await screen.findByTestId('connected-agents-error')).toBeTruthy();
    expect(screen.getByText('Unable to update access for this coach right now.')).toBeTruthy();
    expect(
      screen.getByTestId('connected-agent-plan-access-client-a').props.accessibilityState,
    ).toEqual({ checked: false });
  });

  it('renders switches disabled and shows a warning when plan permission is unavailable', async () => {
    mockListConnectedAgents.mockResolvedValue([
      { ...agent, planAccessEnabled: 'unavailable', planEditEnabled: 'unavailable' },
    ]);
    renderWithTheme(<ConnectedAgentsScreen />);
    await screen.findByTestId('connected-agent-client-a');

    const switchComponent = screen.getByTestId('connected-agent-plan-access-client-a');
    expect(switchComponent.props.accessibilityState).toEqual({ checked: false, disabled: true });
    const editSwitchComponent = screen.getByTestId('connected-agent-plan-edit-client-a');
    expect(editSwitchComponent.props.accessibilityState).toEqual({ checked: false, disabled: true });
    expect(screen.getByTestId('connected-agent-plan-unavailable-client-a')).toBeTruthy();
    expect(
      screen.getByText('Change settings are temporarily unavailable for this coach.'),
    ).toBeTruthy();

    // Pressing does not invoke permissions update
    await act(async () => {
      fireEvent.press(switchComponent);
      fireEvent.press(editSwitchComponent);
    });
    expect(mockSetAgentPlanPermission).not.toHaveBeenCalled();
    expect(mockSetAgentPlanEditEnabled).not.toHaveBeenCalled();
  });

  it('serializes toggles per client so concurrent writes across distinct clients settle independently', async () => {
    const agentB = {
      clientId: 'client-b',
      grantedAt: '2026-07-25T12:00:00.000Z',
      lastAccessAt: null,
      name: 'Coach B',
      planAccessEnabled: false,
      planEditEnabled: false,
        workoutLoggingEnabled: false,
      scopes: ['openid'],
    };
    mockListConnectedAgents.mockResolvedValue([agent, agentB]);

    let resolveA: () => void = () => {};
    let resolveB: () => void = () => {};
    const promiseA = new Promise<void>((resolve) => {
      resolveA = resolve;
    });
    const promiseB = new Promise<void>((resolve) => {
      resolveB = resolve;
    });

    mockSetAgentPlanPermission.mockImplementation((clientId: string) => {
      if (clientId === 'client-a') return promiseA;
      if (clientId === 'client-b') return promiseB;
      return Promise.resolve();
    });

    renderWithTheme(<ConnectedAgentsScreen />);
    await screen.findByTestId('connected-agent-client-a');
    await screen.findByTestId('connected-agent-client-b');

    // Toggle client A then client B concurrently
    await act(async () => {
      fireEvent.press(screen.getByTestId('connected-agent-plan-access-client-a'));
    });
    await act(async () => {
      fireEvent.press(screen.getByTestId('connected-agent-plan-access-client-b'));
    });

    // Both writes have been initiated
    expect(mockSetAgentPlanPermission).toHaveBeenCalledWith('client-a', true, agent.grantedAt);
    expect(mockSetAgentPlanPermission).toHaveBeenCalledWith('client-b', true, agentB.grantedAt);

    // Both switches show disabled while in flight
    expect(
      screen.getByTestId('connected-agent-plan-access-client-a').props.accessibilityState,
    ).toEqual({ checked: true, disabled: true });
    expect(
      screen.getByTestId('connected-agent-plan-access-client-b').props.accessibilityState,
    ).toEqual({ checked: true, disabled: true });

    // Client B completes first
    await act(async () => {
      resolveB();
    });

    await waitFor(() => {
      // Client B is no longer disabled, Client A is still disabled
      expect(
        screen.getByTestId('connected-agent-plan-access-client-b').props.accessibilityState,
      ).toEqual({ checked: true });
      expect(
        screen.getByTestId('connected-agent-plan-access-client-a').props.accessibilityState,
      ).toEqual({ checked: true, disabled: true });
    });

    // Client A completes second
    await act(async () => {
      resolveA();
    });

    await waitFor(() => {
      expect(
        screen.getByTestId('connected-agent-plan-access-client-a').props.accessibilityState,
      ).toEqual({ checked: true });
    });
  });

  it('serializes edit toggles per client so concurrent writes across distinct clients settle independently', async () => {
    const agentB = {
      clientId: 'client-b',
      grantedAt: '2026-07-25T12:00:00.000Z',
      lastAccessAt: null,
      name: 'Coach B',
      planAccessEnabled: false,
      planEditEnabled: false,
        workoutLoggingEnabled: false,
      scopes: ['openid'],
    };
    mockListConnectedAgents.mockResolvedValue([agent, agentB]);

    let resolveA: () => void = () => {};
    let resolveB: () => void = () => {};
    const promiseA = new Promise<void>((resolve) => {
      resolveA = resolve;
    });
    const promiseB = new Promise<void>((resolve) => {
      resolveB = resolve;
    });

    mockSetAgentPlanEditEnabled.mockImplementation((clientId: string) => {
      if (clientId === 'client-a') return promiseA;
      if (clientId === 'client-b') return promiseB;
      return Promise.resolve();
    });

    renderWithTheme(<ConnectedAgentsScreen />);
    await screen.findByTestId('connected-agent-client-a');
    await screen.findByTestId('connected-agent-client-b');

    // Toggle client A then client B edit switches concurrently
    await act(async () => {
      fireEvent.press(screen.getByTestId('connected-agent-plan-edit-client-a'));
    });
    await act(async () => {
      fireEvent.press(screen.getByTestId('connected-agent-plan-edit-client-b'));
    });

    // Both writes have been initiated
    expect(mockSetAgentPlanEditEnabled).toHaveBeenCalledWith('client-a', true, agent.grantedAt);
    expect(mockSetAgentPlanEditEnabled).toHaveBeenCalledWith('client-b', true, agentB.grantedAt);

    // Both edit switches show disabled while in flight
    expect(
      screen.getByTestId('connected-agent-plan-edit-client-a').props.accessibilityState,
    ).toEqual({ checked: true, disabled: true });
    expect(
      screen.getByTestId('connected-agent-plan-edit-client-b').props.accessibilityState,
    ).toEqual({ checked: true, disabled: true });

    // Client B completes first
    await act(async () => {
      resolveB();
    });

    await waitFor(() => {
      expect(
        screen.getByTestId('connected-agent-plan-edit-client-b').props.accessibilityState,
      ).toEqual({ checked: true });
      expect(
        screen.getByTestId('connected-agent-plan-edit-client-a').props.accessibilityState,
      ).toEqual({ checked: true, disabled: true });
    });

    // Client A completes second
    await act(async () => {
      resolveA();
    });

    await waitFor(() => {
      expect(
        screen.getByTestId('connected-agent-plan-edit-client-a').props.accessibilityState,
      ).toEqual({ checked: true });
    });
  });
});
