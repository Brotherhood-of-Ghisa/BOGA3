# Notification delivery contract

> **Owns:** installation/account binding, operational delivery and provider receipts.
> **Load when:** changing notification RPCs, the worker or native registration.
> Product eligibility remains in `docs/product/notifications.md`.

## Boundaries

`app_public.notification_*` tables are operational, outside Sync v2; they have
no `owner_user_id`, client table grants or permissive RLS policies. App RPCs
derive identity from Auth, reject OAuth clients and require a live Auth session.
Group preferences use the existing indistinguishable membership boundary.
The service-only worker never participates in personal sync. No event producer
automatically enables hosted sending.

## Workout source and summaries

The source ledger records original activity times and a migration cutover.
Pre-cutover completed history never replays; a pre-cutover active workout can
complete freshly without replaying its start.
An isolated session trigger appends immutable activity moments and queues each
fresh, non-forfeited moment once; shared sources kick the worker. Start admission
survives completion before admission. Descendant writes queue and kick nothing. Raw intake
retains no source/workout/allocator locks. Admission claims a bounded batch of queued sources,
locks their share groups then all sources before enqueue, tracks and starts each
once, then forgets it; it never rescans recent sessions or replays stream
history. Nothing repairs a failed trigger later: a missed share or a failed
admission loses that alert and is logged. Missing first moments fail closed;
known failed admissions become immutable forfeiture markers, never newer source
timestamps. If both the isolated write and its diagnostic fail, erased earlier
timing cannot be reconstructed.

A completion summary follows [[notifications.workout-delivery]] and
[[notifications.achievements]]. A tracked workout is ready (`ready_at`) once
completed, out of agent control, and held by no live job: its session job, its
member's target job in a group it is shared to, or a comparison job its linked,
non-Incognito blocks reach that publishes the whole graph or whose delta names
its member with no set or one of its sets. The write that makes the last of
these true marks it under the source lock and kicks the worker once: admission,
a publication draining the last holding job, a completed session or target
evaluation, a park (counted as drained), or an agent's control release (requeuing
admission). A session drain names its session and a publication holds
its group, so marking waits for an admission in flight; a target drain or a
comparison park reads recent shares, so a completion admitted and evaluated
inside it is left to the hourly sweep, which marks any caught-up workout of the
last day. Later sets never revise it.

`notification_workout_prepare` admits queued moments and claims up to its limit
of ready, unsent workouts, each with every live, published target's visible
board rows and the lifter's entry; the worker counts it
(`apps/mobile/src/notifications/workout-events.ts`) and
`notification_workout_enqueue` stores the counts. A run re-prepares while
batches come back full (five rounds at most), sends, and exits, never
scheduling itself, so a refused save, a delayed retry or a larger burst waits
for the next kick or sweep. Only a sweep-started run (`source: 'sweep'`)
prunes. Handoff
checks only that the session is still completed and not deleted; otherwise the
delivery retries. The migration that introduced this marked every pending
completion as handed off without a summary.

The app confirms nothing after sync. Only older builds call
`notification_pending_completions` and `notification_confirm_completion`; both
keep their grants and identity checks, return an empty page and an
acknowledgement, and read or write nothing else.

The comparison publisher writes no notification rows except readiness marks. Standalone rank changes (certification, corrections, links,
membership, rules) send no alert yet (#737). Operational snapshots are pruned
after the original completion delivery window; minimal workout/intent
tombstones preserve deduplication. Account deletion cascades them.

## Installation lifecycle

An installation uses a random UUID and a 32-byte random capability, whose
SHA-256 digest is stored. Rebinding an existing installation requires that
capability. Registration checks the service-configured project, environment,
bundle identifier and payload version; these are compatibility gates, not
binary attestation. Local registrations accept only synthetic local tokens.
Preview/production use Expo only with an exact configured project/environment/
bundle; actual sends require explicit isolated device-test or rollout enablement.
Preview and production accept Expo token syntax; possession is not proof of APNs ownership.

Account, Auth session, token or encryption-key changes rotate a random binding
UUID and cancel unsent old-binding deliveries. Tokens are unique within the
configured project/environment. A single registration allocator lock serializes
token reassignment before any installation row locks; enqueue and pruning share
that allocator before their intent/FK or installation writes. A registration whose
active installation row already holds every input (account, Auth session, token,
encryption key, permission, opt-in) returns its binding first, with no allocator
lock, row lock or write; any difference takes the locked path. Permission and opt-in are installation state;
categories and group mutes are account preferences ([[notifications.defaults]]).
The sender verifies the current binding and live Auth session again at handoff.
Permission is the latest client report; OS changes cannot be observed instantly.

Offline logout cannot notify the server synchronously. The native client must
delete its shared encryption key/current binding **before** clearing auth or
switching accounts, and attempt remote unregister when possible. Push requests
contain only generic `BoGa` / `Open the app to view your notification` fallback
text. Public preview and routing are encrypted, never placed in clear provider
data. A service extension decrypts only for the locally current account/binding;
missing key, mismatch, expiration, malformed data and timeout retain the generic
fallback and provide no route. Logout also clears delivered/pending alerts; an
already decrypted OS alert or accepted native handoff can race that asynchronous
cleanup. Key invalidation prevents new decrypt/routing, not instant OS recall.
A content-extension account check alone cannot
protect the system banner, which is why the service extension is required.

Encryption uses standard AES-256-GCM: a fresh 12-byte nonce; standard base64
key/nonce/ciphertext; ciphertext ends with the 16-byte authentication tag.
AAD is UTF-8 `boga-notification-v1:<binding UUID>`. Edge WebCrypto and iOS
CryptoKit share this format. Clear data is exactly `{v:1,bindingId,nonce,ciphertext}`.
The encrypted projection carries its original expiry and recipient identity;
native code validates both before rendering or routing. Keys are service-only
operational secrets, never returned by a read RPC or logged.

## Native app integration

`apps/mobile/src/notifications/` owns the injectable Expo adapter, confirmed
server preferences, installation lifecycle and pending encrypted tap. The auth
service calls its synchronous account boundary before publishing an identity
transition or explicitly signing out; a failed Keychain deletion stops that
mutation. Initial restore preserves a matching account/session binding for a
cold-launch tap. Unsupported builds remain usable without registration.
Bundle identity selects preview/production; it is separate from APNs' own
sandbox/production token inference.

The local Expo module under `apps/mobile/modules/boga-notifications/` shares
one atomic Keychain binding with the two extensions. Registration material uses
platform randomness and preserves installation capability independently from
the current decryption binding. Existing Auth SecureStore access remains in
the app's default Keychain group. The plugin generates extension targets,
shared entitlements and embedded fonts; applied launch colour roles are shared
through an atomic app-group file, so expanded content follows the app theme.
The service extension leaves the original encrypted envelope in `userInfo`;
the content extension and app tap both decrypt again against current identity.
Native and JS readers validate version, recipient, binding, expiry and routing
shape before use. In the foreground an alert shows the iOS banner without sound and never
navigates (`apps/mobile/src/notifications/native-adapter.ts`).

Settings' Notifications page reuses shared controls and reflects OS permission,
registration and confirmed server preference state. Group mute uses the live
membership RPC. Failed writes retain confirmed values with Retry; account and
group changes remount their controls. No background write queue is introduced.
Foreground checks read OS permission locally and reuse confirmed server
preferences for ten minutes. Permission or token changes refresh preferences
immediately. Explicit Settings refreshes and account changes also read the server.
The client stores a fingerprint of the last successful registration (installation,
token, key hash, user, auth session, permission, opt-in) with its time and calls
`notification_register` only when it differs, the Keychain binding is gone or it is
24 hours old; the 24 hours is how a server-side retirement without a local token
event is repaired. A launch, Settings visit or token event reads the token; a plain
foreground trusts the listener. Account change, disable and permission loss clear it.
The root tap bridge stays alongside the mounted navigator, waits for its key
and existing auth/first-sync gates, then requires a live authorized session read.
It rechecks identity after that request. Offline taps retain only the encrypted
intent for explicit retry; dismissal discards it. Duplicate taps never stack the
current target, and access failure opens existing unavailable words in a sheet.

## Durable delivery

One intent per recipient/lifter/session/start-or-completion implements
[[notifications.workout-delivery]]. Original event time and deadline never move
on an update ([[notifications.freshness]]). Only a newer generation replaces
unsent contributions. A sending handoff defers generation adoption until its
result; an accepted or uncertain summary freezes content and cancels stale
unsent installation deliveries. Each intent captures eligible installation bindings once;
re-registration never replays historical deliveries.

Meet pushes ([[notifications.meets]]) use the same pipeline with one intent per
recipient/meet/start-or-end, no lifter and a fixed generation; their rules are in
`group-meet-contract.md`, "Notifications".

Four jobs run concurrently per fresh claim, with at most five claim rounds
per receipt/send phase; no claimed job waits behind a serial twenty-job batch.
Claims are fenced by random claim UUIDs. Admission and the sending lease use
fresh wall-clock time after policy/source lock waits. A leased job can recover
after worker death. Handoff changes it to `sending`; a crashed or timed-out
handoff becomes `uncertain`, parked for diagnosis rather than blindly resent.
Completion handoff waits for live installations' fresh admitted starts to settle,
and for an in-flight start handoff; other unsent starts are cancelled. A provider
ticket settles that handoff, but does not prove display.
Explicit temporary rejection backs off, at most five send attempts; permanent
payload/credential errors park with an allowlisted code. Sending-disabled jobs
have an explicit state and are reconsidered only while their original expiry
permits. Provider `expiration` is the original absolute Unix-second deadline; omit
relative `ttl`, which takes precedence and could renew expiry after handoff
delay. The adapter checks expiry immediately before the request.

Preparation rechecks opt-in, permission, binding/session, category/mute state,
membership, live share/session and expiry. It composes a narrow public preview
from current names and authorized contributions;
no privileged raw event is a push payload. The workout's gym display name is
resolved through the lifter's live owner-scoped row before encryption. Event
producers must refresh coherent achievement contributions before handoff; the
dormant foundation creates none.

Ticket IDs persist; receipts start after 15 minutes, retry with bounded backoff
and stop after 24 hours. `DeviceNotRegistered` disables only the matching token
binding, so an old receipt cannot deactivate a rotated token. Receipt success
means provider acceptance, never device display. Completed intents retain their
logical identity; maintenance removes secret/payload contents after 30 days,
preserving the minimal deduplication tombstone. Logs contain job IDs and
allowlisted outcomes only, never tokens, ciphertext, names, secrets or raw errors.

## Local verification

The deterministic sink is enabled only by the local configuration and handles
synthetic tokens; the production adapter uses Expo's fixed HTTPS endpoints.
Provider sending defaults off. A service-only due-work check gates both the
hourly backstop's HTTP invocation and duplicate worker requests; a worker run
the backstop starts logs its work (`app_logs`) only when it did some. It keeps
due sends, expired leases and deliveries, receipts (including exhausted or
expired receipt windows), queued admissions, ready summaries and pruning
independent from new-send enablement.
Private-only source edits do not kick the worker. A transaction consumes its
kick only after a request is queued, so an idle early row cannot suppress later
work in the same transaction. The backstop uses Vault entries
`notification_worker_url` and `notification_worker_key`; absent entries do
nothing. The key matches the runtime's default secret API key, with legacy
service-role fallback for projects without one. The worker accepts both runtime
credentials. Releases authenticate a read-only worker probe before building. Configure
credentials only under explicit hosted rollout authority. Tests use real sync intake,
publication and service boundaries, with synthetic local registrations.
Use `./boga test fast` plus the operator-agreed backend lane set; registration,
claims and the sink contract live in `supabase/tests/notification-delivery.sh`;
start admission, trigger points and publication in `supabase/tests/notification-workout-events.sh`,
which also asserts `supabase/tests/notification-idle-benchmark.sql` (idle work
must not grow with recent workouts or history); summary content, holds and
kicks in `supabase/tests/notification-workout-summaries.sh`.

## Rollout boundary

Before signing/submitting a device build, load
[`ios-release.md`](../../procedures/ios-release.md) and agree the profile and
release identity with the operator. Local gates do not authorize hosted sending.

1. Apply the forward migrations before shipping the compatible client; keep
   notification sending disabled. Deploy the current worker under the existing
   service-only/Vault invocation boundary.
2. Configure the one notification environment with the exact EAS project and
   chosen bundle: preview `com.phano.boga3.dev` or production `com.phano.boga3`.
   The singleton configuration accepts one environment at a time. Keep Expo
   credentials, including `EXPO_ACCESS_TOKEN` when required, server-side.
3. Provision the app and both generated extension targets, their shared app
   group/Keychain entitlements and APNs credentials through the approved signing
   workflow. Rebuild the binary; a JavaScript update cannot add these targets.
4. Use explicitly authorized test accounts in an isolated group on signed
   devices. Opt in through Settings and verify start/completion, expanded theme,
   denied permission, muting/categories, cold-launch Back and account switching.
   Enable actual Expo sending only for that agreed test/rollout window; local
   synthetic sink success is not provider or device-display proof.
5. Record the signed-device evidence before closing the feature. Revert sending
   to disabled if the test fails; native generic fallback and original deadlines
   remain unchanged. Publish a release only under separate operator authority.
