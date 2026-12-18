// Only the issuer sees OAuth credentials. The two data servers receive
// independent, single-use requests over TLS. No incoming headers are relayed.
export type Writer = 'atlas' | 'frankfurt';
export type Decision = { writer: Writer; epoch: number };
export type Grant = {
  userId: string; clientId: string; grantedAt: string; expiresAt: number; scopes: string[];
};
type Target = { origin: string; key: string };
export type Broker = { role: 'issuer'; atlas: Target; frankfurt: Target };
export type Receiver = { role: Writer; key: string };
export type Routing = Broker | Receiver;
export type Permissions = { plan: boolean; edit: boolean; workout: boolean };
export type Operation = Decision & Grant & {
  permissions: Permissions;
  requestId: string; method: string; path: string; body: string;
  idempotency: string | null; contentType: string | null;
};
type Challenge = Decision & { userId: string };
type Reservation = { issued: number; version: number; permissions: Permissions };
export type Reserve = (operation: Operation, nonce: string) => Promise<Reservation>;
type Frame = {
  challenge?: Challenge; version?: number;
  audience: Writer; nonce: string; issued: number; operation: Operation | null;
};
type Accepted = { frame: Frame; operation: Operation };
const encoder = new TextEncoder();
const lifetime = 8000;
const suffix = '/functions/v1/agent-api/internal';
const decoder = new TextDecoder('utf-8', { fatal: true });
const writer = (s: unknown): s is Writer => s === 'atlas' || s === 'frankfurt';

function requireValid(condition: unknown): asserts condition {
  if (!condition) throw new Error('Coach route unavailable');
}

function checkKey(key: string) {
  requireValid(typeof key === 'string' && /^[0-9a-f]{64}$/.test(key));
}

export function routing(raw: string | undefined): Routing | null {
  if (raw === undefined) return null;
  const value = JSON.parse(raw);
  if (value.role === 'issuer') {
    const { atlas, frankfurt } = value;
    checkKey(atlas.key);
    checkKey(frankfurt.key);
    requireValid(atlas.key !== frankfurt.key &&
      /^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.ts\.net:10000$/.test(atlas.origin) &&
      /^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(frankfurt.origin));
  } else {
    requireValid(writer(value.role));
    checkKey(value.key);
  }
  return value;
}

function validDecision(value: Decision) {
  requireValid(writer(value.writer) && Number.isSafeInteger(value.epoch) && value.epoch > 0);
}
function fresh(frame: Frame) {
  const age = Date.now() - frame.issued;
  requireValid(Number.isSafeInteger(frame.issued) && age >= -1500 && age < lifetime);
  if (frame.operation) requireValid(frame.operation.expiresAt * 1000 > Date.now());
}
function macKey(secret: string) {
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign','verify']);
}

async function send(config: Broker, operation: Operation | null, signal: AbortSignal,
  options?: { challenge?: Challenge; nonce?: string; reservation?: Reservation }) {
  const audience = operation?.writer ?? options?.challenge?.writer ?? 'frankfurt';
  const target = config[audience];
  const frame: Frame = {
    audience, nonce: options?.nonce ?? crypto.randomUUID(), issued: options?.reservation?.issued ?? Date.now(),
    version: options?.reservation?.version, challenge: options?.challenge, operation,
  };
  fresh(frame);
  const body = JSON.stringify(frame);
  const signature = await crypto.subtle.sign('HMAC', await macKey(target.key), encoder.encode(body));
  const response = await fetch(target.origin + suffix, {
    method: 'POST', body, signal, redirect: 'error', cache: 'no-store',
    headers: { 'content-type': 'application/json', 'x-boga-proof': btoa(String.fromCharCode(...new Uint8Array(signature))) },
  });
  fresh(frame);
  requireValid(response.headers.get('x-boga-reply') === frame.nonce &&
    response.headers.get('content-type')?.startsWith('application/json'));
  return response;
}

async function locate(config: Broker, signal: AbortSignal): Promise<Decision> {
  const response = await send(config, null, signal);
  requireValid(response.status === 200);
  const route: Decision = await response.json();
  validDecision(route);
  return route;
}

export async function forward(config: Broker, request: Request, agent: Grant & { permissions: Permissions }, requestId: string, path: string, reserve: Reserve) {
  const signal = AbortSignal.timeout(lifetime);
  const body = decoder.decode(await readBytes(request, 65536));
  requireValid((request.headers.get('idempotency-key')?.length ?? 0) <= 512);
  requireValid((request.headers.get('content-type')?.length ?? 0) <= 256);
  requireValid(path.startsWith('/v1/agent/') && path.length <= 8192);
  const { writer, epoch } = await locate(config, signal);
  const challenge = { writer, epoch, userId: agent.userId };
  const start = await send(config, null, signal, { challenge });
  requireValid(start.status === 200);
  const nonce = await start.json();
  requireValid(typeof nonce === 'string' && /^[0-9a-f-]{36}$/.test(nonce));
  const operation: Operation = {
    writer, epoch, requestId, path, permissions: agent.permissions, method: request.method, body,
    idempotency: request.headers.get('idempotency-key'), contentType: request.headers.get('content-type'),
    userId: agent.userId, clientId: agent.clientId, grantedAt: agent.grantedAt,
    scopes: agent.scopes, expiresAt: agent.expiresAt,
  };
  // A successful standalone RPC response is the commit boundary. Never mint
  // another timestamp or dispatch on a timeout, even with a cached grant.
  const reservation = await reserve(operation, nonce);
  requireValid(!signal.aborted && Number.isSafeInteger(reservation.version) && reservation.version > 0 &&
    (['plan', 'edit', 'workout'] as const).every(k => reservation.permissions[k] === agent.permissions[k]));
  const response = await send(config, operation, signal, { nonce, reservation });
  const result = decoder.decode(await readBytes(response, 262144));
  const after = await locate(config, signal);
  requireValid(!signal.aborted && agent.expiresAt * 1000 > Date.now() && after.writer === writer && after.epoch === epoch);
  // Strip internal proof and all other upstream headers.
  const headers = new Headers({ 'content-type': 'application/json', 'cache-control': 'no-store', 'x-request-id': requestId });
  const retry = response.headers.get('retry-after');
  if (retry && /^\d{1,5}$/.test(retry)) headers.set('retry-after', retry);
  return new Response(result, { status: response.status, headers });
}

async function readBytes(request: Request | Response, limit: number) {
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const bytes = new Uint8Array(limit);
  let pos = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (pos + value.length > bytes.length) {
      void reader.cancel().catch(() => undefined);
      throw new Error('Coach message too large');
    }
    bytes.set(value, pos);
    pos += value.length;
  }
  return bytes.subarray(0, pos);
}

async function verify(config: Receiver, request: Request): Promise<Frame> {
  const signature = request.headers.get('x-boga-proof');
  requireValid(request.method === 'POST' && signature?.length === 44 && !request.headers.has('idempotency-key'));
  const url = new URL(request.url);
  requireValid((url.pathname === suffix || url.pathname === '/agent-api/internal') && !url.search);
  const raw = await readBytes(request, 160 * 1024);
  const proof = Uint8Array.from(atob(signature), ch => ch.charCodeAt(0));
  requireValid(await crypto.subtle.verify('HMAC', await macKey(config.key), proof, raw));
  const frame: Frame = JSON.parse(decoder.decode(raw));
  requireValid(frame.audience === config.role && /^[a-f0-9-]{36}$/.test(frame.nonce));
  fresh(frame);
  return frame;
}

export type Controls = {
  locate(): Promise<Decision>;
  challenge(target: Challenge): Promise<string>;
  gate(call: Accepted, finish: boolean): Promise<boolean>;
  dispatch(request: Request, agent: Grant, nonce: string): Promise<Response>;
};

async function execute(call: Accepted, controls: Controls) {
  const op = call.operation;
  validDecision(op);
  requireValid(Number.isSafeInteger(call.frame.version) && Number(call.frame.version) > 0);
  requireValid(op.writer === call.frame.audience && op.path.startsWith('/v1/agent/'));
  const headers = new Headers({ 'x-request-id': op.requestId });
  if (op.contentType !== null) headers.set('content-type', op.contentType);
  if (op.idempotency !== null) headers.set('idempotency-key', op.idempotency);
  const req = new Request('https://internal.invalid' + op.path, {
    headers, method: op.method, body: op.body || undefined,
  });
  requireValid(await controls.gate(call, false));
  fresh(call.frame);
  const response = await controls.dispatch(req, op, call.frame.nonce);
  requireValid(await controls.gate(call, true));
  fresh(call.frame);
  return response;
}

export async function receive(config: Receiver, request: Request, controls: Controls) {
  const frame = await verify(config, request);
  let response: Response;
  if (frame.challenge) {
    validDecision(frame.challenge);
    requireValid(frame.operation === null && frame.challenge.writer === config.role);
    response = Response.json(await controls.challenge(frame.challenge), { headers: { 'cache-control': 'no-store' } });
  } else if (frame.operation === null) {
    requireValid(config.role === 'frankfurt');
    const { writer, epoch } = await controls.locate();
    validDecision({ writer, epoch });
    response = Response.json({ writer, epoch }, { headers: { 'cache-control': 'no-store' } });
  } else {
    response = await execute({ frame, operation: frame.operation }, controls);
  }
  fresh(frame);
  response.headers.set('x-boga-reply', frame.nonce);
  return response;
}
