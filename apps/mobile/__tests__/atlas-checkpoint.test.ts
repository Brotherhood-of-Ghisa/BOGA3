import { execFileSync } from 'node:child_process';
import path from 'node:path';

const directory = path.resolve(__dirname, '../../../supabase/scripts/failover');

// Exercise the actual private sender with a recording psql callback. No credentials or database.
function check(patch: string, age = 1000) {
  const code = [
    'import json,sys,checkpoint',
    'entry=checkpoint.receipt(7, 3, 100000000, "a"*64, "b"*64)',
    'proof=dict(entry)',
    'entry["owners"]="d"*64',
    'calls=[]',
    'def atlas(sql):',
    '    calls.append(sql.decode())',
    '    return b"t\\n1"',
    patch,
    'try:',
    '    checkpoint.accept(atlas,entry,json.dumps(proof),entry["source_us"]+int(sys.argv[1]))',
    'except ValueError:',
    '    pass',
    'print(json.dumps(calls))',
  ].join('\n');
  return JSON.parse(execFileSync('python3', ['-B', '-c', code, String(age)], {
    cwd: directory, encoding: 'utf8',
  })) as string[];
}

it('uses the source capture as the fixed grant origin through the last valid microsecond', () => {
  const first = check('pass', 0);
  expect(first).toHaveLength(1);
  expect(first[0]).toContain('boga_authority.accept(7,100000000,150000000,true)');
  expect(first[0]).toContain(`boga_authority.checkpoint_owners()='${'d'.repeat(64)}'`);
  expect(check('pass', 12_000_000)).toEqual(first);
  expect(check('pass', 12_000_001)).toEqual([]);
  expect(check('pass', -1)).toEqual([]);
});

it.each([
  'entry["owners"]="invalid"',
  'proof["epoch"]=8',
  'proof["n"]=2',
  'proof["n"]=3.0',
  'proof["receipt"]="c"*64',
  'proof["checkpoint"]="c"*64',
  'proof["expires"]+=1',
  'proof["source_us"]+=1',
  'del proof["receipt"]',
  'proof["extra"]=True',
])('rejects mismatched proof before calling Atlas — %s', (change) => {
  expect(check(change)).toEqual([]);
});

it('commits before reading proof and keeps a pending journal on a lost reply', () => {
  const code = `
import checkpoint, json, tempfile
from pathlib import Path
from unittest.mock import Mock, patch
events=[]
head=dict(phase='atlas',final=False,drained=False)
tip=checkpoint.receipt(7, 3, 100000000, 'a'*64, 'b'*64)
channel=Mock()
channel.bind.return_value=b"apply;\\n"
channel.store.side_effect=lambda folder,name,state: events.append(name)
def sender(sql):
    assert b"apply;\\ncommit;\\nselect boga_ops.checkpoint_proof(" in sql
    events.append('sent')
    raise ConnectionError()
with tempfile.TemporaryDirectory() as root, patch.object(checkpoint,'prepare',return_value=(b'',tip,{})):
    try:
        checkpoint.exchange(channel, lambda sql: events.append('atlas'), sender, Path(root).resolve(), head)
    except ConnectionError:
        pass
print(json.dumps(events))
`;
  expect(JSON.parse(execFileSync('python3', ['-B', '-c', code], {
    cwd: directory, encoding: 'utf8',
  }))).toEqual(['pending', 'sent']);
});
