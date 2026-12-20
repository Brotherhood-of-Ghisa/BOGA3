"""Private source agent. DB connections are injected. Persist fingerprints only, never payloads."""

import base64
import json
import os
import re
import tempfile
import time
from hashlib import sha256
from pathlib import Path

LIMIT = 64 * 1024 * 1024


def digest(raw):
    return sha256(raw).hexdigest()


def index(raw, names):
    if not 0 < len(raw) <= LIMIT:
        raise ValueError("size")
    text = raw.decode()
    reader = json.JSONDecoder()
    data = {}
    if not text.startswith("{"):
        raise ValueError("object")
    offset = 1
    while offset < len(text):
        key, offset = reader.raw_decode(text, offset)
        if key in data or key not in names or text[offset : offset + 3] != ": [":
            raise ValueError("table")
        offset += 3
        rows = data[key] = {}
        while text[offset] != "]":
            start = offset
            row, offset = reader.raw_decode(text, offset)
            if type(row) != dict:
                raise ValueError("row")
            # Preserve numeric scale, timestamp precision and Unicode exactly.
            binary = text[start:offset].encode()
            h = digest(binary)
            if h in rows:
                raise ValueError("duplicate record")
            rows[h] = binary
            if text[offset] == "]":
                break
            if text[offset : offset + 2] != ", ":
                raise ValueError("separator")
            offset += 2
        offset += 1
        if text[offset:] == "}":
            break
        if text[offset : offset + 2] != ", ":
            raise ValueError("separator")
        offset += 2
    if data.keys() != set(names) or text[offset:] != "}":
        raise ValueError("inventory")
    return data


def inventory(raw, names):
    return dict(
        hash=digest(raw),
        tables={name: sorted(rows) for name, rows in index(raw, names).items()},
    )


def changes(cache, checkpoint, raw, names):
    if (
        cache["hash"] != checkpoint
        or not re.fullmatch("[a-f0-9]{64}", checkpoint)
        or set(cache["tables"]) != set(names)
    ):
        raise ValueError("checkpoint")
    items = []
    for name, rows in index(raw, names).items():
        old = set(cache["tables"][name])
        if not all(re.fullmatch("[a-f0-9]{64}", h) for h in old):
            raise ValueError("cache")
        remove = sorted(old - rows.keys())
        add = [rows[h] for h in sorted(rows.keys() - old)]
        if remove or add:
            items.append(
                json.dumps(name).encode()
                + b':{"remove":'
                + json.dumps(remove).encode()
                + b',"add":['
                + b",".join(add)
                + b"]}"
            )
    packet = (
        b'{"base":"' + checkpoint.encode() + b'","patch":{' + b",".join(items) + b"}}"
    )
    if len(packet) > 8388608:
        raise ValueError("full transfer required")
    return packet


def need(ok, label):
    if not ok:
        raise RuntimeError(label)


def bind(q, raw):
    return q.encode() + b"\n\\bind '" + base64.b64encode(raw) + b"'\n\\g\n"


def ident(v):
    return type(v) == str and re.fullmatch("[a-f0-9]{64}", v)


def clock():
    return time.time_ns() // 1000


def store(root, name, obj):
    need(
        root.is_dir()
        and root.resolve() == root
        and root.stat().st_mode & 0o077 == 0
        and root.stat().st_uid == os.getuid(),
        "state folder",
    )
    with tempfile.NamedTemporaryFile(mode="w", dir=root, delete=False) as f:
        json.dump(obj, f, sort_keys=True, separators=(",", ":"))
        f.flush()
        os.fsync(f.fileno())
    try:
        os.replace(f.name, root / name)
        d = os.open(root, os.O_RDONLY)
        try:
            os.fsync(d)
        finally:
            os.close(d)
    finally:
        Path(f.name).unlink(missing_ok=True)


def remote_head(call):
    start = clock()
    h = json.loads(call(b"select boga_transfer.head();"))
    need(
        h["phase"] in ("atlas", "hold")
        and type(h["source_us"]) == int
        and 0 < h["source_us"] <= h["now_us"]
        and type(h["manifest"]) == dict
        and type(h["floors"]) == dict
        and all(type(v) == int and v > 0 for v in h["floors"].values())
        and type(h["n"]) is int
        and 1 <= h["n"] < 2147483647
        and type(h["epoch"]) is int
        and 0 < h["epoch"] < 2**53
        and type(h["final"]) is bool
        and type(h["drained"]) is bool,
        "invalid status",
    )
    need(
        ident(h["receipt"])
        and ident(h["checkpoint"])
        and len(h["manifest"]) == 91
        and all(ident(v) for v in h["manifest"].values())
        and len(h["floors"]) == 10,
        "invalid inventory",
    )
    need(
        start - 700000 <= h["now_us"] <= clock() + 700000 and clock() - start < 6000000,
        "clock",
    )
    return h


def snapshot(local, tables, seqs, epoch, final, *, preview_restart=False):
    need(
        len(tables) == 91
        and len(set(tables)) == 91
        and all(re.fullmatch(r"(app_public|public)\.[a-z0-9_]+", n) for n in tables),
        "tables",
    )
    need(
        len(seqs) == 10
        and all(re.fullmatch(r"app_public\.[a-z0-9_]+", n) for n in seqs),
        "counters",
    )
    rule = "not writable and not last_grant" if final else "writable and last_grant"
    q = f"""begin isolation level repeatable read read only;set local search_path=pg_catalog;set local timezone='UTC';
 select 1/((protected and {rule} and epoch={int(epoch)} and boga_authority.bounded() and
 (select count(*) from boga_auto.developer_owners)=5 and not exists(select from pg_prepared_xacts))::int)
 from boga_authority.status;
 select floor(extract(epoch from transaction_timestamp())*1000000)::bigint;
 """
    if final:
        # On an Atlas-only restart no queue changes site. Both copies must
        # match exactly and all workers must be stopped. Keep the stronger
        # empty-queue rule for initial enrollment, handoff and recovery.
        queues = """not exists(select from app_public.group_eval_queue)
 and not exists(select from app_public.group_metric_eval_queue)
 and not exists(select from app_public.notification_moment_queue)"""
        if preview_restart:
            queues = """exists(select from boga_preview.trial where site='atlas' and phase='exercise')
 and not exists(select from cron.job_run_details where end_time is null)
 and not exists(select from app_public.group_eval_queue where claimed_until>clock_timestamp())
 and not exists(select from app_public.group_metric_eval_queue where claimed_until>clock_timestamp())"""
        q += f"""select 1/((not exists(select from cron.job where active)
 and not exists(select from app_public.notification_config where sending_enabled)
 and not exists(select from app_public.notification_deliveries where state not in ('receipt_ok','expired','cancelled','failed')
 or lease_until>clock_timestamp() or receipt_lease_until>clock_timestamp())
 and {queues} and not exists(select from net.http_request_queue))::int);"""
    for n in sorted(tables):
        q += f"select encode(convert_to(jsonb_build_object('{n}',coalesce(jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text collate \"C\"),'[]'::jsonb))::text,'UTF8'),'hex') from {n} x;"
    for k in sorted(seqs):
        q += f"select last_value+is_called::int from {k};"
    start = clock()
    lines = iter(local((q + "rollback;").encode()).splitlines())
    need(next(lines) == b"1", "lease")
    us = int(next(lines))
    need(start - 700000 <= us <= clock() + 700000, "local clock")
    if final:
        need(next(lines) == b"1", "in flight")
    frames = {k: bytes.fromhex(next(lines).decode()) for k in sorted(tables)}
    floors = {k: int(next(lines)) for k in sorted(seqs)}
    need(not list(lines) and sum(map(len, frames.values())) <= 67108864, "snapshot")
    return us, frames, floors


def state(h, frames):
    cache = {k: inventory(v, [k]) for k, v in frames.items()}
    need({k: v["hash"] for k, v in cache.items()} == h["manifest"], "unknown baseline")
    return dict(
        receipt=h["receipt"], checkpoint=h["checkpoint"], n=h["n"], tables=cache
    )


def restore(folder, h):
    for name in ("current", "pending"):
        p = folder / name
        if (
            p.is_file()
            and not p.is_symlink()
            and not p.stat().st_mode & 0o077
            and p.stat().st_uid == os.getuid()
        ):
            c = json.loads(p.read_bytes())
            if (
                all(c[k] == h[k] for k in ("receipt", "checkpoint", "n"))
                and {k: v["hash"] for k, v in c["tables"].items()} == h["manifest"]
            ):
                if name == "pending":
                    store(folder, "current", c)
                return c
    raise RuntimeError("standby and local history differ")
