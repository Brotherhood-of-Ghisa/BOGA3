export const WORKOUT_WATCH_POLL_MS = 15_000;
const MAX_WATCH_POLL_MS = 60_000;

type PollResult = 'success' | 'retry' | 'stop';

/** Time each request from the previous completion so slow reads cannot overlap. */
export function createWorkoutWatchPoll(read: () => Promise<PollResult>, immediate = false) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  let paused = true;
  let stopped = false;
  let delay = WORKOUT_WATCH_POLL_MS;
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
    delay = result === 'retry' ? Math.min(delay * 2, MAX_WATCH_POLL_MS) : WORKOUT_WATCH_POLL_MS;
    dueAt = Date.now() + delay;
    schedule();
  }

  const pause = () => {
    paused = true;
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  return {
    resume: () => { paused = false; schedule(); },
    pause,
    stop: () => { stopped = true; pause(); },
  };
}
