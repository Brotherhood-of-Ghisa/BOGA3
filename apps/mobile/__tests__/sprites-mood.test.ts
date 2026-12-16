import {
  IDLE_SLEEP_SEC, cardOutcome, oneRmTier, setOutcome, sleepAtMs, tierOutcome, timerClip, type CardSpriteInput,
} from '@/src/sprites/mood';
import { __resetLastActivityForTests, lastActivityLoggedMs, recordActivity } from '@/src/sprites/last-activity';

// [[sprites.workout-reactions]]: a working-set 1RM's tier against the 1RM record before the session.
describe('oneRmTier', () => {
  it('is Great above the record, then bands at -5%, -15% and -25%', () => {
    expect(oneRmTier(100.1, 100)).toBe('great');
    expect(oneRmTier(100, 100)).toBe('good');
    expect(oneRmTier(95, 100)).toBe('good');
    expect(oneRmTier(94.9, 100)).toBe('off');
    expect(oneRmTier(85, 100)).toBe('off');
    expect(oneRmTier(84.9, 100)).toBe('rough');
    expect(oneRmTier(75, 100)).toBe('rough');
    expect(oneRmTier(74.9, 100)).toBe('very-rough');
    expect(oneRmTier(10, 100)).toBe('very-rough');
  });

  it('has no tier without a record (a first time) or without a working-set 1RM', () => {
    expect(oneRmTier(100, null)).toBeNull();
    expect(oneRmTier(100, 0)).toBeNull();
    expect(oneRmTier(100, Number.NaN)).toBeNull();
    expect(oneRmTier(null, 100)).toBeNull();
    expect(oneRmTier(0, 100)).toBeNull();
  });
});

describe('tierOutcome', () => {
  it('celebrates Great and Good, plays Tough Day for Rough and Very rough, and nothing for Off or no tier', () => {
    expect(tierOutcome('great')).toBe('celebration');
    expect(tierOutcome('good')).toBe('celebration');
    expect(tierOutcome('off')).toBeNull();
    expect(tierOutcome('rough')).toBe('toughDay');
    expect(tierOutcome('very-rough')).toBe('toughDay');
    expect(tierOutcome(null)).toBeNull();
  });
});

describe('setOutcome', () => {
  it('reacts to a single set only when it took the 1RM record', () => {
    expect(setOutcome(true)).toBe('celebration');
    expect(setOutcome(false)).toBeNull();
  });
});

describe('cardOutcome', () => {
  const base: CardSpriteInput = { doneCount: 0, totalCount: 3, oneRepMaxRecord: false, sessionBestE1rmKg: null, recordOneRepMaxKg: 100 };

  it('reacts to nothing before the last set unless the session holds a 1RM record', () => {
    expect(cardOutcome(base)).toBeNull();
    expect(cardOutcome({ ...base, doneCount: 1, sessionBestE1rmKg: 60 })).toBeNull();
    expect(cardOutcome({ ...base, doneCount: 1, oneRepMaxRecord: true, sessionBestE1rmKg: 110 })).toBe('celebration');
  });

  it('settles on the session tier once every set is done', () => {
    const done = { ...base, doneCount: 3 };
    expect(cardOutcome({ ...done, oneRepMaxRecord: true, sessionBestE1rmKg: 110 })).toBe('celebration');
    expect(cardOutcome({ ...done, sessionBestE1rmKg: 97 })).toBe('celebration');
    expect(cardOutcome({ ...done, sessionBestE1rmKg: 90 })).toBeNull();
    expect(cardOutcome({ ...done, sessionBestE1rmKg: 80 })).toBe('toughDay');
    expect(cardOutcome({ ...done, sessionBestE1rmKg: 50 })).toBe('toughDay');
  });

  it('plays nothing at the end for a first time, warm-ups only (no working-set 1RM) or an empty card', () => {
    const done = { ...base, doneCount: 3 };
    expect(cardOutcome({ ...done, sessionBestE1rmKg: 50, recordOneRepMaxKg: null })).toBeNull();
    expect(cardOutcome({ ...done, sessionBestE1rmKg: null })).toBeNull();
    expect(cardOutcome({ ...base, totalCount: 0 })).toBeNull();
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
