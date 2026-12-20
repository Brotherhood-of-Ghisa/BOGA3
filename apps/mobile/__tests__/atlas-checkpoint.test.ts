import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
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

test('Preview sends precise deltas, reconciles the local journal and refuses wrong inventory or a hold', () => {
  const code = `
from pathlib import Path
import json, tempfile
import checkpoint_channel as c, preview_sender as p
table='app_public.sessions'
first=b'{"app_public.sessions": [{"kg": 2.300, "id": "private"}]}'
second=first.replace(b'2.300',b'2.450')
inventory=c.inventory(first,[table])
assert b'private' not in json.dumps(inventory).encode()
unchanged=c.changes(inventory,c.digest(first),first,[table])
assert json.loads(unchanged)['patch']=={}
delta=c.changes(inventory,c.digest(first),second,[table])
assert b'2.450' in delta and b'2.300' not in delta
assert json.loads(delta)['patch'][table]['remove']==inventory['tables'][table]
head=dict(epoch=4,n=12,receipt='a'*64,checkpoint='b'*64,manifest={table:c.digest(second)},
          floors={'app_public.counter':1},phase='atlas',drained=False,final=False)
policy=dict(epoch=4,tables=[table],sequences=['app_public.counter'])
p.pinned(head,policy)
for bad in [dict(phase='hold'),dict(epoch=5),dict(final=True),dict(drained=True),dict(floors={}),dict(manifest={})]:
    try: p.pinned(dict(head,**bad),policy)
    except ValueError: continue
    raise AssertionError('untrusted position')
with tempfile.TemporaryDirectory() as d:
    folder=Path(d).resolve()
    c.store(folder,'pending',c.state(head,{table:second}))
    assert c.restore(folder,head)['n']==12 and (folder/'current').exists()
    try: c.restore(folder,dict(head,n=13))
    except RuntimeError: pass
    else: raise AssertionError('advanced without receipt')
print('ok')
`;
  expect(execFileSync('python3', ['-B', '-c', code], { cwd: directory, encoding: 'utf8' }).trim()).toBe('ok');
});

test('a failed exchange retries from the controller on the next tick and respects a stop', () => {
  const code = `
from unittest.mock import patch
import preview_sender as p
waits=[]
with patch.object(p,'cycle',side_effect=[dict(epoch=3,n=2),ConnectionError('private'),dict(epoch=3,n=4)]) as attempt:
    p.run(None,None,None,None,lambda:len(waits)==3,waits.append)
    assert [a.args[-1] for a in attempt.call_args_list]==[None,dict(epoch=3,n=2),None]
    assert all(1<=v<=10 for v in waits)
`;
  expect(execFileSync('python3', ['-B', '-c', code], {
    cwd: directory, encoding: 'utf8', stdio: 'pipe',
  }).trim()).toBe('checkpoint 3 2\ncheckpoint 3 4');
});

test('both PostgreSQL callbacks check parameter logging before binding and refuse a failed guard', () => {
  const code = `
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from subprocess import CompletedProcess
import preview_sender as p
with TemporaryDirectory() as d:
    folder = Path(d).resolve()
    for name in ('standby.pass','standby.crt'):
        (folder/name).touch(mode=0o600)
    for remote in [False, True]:
        user='boga_developer_sender' if remote else 'postgres'
        host='db.'+'a'*20+'.supabase.co' if remote else '/var/run/postgresql'
        call=p.connection(host,user,folder,remote)
        with patch.object(p.subprocess,'run') as run:
            run.return_value=CompletedProcess([],0,b'1'+bytes([10])+b'value')
            assert call(b'PAYLOAD')==b'value'
            args=run.call_args
            assert 'ON_ERROR_STOP=1' in args.args[0]
            sql=args.kwargs['input']
            assert sql.endswith(b'PAYLOAD') and user.encode() in sql
            for name in ('log_min_duration_sample','log_transaction_sample_rate','log_parameter_max_length',
                         'log_parameter_max_length_on_error','pgaudit.log_parameter'):
                assert name.encode() in sql
            for status,reply in [(1,b'1'),(0,b'0')]:
                run.return_value=CompletedProcess([],status,reply)
                try: call(b'PAYLOAD')
                except ValueError: continue
                raise AssertionError('accepted without logging check')
print('ok')
`;
  expect(execFileSync('python3', ['-B', '-c', code], { cwd: directory, encoding: 'utf8' }).trim()).toBe('ok');
});

it('pins Preview specialization to the strict exchange and records no emergency loss bound', () => {
  const strict = readFileSync(path.join(directory, 'checkpoint.sql'), 'utf8');
  const installer = readFileSync(path.join(directory, 'preview-atlas-only.sql'), 'utf8');
  expect(strict).not.toContain('boga_preview');
  for (const name of ['authorized_sample', 'exchange', 'checkpoint_proof']) {
    const body = strict.split('create function boga_ops.' + name + '(')[1].split('$$')[1];
    expect(installer).toContain(createHash('sha256').update(body).digest('hex'));
  }
  expect(strict).toContain('exists(select from boga_ops.timing where epoch=g');
  expect(installer).toContain('preview_unbounded check(latest_commit_us is null)');
  expect(installer).toContain('preview_no_attestation check(false)');
  expect(installer).toContain("phase in ('atlas','hold') and not automatic");
  expect(installer).toContain('preview_no_promotion check(false)');
  expect(installer).toContain('preview_no_admission check(false)');
  expect(installer).toContain("site='frankfurt' and phase in ('closed','retired')");
  expect(installer).toContain("batch=current_setting('boga.preview_batch',true)");
});

test('an Atlas restart refuses an active grant, wrong hold, stale evidence or an unapproved incident', () => {
  const code = `
import hashlib, json, uuid
from unittest.mock import Mock
import preview_restart as r
atlas=Mock(return_value=b'1'+bytes([10])+b't'+bytes([10])+b'1')
hold=dict(epoch=8,issued=r.channel.clock(),expires=0,phase='hold')
policy=dict(epoch=7,batch='a'*32)
head=dict(epoch=8,phase='hold',receipt='b'*64)
incident=str(uuid.uuid4())
obs=dict(held=8,receipt=head['receipt'],batch_hash=hashlib.sha256(policy['batch'].encode()).hexdigest())
decision=dict(obs,decision='approve_preview_atlas_restart',administrator='private-admin',
              incident=incident,approved_us=r.channel.clock())
def approval(**patch):
    return dict(incident=incident,record=json.dumps(dict(decision,**patch)).encode())
def refuses(fn,*args):
    try: fn(*args)
    except RuntimeError: return
    raise AssertionError('unexpected approval')
for patch in [dict(epoch=7),dict(epoch=8.0),dict(expires=1),dict(phase='atlas'),
              dict(issued=hold['issued']-10000000),dict(issued=hold['issued']+2000000)]:
    refuses(r.surrender,atlas,dict(hold,**patch),head,policy,approval())
for bad in [dict(incident=incident,record=b''),approval(held=7),approval(incident=str(uuid.uuid4())),
            approval(decision='wait'),approval(administrator=' '),approval(approved_us=r.channel.clock()+10000000),
            approval(receipt='e'*64),approval(batch_hash='f'*64)]:
    refuses(r.surrender,atlas,hold,head,policy,bad)
    refuses(r.transaction,obs,bad)
atlas.assert_not_called()
r.surrender(atlas,hold,head,policy,approval())
assert b',0,false)' in atlas.call_args.args[0]
sql=r.transaction(obs,approval())
assert hashlib.sha256(approval()['record']).hexdigest() in sql and 'private-admin' not in sql
refuses(r.transaction,dict(obs,other=chr(39)),approval())
try: r.snapshot(atlas,set(),set(),8,False)
except RuntimeError: pass
else: raise AssertionError('source still active')
print('ok')
`;
  expect(execFileSync('python3', ['-B', '-c', code], { cwd: directory, encoding: 'utf8' }).trim()).toBe('ok');
});

test('restart checks all held journal entries and does not advance a mismatched baseline', () => {
  const code = `
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch, Mock
import preview_restart as r
import json
name='app_public.sessions'
raw=b'{"app_public.sessions": []}'
frames={name:raw}
policy=dict(epoch=7,tables=[name],sequences=['seq'],owners='d'*64,batch='a'*32)
head=dict(phase='hold',epoch=8,n=24,final=False,drained=False,receipt='b'*64,checkpoint='c'*64,
          manifest={name:r.channel.digest(raw)},floors={'seq':7})
local=Mock(return_value=b'5')
with TemporaryDirectory() as tmp, patch.object(r.preview_sender,'preflight'), patch.object(r,'snapshot',return_value=(100,frames,head['floors'])):
    folder=Path(tmp).resolve()
    original=r.channel.state(head,frames)
    r.channel.store(folder,'current',original)
    r.channel.store(folder,'pending',dict(original,n=25))
    try: r.inspect(local,folder,policy,head,8)
    except RuntimeError: pass
    else: raise AssertionError('pending data ignored')
    r.channel.store(folder,'pending',original)
    obs=r.inspect(local,folder,policy,head,8)
    new=dict(head,phase='atlas',epoch=9,n=25,source_us=100)
    for bad in [dict(epoch=8),dict(source_us=101),dict(n=26),dict(floors={'seq':6}),dict(manifest={})]:
        with patch.object(r.channel,'remote_head',return_value=dict(new,**bad)):
            try: r.adopt(local,None,folder,policy,8,obs)
            except RuntimeError: continue
            raise AssertionError('changed baseline')
    r.channel.store(folder,'policy.json',policy)
    for key,changed,original_value in [('pending',dict(original,n=25),original),('policy.json',dict(policy,epoch=6),policy)]:
        r.channel.store(folder,key,changed)
        with patch.object(r.channel,'remote_head',return_value=new):
            try: r.adopt(local,None,folder,policy,8,obs)
            except RuntimeError: pass
            else: raise AssertionError('ignored changed '+key)
        assert json.loads((folder/key).read_bytes())==changed
        r.channel.store(folder,key,original_value)
    assert json.loads((folder/'policy.json').read_bytes())==policy
    assert json.loads((folder/'current').read_bytes())==original
print('ok')
`;
  expect(execFileSync('python3', ['-B', '-c', code], { cwd: directory, encoding: 'utf8' }).trim()).toBe('ok');
});
