"""Normal Atlas sender. Inject the guarded snapshot channel used by reconcile.
Both psql callbacks require verified direct connections, -XAtqw, ON_ERROR_STOP,
bounded deadlines and no parameter logging. Never install this as an app RPC.
"""
import fcntl
import json
import re
import time

CHECKSUM = """with v as (select convert_from(decode($1,'base64'),'UTF8')::jsonb o), m as (
 select o, encode(sha256(convert_to(jsonb_build_array('atlas',o->'generation',o->'n',
 o->'prior',o->'manifest')::text,'UTF8')),'hex') batch from v)
 select batch,encode(sha256(convert_to(jsonb_build_array(o->'previous',batch,o->'source_us',o->'floors',
 false,encode(sha256(convert_to((o->'deltas')::text,'UTF8')),'hex'))::text,'UTF8')),'hex') from m"""
APPLY = """with v as (select convert_from(decode($1,'base64'),'UTF8')::jsonb o)
 select boga_ops.exchange((o->>'generation')::bigint,(o->>'n')::int,(o->>'source_us')::bigint,
 o->>'prior',o->'manifest',o->'deltas',o->'floors',o->>'receipt',o->>'owners') from v"""


def require(valid, message):
    if not valid:
        raise ValueError(message)


def receipt(epoch, seq, timestamp, batch, ack):
    require(all(type(k) is int and 0 < k < 2**63 for k in (epoch, seq, timestamp))
            and seq < 2**31 and all(re.fullmatch('[a-f0-9]{64}', v) for v in (batch, ack)),
            'Invalid checkpoint coordinates')
    return dict(epoch=epoch, n=seq, source_us=timestamp, expires=timestamp+50_000_000,
                checkpoint=batch, receipt=ack)


def prepare(channel, atlas, head, cache):
    status = atlas(b'select epoch,last_grant,boga_authority.checkpoint_owners() from boga_authority.status;').decode().split('|')
    require(len(status) == 3 and status[1] in ('t', 'f'), 'Missing local authority')
    owners = status[2]
    require(re.fullmatch('[a-f0-9]{64}', owners), 'Invalid Atlas identities')
    local_epoch = int(status[0])
    closed = status[1] == 'f'
    require(local_epoch < head['epoch'] if closed else local_epoch == head['epoch'], 'Wrong generation')
    # The first read after commissioning or approved return uses the fenced-source checks.
    us, frames, floors = channel.snapshot(atlas, set(head['manifest']), set(head['floors']), local_epoch, closed)
    require(us > head['source_us'] and all(floors[k] >= v for k, v in head['floors'].items()),
            'Reversed source clock or sequence')
    hashes = {k: channel.digest(v) for k, v in frames.items()}
    require(not closed or (hashes == head['manifest'] and floors == head['floors']), 'Changed closed baseline')
    changes = []
    for table, previous in head['manifest'].items():
        if hashes[table] != previous:
            patch = channel.changes(cache['tables'][table], previous, frames[table], [table])
            changes.append(json.dumps(table).encode()+b':'+patch)
    # Preserve the exact PostgreSQL number scale and timestamp precision of each changed row.
    delta = b'{' + b','.join(changes) + b'}'
    require(len(delta) <= 8_388_608, 'Oversized patch')
    meta = dict(owners=owners, generation=head['epoch'], n=head['n']+1, prior=head['checkpoint'],
                previous=head['receipt'], manifest=hashes, floors=floors, source_us=us)
    payload = json.dumps(meta).encode()[:-1] + b',"deltas":' + delta + b'}'
    batch, ack = atlas(channel.bind(CHECKSUM, payload)).decode().strip().split('|')
    expected = receipt(head['epoch'], head['n']+1, us, batch, ack)
    packet = payload[:-1] + b',"receipt":"' + ack.encode() + b'"}'
    next_head = dict(head, **expected, owners=owners, manifest=hashes, floors=floors)
    return packet, next_head, channel.state(next_head, frames)


def proof_query(expected):
    return (f"select boga_ops.checkpoint_proof({expected['epoch']},{expected['n']},"
            f"'{expected['receipt']}');").encode()


def accept(atlas, expected, reply, now_us):
    canonical = receipt(expected['epoch'], expected['n'], expected['source_us'],
                        expected['checkpoint'], expected['receipt'])
    owners = expected['owners']
    require(re.fullmatch('[a-f0-9]{64}', owners), 'Invalid identity binding')
    # Issue SQL exclusively from the locally computed coordinates.
    proof = json.loads(reply)
    require(proof == canonical and all(type(proof[k]) is type(v) for k, v in canonical.items()),
            'Unexpected proof')
    require(0 <= now_us-canonical['source_us'] <= 12_000_000, 'Late proof')
    script = f"""begin;set local lock_timeout='2s';set local statement_timeout='4s';
    select boga_authority.accept({canonical['epoch']},{canonical['source_us']},{canonical['expires']},true);
    select 1/(((epoch={canonical['epoch']} and protected and writable and last_grant and
      boga_authority.bounded() and boga_authority.checkpoint_owners()='{owners}') is true)::int) from boga_authority.status;
    commit;"""
    require(atlas(script.encode()).splitlines() == [b't', b'1'], 'Local grant refused')


def exchange(channel, atlas, sender, folder, head=None):
    """One normal cycle. Cache only the returned head. After any error re-read
    the controller and resolve the local journal before attempting fresh work.
    """
    require(folder.is_dir() and folder.resolve() == folder and not folder.stat().st_mode & 0o077,
            'Private sender state required')
    with (folder/'sync.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if head is None:
            head = channel.remote_head(sender)
        require(head['phase'] == 'atlas' and not head['final'] and not head['drained'], 'Hold required')
        cache = channel.restore(folder, head)
        packet, candidate, pending = prepare(channel, atlas, head, cache)
        channel.store(folder, 'pending', pending)
        # Never use an uncommitted RETURNING value as local write authority.
        command = (b"begin;set local synchronous_commit=on;\n" + channel.bind(APPLY, packet)
                   + b"commit;\n" + proof_query(candidate))
        reply = sender(command)
        accept(atlas, candidate, reply, time.time_ns() // 1000)
        channel.store(folder, 'current', pending)
        return candidate
