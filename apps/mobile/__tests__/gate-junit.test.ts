import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const GateJUnit = require('../scripts/gate-junit');

test('optional JUnit writes a native report and tolerates a blocked output', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gate-junit-'));
  const previous = process.env.BOGA_JEST_REPORT;
  const previousOutput = process.env.JEST_JUNIT_OUTPUT_FILE;
  const sentinel = join(dir, 'existing.xml');
  writeFileSync(sentinel, 'untouched');
  const warning = jest.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    process.env.JEST_JUNIT_OUTPUT_FILE = sentinel;
    const reporter = new GateJUnit({ rootDir: process.cwd() });
    const result = { testResults: [], startTime: Date.now() };
    process.env.BOGA_JEST_REPORT = join(dir, 'lane.xml');
    reporter.onRunComplete([], result);
    expect(readFileSync(process.env.BOGA_JEST_REPORT, 'utf8')).toContain('<testsuites');
    process.env.BOGA_JEST_REPORT = join(dir, 'groups-api-live.*.xml');
    reporter.onRunComplete([], result);
    reporter.onRunComplete([], result);
    expect(readdirSync(dir).filter(file => /^groups-api-live\..+\.xml$/.test(file))).toHaveLength(2);
    process.env.BOGA_JEST_REPORT = dir;
    reporter.onRunComplete([], result);
    expect(readFileSync(sentinel, 'utf8')).toBe('untouched');
    expect(process.env.JEST_JUNIT_OUTPUT_FILE).toBe(sentinel);
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('JUnit unavailable'));
  } finally {
    warning.mockRestore();
    if (previousOutput === undefined) delete process.env.JEST_JUNIT_OUTPUT_FILE;
    else process.env.JEST_JUNIT_OUTPUT_FILE = previousOutput;
    if (previous === undefined) delete process.env.BOGA_JEST_REPORT;
    else process.env.BOGA_JEST_REPORT = previous;
    rmSync(dir, { recursive: true });
  }
});
