import { createFetchWithTimeout } from './fetch-with-timeout';

export type Writer = 'atlas' | 'frankfurt';
export type Route = {
  writer: Writer;
  epoch: number;
  owner: string;
  checkpoint: number;
  version?: 2 | 3;
  acceptance?: string;
  lossUs?: number;
  activated?: number;
};

export const ROUTE_RPC = 'preview_recovery_route';
const bootstrapReads = new Set([
  '/rest/v1/rpc/sync_pull_layers', '/rest/v1/rpc/exercise_merge_snapshot', '/rest/v1/rpc/exercise_merge_review',
]);
const WAIT = 'Recovery is waiting for a verified writer.';
export function requireRoute(ok: unknown): asserts ok {
  if (!ok) throw new Error(WAIT);
}

type Permission = Route & { expires: number; issued: number };

// The HTTPS authority supplies only a decision. Neither hosts nor keys come from a response.
// Only an emergency decision from the pinned authority can select an older
// checkpoint. Keep its original cutoff so replay never skips the lost window.
function emergencyProof(body: Record<string, unknown>, checkpoint: number, activated: number) {
  const { writer, acceptance, lossUs } = body;
  requireRoute(writer === 'frankfurt' && typeof acceptance === 'string' && /^[0-9a-f]{64}$/.test(acceptance));
  requireRoute(typeof lossUs === 'number' && Number.isSafeInteger(lossUs) && lossUs > 0 && lossUs <= 60_000_000);
  requireRoute(activated - checkpoint >= 120_000);
  return { version: 3 as const, activated, acceptance, lossUs };
}

function activationProof(body: Record<string, unknown>, checkpoint: number, now: number):
  Pick<Route, 'version' | 'activated' | 'acceptance' | 'lossUs'> {
  if (body.version !== 3) requireRoute(!('acceptance' in body) && !('lossUs' in body));
  if (!('version' in body) && !('activated' in body)) {
    requireRoute(now - checkpoint <= 20 * 60_000);
    return {};
  }
  const { version, activated } = body;
  requireRoute(typeof activated === 'number' && Number.isSafeInteger(activated) && activated <= now);
  if (version === 3) return emergencyProof(body, checkpoint, activated);
  requireRoute(version === 2);
  // The snapshot must have been recent when selected. A long-lived writer
  // keeps this original cutoff for replay, even as short permissions renew.
  requireRoute(checkpoint <= activated && activated - checkpoint <= 12 * 60_000);
  return { version, activated };
}

function permission(payload: unknown, owner: string, started: number): Permission {
  const body = payload as Record<string, unknown> | null;
  requireRoute(body && body.owner === owner);
  const { writer, epoch, checkpoint, now, until } = body;
  requireRoute(writer === 'atlas' || writer === 'frankfurt');
  requireRoute(typeof epoch === 'number' && Number.isSafeInteger(epoch) && epoch > 0);
  requireRoute(typeof now === 'number' && Number.isSafeInteger(now));
  requireRoute(typeof until === 'number' && Number.isSafeInteger(until) && until > now);
  requireRoute(typeof checkpoint === 'number' && Number.isSafeInteger(checkpoint));
  requireRoute(checkpoint > 0 && checkpoint <= now);
  const activation = activationProof(body, checkpoint, now);
  if (activation.version !== undefined) requireRoute(until - now <= 15_000);
  return { writer, epoch, checkpoint, owner, ...activation, issued: now, expires: started + Math.min(15_000, until - now) };
}

export function sameRoute(a: Route | null, b: Route): boolean {
  return a?.writer === b.writer && a.epoch === b.epoch && a.owner === b.owner && a.checkpoint === b.checkpoint
    && a.version === b.version && a.activated === b.activated
    && a.acceptance === b.acceptance && a.lossUs === b.lossUs;
}

export function permitsTransition(previous: Route | null, next: Route): boolean {
  if (!previous) return true;
  if (previous.owner !== next.owner) return false;
  if (previous.version === 3 && next.epoch > previous.epoch && next.writer !== 'atlas') return false;
  if (previous.version !== undefined && (next.version === undefined || next.activated == null
    || previous.activated == null || next.activated < previous.activated || next.checkpoint < previous.checkpoint)) return false;
  return next.epoch > previous.epoch || sameRoute(previous, next);
}

// A short lease limits stale requests. The two databases must also enforce writer exclusion.
export class AtlasRoute {
  private permit: Permission | null = null;
  private active: Route | null = null;
  private latest: Route | null = null;
  private ready: Route | null = null;
  private token: string | null = null;
  private generation = 0;
  private lastIssued = 0;

  constructor(
    private readonly owner: string | (() => string),
    private readonly origins: Readonly<Record<Writer, string>>,
    private readonly clock = () => Date.now(),
  ) {}

  revoke() {
    this.generation++;
    this.permit = null;
    this.active = null;
    this.ready = null;
    this.token = null;
  }

  resetOwner() {
    this.revoke();
    this.latest = null;
    this.lastIssued = 0;
  }

  accept(payload: unknown, started: number): Route {
    try {
      const owner = typeof this.owner === 'string' ? this.owner : this.owner();
      requireRoute(owner);
      const p = permission(payload, owner, started);
      const now = this.clock();
      requireRoute(now >= started && now < p.expires);
      requireRoute(permitsTransition(this.latest, p));
      if (p.version !== undefined) {
        // A prior response cannot extend a lease when presented as a new poll.
        requireRoute(p.issued > this.lastIssued);
        this.lastIssued = p.issued;
      }
      if (!sameRoute(this.latest, p)) this.revoke();
      const { epoch, writer, checkpoint, version, activated, acceptance, lossUs } = p;
      this.latest = { epoch, writer, owner, checkpoint, ...(version ? { version, activated } : {}),
        ...(version === 3 ? { acceptance, lossUs } : {}) };
      this.permit = p;
      return this.latest;
    } catch (error) {
      this.revoke();
      throw error;
    }
  }

  activate(route: Route, token: string) {
    requireRoute(sameRoute(this.permit, route) && token);
    this.token = token;
    this.active = route;
    this.check(route);
  }

  check(expected: Route) {
    const p = this.permit;
    requireRoute(p && sameRoute(p, expected) && sameRoute(this.active, expected));
    const remaining = p.expires - this.clock();
    requireRoute(remaining > 0 && remaining <= 15_000);
  }

  get confirmedUntil() {
    const p = this.permit;
    return p && sameRoute(this.active, p) && sameRoute(this.ready, p) ? p.expires : null;
  }

  confirm(route: Route) {
    this.check(route);
    this.ready = route;
  }

  transport(writer: Writer, send: typeof fetch = fetch, preview = false): typeof fetch {
    const base = this.origins[writer];
    return createFetchWithTimeout(async (input, init) => {
      const url = typeof input === 'string' ? input : 'url' in input ? input.url : String(input);
      requireRoute(url.startsWith(base + '/'));
      const path = url.slice(base.length);
      const control = writer === (preview ? 'atlas' : 'frankfurt') && path === '/rest/v1/rpc/' + ROUTE_RPC;
      if (preview) {
        requireRoute(writer === 'atlas');
        if (path.startsWith('/auth/v1/')) requireRoute([
          '/auth/v1/user', '/auth/v1/logout?scope=local', '/auth/v1/token?grant_type=refresh_token',
        ].includes(path));
      }
      const opts: RequestInit = { ...init, credentials: 'omit', redirect: 'error' };
      if (control || path.startsWith('/auth/v1/')) return send(input, opts);
      const active = this.active;
      requireRoute(active && active.writer === writer && path.startsWith('/rest/v1/'));
      this.check(active);
      const headers = new Headers(init?.headers);
      requireRoute(headers.get('authorization') === 'Bearer ' + this.token);
      requireRoute(sameRoute(this.ready, active) || bootstrapReads.has(path));
      const generation = this.generation;
      const response = await send(input, opts);
      requireRoute(generation === this.generation);
      this.check(active);
      return response;
    }, 7_000);
  }
}
