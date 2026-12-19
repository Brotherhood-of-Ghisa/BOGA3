"""Trusted operations runner. Callbacks run psql -XAtqw -v ON_ERROR_STOP=1
as postgres over independently authenticated channels with bounded timeouts.
No credentials, rows or transport configuration are written by this module.
"""
import base64
import hashlib
import json
import re
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
RETAINED = {'public.dev_fixture_principals', 'public.local_runtime_bootstrap_markers',
            'public.app_logs', 'public.agent_access_audit', 'public.agent_plan_permissions',
            'public.agent_workout_permissions', 'app_public.notification_config'}


def require(value, reason):
    if not value:
        raise ValueError(reason)


def read_frame(controller, epoch, destination):
    return decode_frame(controller((ROOT / 'witness-query.sql').read_bytes()), epoch, destination)


def decode_frame(raw_frame, epoch, destination):
    lines = raw_frame.splitlines()
    require(len(lines) >= 2 and lines[0] == b'1', 'Missing hold')
    data = json.loads(lines[1])
    require(type(epoch) is int and epoch == data['epoch'] and destination in ('atlas', 'frankfurt')
            and data['forward'] is (destination == 'frankfurt'), 'Unexpected generation or direction')
    manifest, base = data['manifest'], data['base']
    moving = {name for name, move in data['policy'] if move}
    kept = {name for name, move in data['policy'] if not move}
    require(kept == RETAINED and moving == manifest.keys() == base.keys() and len(moving) == 91
            and len(data['policy']) == 98 and len(data['floors']) == 10
            and all(re.fullmatch(r'(app_public|public)\.[a-z0-9_]+', name) for name in moving)
            and all(re.fullmatch(r'app_public\.[a-z0-9_]+', name) for name in data['floors']),
            'Unexpected table or sequence inventory')
    changed = sorted(k for k in moving if manifest[k] != base[k])
    require((not data['forward'] or not changed) and len(changed) == len(lines)-2, 'Incomplete frame')
    frames = []
    for key, line in zip(changed, lines[2:]):
        raw = bytes.fromhex(line.decode())
        require(hashlib.sha256(raw).hexdigest() == manifest[key], 'Payload mismatch')
        # Preserve PostgreSQL numbers and JSON exactly.
        frames.append(json.dumps(key).encode() + b':' + raw)
    payload = lines[1][:-1] + b',"frames":{' + b','.join(frames) + b'}}'
    require(len(payload) <= 67108864, 'Reverse copy exceeds tested bound')
    return data, payload


def verify_site(atlas, owners, epoch):
    result = atlas(f"""begin read only;set local search_path=pg_catalog;
    select jsonb_agg(b.binding order by b.binding) from boga_auto.developer_owners b
      join auth.users u on u.id=b.user_id join auth.identities i on i.user_id=u.id
      where b.binding=encode(sha256(convert_to(u.id::text||'|'||lower(u.email),'UTF8')),'hex')
      and i.provider='email' and i.provider_id=u.id::text and i.identity_data->>'sub'=u.id::text
      and lower(i.identity_data->>'email')=lower(u.email) and u.email_confirmed_at is not null
      and u.deleted_at is null and not u.is_anonymous and not u.is_sso_user
      and (u.banned_until is null or u.banned_until<=clock_timestamp())
      and (select count(*) from auth.users)=5 and (select count(*) from auth.identities)=5
      and (select count(*) from boga_auto.developer_owners)=5
      and not exists(select from cron.job_run_details where end_time is null)
      and exists(select from boga_authority.status where protected and boga_authority.bounded()
        and not writable and not last_grant and epoch in ({epoch},{epoch-2}));
    rollback;""".encode())
    require(len(set(owners)) == 5 and json.loads(result) == owners, 'Atlas guard or owner mismatch')


def reconcile(controller, atlas, channel, epoch, destination):
    """Use the existing sender's guarded snapshot, digest and parameter binding.
    Only an explicit Atlas return applies changes. No path requests a lease.
    """
    data, payload = read_frame(controller, epoch, destination)
    verify_site(atlas, data['owners'], epoch)
    if destination == 'atlas':
        command = (ROOT / 'reverse.sql').read_bytes()
        atlas(command.replace(b"'FRAME'", b"'" + base64.b64encode(payload) + b"'"))
        verify_site(atlas, data['owners'], epoch)
    start = time.monotonic()
    us, frames, floors = channel.snapshot(atlas, set(data['manifest']), set(data['floors']), epoch, True)
    hashes = {k: channel.digest(v) for k, v in frames.items()}
    require(hashes == data['manifest'] and floors == data['floors'], 'Copy mismatch')
    proof = json.dumps(dict(epoch=epoch, us=us, hashes=hashes, floors=floors, receipt=data['receipt'])).encode()
    require(time.monotonic()-start < 10, 'Expired observation')
    controller(channel.bind("""with doc as (select convert_from(decode($1,'base64'),'UTF8')::jsonb v)
      select boga_ops.witness((v->>'epoch')::bigint,(v->>'us')::bigint,v->'hashes',v->'floors',v->>'receipt') from doc""", proof))
    return frames


def restart_sender(channel, sender, folder, frames, epoch):
    """Only after separate approval, adopt the verified new baseline before renewal."""
    head = channel.remote_head(sender)
    require(head['phase'] == 'atlas' and head['epoch'] == epoch and not head['final']
            and not head['drained'] and head['manifest'] == {k: channel.digest(v) for k, v in frames.items()},
            'Unverified new generation')
    channel.store(folder, 'current', channel.state(head, frames))
