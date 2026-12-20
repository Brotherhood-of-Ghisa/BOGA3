import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const GateJUnit = require('../scripts/gate-junit');

test('optional JUnit writes a native report and tolerates a blocked output', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gate-junit-'));
  const previous = process.env.BOGA_JEST_REPORT;
  const warning = jest.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const reporter = new GateJUnit({ rootDir: process.cwd() });
    const result = { testResults: [], startTime: Date.now() };
    process.env.BOGA_JEST_REPORT = join(dir, 'lane.xml');
    reporter.onRunComplete([], result);
    expect(readFileSync(process.env.BOGA_JEST_REPORT, 'utf8')).toContain('<testsuites');
    process.env.BOGA_JEST_REPORT = dir;
    reporter.onRunComplete([], result);
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('JUnit unavailable'));
  } finally {
    warning.mockRestore();
    if (previous === undefined) delete process.env.BOGA_JEST_REPORT;
    else process.env.BOGA_JEST_REPORT = previous;
    rmSync(dir, { recursive: true });
  }
});
