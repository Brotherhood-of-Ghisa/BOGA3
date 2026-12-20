# Restore Atlas Preview writes after an expired grant

Use this runbook when BoGa Preview says “Recovery is waiting for a verified writer” and Frankfurt confirms a hold on the original Atlas-only trial. **Each recovery requires fresh, explicit administrator approval.** Until approval, perform read-only checks and keep both sites closed to writes.

This procedure resumes the same Atlas with identical data. It never promotes Frankfurt, restores a backup, enrolls a replacement or changes Cloud. For an ordinary paired deployment, transfer or return, stop here and follow the [recovery administrator procedure](../services/recovery-admin/README.md) with its two-factor approval.

## 1. Identify the incident without changing either site

- Confirm the selected backend is Atlas. A Metro connection tests bundle delivery only. If there is no hold, diagnose the phone, gateway and current grant separately. Preserve the phone cache and queued edits. Do not sign out, reinstall or reset storage.
- Use the existing independent Atlas and Frankfurt management connections. From the Mac use `/usr/bin/ssh -o BatchMode=yes atlas-root`. Verify the enrolled host, database boot, trial batch, synchronized clocks, recent backup and restore evidence. Confirm both sites reject writes. Check the sender logs, independent observer, last committed receipt and open incident.
- Require one expired hold from Atlas, the original five identities, unchanged journal, matching fingerprints for all 91 transferred tables and ten sequence floors, no active jobs or deliveries, and a sealed Frankfurt standby. Require the Atlas-only installation with no recovery administrators or emergency facilities. If either site is uncertain, stop and preserve both copies. An unavailable server cannot prove fencing.

On Frankfurt, capture the following through the private maintenance client. Expect one row. Keep these identifiers out of Git and public logs.

```sql
begin read only;
select i.id as incident, i.opened, d.epoch as held, d.atlas_until,
       r.seq, r.receipt, encode(sha256(convert_to(t.batch,'UTF8')),'hex') as batch_hash,
       boga_preview.standby_closed() as sealed, p.held_at, h.online, h.contact
from boga_authority.decision d
join boga_ops.incidents i on i.epoch=d.epoch and i.closed is null
join boga_ops.renewal r on r.epoch=d.epoch-1
cross join boga_preview.trial t cross join boga_auto.policy p cross join boga_ops.probe h
where d.phase='hold' and not d.automatic and t.site='frankfurt' and t.phase='closed';
rollback;
```

## 2. Obtain approval for this incident

Verify the administrator's identity through an established authenticated channel. Show the incident, held generation, batch, checkpoint and receipt, reason for the hold, preflight results and outstanding risks. The trial has no certified loss bound. Explain the temporary change to the Frankfurt decision rule and ask explicitly.

> Do you approve one restart of the original Atlas Preview writer for incident
> &lt;ID&gt;, generation &lt;epoch&gt;, at the reviewed checkpoint? This uses the two
> existing management connections in place of the usual two-factor approval.
> Frankfurt stays closed. The normal rule must be restored before Atlas can save.

Require an unambiguous yes for the stated scope. Silence, a prior approval, merging this runbook, access to either server and restored connectivity grant no permission. Stop on refusal, withdrawal, uncertainty or changed evidence. A changed incident, a new hold or an abandoned attempt requires a new decision. Never schedule this procedure.

Retain the authenticated request and response, administrator identity, UTC time, operator and evidence privately. Export the verified decision as private JSON bytes with these fields.

| Field | Value |
| --- | --- |
| `administrator`, `approved_us` | Verified administrator identifier and actual decision time in UTC Unix microseconds after the incident opened |
| `decision` | `approve_preview_atlas_restart` only for the explicit decision above |
| `incident`, `held` | Canonical incident UUID and integer generation from the reviewed hold |
| `receipt`, `batch_hash` | Exact reviewed receipt and batch digest |

The operator verifies the human decision outside the database. The tools check scope and record the file's SHA-256 digest for audit. A hash cannot authenticate the administrator. Never construct approval from a live incident alone.

## 3. Rehearse, then restart once

Use the reviewed [operator module](../supabase/scripts/failover/preview_restart.py) and [transaction template](../supabase/scripts/failover/preview-restart.sql) through the private maintenance runner. They are offline tools. Never install them in migrations, startup or a phone API. Rehearse changes on an isolated synthetic pair first.

1. Recheck the approved scope and wait for both expiry plus 30 seconds and 120 seconds under hold. Stop only the Preview sender. Keep the independent observer running. Freeze configuration and worker changes. Hold the runtime and sender locks and preserve private copies of `current`, `pending` and `policy.json`. Leave identical unclaimed queues intact.
2. Supply `approval` as a mapping with `incident` read independently from the live controller and `record` containing the unchanged verified JSON bytes. Use the enrolled Atlas connection, private state folder and original sender policy. Fetch `head` through the restricted sender. If Atlas still records the expired grant, obtain a fresh zero-expiry hold response from Frankfurt via `boga_transfer.renew(held, receipt)` in a transaction allowing row locks. Call `surrender(atlas, authority, head, policy, approval)`. Confirm Atlas is protected, nonwritable and records the held epoch with no grant.
3. Call `inspect(atlas, folder, policy, head, held)`. Execute the SQL returned by `transaction(observation, approval)` inside an explicit Frankfurt transaction with stop-on-error and **ROLLBACK**. This rolls back only the controller rehearsal. Atlas remains fenced. On a new connection verify the original decision rule, hold, journal and receipt are unchanged and no restart was recorded.
4. Recheck approval and all preconditions. Fetch a fresh head and observation. Submit the same procedure once with **COMMIT** while the observation is under 15 seconds old. Retain this observation. Independently verify one authorized audit entry with the matching approval digest, the closed incident, the original decision rule, the next Atlas generation and exactly one new baseline checkpoint. Both sites must still reject writes.
5. Wait for a fresh independent observation in that generation. Within the five-minute activation window call `adopt(atlas, sender, folder, policy, held, observation)` with the committed observation. It verifies the source and journal before advancing the policy. Only a fresh committed exchange and its proof can open Atlas. Resume the normal sender promptly.

**Stop on any mismatch, timeout or unknown outcome.** Preserve logs and state. Inspect the decision, audit, actual grants, checkpoint head and both journals before deciding next steps. If writer isolation is uncertain, stop renewal and confirm fencing. Never replay a commit, restore an old journal over a newer receipt, reseed, delete queues, synthesize evidence or force a grant. Escalate for review and fresh approval before a new attempt.

## 4. Verify and record the outcome

- Check the running sender and observer. Sample twice at least 30 seconds apart. Require advancing committed receipts and renewals, fresh observations, matching valid Atlas permission, zero misses, no open incident and Frankfurt still closed to writes, promotion and phone traffic.
- Verify gateway health and the current Atlas route. Reopen Preview with the same account and Atlas backend. Confirm sync completes and any queued edits reach a subsequent checkpoint. Record phone verification as pending if the device is offline.
- Add UTC times, approval reference, audit sequence, before and after checkpoints, worker state, checks and any remaining uncertainty to the private incident record. Investigate the original interruption separately. A successful restart does not establish its cause.
