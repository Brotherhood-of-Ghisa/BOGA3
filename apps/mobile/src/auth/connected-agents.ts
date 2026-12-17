import { isAtlasTest, recoveryEnabled } from '@/src/config/atlas';
import type { OAuthGrant } from '@supabase/supabase-js';

import { getAtlasRecovery, getRequiredSupabaseMobileClient } from './supabase';

const agentClient = () => {
  if (isAtlasTest()) throw new Error('Connected agents are disabled on Atlas.');
  return getRequiredSupabaseMobileClient();
};

async function controlClient() {
  if (isAtlasTest() || !recoveryEnabled()) return agentClient();
  const recovery = getAtlasRecovery();
  if (!recovery) throw new Error('Unable to verify the connected agent account.');
  return recovery.coachControls();
}

export type ConnectedAgent = {
  clientId: string;
  grantedAt: string;
  lastAccessAt: string | null;
  name: string;
  /** What the user calls this AI in groups; null uses `name`; 'unavailable' when it could not be read. */
  agentName: string | null | 'unavailable';
  planAccessEnabled: boolean | 'unavailable';
  planEditEnabled: boolean | 'unavailable';
  workoutLoggingEnabled: boolean | 'unavailable';
  scopes: string[];
};

type AgentAuditRow = {
  oauth_client_id: string;
  occurred_at: string;
};

type PlanPermissionRow = {
  client_id: string;
  granted_at: string;
  plan_access_enabled?: boolean;
  plan_edit_enabled?: boolean;
  workout_logging_enabled?: boolean;
};

/**
 * A permission only counts when it is enabled for the live grant. Comparing
 * instants (not strings) keeps the auth server's timestamp format and
 * PostgREST's timestamptz rendering interchangeable.
 */
const grantMatchesPermission = (
  permission: PlanPermissionRow | undefined,
  grantedAt: string,
  flag: 'plan_access_enabled' | 'plan_edit_enabled' | 'workout_logging_enabled' = 'plan_access_enabled',
): boolean => {
  if (!permission || permission[flag] !== true) return false;
  const stored = Date.parse(permission.granted_at);
  const live = Date.parse(grantedAt);
  // Date.parse truncates sub-millisecond grant differences.
  const fraction = (value: string) => (value.match(/\.(\d+)/)?.[1] ?? '').replace(/0+$/, '');
  return Number.isFinite(stored) && Number.isFinite(live) && stored === live
    && fraction(permission.granted_at) === fraction(grantedAt);
};

const normalizeGrant = (
  grant: OAuthGrant,
  lastAccessByClient: ReadonlyMap<string, string>,
  permissionByClient: ReadonlyMap<string, PlanPermissionRow>,
  workoutPermissionByClient: ReadonlyMap<string, PlanPermissionRow>,
): ConnectedAgent => ({
  clientId: grant.client.id,
  grantedAt: grant.granted_at,
  lastAccessAt: lastAccessByClient.get(grant.client.id) ?? null,
  name: grant.client.name?.trim() || 'Connected agent',
  agentName: null,
  planAccessEnabled: grantMatchesPermission(permissionByClient.get(grant.client.id), grant.granted_at, 'plan_access_enabled'),
  planEditEnabled: grantMatchesPermission(permissionByClient.get(grant.client.id), grant.granted_at, 'plan_edit_enabled'),
  workoutLoggingEnabled: grantMatchesPermission(workoutPermissionByClient.get(grant.client.id), grant.granted_at, 'workout_logging_enabled'),
  scopes: grant.scopes.filter((scope) => typeof scope === 'string'),
});

export const listConnectedAgents = async (): Promise<ConnectedAgent[]> => {
  if (isAtlasTest()) return [];
  const client = await controlClient();
  const { data: grants, error } = await client.auth.oauth.listGrants();
  if (error) {
    throw new Error(error.message || 'Unable to load connected agents right now.');
  }
  if (!grants || grants.length === 0) return [];

  const clientIds = grants.map((grant) => grant.client.id);
  const [auditResult, permissionResult, workoutResult, nameResult] = await Promise.all([
    client
      .from('agent_access_audit')
      .select('oauth_client_id,occurred_at')
      .in('oauth_client_id', clientIds)
      .order('occurred_at', { ascending: false })
      .limit(1000)
      .returns<AgentAuditRow[]>(),
    client
      .from('agent_plan_permissions')
      .select('client_id,granted_at,plan_access_enabled,plan_edit_enabled')
      .in('client_id', clientIds)
      .returns<PlanPermissionRow[]>(),
    client.from('agent_workout_permissions').select('client_id,granted_at,workout_logging_enabled')
      .in('client_id', clientIds).returns<PlanPermissionRow[]>(),
    agentClient().from('agent_names').select('client_id,name').in('client_id', clientIds).returns<{ client_id: string; name: string }[]>(),
  ]);

  // Grant management remains usable if the optional last-access metadata is
  // temporarily unavailable. Revocation is the security-critical operation.
  const lastAccessByClient = new Map<string, string>();
  if (!auditResult.error) {
    for (const row of auditResult.data ?? []) {
      if (!lastAccessByClient.has(row.oauth_client_id)) {
        lastAccessByClient.set(row.oauth_client_id, row.occurred_at);
      }
    }
  }

  // Plan access is default-denied when readable: a missing row leaves the
  // toggle off. If permissions cannot be queried (e.g. network failure),
  // they are marked 'unavailable' so the UI can disable toggling and warn the
  // user without falsely indicating that access is disabled.
  const permissionsUnavailable = Boolean(permissionResult.error);
  const permissionByClient = new Map<string, PlanPermissionRow>();
  if (!permissionsUnavailable) {
    for (const row of permissionResult.data ?? []) {
      permissionByClient.set(row.client_id, row);
    }
  }

  const workoutPermissionByClient = new Map((workoutResult.data ?? []).map(row => [row.client_id, row]));
  const nameByClient = new Map((nameResult.data ?? []).map(row => [row.client_id, row.name]));
  return grants
    .map((grant) => {
      const normalized = normalizeGrant(grant, lastAccessByClient, permissionByClient, workoutPermissionByClient);
      if (workoutResult.error) normalized.workoutLoggingEnabled = 'unavailable';
      normalized.agentName = nameResult.error ? 'unavailable' : nameByClient.get(grant.client.id) ?? null;
      if (permissionsUnavailable) {
        return {
          ...normalized,
          planAccessEnabled: 'unavailable' as const,
          planEditEnabled: 'unavailable' as const,
        };
      }
      return normalized;
    })
    .sort((left, right) =>
      right.grantedAt.localeCompare(left.grantedAt) ||
      left.name.localeCompare(right.name)
    );
};

export const revokeConnectedAgent = async (clientId: string): Promise<void> => {
  const normalizedClientId = clientId.trim();
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(normalizedClientId)) {
    throw new Error('Connected agent identifier is invalid.');
  }
  const { error } = await (await controlClient()).auth.oauth.revokeGrant({
    clientId: normalizedClientId,
  });
  if (error) {
    throw new Error(error.message || 'Unable to revoke this agent right now.');
  }
};

/**
 * Enables or disables plan creation for one connected client. The row is bound
 * to the client's current grant, so re-authorizing the same client yields a new
 * grant timestamp and starts disabled again.
 */
export const setAgentPlanPermission = async (
  clientId: string,
  enabled: boolean,
  grantedAt: string,
): Promise<void> => {
  const normalizedClientId = clientId.trim();
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(normalizedClientId)) {
    throw new Error('Connected agent identifier is invalid.');
  }
  if (!Number.isFinite(Date.parse(grantedAt))) {
    throw new Error('This connection has changed. Reload the list and try again.');
  }

  const client = await controlClient();
  const { data: userData, error: userError } = await client.auth.getUser();
  const ownerId = userData?.user?.id;
  if (userError || !ownerId) {
    throw new Error('Sign in again to change access for this coach.');
  }

  const { error } = await client
    .from('agent_plan_permissions')
    .upsert(
      {
        owner_user_id: ownerId,
        client_id: normalizedClientId,
        plan_access_enabled: enabled,
        granted_at: grantedAt,
      },
      { onConflict: 'owner_user_id,client_id' },
    );
  if (error) {
    throw new Error(error.message || 'Unable to update access for this coach right now.');
  }
};

/**
 * Enables or disables plan editing for one connected client. The row is bound
 * to the client's current grant, so re-authorizing the same client yields a new
 * grant timestamp and starts disabled again.
 */
export async function setAgentPlanEditEnabled(
  clientId: string,
  enabled: boolean,
  grantedAt: string,
): Promise<void>;
export async function setAgentPlanEditEnabled(
  clientId: string,
  grantedAt: string,
  enabled: boolean,
): Promise<void>;
export async function setAgentPlanEditEnabled(
  clientId: string,
  arg2: boolean | string,
  arg3: boolean | string,
): Promise<void> {
  const enabled = typeof arg2 === 'boolean' ? arg2 : Boolean(arg3);
  const grantedAt = typeof arg2 === 'string' ? arg2 : String(arg3);
  const normalizedClientId = clientId.trim();
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(normalizedClientId)) {
    throw new Error('Connected agent identifier is invalid.');
  }
  if (!Number.isFinite(Date.parse(grantedAt))) {
    throw new Error('This connection has changed. Reload the list and try again.');
  }

  const client = await controlClient();
  const { data: userData, error: userError } = await client.auth.getUser();
  const ownerId = userData?.user?.id;
  if (userError || !ownerId) {
    throw new Error('Sign in again to change access for this coach.');
  }

  const { error } = await client
    .from('agent_plan_permissions')
    .upsert(
      {
        owner_user_id: ownerId,
        client_id: normalizedClientId,
        plan_edit_enabled: enabled,
        granted_at: grantedAt,
      },
      { onConflict: 'owner_user_id,client_id' },
    );
  if (error) {
    throw new Error(error.message || 'Unable to update access for this coach right now.');
  }
}

/** Independent default-off permission, bound to this exact OAuth grant. */
export const setAgentWorkoutLoggingEnabled = async (clientId: string, enabled: boolean, grantedAt: string): Promise<void> => {
  const normalizedClientId = clientId.trim();
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(normalizedClientId)) throw new Error('Connected agent identifier is invalid.');
  if (!Number.isFinite(Date.parse(grantedAt))) throw new Error('This connection has changed. Reload the list and try again.');
  const client = await controlClient();
  const { data, error: userError } = await client.auth.getUser();
  if (userError || !data?.user?.id) throw new Error('Sign in again to change access for this coach.');
  const { error } = await client.from('agent_workout_permissions').upsert({
    owner_user_id: data.user.id, client_id: normalizedClientId, workout_logging_enabled: enabled, granted_at: grantedAt,
  }, { onConflict: 'owner_user_id,client_id' });
  if (error) throw new Error(error.message || 'Could not confirm workout logging access. Reload to check.');
};

export const AGENT_NAME_MAX_LENGTH = 24;

/**
 * A typed agent name as the server stores it: trimmed, without control, soft-hyphen, zero-width or bidi characters,
 * at most 24 characters (code points, as the server counts). Empty means "use the client's name".
 */
export const normalizeAgentName = (typed: string): string =>
  clipAgentName(typed.replace(/[\p{Cc}\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/gu, '').trim()).trim();

/** At most 24 characters as the server counts them (code points), so an emoji is never cut in half. */
export const clipAgentName = (typed: string): string => Array.from(typed).slice(0, AGENT_NAME_MAX_LENGTH).join('');

/**
 * Sets what the user calls one connected AI in groups (shown as its name in group predictions), or clears it so the
 * AI goes by its client's name. Returns the stored name, or null when cleared.
 */
export const setAgentName = async (clientId: string, typed: string): Promise<string | null> => {
  const normalizedClientId = clientId.trim();
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(normalizedClientId)) {
    throw new Error('Connected agent identifier is invalid.');
  }
  const client = agentClient();
  const { data: userData, error: userError } = await client.auth.getUser();
  const ownerId = userData?.user?.id;
  if (userError || !ownerId) {
    throw new Error('Sign in again to rename this agent.');
  }
  const name = normalizeAgentName(typed);
  const { error } = name === ''
    ? await client.from('agent_names').delete().eq('owner_user_id', ownerId).eq('client_id', normalizedClientId)
    : await client.from('agent_names').upsert({ owner_user_id: ownerId, client_id: normalizedClientId, name }, { onConflict: 'owner_user_id,client_id' });
  if (error) {
    throw new Error(error.message || 'Unable to rename this agent right now.');
  }
  return name === '' ? null : name;
};
