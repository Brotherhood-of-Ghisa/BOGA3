import type { Writer } from '@/src/auth/atlas-route';
import { logEvent } from '@/src/logging/logEvent';

export const BACKEND_NAME = { atlas: 'Atlas NAS', frankfurt: 'Frankfurt' } as const;
export type BackendEvent =
  | { change: 'paused' | 'resumed' | 'switched'; backend: Writer }
  | { change: 'recovered'; backend: 'frankfurt'; count: number };

export function recordBackendEvent(userId: string, event: BackendEvent) {
  void logEvent({ level: 'info', source: 'sync', event: 'sync.backend', userId, context: event });
}

type Status = {
  active: Writer | null;
  verifiedAt: number | null;
  expires: number;
  switchedAt: number | null;
};

const initial: Status = { active: null, verifiedAt: null, expires: 0, switchedAt: null };

// Observe confirmed permissions only. This display state never authorizes a request.
export class BackendStatus {
  private snapshot = initial;
  private last: Writer | null = null;
  private paused = false;
  private listeners = new Set<() => void>();
  private expiry?: ReturnType<typeof setTimeout>;

  constructor(private readonly account: string | (() => string)) {}

  get owner() {
    return typeof this.account === 'string' ? this.account : this.account();
  }

  getSnapshot = () => this.snapshot;
  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => { this.listeners.delete(notify); };
  };

  private publish(next: Status) {
    clearTimeout(this.expiry);
    this.snapshot = next;
    for (const notify of this.listeners) notify();
  }

  reset() {
    this.last = null;
    this.paused = false;
    this.publish(initial);
  }

  pending() {
    if (this.snapshot.active) this.publish({ ...this.snapshot, active: null, expires: 0 });
  }

  unavailable() {
    this.pending();
    if (this.last && !this.paused) {
      this.paused = true;
      recordBackendEvent(this.owner, { change: 'paused', backend: this.last });
    }
  }

  verified(backend: Writer, expires: number, previous?: Writer) {
    const now = Date.now();
    if (expires <= now) return this.unavailable();
    const from = this.last ?? previous;
    const switched = from != null && from !== backend;
    if (switched || this.paused) {
      recordBackendEvent(this.owner, { change: switched ? 'switched' : 'resumed', backend });
    }
    this.paused = false;
    this.last = backend;
    this.publish({ active: backend, verifiedAt: now, expires, switchedAt: switched ? now : this.snapshot.switchedAt });
    this.expiry = setTimeout(() => this.unavailable(), expires - now);
  }
}
