import { execFileSync } from 'node:child_process';
import path from 'node:path';

const directory = path.resolve(__dirname, '../../../supabase/scripts/failover');

function execute(body: string) {
  const setup = `
from unittest.mock import Mock
import rebuild
channel = Mock()
note = 'app_public.training_notes'
digest = 'a'*64
ledger = dict(incident='return', activation='b'*64, owners=list('abcde'),
    manifest={note:'c'*64}, floors={'sequence':2}, receipts={note:[digest]},
    records={k:'d'*64 for k in ('phones','coach','deliveries','divergence','rollback')})
data = dict(ledger, anchor=ledger['activation'], base={note:'e'*64}, epoch=10)
channel.inventory.return_value = dict(tables={note:[digest]})
`;
  return execFileSync('python3', ['-B', '-c', setup + body], { cwd: directory, encoding: 'utf8' }).trim();
}

it.each([
  'ledger["owners"] = list("aabcd")',
  'ledger["incident"] = "other"',
  'ledger["activation"] = "c"*64',
  'ledger["floors"] = {"sequence":1}',
  'ledger["manifest"] = {}',
  'del ledger["records"]["rollback"]',
  'ledger["records"]["deliveries"] = ""',
  'ledger["receipts"] = {"public.agent_workout_permissions":[digest]}',
  'ledger["receipts"] = {note:[digest,digest]}',
  'channel.inventory.return_value["tables"][note] = []',
  'channel.inventory.return_value["tables"][note] = [digest,digest]',
])('rejects unresolved rebuild records before authorizing a return — %s', change => {
  expect(execute(`
${change}
try:
    rebuild.verify_inventory(data,ledger)
    rebuild.verify_receipts(channel,{note:b'frame'},ledger['receipts'])
except ValueError:
    print('held')
`)).toBe('held');
});

it('pins the complete reviewed inventory and checks the actual Coach receipt', () => {
  expect(execute(`
seal = rebuild.verify_inventory(data,ledger)
rebuild.verify_receipts(channel,{note:b'frame'},ledger['receipts'])
channel.inventory.assert_called_once_with(b'frame',[note])
ledger['records']['coach']='e'*64
print(len(seal),seal != rebuild.verify_inventory(data,ledger))
`)).toBe('64 True');
});

it('does not even surrender a divergent target, including a partial retry', () => {
  expect(execute(`
from unittest.mock import patch
channel.snapshot.return_value=(0,{note:b'other'},data['floors'])
channel.digest.return_value='f'*64
with patch.object(rebuild,'verify_site'), patch.object(rebuild,'check_target'):
    for epoch in (b'0',b'10'):
        atlas=Mock(return_value=epoch)
        try:
            rebuild.prepare_replacement(atlas,channel,data,digest)
        except ValueError:
            print(atlas.call_count)
`)).toBe('1\n1');
});

it('revokes the earlier return proof before a second frame can fail in transit', () => {
  expect(execute(`
calls=[]
def controller(sql):
    calls.append(sql)
    if b'begin_rebuild' in sql:
        return b'5'
    return b'1'
channel.bind.side_effect=lambda sql,doc:sql.encode()
atlas=Mock()
try:
    rebuild.rebuild(controller,atlas,channel,10,target=digest,ledger=ledger)
except ValueError:
    print(len(calls),b'begin_rebuild' in calls[0],atlas.call_count)
`)).toBe('2 True 0');
});
