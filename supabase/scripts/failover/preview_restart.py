"""Offline operator steps for a single held, never-promoted Preview generation.

Keep the approval record private. Keep the normal sender stopped
and hold its locks. Supply the authenticated controller via a separate channel.
"""
import hashlib
import json
import re
import uuid
from pathlib import Path

import checkpoint
import checkpoint_channel as channel
import preview_sender

need = channel.need


def approval_evidence(record, incident, held, receipt, batch_hash):
    """Bind the operator-verified private administrator record to this exact hold.

    The operator checks identity and provenance outside the controller. The
    digest is an audit reference, never a signature or a second factor.
    """
    need(type(record) is bytes and record, "Missing administrator approval")
    decision = json.loads(record)
    need(isinstance(decision, dict) and decision.get("decision") == "approve_preview_atlas_restart"
         and isinstance(decision.get("administrator"), str) and decision["administrator"].strip()
         and type(decision.get("approved_us")) is int and 0 < decision["approved_us"] <= channel.clock()
         and type(incident) is str and str(uuid.UUID(incident)) == incident == decision.get("incident")
         and type(decision.get("held")) is int and held == decision["held"]
         and channel.ident(receipt) and receipt == decision.get("receipt")
         and channel.ident(batch_hash) and batch_hash == decision.get("batch_hash"),
         "Unapproved Preview restart")
    return dict(approval_sha256=hashlib.sha256(record).hexdigest(), approved_us=decision["approved_us"])


def surrender(atlas, authority, head, policy, approval):
    """Consume the real controller's signed-in management response, denial only."""
    held = head["epoch"]
    need(head["phase"] == "hold" and held == policy["epoch"] + 1, "Unexpected hold")
    approval_evidence(approval["record"], approval["incident"], held, head["receipt"],
                      hashlib.sha256(policy["batch"].encode()).hexdigest())
    e = authority["epoch"]
    issued = authority["issued"]
    need(type(e) is int and e == held and type(issued) is int
         and authority["phase"] == "hold" and authority["expires"] == 0
         and -700000 <= channel.clock() - issued < 10000000, "Missing fresh hold")
    result = atlas(f"""begin;set local lock_timeout='2s';
select 1/((protected and not writable and epoch={e-1} and last_grant)::int)
 from boga_authority.status;
select boga_authority.accept({e},{issued},0,false);
select 1/((protected and not writable and not last_grant and epoch={e})::int)
 from boga_authority.status;
commit;""".encode())
    need(result.splitlines() == [b'1', b't', b'1'], "Hold not accepted")


def snapshot(atlas, tables, seqs, epoch, final):
    need(final, "Source must be fenced")
    return channel.snapshot(atlas, tables, seqs, epoch, True, preview_restart=True)


def inspect(atlas, folder, policy, head, held):
    """No reseeding or reconciliation from a different checkpoint."""
    preview_sender.preflight(atlas, policy)
    need(held == policy['epoch'] + 1 and head['epoch'] == held and head['phase'] == 'hold'
         and not head['final'] and not head['drained'], "Unexpected controller generation")
    need(set(head['manifest']) == set(policy['tables']) and set(head['floors']) == set(policy['sequences']),
         "Inventory changed")
    us, frames, floors = snapshot(atlas, set(policy['tables']), set(policy['sequences']), held, True)
    need(floors == head['floors'], "Counters differ")
    cached = channel.state(head, frames)
    need(cached == json.loads(preview_sender.private(folder / 'current').read_bytes())
         == json.loads(preview_sender.private(folder / 'pending').read_bytes()), "Unmatched sender journal")
    need(atlas(b"select count(*) from boga_preview.admission where phase='exercise';") == b'5',
         "Unexpected enrollment")
    return dict(us=us, held=held, n=head['n'], receipt=head['receipt'], checkpoint=head['checkpoint'],
                manifest=head['manifest'], floors=floors, owners=policy['owners'],
                batch_hash=hashlib.sha256(policy['batch'].encode()).hexdigest())


def transaction(observation, approval):
    incident = approval["incident"]
    evidence = approval_evidence(approval["record"], incident, observation["held"],
                                 observation["receipt"], observation["batch_hash"])
    doc = dict(observation, incident=incident, writer="atlas", operation="restart_same_atlas", **evidence)
    raw = json.dumps(doc, sort_keys=True, separators=(',', ':'))
    need(re.fullmatch(r'[a-z0-9_.,:{}"\-]+', raw) and len(raw) <= 32768, "Unexpected evidence")
    template = Path(__file__).with_name('preview-restart.sql').read_text()
    need(template.count("'OBSERVATION'") == 1, "Invalid template")
    return template.replace("'OBSERVATION'", "'" + raw + "'")


class ClosedSource:
    def __getattr__(self, name):
        return getattr(channel, name)

    snapshot = staticmethod(snapshot)


def adopt(atlas, sender, folder, policy, held, previous):
    """Consume the newly committed baseline, then use the normal proof protocol."""
    preview_sender.preflight(atlas, policy)
    tip = channel.remote_head(sender)
    need(policy['epoch'] == held - 1 and previous['held'] == held and tip['epoch'] == held + 1
         and tip['n'] == previous['n'] + 1 and tip['source_us'] == previous['us']
         and tip['manifest'] == previous['manifest'] and tip['floors'] == previous['floors'],
         "Unconfirmed restart")
    updated = dict(policy, epoch=tip['epoch'])
    preview_sender.pinned(tip, updated)
    _, frames, floors = snapshot(atlas, set(policy['tables']), set(policy['sequences']), held, True)
    need(floors == tip['floors'], "Changed counter")
    new = channel.state(tip, frames)
    old = json.loads(preview_sender.private(folder/'current').read_bytes())
    need(old == json.loads(preview_sender.private(folder/'pending').read_bytes())
         and policy == json.loads(preview_sender.private(folder/'policy.json').read_bytes()),
         'Changed pending journal or policy')
    need(old['tables'] == new['tables'] and old['receipt'] == previous['receipt']
         and old['n'] == previous['n'] and old['checkpoint'] == previous['checkpoint'], 'Changed journal')
    channel.store(folder, 'current', new)
    channel.store(folder, 'policy.json', updated)
    return checkpoint.exchange(ClosedSource(), atlas, sender, folder, tip)
