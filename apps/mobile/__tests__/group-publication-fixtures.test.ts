import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';

const fixture = (file: string) => readFileSync(join(__dirname, '../../../supabase/tests', file), 'utf8');

test('both stale publication checks compare the same scores across revisions in either scan order', () => {
  const snapshots = fixture('groups-competitions.sh').matchAll(/jsonb_agg\(to_jsonb\(e\) order by ([\w, ]+)\)/g);
  const orders = Array.from(snapshots, match => match[1]);
  expect(orders).toHaveLength(4);
  const db = new Database(':memory:');
  try {
    db.exec('create table entries(rules_revision int, member_user_id text, metric text, certified int, score int)');
    const rows = [
      [1, 'a', 'volume', 0, 100],
      [2, 'a', 'volume', 0, 125],
      [2, 'a', 'volume', 1, 110],
      [2, 'a', 'e1rm', 0, 75],
      [2, 'b', 'volume', 0, 120],
    ];
    const insert = db.prepare('insert into entries values (?, ?, ?, ?, ?)');
    const snapshotsFor = (input: typeof rows) => {
      db.exec('delete from entries');
      for (const row of input) insert.run(...row);
      return orders.map(order => db.prepare(`select * from entries order by ${order}`).all());
    };
    const forward = snapshotsFor(rows);
    const backward = snapshotsFor([...rows].reverse());
    expect(forward[0]).toHaveLength(rows.length);
    for (const snapshot of [...forward, ...backward]) expect(snapshot).toEqual(forward[0]);
  } finally {
    db.close();
  }
});

test('both held-workout samples refresh the same table statistics before warming the sweep', () => {
  const sql = fixture('notification-idle-benchmark.sql');
  const samples = sql.split("select pg_temp.measure('backstop_sweep',");
  expect(samples).toHaveLength(3);
  for (const setup of samples.slice(0, 2)) {
    const analyzed = setup.match(/analyze ([\w.,\s]+);\s*select app_public\.notification_sweep\(\);\s*$/)?.[1];
    expect(analyzed?.split(/,\s*/).sort()).toEqual([
      'app_public.group_eval_queue', 'app_public.group_session_shares',
      'app_public.notification_workouts', 'app_public.sessions',
    ]);
  }
});
