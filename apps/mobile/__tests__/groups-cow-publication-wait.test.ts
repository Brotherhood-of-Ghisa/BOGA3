import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

function publication(states: string[], step = 1) {
  return spawnSync('bash', ['-c', `
    set -euo pipefail
    source supabase/tests/lib/groups-cow-publication-cases.sh
    fail() { echo "$*" >&2; exit 1; }
    run_psql() {
      [[ "$1" == *"group_cow_scores_pending(c)"*"where c.id='fixture'"* ]] || return 2
      read -r pending || return 3
      printf '%s' "$pending"
    }
    sleep() { echo waiting; SECONDS=$((SECONDS + ${step})); }
    wait_for_cow_publication fixture
    echo ready
  `], {
    cwd: join(__dirname, '../../..'),
    input: states.join('\n') + (states.length ? '\n' : ''),
    encoding: 'utf8',
    timeout: 5000,
  });
}

test('waits only while the challenge has pending score work', () => {
  expect(publication(['f']).stdout).toBe('ready\n');
  const result = publication(['t', 't', 'f']);
  expect(result.status).toBe(0);
  expect(result.stdout).toBe('waiting\nwaiting\nready\n');
});

test('a stuck worker fails the fixture before it can read scores', () => {
  const result = publication(['t', 'f'], 26);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('still pending');
  expect(result.stdout).toBe('waiting\n');
});

test('missing state and failed queries fail the fixture immediately', () => {
  for (const states of [['', 'f'], ['unexpected', 'f'], []]) {
    const result = publication(states);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain(states.length ? 'missing CoW' : 'check failed');
  }
});
