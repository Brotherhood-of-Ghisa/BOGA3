export const WORKOUT_WATCH_POLL_MS = 15_000;
/** The lifter's audience poll slows to this while the last response showed no watcher or cheer. */
export const WORKOUT_AUDIENCE_IDLE_POLL_MS = 30_000;
const MAX_WATCH_POLL_MS = 60_000;

type PollResult = 'success' | 'retry' | 'stop';

/** Time each request from the previous completion so slow reads cannot overlap. */
export function createWorkoutWatchPoll(
  read: () => Promise<PollResult>,
  immediate = false,
  /** The wait after a successful read, asked again after every read so a cadence change lands on the next poll. */
  intervalMs: () => number = () => WORKOUT_WATCH_POLL_MS,
) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  let paused = true;
  let stopped = false;
  let pollAfterRead = false;
  let delay = intervalMs();
  let dueAt = Date.now() + (immediate ? 0 : delay);

  function schedule() {
    if (paused || stopped || running || timer !== null) return;
    const remaining = dueAt - Date.now();
    if (remaining <= 0) void tick();
    else timer = setTimeout(() => { timer = null; void tick(); }, remaining);
  }

  async function tick() {
    running = true;
    const result = await read();
    running = false;
    if (result === 'stop') stopped = true;
    delay = result === 'retry' ? Math.min(delay * 2, MAX_WATCH_POLL_MS) : intervalMs();
    // A resume that arrived mid-read asked for a poll at once; that read predates it.
    dueAt = Date.now() + (pollAfterRead ? 0 : delay);
    pollAfterRead = false;
    schedule();
  }

  const pause = () => {
    paused = true;
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  return {
    /** `now` polls at once, for a return to the foreground. */
    resume: (now = false) => {
      paused = false;
      if (now) {
        dueAt = Date.now();
        pollAfterRead = running;
        if (timer !== null) clearTimeout(timer);
        timer = null;
      }
      schedule();
    },
    pause,
    stop: () => { stopped = true; pause(); },
  };
}
