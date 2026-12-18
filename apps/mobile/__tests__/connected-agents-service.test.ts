/* eslint-disable import/first */

const mockListGrants = jest.fn();
const mockRevokeGrant = jest.fn();
const mockGetUser = jest.fn();
const mockUpsert = jest.fn();

const mockAuditReturns = jest.fn();
const mockAuditLimit = jest.fn(() => ({ returns: mockAuditReturns }));
const mockAuditOrder = jest.fn(() => ({ limit: mockAuditLimit }));
const mockAuditIn = jest.fn(() => ({ order: mockAuditOrder }));
const mockAuditSelect = jest.fn(() => ({ in: mockAuditIn }));

const mockPermissionReturns = jest.fn();
const mockPermissionIn = jest.fn(() => ({ returns: mockPermissionReturns }));
const mockPermissionSelect = jest.fn(() => ({ in: mockPermissionIn }));

const mockWorkoutReturns = jest.fn();
const mockWorkoutSelect = jest.fn(() => ({ in: () => ({ returns: mockWorkoutReturns }) }));

const mockNameReturns = jest.fn();
const mockNameDeleteEq2 = jest.fn();
const mockNameDelete = jest.fn(() => ({ eq: () => ({ eq: mockNameDeleteEq2 }) }));
const mockFrom = jest.fn((table: string) => {
  if (table === 'agent_names') return { select: () => ({ in: () => ({ returns: mockNameReturns }) }), upsert: mockUpsert, delete: mockNameDelete };
  if (table === 'agent_workout_permissions') return { select: mockWorkoutSelect, upsert: mockUpsert };
  if (table === 'agent_plan_permissions') {
    return { select: mockPermissionSelect, upsert: mockUpsert };
  }
  return { select: mockAuditSelect };
});

jest.mock('@/src/auth/supabase', () => ({
  getRequiredSupabaseMobileClient: () => ({
    auth: {
      getUser: mockGetUser,
      oauth: {
        listGrants: mockListGrants,
        revokeGrant: mockRevokeGrant,
      },
    },
    from: mockFrom,
  }),
}));

import {
  listConnectedAgents,
  revokeConnectedAgent,
  setAgentPlanEditEnabled,
  setAgentPlanPermission,
  setAgentWorkoutLoggingEnabled,
  normalizeAgentName,
  setAgentName,
} from '@/src/auth/connected-agents';

describe('connected agent service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockListGrants.mockResolvedValue({ data: [], error: null });
    mockAuditReturns.mockResolvedValue({ data: [], error: null });
    mockPermissionReturns.mockResolvedValue({ data: [], error: null });
    mockWorkoutReturns.mockResolvedValue({ data: [], error: null });
    mockNameReturns.mockResolvedValue({ data: [], error: null });
    mockNameDeleteEq2.mockResolvedValue({ error: null });
    mockRevokeGrant.mockResolvedValue({ data: {}, error: null });
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-a' } }, error: null });
    mockUpsert.mockResolvedValue({ error: null });
  });

  it('reads each agent\'s name for groups, null without one and unavailable when the read fails', async () => {
    mockListGrants.mockResolvedValue({ data: [{ client: { id: 'client-a', name: 'Claude' }, granted_at: '2026-07-24T12:00:00Z', scopes: [] },
      { client: { id: 'client-b', name: 'ChatGPT' }, granted_at: '2026-07-23T12:00:00Z', scopes: [] }], error: null });
    mockNameReturns.mockResolvedValue({ data: [{ client_id: 'client-a', name: 'Squat Oracle' }], error: null });
    expect((await listConnectedAgents()).map(a => [a.clientId, a.agentName])).toEqual([['client-a', 'Squat Oracle'], ['client-b', null]]);
    mockNameReturns.mockResolvedValue({ data: null, error: { message: 'Offline' } });
    expect((await listConnectedAgents()).map(a => a.agentName)).toEqual(['unavailable', 'unavailable']);
  });

  it('stores a normalized agent name for the signed-in owner, and clears it when blank', async () => {
    expect(await setAgentName(' client-a ', '  Squat\u202e Oracle  ')).toBe('Squat Oracle');
    expect(mockUpsert).toHaveBeenCalledWith({ owner_user_id: 'user-a', client_id: 'client-a', name: 'Squat Oracle' }, { onConflict: 'owner_user_id,client_id' });
    expect(await setAgentName('client-a', ' \t ')).toBeNull();
    expect(mockNameDelete).toHaveBeenCalled();
    mockUpsert.mockResolvedValue({ error: { message: 'Offline' } });
    await expect(setAgentName('client-a', 'Bob')).rejects.toThrow('Offline');
    await expect(setAgentName('bad id!', 'Bob')).rejects.toThrow('invalid');
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null });
    await expect(setAgentName('client-a', 'Bob')).rejects.toThrow('Sign in again');
  });

  it('normalizes a typed name as the server would accept it', () => {
    expect(normalizeAgentName('  Coach\u200b Bob\n ')).toBe('Coach Bob');
    expect(normalizeAgentName('x'.repeat(30))).toBe('x'.repeat(24));
    expect(normalizeAgentName(`${'x'.repeat(23)} y`)).toBe('x'.repeat(23));
    // Counted in characters as the server counts them: a 24th emoji stays whole.
    expect(normalizeAgentName(`${'x'.repeat(23)}🏋️`)).toBe(`${'x'.repeat(23)}🏋`);
    expect(Array.from(normalizeAgentName('🏋'.repeat(30)))).toHaveLength(24);
  });

  it('binds workout logging to its own permission and exact live grant, independently of plan access', async () => {
    mockListGrants.mockResolvedValue({ data: [{ client: { id: 'client-a', name: 'Coach' },
      granted_at: '2026-07-24T12:00:00.000Z', scopes: [] }], error: null });
    mockWorkoutReturns.mockResolvedValue({ data: [{ client_id: 'client-a', granted_at: '2026-07-24T12:00:00Z',
      workout_logging_enabled: true }], error: null });
    expect((await listConnectedAgents())[0]).toMatchObject({ workoutLoggingEnabled: true, planAccessEnabled: false, planEditEnabled: false });
    mockWorkoutReturns.mockResolvedValue({ data: [{ client_id: 'client-a', granted_at: '2026-07-24T12:00:00.000001Z',
      workout_logging_enabled: true }], error: null });
    expect((await listConnectedAgents())[0].workoutLoggingEnabled).toBe(false);
    mockWorkoutReturns.mockResolvedValue({ data: [{ client_id: 'client-a', granted_at: '2026-07-23T12:00:00Z',
      workout_logging_enabled: true }], error: null });
    expect((await listConnectedAgents())[0].workoutLoggingEnabled).toBe(false);
    mockWorkoutReturns.mockResolvedValue({ data: null, error: { message: 'Offline' } });
    expect((await listConnectedAgents())[0]).toMatchObject({ workoutLoggingEnabled: 'unavailable', planAccessEnabled: false });
  });

  it('writes only the dedicated workout permission and propagates an unconfirmed response', async () => {
    await setAgentWorkoutLoggingEnabled(' client-a ', true, '2026-07-24T12:00:00Z');
    expect(mockFrom).toHaveBeenCalledWith('agent_workout_permissions');
    expect(mockUpsert).toHaveBeenCalledWith({ owner_user_id: 'user-a', client_id: 'client-a',
      workout_logging_enabled: true, granted_at: '2026-07-24T12:00:00Z' }, { onConflict: 'owner_user_id,client_id' });
    mockUpsert.mockResolvedValue({ error: { message: 'Offline' } });
    await expect(setAgentWorkoutLoggingEnabled('client-a', false, '2026-07-24T12:00:00Z')).rejects.toThrow('Offline');
    await expect(setAgentWorkoutLoggingEnabled('bad id', true, '2026-07-24T12:00:00Z')).rejects.toThrow(/identifier/);
    await expect(setAgentWorkoutLoggingEnabled('client-a', true, 'bad date')).rejects.toThrow(/connection has changed/);
  });

  it('joins OAuth grants to metadata-only last access timestamps', async () => {
    mockListGrants.mockResolvedValue({
      data: [
        {
          client: { id: 'client-a', name: 'Coach A' },
          granted_at: '2026-07-24T12:00:00.000Z',
          scopes: ['openid', 'profile'],
        },
        {
          client: { id: 'client-b', name: 'Coach B' },
          granted_at: '2026-07-25T12:00:00.000Z',
          scopes: ['openid'],
        },
      ],
      error: null,
    });
    mockAuditReturns.mockResolvedValue({
      data: [
        {
          oauth_client_id: 'client-a',
          occurred_at: '2026-07-25T13:00:00.000Z',
        },
        {
          oauth_client_id: 'client-a',
          occurred_at: '2026-07-25T12:00:00.000Z',
        },
      ],
      error: null,
    });

    await expect(listConnectedAgents()).resolves.toEqual([
      {
        clientId: 'client-b',
        grantedAt: '2026-07-25T12:00:00.000Z',
        lastAccessAt: null,
        name: 'Coach B',
        agentName: null,
        planAccessEnabled: false,
        planEditEnabled: false,
        workoutLoggingEnabled: false,
        scopes: ['openid'],
      },
      {
        clientId: 'client-a',
        grantedAt: '2026-07-24T12:00:00.000Z',
        lastAccessAt: '2026-07-25T13:00:00.000Z',
        name: 'Coach A',
        agentName: null,
        planAccessEnabled: false,
        planEditEnabled: false,
        workoutLoggingEnabled: false,
        scopes: ['openid', 'profile'],
      },
    ]);
    expect(mockFrom).toHaveBeenCalledWith('agent_access_audit');
    expect(mockFrom).toHaveBeenCalledWith('agent_plan_permissions');
    expect(mockAuditSelect).toHaveBeenCalledWith('oauth_client_id,occurred_at');
    expect(mockPermissionSelect).toHaveBeenCalledWith('client_id,granted_at,plan_access_enabled,plan_edit_enabled');
  });

  it('enables plan access only when the permission matches the live grant', async () => {
    mockListGrants.mockResolvedValue({
      data: [
        {
          client: { id: 'client-a', name: 'Coach A' },
          granted_at: '2026-07-24T12:00:00.000Z',
          scopes: ['openid'],
        },
        {
          client: { id: 'client-b', name: 'Coach B' },
          granted_at: '2026-07-25T12:00:00.000Z',
          scopes: ['openid'],
        },
      ],
      error: null,
    });
    mockPermissionReturns.mockResolvedValue({
      data: [
        {
          client_id: 'client-a',
          granted_at: '2026-07-24T12:00:00.000Z',
          plan_access_enabled: true,
        },
        {
          // Same client, but a stale grant: re-authorization must not inherit.
          client_id: 'client-b',
          granted_at: '2026-07-20T12:00:00.000Z',
          plan_access_enabled: true,
        },
      ],
      error: null,
    });

    const agents = await listConnectedAgents();
    expect(agents.find((entry) => entry.clientId === 'client-a')?.planAccessEnabled).toBe(true);
    expect(agents.find((entry) => entry.clientId === 'client-b')?.planAccessEnabled).toBe(false);
  });

  it('enables plan edit only when the permission matches the live grant', async () => {
    mockListGrants.mockResolvedValue({
      data: [
        {
          client: { id: 'client-a', name: 'Coach A' },
          granted_at: '2026-07-24T12:00:00.000Z',
          scopes: ['openid'],
        },
        {
          client: { id: 'client-b', name: 'Coach B' },
          granted_at: '2026-07-25T12:00:00.000Z',
          scopes: ['openid'],
        },
      ],
      error: null,
    });
    mockPermissionReturns.mockResolvedValue({
      data: [
        {
          client_id: 'client-a',
          granted_at: '2026-07-24T12:00:00.000Z',
          plan_access_enabled: false,
          plan_edit_enabled: true,
        },
        {
          // Stale grant: re-authorization must not inherit edit permission
          client_id: 'client-b',
          granted_at: '2026-07-20T12:00:00.000Z',
          plan_access_enabled: true,
          plan_edit_enabled: true,
        },
      ],
      error: null,
    });

    const agents = await listConnectedAgents();
    expect(agents.find((entry) => entry.clientId === 'client-a')?.planEditEnabled).toBe(true);
    expect(agents.find((entry) => entry.clientId === 'client-b')?.planEditEnabled).toBe(false);
  });

  it('marks plan access and plan edit unavailable when the permission query fails', async () => {
    mockListGrants.mockResolvedValue({
      data: [
        {
          client: { id: 'client-a', name: 'Coach A' },
          granted_at: '2026-07-24T12:00:00.000Z',
          scopes: ['openid'],
        },
      ],
      error: null,
    });
    mockPermissionReturns.mockResolvedValue({
      data: null,
      error: { message: 'permission table unreachable' },
    });

    const agents = await listConnectedAgents();
    expect(agents).toHaveLength(1);
    expect(agents[0].planAccessEnabled).toBe('unavailable');
    expect(agents[0].planEditEnabled).toBe('unavailable');
  });

  it('keeps revocation available when optional audit metadata cannot load', async () => {
    mockListGrants.mockResolvedValue({
      data: [
        {
          client: { id: 'client-a', name: 'Coach A' },
          granted_at: '2026-07-24T12:00:00.000Z',
          scopes: ['openid'],
        },
      ],
      error: null,
    });
    mockAuditReturns.mockResolvedValue({
      data: null,
      error: { message: 'audit temporarily unavailable' },
    });

    await expect(listConnectedAgents()).resolves.toMatchObject([
      { clientId: 'client-a', lastAccessAt: null, planAccessEnabled: false },
    ]);
  });

  it('revokes by OAuth client identifier through the Supabase SDK', async () => {
    await revokeConnectedAgent('client-a');
    expect(mockRevokeGrant).toHaveBeenCalledWith({ clientId: 'client-a' });
  });

  it('upserts the plan permission bound to the owner and live grant', async () => {
    await setAgentPlanPermission('client-a', true, '2026-07-24T12:00:00.000Z');
    expect(mockUpsert).toHaveBeenCalledWith(
      {
        owner_user_id: 'user-a',
        client_id: 'client-a',
        plan_access_enabled: true,
        granted_at: '2026-07-24T12:00:00.000Z',
      },
      { onConflict: 'owner_user_id,client_id' },
    );
  });

  it('rejects an invalid client identifier and an invalid grant timestamp', async () => {
    await expect(setAgentPlanPermission('bad id!', true, '2026-07-24T12:00:00.000Z')).rejects.toThrow(
      'Connected agent identifier is invalid.',
    );
    await expect(setAgentPlanPermission('client-a', true, 'not-a-date')).rejects.toThrow(
      'This connection has changed. Reload the list and try again.',
    );
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it('surfaces a write failure as a retryable error', async () => {
    mockUpsert.mockResolvedValue({ error: { message: 'permission write denied' } });
    await expect(
      setAgentPlanPermission('client-a', true, '2026-07-24T12:00:00.000Z'),
    ).rejects.toThrow('permission write denied');
  });

  it('upserts the plan edit permission bound to the owner and live grant', async () => {
    await setAgentPlanEditEnabled('client-a', true, '2026-07-24T12:00:00.000Z');
    expect(mockUpsert).toHaveBeenCalledWith(
      {
        owner_user_id: 'user-a',
        client_id: 'client-a',
        plan_edit_enabled: true,
        granted_at: '2026-07-24T12:00:00.000Z',
      },
      { onConflict: 'owner_user_id,client_id' },
    );
  });

  it('supports (clientId, grantedAt, enabled) parameter order for setAgentPlanEditEnabled', async () => {
    await setAgentPlanEditEnabled('client-a', '2026-07-24T12:00:00.000Z', true);
    expect(mockUpsert).toHaveBeenCalledWith(
      {
        owner_user_id: 'user-a',
        client_id: 'client-a',
        plan_edit_enabled: true,
        granted_at: '2026-07-24T12:00:00.000Z',
      },
      { onConflict: 'owner_user_id,client_id' },
    );
  });

  it('rejects an invalid client identifier and grant timestamp for plan edit permission', async () => {
    await expect(setAgentPlanEditEnabled('bad id!', true, '2026-07-24T12:00:00.000Z')).rejects.toThrow(
      'Connected agent identifier is invalid.',
    );
    await expect(setAgentPlanEditEnabled('client-a', true, 'not-a-date')).rejects.toThrow(
      'This connection has changed. Reload the list and try again.',
    );
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it('surfaces a write failure as a retryable error for plan edit permission', async () => {
    mockUpsert.mockResolvedValue({ error: { message: 'edit permission write denied' } });
    await expect(
      setAgentPlanEditEnabled('client-a', true, '2026-07-24T12:00:00.000Z'),
    ).rejects.toThrow('edit permission write denied');
  });
});
