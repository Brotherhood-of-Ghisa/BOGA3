"""Offline, direct-channel return to a clean replacement after emergency activation.

No authenticators or retained records are obtained from the old writer. Supply
an independently reconciled inventory and pin the new cluster out of band.
Neither copying nor certification issues a grant or an administrator approval.
"""
import base64
import hashlib
import json
import re
import time

from reconcile import ROOT, decode_frame, require, verify_site

# Pin the complete reviewed state, not just counts or a sample of workouts.
# Each digest is over the exact PostgreSQL representation used by replication.
def verify_inventory(data, ledger):
    require(set(ledger) == {'incident', 'activation', 'owners', 'manifest', 'floors', 'records', 'receipts'}
            and ledger['incident'] == data['incident'] and ledger['activation'] == data['anchor']
            and ledger['owners'] == data['owners'] and len(set(data['owners'])) == 5
            and ledger['manifest'] == data['manifest'] and ledger['floors'] == data['floors'],
            'Unreconciled return inventory')
    records = ledger['records']
    require(set(records) == {'phones', 'coach', 'deliveries', 'divergence', 'rollback'}
            and all(type(v) is str and re.fullmatch('[a-f0-9]{64}', v) for v in records.values()),
            'Missing reconciliation evidence')
    require(type(ledger['receipts']) is dict and ledger['receipts'].keys() <= data['manifest'].keys(),
            'Unexpected receipt scope')
    return hashlib.sha256(json.dumps(ledger, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def verify_receipts(channel, frames, expected):
    # An independently retained row must occur exactly once. The snapshot
    # inventory rejects duplicate rows and hashes PostgreSQL bytes verbatim.
    # A superseded edit needs an explicit resolution in the external journal.
    for table, receipts in expected.items():
        require(table in frames and type(receipts) is list and receipts
                and all(type(h) is str and re.fullmatch('[a-f0-9]{64}', h) for h in receipts)
                and len(set(receipts)) == len(receipts), 'Invalid or duplicate receipt')
        seen = channel.inventory(frames[table], [table])['tables'][table]
        require(len(set(seen)) == len(seen) and set(receipts) <= set(seen),
                'Unresolved action or delivery')


def replacement_identity(atlas):
    # A cold boot, database replacement or restore requires independent enrollment.
    return atlas(b"""select encode(sha256(convert_to(jsonb_build_array(
      (select system_identifier::text from pg_control_system()),current_database(),
      extract(epoch from pg_postmaster_start_time()),boga_authority.checkpoint_owners())::text,'UTF8')),'hex')
      from boga_authority.checkpoint_boot where singleton and started=pg_postmaster_start_time()
       and boga_authority.checkpoint_owners() is not null and not exists(select from auth.sessions)
       and not exists(select from auth.oauth_consents);""").decode()


def check_target(atlas, target):
    require(type(target) is str and re.fullmatch('[a-f0-9]{64}', target)
            and replacement_identity(atlas) == target, 'Replacement identity changed')


def prepare_replacement(atlas, channel, data, target):
    epoch = data['epoch']
    check_target(atlas, target)
    state = atlas(b"""select epoch from boga_authority.status
        where protected and not writable and not last_grant and boga_authority.bounded()""")
    require(state in (b'0', str(epoch).encode()), 'Unexpected replacement generation')
    current = int(state)
    verify_site(atlas, data['owners'], current)
    _, frames, floors = channel.snapshot(atlas, set(data['manifest']), set(data['floors']), current, True)
    actual = {k: channel.digest(v) for k, v in frames.items()}
    require(actual == data['base'] or (current == epoch and actual == data['manifest']
            and floors == data['floors']), 'Preserve divergent Atlas separately')
    if current == 0:
        require(atlas(f"""begin;
          do $$begin
            perform 1 from boga_authority.local_grant where singleton and epoch=0 and not allowed for update;
            if not found then raise exception 'Unexpected replacement generation';end if;
          end $$;
          select boga_authority.accept({epoch},
            floor(extract(epoch from clock_timestamp())*1e6)::bigint,0,false);
          commit;""".encode())
                == b't', 'Unable to quarantine replacement')


def rebuild(controller, atlas, channel, epoch, *, target, ledger):
    """Reads Frankfurt in a hold. Repeating the identical copy is safe.
    Return frames for restart_sender only after a separate fresh approval.
    """
    require(type(epoch) is int and epoch > 3, 'Invalid return generation')
    request = dict(incident=ledger['incident'], epoch=epoch, anchor=ledger['activation'])
    begin = """with p as (select convert_from(decode($1,'base64'),'UTF8')::jsonb v)
        select boga_ops.begin_rebuild((v->>'incident')::uuid,(v->>'epoch')::bigint,v->>'anchor') from p"""
    attempt = int(controller(channel.bind(begin, json.dumps(request).encode())))
    require(attempt > 0, 'Missing return attempt')
    data, payload = decode_frame(controller((ROOT / 'rebuild-query.sql').read_bytes()), epoch, 'atlas')
    require(re.fullmatch('[a-f0-9]{64}', data['anchor']), 'Missing activation')
    seal = verify_inventory(data, ledger)
    prepare_replacement(atlas, channel, data, target)
    command = (ROOT / 'reverse.sql').read_bytes()
    atlas(command.replace(b"'FRAME'", b"'" + base64.b64encode(payload) + b"'"))
    start = time.monotonic()
    verify_site(atlas, data['owners'], epoch)
    us, frames, floors = channel.snapshot(atlas, set(data['manifest']), set(data['floors']), epoch, True)
    hashes = {k: channel.digest(v) for k, v in frames.items()}
    check_target(atlas, target)
    require(hashes == data['manifest'] and floors == data['floors']
            and time.monotonic()-start < 10, 'Unverified or expired copy')
    verify_receipts(channel, frames, ledger['receipts'])
    proof = dict(attempt=attempt, epoch=epoch, incident=data['incident'], anchor=data['anchor'], target=target,
                 owners=data['owners'], us=us, hashes=hashes, floors=floors, ledger=seal)
    token = controller(channel.bind("""select boga_ops.record_rebuild(
        convert_from(decode($1,'base64'),'UTF8')::jsonb)""", json.dumps(proof).encode())).decode()
    require(re.fullmatch('[a-f0-9]{64}', token), 'Missing copy proof')
    return frames, token
