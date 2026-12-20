// One time zone for every run, here and in CI: local-calendar rules (weeks,
// months, DST changes) are tested in Europe/London, which observes DST.
process.env.TZ = 'Europe/London';

// Worker cap for a busy machine (spec 02, "Busy machine"): Jest defaults to
// cores - 1 workers per run, so parallel worktrees oversubscribe the CPU and
// unrelated suites hit their timeouts. Unset, Jest keeps its default.
const maxWorkers = process.env.BOGA_JEST_MAX_WORKERS?.trim() || undefined;
if (maxWorkers && !/^[1-9]\d*%?$/.test(maxWorkers)) {
  throw new Error(`BOGA_JEST_MAX_WORKERS must be a worker count or a percentage, got "${maxWorkers}".`);
}

// The sprite suites (`__tests__/sprite-*`, `__tests__/sprites-*`) are their own
// lane, `sprites` (`npm run test:sprites`, which sets BOGA_JEST_SPRITES=only),
// run for sprite changes (spec 02). `npm test` (lane jest-full, and CI) sets
// BOGA_JEST_SPRITES=skip and leaves them out only of a whole run: one whose
// arguments are all flags that choose no tests (CI's `--maxWorkers=2`). Any
// other argument (a path, `-t`, `--changedSince`, `--watch`) runs like plain
// `jest`, so a narrowed run never drops a sprite suite. The coverage run and
// `npx jest` include them.
const SPRITE_SUITES = '/__tests__/sprites?-[^/]*\\.test\\.tsx?$';
/** Flags that choose no tests; those in the second list may take their value as the next argument. */
const NEUTRAL_FLAGS = new Set(['--ci', '--silent', '--verbose', '--json', '--no-cache', '--runInBand', '-i',
  '--detectOpenHandles', '--colors', '--listTests', '--logHeapUsage', '--forceExit']);
const NEUTRAL_VALUE_FLAGS = new Set(['--maxWorkers', '-w', '--cacheDirectory', '--outputFile', '--reporters', '--testTimeout']);
const wholeRun = (args) => {
  for (let at = 0; at < args.length; at += 1) {
    const [name, value] = args[at].split('=');
    if (NEUTRAL_VALUE_FLAGS.has(name)) at += value === undefined ? 1 : 0;
    else if (!NEUTRAL_FLAGS.has(name) || value !== undefined) return false;
  }
  return true;
};
const sprites = process.env.BOGA_JEST_SPRITES;
if (sprites && sprites !== 'skip' && sprites !== 'only') {
  throw new Error(`BOGA_JEST_SPRITES must be "skip" or "only", got "${sprites}".`);
}
const skipSprites = sprites === 'skip' && wholeRun(process.argv.slice(2));

const capture = Boolean(process.env.BOGA_JEST_REPORT);
module.exports = {
  ...(capture && { reporters: ['default', '<rootDir>/scripts/gate-junit.js'] }),
  preset: 'jest-expo',
  ...(maxWorkers ? { maxWorkers } : {}),
  cacheDirectory: '<rootDir>/.jest-cache',
  setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
  // Edge worker tests import code outside this directory; resolve its transforms from this worktree's mobile deps.
  modulePaths: ['<rootDir>/node_modules'],
  ...(sprites === 'only' ? { testRegex: SPRITE_SUITES } : { testMatch: ['**/?(*.)+(test).[tj]s?(x)'] }),
  // Suites excluded from the default (`jest` / `npm test`) run because they need
  // live infrastructure the fast lane does not provision:
  //   - the two cycle suites drive the sync cycle against a real deployed
  //     Postgres + PostgREST + RLS endpoint, so they require a live Supabase
  //     endpoint (URL + anon key in the environment) — this is also where the
  //     reinstall/restore parity check lives now (cycle-round-trip's "a wiped
  //     client re-pulls all four rows via the layered drain" assertion);
  //   - the drift checker shells out to a database reset to materialize the
  //     server schema, so it needs a local Postgres/Supabase stack.
  //   All three run only via their own dedicated infra script, which overrides
  //   this ignore list (and the two endpoint suites fail hard when the endpoint
  //   env is missing).
  testPathIgnorePatterns: [
    '<rootDir>/__tests__/sync/cycle-round-trip.test.ts',
    '<rootDir>/__tests__/sync/cycle-multidevice-lww.test.ts',
    '<rootDir>/__tests__/sync/auth-required-envelope.test.ts',
    '<rootDir>/__tests__/sync/drift-check.test.ts',
    '<rootDir>/__tests__/sync/exercise-merge-live.test.ts',
    '<rootDir>/__tests__/sync/update-softdelete-roundtrip.test.ts',
    '<rootDir>/__tests__/sync/future-clock-clamp.test.ts',
    '<rootDir>/__tests__/sync/cycle-fresh-device-and-account-switch.test.ts',
    '<rootDir>/__tests__/sync/muscle-targets-live.test.ts',
    '<rootDir>/__tests__/sync/health-import-live.test.ts',
    // Two-device block-attachment arbitration against a live endpoint:
    // the sync-infra lane.
    '<rootDir>/__tests__/sync/block-attachment-arbitration-cycle.test.ts',
    // The groups client against a live endpoint: lane groups-api-live.
    '<rootDir>/__tests__/groups-api-live.test.ts',
    '<rootDir>/__tests__/groups-competition-api-live.test.ts',
    ...(skipSprites ? [SPRITE_SUITES] : []),
  ],
  // Explicit per-test/hook ceiling: a hung test or hook (unresolved await,
  // infinite loop) now fails loudly here instead of stalling the run. This is
  // a DIFFERENT failure mode from a leaked handle that keeps the process alive
  // AFTER tests pass — the CI step timeout bounds a hung process; the optional
  // `npm run test:handles` diagnostic helps investigate shutdown warnings or
  // hangs. Do not add `--forceExit`, which masks leaks. 15s is generous vs the
  // sub-second real test work, so it never flakes on a slow CI runner.
  testTimeout: 15000,
  // Coverage is opt-in (`npm run test:coverage`, lane `jest-coverage`):
  // instrumentation slows the run, so plain `npm test` stays uninstrumented.
  // Every source file is listed, so a file no test imports reports 0% instead
  // of silently dropping out of the totals.
  collectCoverageFrom: [
    '{app,components,src}/**/*.{ts,tsx}',
    '!**/__tests__/**',
    '!**/*.test.{ts,tsx}',
    '!**/*.d.ts',
  ],
  // text-summary: console totals; json-summary: machine-readable totals;
  // lcov: per-file HTML report (coverage/lcov-report/index.html) + lcov.info.
  coverageReporters: ['text-summary', 'json-summary',
    // Write once into this invocation's private directory. The lane publishes
    // both copies after Jest exits, ignoring concurrent local lcov.info writes.
    capture ? ['lcov', {
      projectRoot: require('path').resolve(__dirname, '../..'),
      file: '../../../.boga-capture.lock/lcov.info',
    }] : 'lcov'],
  // Floor for the whole-suite coverage run (AGENTS.md, spec 02 "Quality
  // targets"). Global, so it only means something on a full run: a scoped
  // `--coverage <path>` run counts every other file as 0% and fails it.
  coverageThreshold: {
    global: { branches: 80, lines: 80 },
  },
};
