"""One commissioned Preview pair. No enrollment, promotion, clock attestation or repair."""

import fcntl
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

import checkpoint
import checkpoint_channel as channel


def pinned(head, policy):
    checkpoint.require(
        head["epoch"] == policy["epoch"]
        and head["phase"] == "atlas"
        and not head["drained"]
        and not head["final"]
        and set(head["manifest"]) == set(policy["tables"])
        and set(head["floors"]) == set(policy["sequences"]),
        "Wrong generation or inventory",
    )


def preflight(atlas, policy):
    batch = policy["batch"]
    owners = policy["owners"]
    checkpoint.require(
        re.fullmatch("[0-9a-f]{32}", batch) and channel.ident(owners),
        "Unknown enrollment",
    )
    query = f"""select exists(select from boga_preview.trial where singleton and site='atlas'
      and phase='exercise' and batch='{batch}' and ends_at>clock_timestamp()+interval '60 seconds')
      and exists(select from boga_authority.checkpoint_boot where started=pg_postmaster_start_time())
      and boga_authority.checkpoint_owners()='{owners}'
      and not exists(select from cron.job where active)
      and not exists(select from app_public.notification_config where sending_enabled)
      and not exists(select from auth.oauth_consents);"""
    checkpoint.require(atlas(query.encode()).strip() == b"t", "Inactive Preview")


def seed(atlas, sender, folder, policy):
    """Initialize the journal once, against the identical, fenced generation zero."""
    preflight(atlas, policy)
    head = channel.remote_head(sender)
    pinned(head, policy)
    checkpoint.require(
        not any((folder / name).exists() for name in ("current", "pending")),
        "Existing journal",
    )
    _, frames, floors = channel.snapshot(
        atlas, set(head["manifest"]), set(head["floors"]), 0, True
    )
    checkpoint.require(floors == head["floors"], "Sequence drift")
    channel.store(folder, "current", channel.state(head, frames))


def cycle(atlas, sender, folder, policy, head=None):
    preflight(atlas, policy)
    # Skip downloading the entire manifest only after a verified post-commit
    # receipt. The controller still checks the previous digest in every exchange.
    if head is None:
        head = channel.remote_head(sender)
    pinned(head, policy)
    return checkpoint.exchange(channel, atlas, sender, folder, head)


def run(atlas, sender, folder, policy, stop, sleep=time.sleep):
    head = None
    while not stop():
        start = time.monotonic()
        try:
            head = cycle(atlas, sender, folder, policy, head)
            print("checkpoint", head["epoch"], head["n"], flush=True)
        except Exception:
            head = None
            # No alternate write path. A missed deadline forces a supervised restart.
            print("checkpoint unavailable", file=sys.stderr, flush=True)
        sleep(max(1, 10 - (time.monotonic() - start)))


def private(path):
    info = path.lstat()
    checkpoint.require(
        path.resolve() == path
        and info.st_uid == os.getuid()
        and not info.st_mode & 0o077,
        "Private path required",
    )
    return path


def connection(host, user, folder, remote):
    # Local Postgres is reached only over its private Unix socket. Frankfurt
    # uses a dedicated login, verified TLS and a separately provisioned CA.
    if remote:
        checkpoint.require(
            re.fullmatch(r"db\.[a-z0-9]{20}\.supabase\.co", host),
            "Expected direct standby",
        )
    else:
        checkpoint.require(host == "/var/run/postgresql", "Expected local socket")
    env = dict(
        PATH="/usr/local/bin:/usr/bin:/bin",
        PGCONNECT_TIMEOUT="4",
        PGOPTIONS="-c statement_timeout=7000 -c lock_timeout=2000 -c timezone=UTC",
    )
    if remote:
        env.update(
            PGSSLMODE="verify-full",
            PGSSLROOTCERT=str(private(folder / "standby.crt")),
            PGPASSFILE=str(private(folder / "standby.pass")),
            PGGSSENCMODE="disable",
        )
    argv = [
        "psql",
        "-XAtqw",
        "-v",
        "ON_ERROR_STOP=1",
        "-h",
        host,
        "-p",
        "5432",
        "-U",
        user,
        "-d",
        "postgres",
    ]

    def call(sql):
        checkpoint.require(not (folder / "STOP").exists(), "Maintenance hold")
        # Abort inside this psql session before either site binds private deltas.
        role = b"session_user='postgres'"
        if remote:
            role = b"""session_user='boga_developer_sender'
              and not exists(select from pg_class c where c.relkind='r'
              and c.relnamespace::regnamespace::text in ('public','app_public','auth','boga_transfer')
              and has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE'))"""
        guard = b"""select 1/((current_user=session_user
              and current_setting('log_statement') in ('none','ddl')
              and current_setting('log_min_duration_statement')='-1'
              and (current_setting('log_parameter_max_length')='0' or
                   (current_setting('log_min_duration_sample')='-1'
                    and current_setting('log_transaction_sample_rate')::numeric=0))
              and coalesce(current_setting('pgaudit.log_parameter',true),'off')='off'
              and current_setting('log_parameter_max_length_on_error')='0'
              and """ + role + b""") is true)::int;
"""
        proc = subprocess.run(
            argv, env=env, input=guard + sql, timeout=10, capture_output=True
        )
        checkpoint.require(proc.returncode == 0, "Database refused checkpoint")
        status, _, payload = proc.stdout.strip().partition(b"\n")
        checkpoint.require(status == b"1", "Sender privileges")
        return payload.strip()

    return call


def main():
    os.umask(0o077)
    mode, path = sys.argv[1:]
    folder = private(Path(path))
    policy = json.loads(private(folder / "policy.json").read_bytes())
    with (folder / "sender.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        atlas = connection("/var/run/postgresql", "postgres", folder, False)
        sender = connection(policy["standby"], "boga_developer_sender", folder, True)
        if mode == "seed":
            seed(atlas, sender, folder, policy)
        elif mode == "run":
            run(atlas, sender, folder, policy, lambda: (folder / "STOP").exists())
        else:
            raise ValueError("Use seed or run")


if __name__ == "__main__":
    main()
