import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import { Alert, AppState, Platform } from 'react-native';

import type { RecoveryProfile } from '@/src/config/atlas';
import { AtlasRoute, requireRoute, ROUTE_RPC, sameRoute, type Route, type Writer } from './atlas-route';
import { previewSession } from './preview-session';
import { BackendStatus } from '@/src/connectivity/backend-status';
import { createFetchWithTimeout } from './fetch-with-timeout';
import { getAuthStorageAdapter } from './storage';

function promptPassword(email: string, destination = 'Frankfurt'): Promise<string | null> {
  return new Promise(resolve => {
    if (Platform.OS !== 'ios') return resolve(null);
    Alert.prompt('Connect ' + destination, 'Enter the ' + destination + ' password for ' + email + '.', [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(null) },
      { text: 'Connect', onPress: value => resolve(value || null) },
    ], 'secure-text');
  });
}

function client(origin: string, key: string, storageKey: string, transport: typeof fetch, batch?: string) {
  return createClient(origin, key, {
    auth: {
      storageKey, storage: getAuthStorageAdapter(), persistSession: true,
      autoRefreshToken: false, detectSessionInUrl: false,
    },
    global: { fetch: transport, headers: { ...(batch ? { 'x-boga-preview': batch } : {}), 'x-boga-sync-protocol': '8', 'x-boga-incognito-sync': '1' } },
  });
}

function allowCoachCall(path: string, method: string) {
  if (path === '/rest/v1/rpc/coach_handoff' || path === '/rest/v1/rpc/coach_ticket') return method === 'POST';
  if (path === '/auth/v1/user/oauth/grants') return method === 'GET' || method === 'DELETE';
  if (path === '/auth/v1/token' || path === '/auth/v1/logout') return method === 'POST';
  if (path === '/auth/v1/user' || path === '/rest/v1/agent_access_audit') return method === 'GET';
  return /^\/rest\/v1\/agent_(plan|workout)_permissions$/.test(path)
    && (method === 'GET' || method === 'POST');
}

export class AtlasRecovery {
  readonly status: BackendStatus;
  private controls?: SupabaseClient;
  private connecting?: Promise<SupabaseClient>;
  private readonly gate: AtlasRoute;
  private readonly clients: { atlas: SupabaseClient; frankfurt?: SupabaseClient };
  private selected: Route | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;
  private generation = 0;
  private refreshing: Promise<Route> | null = null;
  private prompted = false;
  private promptedReturn?: number;
  private signingOut = false;
  private deviceOwner: string;
  private cleanInstall = false;
  private validatedToken: string | undefined;
  onSwitch?: (client: SupabaseClient, session: Session) => void;

  constructor(private readonly config: RecoveryProfile, key: string, private readonly storageKey: string) {
    this.deviceOwner = config.owner;
    this.status = new BackendStatus(() => this.deviceOwner);
    this.gate = new AtlasRoute(() => this.deviceOwner, config.origins);
    const atlas = client(config.origins.atlas, key, storageKey, this.gate.transport('atlas', fetch, !!config.preview), config.preview?.batch);
    this.clients = {
      atlas,
      // Preview has one application endpoint. Never initialize a standby session.
      ...(!config.preview && { frankfurt: client(config.origins.frankfurt, config.drKey, storageKey + '-frankfurt', this.gate.transport('frankfurt')) }),
    };
  }

  private endpoint(writer: Writer) {
    const selected = this.clients[writer];
    requireRoute(selected);
    return selected;
  }

  get current() {
    return this.endpoint(this.selected?.writer ?? 'atlas');
  }

  // Instantiate only when the user opens Connected Agents or uses handoff.
  // A Cloud grant session never shares storage or a bearer with either writer.
  coachControls() {
    this.connecting ??= this.verifyControls().finally(() => { this.connecting = undefined; });
    return this.connecting;
  }

  coachWriter(owner: string) {
    const route = this.selected;
    requireRoute(this.reusesDeviceData && route && route.owner === owner && this.gate.confirmedUntil);
    this.gate.check(route);
    return { p_writer: route.writer, p_epoch: route.epoch };
  }

  private controlTransport(origin: string) {
    return createFetchWithTimeout(async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : 'url' in input ? input.url : String(input));
      const method = init?.method?.toUpperCase() ?? 'GET';
      requireRoute(url.origin === origin && allowCoachCall(url.pathname, method));
      requireRoute(!this.signingOut || url.pathname === '/auth/v1/logout');
      return fetch(input, { ...init, redirect: 'error', credentials: 'omit' });
    });
  }

  private async verifyControls() {
    const issuer = this.config.issuer;
    const generation = this.generation;
    requireRoute(this.reusesDeviceData && issuer && !this.signingOut && !!this.deviceOwner);
    const active = this.current;
    const primary = await active.auth.getUser();
    const user = primary.data.user;
    requireRoute(!primary.error && user?.id === this.deviceOwner && !!user.email && generation === this.generation);
    this.controls ??= client(issuer.url, issuer.key, this.storageKey + '-coach', this.controlTransport(issuer.url));
    const controls = this.controls;
    const stored = await controls.auth.getSession();
    requireRoute(!stored.error && generation === this.generation);
    if (!stored.data.session) {
      const password = await promptPassword(user.email, 'BoGa Cloud');
      requireRoute(password && generation === this.generation);
      const login = await controls.auth.signInWithPassword({ email: user.email, password });
      requireRoute(!login.error && !!login.data.session);
    }
    const result = await controls.auth.getUser();
    if (result.error || result.data.user?.id !== user.id || result.data.user.email !== user.email ||
        generation !== this.generation || active !== this.current) {
      await controls.auth.signOut({ scope: 'local' });
      throw new Error('Unable to verify the connected agent account.');
    }
    return controls;
  }

  async signInPreview(email: string, password: string) {
    const generation = this.generation;
    requireRoute(this.config.preview && !this.signingOut && (this.deviceOwner || this.cleanInstall));
    const tokens = await previewSession(email, password, this.deviceOwner);
    requireRoute(generation === this.generation && !this.signingOut);
    return this.clients.atlas.auth.setSession(tokens);
  }

  atlasPasswordClient() {
    if (this.current !== this.clients.atlas) throw new Error('Reopen BoGa to sign in to Atlas.');
    return this.clients.atlas;
  }

  get bindsLocalOwner() {
    return this.reusesDeviceData || !!this.config.preview;
  }

  get reusesDeviceData() {
    return !!this.config.reuseLocalData;
  }

  // Called under the local sync lock, before publishing an authenticated account.
  bindDevice(owner: string | null, empty: boolean) {
    requireRoute(this.bindsLocalOwner && (owner || empty));
    requireRoute(!this.deviceOwner || owner === this.deviceOwner);
    this.deviceOwner = owner ?? '';
    this.cleanInstall = !owner && empty;
  }

  acceptPrimary(s: Session | null) {
    if (this.cleanInstall && !this.deviceOwner && s?.user.id && s.user.email && this.admits(s.user)) {
      this.deviceOwner = s.user.id;
      this.cleanInstall = false;
    }
  }

  private admits(user: Session['user']) {
    if (!this.config.preview) return true;
    return user.app_metadata?.preview_batch === this.config.preview.batch
      && user.app_metadata.preview_mode === 'exercise';
  }

  owner(s: Session | null): s is Session {
    return !!this.deviceOwner && s?.user?.id === this.deviceOwner && !!s.user.email
      && this.admits(s.user) && (this.bindsLocalOwner || s.user.email === this.config.email);
  }

  previewAccess(owner: string | null) {
    const remaining = (this.gate.confirmedUntil ?? 0) - Date.now();
    return !!this.config.preview && !!owner && owner === this.deviceOwner && !!this.validatedToken
      && remaining > 0 && remaining <= 15_000;
  }

  async enrol() {
    if (this.config.preview || this.prompted || AppState.currentState === 'background') return;
    const generation = this.generation;
    const { atlas } = this.clients;
    const frankfurt = this.endpoint('frankfurt');
    const secondary = await frankfurt.auth.getSession();
    if (secondary.error || secondary.data.session) return;
    const primary = await atlas.auth.getSession();
    if (!this.owner(primary.data.session)) return;
    const verified = await atlas.auth.getUser();
    const email = primary.data.session.user.email;
    if (!email || verified.error || verified.data.user?.id !== this.deviceOwner || verified.data.user.email !== email || !this.admits(verified.data.user)) return;
    if (this.prompted || generation !== this.generation) return;
    this.prompted = true;
    const password = await promptPassword(email);
    if (!password || generation !== this.generation) return;
    const result = await frankfurt.auth.signInWithPassword({ email, password });
    if (generation !== this.generation || !this.owner(result.data.session)) {
      await frankfurt.auth.signOut({ scope: 'local' });
      if (generation === this.generation) Alert.alert('Could not connect Frankfurt', 'Reopen BoGa to try again.');
      return;
    }
    await this.refresh();
  }

  private async poll(generation: number) {
    requireRoute(!this.signingOut);
    const started = Date.now();
    const controller = this.endpoint(this.config.preview ? 'atlas' : 'frankfurt');
    const auth = await controller.auth.getSession();
    requireRoute(!auth.error && this.owner(auth.data.session));
    const response = await controller.schema('app_public').rpc(ROUTE_RPC, {});
    requireRoute(!response.error && generation === this.generation);
    if (this.config.preview) {
      requireRoute(response.data?.preview_batch === this.config.preview.batch
        && response.data.writer === 'atlas' && response.data.version === 2);
    }
    if (this.bindsLocalOwner) requireRoute(response.data?.version === 2 || response.data?.version === 3);
    const route = this.gate.accept(response.data, started);
    const expires = this.gate.confirmedUntil;
    if (expires) this.status.verified(route.writer, expires);
    else this.status.pending();
    return route;
  }

  private refresh() {
    if (this.refreshing) return this.refreshing;
    const generation = this.generation;
    this.refreshing = this.poll(generation).catch((err: unknown) => {
      if (generation === this.generation) {
        this.gate.revoke();
        this.status.unavailable();
      }
      throw err;
    }).finally(() => {
      if (generation === this.generation) this.refreshing = null;
    });
    return this.refreshing;
  }

  watch(nudge: () => void) {
    if (this.timer !== undefined) return;
    this.timer = setInterval(() => {
      if (AppState.currentState !== 'active') return;
      void this.refresh().then(route => {
        if (!sameRoute(this.selected, route) || !this.validatedToken) nudge();
        else this.gate.check(route);
      }).catch(() => {
        // A recovery cycle will retry through the existing scheduler. Never guess a writer.
        this.validatedToken = undefined;
      });
    }, 5_000);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = undefined;
    this.invalidate();
  }

  private invalidate() {
    this.generation++;
    this.refreshing = null;
    this.validatedToken = undefined;
    this.gate.revoke();
    this.status.reset();
  }

  // Called while holding the same lock as sync and account wipes. Polling never switches clients.
  async select() {
    const generation = this.generation;
    try {
      return await this.selectVerified(generation);
    } catch (error) {
      if (generation === this.generation) {
        this.gate.revoke();
        this.status.unavailable();
        this.validatedToken = undefined;
      }
      throw error;
    }
  }

  // A new Atlas has no sessions from the lost installation. Never transfer
  // a Frankfurt token. Verify the enrolled identity before requesting a new
  // Atlas login, then fetch a fresh decision before using that credential.
  private async reconnectAtlas(route: Route, generation: number) {
    requireRoute(this.selected?.writer === 'frankfurt' && route.writer === 'atlas' &&
      route.epoch > this.selected.epoch && this.promptedReturn !== route.epoch &&
      generation === this.generation && AppState.currentState !== 'background');
    const { atlas } = this.clients;
    const frankfurt = this.endpoint('frankfurt');
    const verified = await frankfurt.auth.getUser();
    const email = verified.data.user?.email;
    requireRoute(!verified.error && verified.data.user?.id === route.owner && this.admits(verified.data.user) && email && generation === this.generation);
    this.promptedReturn = route.epoch;
    const password = await promptPassword(email, 'Atlas');
    requireRoute(password && generation === this.generation && sameRoute(route, await this.refresh()));
    const login = await atlas.auth.signInWithPassword({ email, password });
    if (login.error || !this.owner(login.data.session) || login.data.session.user.email !== email ||
        generation !== this.generation) {
      await atlas.auth.signOut({ scope: 'local' });
      if (generation === this.generation) Alert.alert('Could not connect Atlas', 'Reopen BoGa to try again.');
      throw new Error('Unable to verify the replacement account.');
    }
    return login.data.session;
  }

  private async verifiedSession(route: Route, generation: number) {
    const next = this.endpoint(route.writer);
    const { data, error } = await next.auth.getSession();
    let session = data.session;
    if (!session && (!error || error.status === 400 || error.status === 401 || error.status === 403)) {
      session = await this.reconnectAtlas(route, generation);
    }
    requireRoute(this.owner(session));
    if (this.validatedToken === session.access_token && sameRoute(this.selected, route)) return session;
    let verified = await next.auth.getUser();
    if (verified.error && [401, 403].includes(verified.error.status ?? 0)) {
      session = await this.reconnectAtlas(route, generation);
      verified = await next.auth.getUser();
    }
    requireRoute(!verified.error && verified.data.user?.id === route.owner && verified.data.user.email === session.user.email && this.admits(verified.data.user));
    return session;
  }

  private async selectVerified(generation: number) {
    const route = await this.refresh();
    const next = this.endpoint(route.writer);
    const session = await this.verifiedSession(route, generation);
    requireRoute(generation === this.generation);
    this.gate.activate(route, session.access_token);
    const changed = this.current !== next;
    this.selected = route;
    this.validatedToken = session.access_token;
    if (changed) this.onSwitch?.(next, session);
    return route;
  }

  assertCurrent(route: Route) {
    this.gate.check(route);
  }

  confirm(route: Route, previous?: Writer) {
    this.gate.confirm(route);
    this.status.verified(route.writer, this.gate.confirmedUntil!, previous);
  }

  private async clearPair() {
    const keys = [this.storageKey, this.storageKey + '-frankfurt'];
    if (this.config.issuer) keys.push(this.storageKey + '-coach');
    const store = getAuthStorageAdapter();
    const removed = await Promise.allSettled(keys.map(async key => store.removeItem(key)));
    for (const result of removed) if (result.status === 'rejected') throw result.reason;
  }

  async signOutBoth(wipePreview?: () => Promise<void>) {
    this.signingOut = true;
    this.invalidate();
    try {
      // The SDKs clear their own local session even on remote revocation failure.
      // Wait for all before allowing another route poll or reporting an error.
      const results = await Promise.allSettled(
        Object.values(this.clients).concat(this.controls ?? []).map(async c => c.auth.signOut({ scope: 'local' })),
      );
      // An expired session can make the SDK return early before local removal.
      await this.clearPair();
      for (const result of results) {
        if (result.status === 'rejected') throw result.reason;
        if (result.value.error) return result.value;
      }
      if (this.config.preview && wipePreview) {
        // Stay locked until both the session and this owner's local rows are gone.
        await wipePreview();
        this.gate.resetOwner();
        this.deviceOwner = '';
        this.cleanInstall = true;
      }
      return { error: null };
    } finally {
      this.invalidate();
      this.selected = null;
      this.prompted = false;
      this.promptedReturn = undefined;
      this.signingOut = false;
    }
  }
}
