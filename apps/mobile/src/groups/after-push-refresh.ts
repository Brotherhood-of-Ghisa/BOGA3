import { getLastRowsPushedAtMs, subscribeToRowsPushed } from '@/src/sync/push-signal';

/** Give the evaluator time to process the pushed rows. */
export const GROUP_RESOURCE_AFTER_PUSH_REFRESH_MS = 3_000;
export const GROUP_RESOURCE_AFTER_PUSH_MIN_INTERVAL_MS = 30_000;

type Resource = {
  listeners: Set<() => void>;
  lastRefreshAt: number;
  firstPushAt: number | null;
  pendingAt: number | null;
};

const resources = new Map<string, Resource>();
let timer: ReturnType<typeof setTimeout> | null = null;
let unsubscribeFromPush: (() => void) | null = null;

function schedule(): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  const now = Date.now();
  let next = Infinity;
  for (const [key, resource] of resources) {
    if (resource.listeners.size === 0 && now >= resource.lastRefreshAt + GROUP_RESOURCE_AFTER_PUSH_MIN_INTERVAL_MS) {
      resources.delete(key);
    } else if (resource.pendingAt !== null) {
      next = Math.min(next, resource.pendingAt);
    }
  }
  if (Number.isFinite(next)) timer = setTimeout(fire, Math.max(0, next - now));
}

function fire(): void {
  timer = null;
  const now = Date.now();
  for (const resource of resources.values()) {
    if (resource.pendingAt === null || resource.pendingAt > now) continue;
    resource.pendingAt = null;
    resource.firstPushAt = null;
    resource.lastRefreshAt = now;
    // A resource can have multiple mounts during navigation. One refresh is enough.
    const [refresh] = resource.listeners;
    refresh?.();
  }
  schedule();
}

function queue(resource: Resource, pushedAt: number): void {
  resource.firstPushAt ??= pushedAt;
  const readyAt = Math.min(pushedAt + GROUP_RESOURCE_AFTER_PUSH_REFRESH_MS,
    resource.firstPushAt + GROUP_RESOURCE_AFTER_PUSH_MIN_INTERVAL_MS);
  resource.pendingAt = Math.max(readyAt,
    resource.lastRefreshAt + GROUP_RESOURCE_AFTER_PUSH_MIN_INTERVAL_MS);
}

/** Focused consumers opt in with an account-scoped resource key. */
export function subscribeToAfterPushRefresh(key: string, listener: () => void): () => void {
  const resource = resources.get(key) ?? {
    listeners: new Set(), lastRefreshAt: -Infinity, firstPushAt: null, pendingAt: null,
  };
  resources.set(key, resource);
  resource.listeners.add(listener);
  if (unsubscribeFromPush === null) {
    unsubscribeFromPush = subscribeToRowsPushed(() => {
      const pushedAt = Date.now();
      for (const entry of resources.values()) if (entry.listeners.size > 0) queue(entry, pushedAt);
      schedule();
    });
  }
  const lastPush = getLastRowsPushedAtMs();
  if (resource.pendingAt === null && lastPush !== null && lastPush + GROUP_RESOURCE_AFTER_PUSH_REFRESH_MS > Date.now()) {
    queue(resource, lastPush);
    schedule();
  }
  return () => {
    resource.listeners.delete(listener);
    if (resource.listeners.size === 0) {
      resource.pendingAt = null;
      resource.firstPushAt = null;
    }
    if (![...resources.values()].some(entry => entry.listeners.size > 0)) {
      unsubscribeFromPush?.();
      unsubscribeFromPush = null;
    }
    schedule();
  };
}

export function __resetAfterPushRefreshForTests(): void {
  resources.clear();
  schedule();
  unsubscribeFromPush?.();
  unsubscribeFromPush = null;
}
