import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Exercise the real post-reset sequence without a device, Docker or a slot.
function afterReset(responses: string[], clockStep = 1) {
  const root = mkdtempSync(join(tmpdir(), 'boga-reset-'));
  try {
    mkdirSync(join(root, 'scripts'));
    mkdirSync(join(root, 'supabase/scripts'), { recursive: true });
    writeFileSync(join(root, 'supabase/config.toml'), '');
    writeFileSync(join(root, 'scripts/worktree-lib.sh'), [
      'boga_require_slot_lease() { return 0; }',
      'boga_read_slot_file() { echo 1; }',
      'boga_supabase_cli_version() { echo local; }',
    ].join('\n'));
    for (const file of ['_common.sh', '_containers.sh']) {
      copyFileSync(join(__dirname, '../../..', 'supabase/scripts', file), join(root, 'supabase/scripts', file));
    }
    writeFileSync(join(root, 'responses'), responses.join('\n') + '\n');
    return spawnSync('bash', ['-c', `
      source supabase/scripts/_common.sh
      worktree_project_id() { echo local; }
      worktree_config_port() { echo 1234; }
      resolve_worktree_container() { echo kong-local; }
      docker() { echo proxy >>steps; }
      load_supabase_status_env() { API_URL=http://localhost:1234; ANON_KEY=fixture; }
      curl_health() { echo edge >>steps; }
      sleep() { SECONDS=$((SECONDS + ${clockStep})); }
      exec 3<responses
      curl() {
        [[ "\${!#}" == 'http://localhost:1234/rest/v1/dev_fixture_principals?select=fixture_key&limit=1' ]] || return 9
        read -r status <&3 || return 8
        echo "$status" >>steps
        [[ "$status" != transport ]] || return 7
        printf '%s' "$status"
      }
      trap 'cat steps' EXIT
      refresh_edge_proxy_after_reset
    `], { cwd: root, encoding: 'utf8', timeout: 5000 });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('an immediately ready REST endpoint needs only a single request', () => {
  const result = afterReset(['200']);
  expect(result.status).toBe(0);
  expect(result.stdout).toContain('proxy\nedge\n200\n');
});

test('a healthy Edge route can precede the REST schema cache after a reset', () => {
  const result = afterReset(['503', '503', '200']);
  expect(result.status).toBe(0);
  expect(result.stdout).toContain('proxy\nedge\n503\n503\n200\n');
});

test('persistent REST unavailability fails the reset within its retry budget', () => {
  const result = afterReset(['503', '200'], 46);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('timed out waiting for PostgREST');
  expect(result.stdout).toMatch(/edge\n503\n$/);
});

test.each(['401', '404', '500', 'transport'])('a %s failure is not retried as schema warmup', status => {
  const result = afterReset([status, '200']);
  expect(result.status).toBe(1);
  expect(result.stdout).toContain('edge\n' + status + '\n');
  expect(result.stdout).not.toContain('200');
});
