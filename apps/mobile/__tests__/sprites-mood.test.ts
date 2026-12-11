/* eslint-disable import/first */
const mockLoadFacts = jest.fn();
jest.mock('@/src/data/exercise-session-facts', () => ({ loadExerciseSessionFacts: (id: string) => mockLoadFacts(id) }));

import { IDLE_SLEEP_SEC, cardMood, median, oneRmMood, sleepAtMs, timerClip, type CardSpriteInput } from '@/src/sprites/mood';
import { __resetLastActivityForTests, lastActivityLoggedMs, recordActivity } from '@/src/sprites/last-activity';
import { loadRecentBestE1rms } from '@/src/sprites/recent-form';

// `cardMood`: this session's best 1RM against the median of the last six.
describe('oneRmMood', () => {
  it('takes the median of an odd or even sample', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });

  it('bands the ratio to the recent median at +2.5%, ±2.5% and −10%', () => {
    const recent = [100];
    expect(oneRmMood(102.5, recent)).toBe('above');
    expect(oneRmMood(102.4, recent)).toBe('usual');
    expect(oneRmMood(97.5, recent)).toBe('usual');
    expect(oneRmMood(97.4, recent)).toBe('below');
    expect(oneRmMood(90, recent)).toBe('below');
    expect(oneRmMood(89.9, recent)).toBe('way-below');
  });

  it('uses the newest six sessions only', () => {
    // Newest first: six at 100, then old heavy sessions that no longer count.
    expect(oneRmMood(100, [100, 100, 100, 100, 100, 100, 200, 200, 200])).toBe('usual');
    // Fewer than six: the median of what there is.
    expect(oneRmMood(100, [80, 120, 100])).toBe('usual');
  });

  it('is a first time with no earlier 1RM, and the usual with none this session', () => {
    expect(oneRmMood(100, [])).toBe('first');
    expect(oneRmMood(100, [Number.NaN, 0])).toBe('first');
    expect(oneRmMood(null, [100])).toBe('usual');
  });
});

describe('cardMood', () => {
  const base: CardSpriteInput = { doneCount: 0, totalCount: 3, oneRepMaxRecord: false, sessionBestE1rmKg: null, recentBestsKg: [100] };

  it('waits before the first set, or reads the manual the first time', () => {
    expect(cardMood(base)).toBe('waiting');
    expect(cardMood({ ...base, recentBestsKg: null })).toBe('waiting');
    expect(cardMood({ ...base, recentBestsKg: [] })).toBe('first');
  });

  it('plays a rep while sets remain, and the PR on a 1RM record at any point', () => {
    expect(cardMood({ ...base, doneCount: 1, sessionBestE1rmKg: 80 })).toBe('rep');
    expect(cardMood({ ...base, doneCount: 1, oneRepMaxRecord: true })).toBe('pr');
    expect(cardMood({ ...base, doneCount: 3, oneRepMaxRecord: true, sessionBestE1rmKg: 50 })).toBe('pr');
  });

  it('settles on the recent-form mood once every set is done', () => {
    const done = { ...base, doneCount: 3 };
    expect(cardMood({ ...done, sessionBestE1rmKg: 110 })).toBe('above');
    expect(cardMood({ ...done, sessionBestE1rmKg: 100 })).toBe('usual');
    expect(cardMood({ ...done, sessionBestE1rmKg: 95 })).toBe('below');
    expect(cardMood({ ...done, sessionBestE1rmKg: 50 })).toBe('way-below');
    expect(cardMood({ ...done, sessionBestE1rmKg: 50, recentBestsKg: [] })).toBe('first');
    // History still loading: it waits rather than flashing a rep before the mood.
    expect(cardMood({ ...done, recentBestsKg: null })).toBe('waiting');
    // An empty card waits.
    expect(cardMood({ ...base, totalCount: 0 })).toBe('waiting');
  });
});

// [[sprites.sleep]]: when a sprite falls asleep.
describe('sleepAtMs', () => {
  const T = 1_000_000;
  const done = (durationSec: number) => ({ status: 'completed', completedAtMs: T, durationSec }) as const;

  it('sleeps one rest duration after a completed countdown ends', () => {
    expect(sleepAtMs(done(90), T - 90_000)).toBe(T + 90_000);
    expect(sleepAtMs(done(30), null)).toBe(T + 30_000);
    // Exactly at the boundary is asleep, one second before it is not.
    const at = sleepAtMs(done(90), T - 90_000)!;
    expect(T + 90_000 >= at).toBe(true);
    expect(T + 89_000 >= at).toBe(false);
  });

  it('never sleeps while a countdown runs, whatever the last activity', () => {
    expect(sleepAtMs({ status: 'running' }, null)).toBeNull();
    expect(sleepAtMs({ status: 'running' }, T - 10 * 60_000)).toBeNull();
  });

  it('sleeps 300 s after the last set or wake with no countdown', () => {
    expect(IDLE_SLEEP_SEC).toBe(300);
    expect(sleepAtMs(null, T)).toBe(T + 300_000);
    expect(sleepAtMs(null, null)).toBeNull();
    expect(T + 299_000 >= sleepAtMs(null, T)!).toBe(false);
    expect(T + 300_000 >= sleepAtMs(null, T)!).toBe(true);
  });

  it('lets a wake after the countdown ended hold off its sleep and restart the 300 s clock', () => {
    // Activity before the end (the set that started the rest) does not.
    expect(sleepAtMs(done(90), T - 1)).toBe(T + 90_000);
    expect(sleepAtMs(done(90), T)).toBe(T + 90_000);
    expect(sleepAtMs(done(90), T + 1_000)).toBe(T + 301_000);
    expect(sleepAtMs(done(600), T + 5_000)).toBe(T + 305_000);
  });
});

// The timer's sprite states.
describe('timerClip', () => {
  const rest = (remainingSec: number, overSec = 0, status: 'running' | 'completed' = 'running', durationSec = 90) =>
    timerClip({ mode: 'rest', status, remainingSec, overSec, durationSec });

  it('rests, gets ready in the last 10 s, taps a foot when over, sleeps one rest duration later', () => {
    expect(rest(11)).toEqual({ clip: 'resting', key: 'resting' });
    expect(rest(10).clip).toBe('ready');
    expect(rest(0, 0, 'completed').clip).toBe('over');
    expect(rest(0, 89, 'completed').clip).toBe('over');
    expect(rest(0, 90, 'completed').clip).toBe('asleep');
  });

  it('follows the rest length, not a fixed minute', () => {
    expect(rest(0, 60, 'completed', 180).clip).toBe('over');
    expect(rest(0, 179, 'completed', 180).clip).toBe('over');
    expect(rest(0, 180, 'completed', 180).clip).toBe('asleep');
    expect(rest(0, 29, 'completed', 30).clip).toBe('over');
    expect(rest(0, 30, 'completed', 30).clip).toBe('asleep');
  });

  it('readies during preparation, does a rep each round and rests while paused', () => {
    expect(timerClip({ mode: 'repeating', status: 'preparing', round: 0 })).toEqual({ clip: 'ready', key: 'ready' });
    expect(timerClip({ mode: 'repeating', status: 'running', round: 3 })).toEqual({ clip: 'round', key: 'round-3' });
    expect(timerClip({ mode: 'repeating', status: 'running', round: 4 }).key).toBe('round-4');
    expect(timerClip({ mode: 'repeating', status: 'paused', round: 4 }).clip).toBe('resting');
  });
});

describe('loadRecentBestE1rms', () => {
  beforeEach(() => mockLoadFacts.mockReset());

  it('takes each exercise\'s newest six best 1RMs, skipping sessions without one', async () => {
    mockLoadFacts.mockImplementation(async (id: string) => (id === 'squat'
      ? [10, 20, null, 30, 40, 50, 60, 70, 80].map((bestE1rmKg) => ({ bestE1rmKg }))
      : []));
    const bests = await loadRecentBestE1rms(['squat', 'front']);
    expect(bests.get('squat')).toEqual([80, 70, 60, 50, 40, 30]);
    expect(bests.get('front')).toEqual([]);
    expect(mockLoadFacts).toHaveBeenCalledTimes(2);
  });
});

describe('the last activity', () => {
  it('is kept per session for the app run and ignores no session', () => {
    __resetLastActivityForTests();
    expect(lastActivityLoggedMs('s1')).toBeNull();
    recordActivity('s1', 5);
    recordActivity('s2', 9);
    recordActivity(null, 1);
    expect(lastActivityLoggedMs('s1')).toBe(5);
    expect(lastActivityLoggedMs('s2')).toBe(9);
    expect(lastActivityLoggedMs(null)).toBeNull();
    recordActivity('s1', 7);
    expect(lastActivityLoggedMs('s1')).toBe(7);
    __resetLastActivityForTests();
    expect(lastActivityLoggedMs('s1')).toBeNull();
  });
});
