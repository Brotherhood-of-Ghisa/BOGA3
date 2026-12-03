# API AuthN/AuthZ Guidelines

> **Owns:** authN/authZ and API development/consumption rules. **Not here:** backend local-dev runbook → `supabase/README.md`; sync RPC contract → `tech/sync-v2-server-contract.md`. **Load when:** auth, RLS, or backend API work.

## Purpose

Minimal authN/authZ context every agent must know before:

- developing new backend APIs
- consuming backend APIs from the mobile app

This is the shortest operational summary. Use the "Further reading" section when a task changes auth, `RLS`, or security posture.

## Status / scope

- Applies to the current backend baseline (`Supabase`).
- Captures the agreed design baseline for auth/authz and API usage.
- Includes the mobile auth bootstrap/session baseline as it affects API consumers.

## Minimal rules (must know)

1. Backend auth/authz stack is `Supabase Auth + Postgres RLS`.
2. Authorization must be backend-enforced (`RLS` / DB constraints), never FE-only.
3. Auth method is `email + password` only.
4. Public self-signup is disabled.
5. User creation is controlled/admin-provisioned only (script or dashboard admin flow).
6. User-owned app rows normally use direct ownership linkage to `auth.users(id)` via `owner_user_id`; the `user_profiles` table is the explicit exception and uses `id = auth.users.id`.
7. MVP sync-domain tables are user-private (including `gyms` for now).
8. Child tables also carry redundant `owner_user_id` and must enforce ownership consistency with parent rows (constraints/FKs).
9. `RLS` must be enabled on all user-owned tables with deny-by-default posture.
10. Normal app access uses `anon` key + user JWT; never use `service_role` from mobile/client code.
11. `service_role` is server-only/admin-only (provisioning, maintenance, tightly scoped backend tasks).
12. API changes must include negative-path tests for unauthorized and cross-user access denial.
13. Supabase OAuth tokens carry `client_id`. Agent tokens never reach a
    domain table: direct domain-table access and sync/profile/log writes
    require `client_id IS NULL`; agent reads and permitted writes go only
    through the dedicated BoGa3 agent API.
14. Privileged application RPCs that bypass RLS, including `SECURITY DEFINER`
    developer helpers, must independently reject non-null OAuth `client_id`
    claims before executing any read or write body. Request identity is never
    derived from row data: no trigger may write `request.jwt.claim*`
    (PostgREST sends identity only in `request.jwt.claims`, so a trigger-set
    `claim.sub` becomes `auth.uid()` before RLS `WITH CHECK` runs). The plan
    graph_version and provenance-lock triggers are `SECURITY INVOKER`, so
    their parent reads, locks and bumps obey the caller's RLS. Only service-role-only agent RPCs may set
    an owner context, from their validated `p_owner` argument
    (`supabase/tests/sync-v2-plan-graph-identity.sh`).
15. Group domain authorization (`docs/specs/tech/groups-contract.md`; as-built and proven by `./boga test groups-contract`) is DB-enforced through `SECURITY DEFINER` RPCs. Group tables have RLS enabled with no permissive client policies and no direct client privileges. Every read and write goes through an `app_public.group_*` RPC that derives the caller from `auth.uid()` and checks active membership and role inside the function. Private source entities (`exercise_definitions`, `sessions`, …) keep their owner-only RLS unchanged. Co-members read a member's shared sessions only through those RPCs. Exceptions include the service-role `app_public.agent_group_prediction_*` RPCs, callable only by `agent-api`, which take a validated `p_owner` and `p_client_id` and re-check membership and the group's Predictions setting, and the service-role or operator-SQL `app_public.group_predictions_reset` (the post-test reset), which refuses OAuth and app claims ([`tech/group-predictions-contract.md`](tech/group-predictions-contract.md)).
16. **RLS recursion prevention.** Group membership and role lookups MUST use `SECURITY DEFINER` helpers with `SET search_path = app_public, pg_temp`. If a later phase adds RLS policies on group tables (for example for Realtime), those policies must call the helpers. Direct subqueries on `group_memberships` inside `group_memberships` policies are prohibited (Postgres `42P17`).
17. Every app group RPC and `SECURITY DEFINER` app group helper independently rejects non-null OAuth `client_id` claims with `AGENT_FORBIDDEN` (rule 14). The `agent_group_prediction_*` and `agent_group_technique_*` RPCs follow rule 15. They are service-role only and take `p_client_id` from the calling agent's validated grant. Technique video RPCs also recheck the active Make changes grant and technique-video access ([[agents.technique-videos]]).
18. Group non-membership and nonexistence must be indistinguishable to the caller (`NOT_FOUND`). A member whose role disallows an action gets `FORBIDDEN`.
19. **Certification authz** implements [[groups.certification]]. The RPCs enforce current membership, another member's eligible record set and a live comparison (`VALIDATION`/`NOT_FOUND`). They enforce certifier-only withdrawal and owner/admin cancellation (`FORBIDDEN`). RPCs create witnesses; the evaluator and failure-isolated source-mode trigger perform server corrections. Certification tables have no client privileges.

When changing installation registration, preferences or notification delivery,
load [`tech/notification-delivery-contract.md`](tech/notification-delivery-contract.md).
Notification RPCs derive account identity, reject OAuth and revoked Auth sessions;
installation keys/tokens and worker RPCs are service-only.

## Practical guidance for API developers (backend)

- Prefer simple ownership policies on each table: compare `owner_user_id` to `auth.uid()`.
- Do not trust handler-level checks alone; keep DB constraints and `RLS` as the source of truth.
- Validate custom API inputs at the boundary (Edge Function/server handler) and rely on DB constraints for invariants.
- Do not expose `auth` schema via API surfaces.
- Treat `owner_user_id` as immutable after insert unless a task explicitly defines a safe migration/admin path.
- **Group domain**:
  - Encapsulate membership and role checks in `SECURITY DEFINER` helpers with `search_path = app_public, pg_temp`, which guards against schema injection. These helpers bypass RLS, so their callers must filter explicitly by the caller's active membership.
  - Group tables must not carry an `owner_user_id` column. The Sync v2 drift checker treats every such `app_public` table as a synced entity.
  - Group reads return a shared session's live set rows raw (planned and skipped included; "performed sets only" is a display rule on the device) and never GPS columns (`docs/specs/tech/groups-contract.md`).

## Optional bodyweight-aware group projections

Group RPCs retain rules 15–19 and expected-revision checks described in
[`groups-contract.md`](tech/groups-contract.md).
Group preference/contribution rows, score projections, queues and internal
certification dependency digests have no direct client privileges. The evaluator
may resolve an applicable private reading only through a service-only helper and
only after group/member/session authorization, with the group preference enabled
and contribution positive. Off/zero evaluation performs no private-reading
lookup. No public RPC, cache, event or
certification response exposes its value, date, identifier, history, provenance
or digest. Worker-only claim/prepare/publish/fail RPCs require service-role
access; the Edge endpoint still requires its Vault-held secret.

### Competition disclosure contract

[The protocol-4 competition contract](tech/group-competition-contract.md)
requires the exact capability header on every group RPC, after the
app-user/OAuth checks. Its readers enforce its current-setup disclosure rule across
board, history, session and summary RPCs, hide absolute counterparts and private
dependency digests, and use random write tokens. Ordinary Off sharing
intentionally retains the documented cross-mode/cross-group inference limit.
Private Sync v2 protocols are separate.

## Read-only coaching projections

`agent-api` batches owner-filtered private settings, exercise contributions,
kg set values and as-of contexts, then uses the same typed calculation boundary
as mobile. The private preference is authorization-sensitive output policy:
while disabled, coaching uses ordinary calculations and exposes no reading or
bodyweight provenance. While enabled, an authorized coach may receive an
applicable reading only when a positive contribution makes the returned result
bodyweight-aware; zero-contribution results remain ordinary and omit reading
context. A missing reading follows the personal zero fallback.

The service-only `session_weight_contexts(owner,session_ids)` helper resolves
only already-authorized sessions. Normal authenticated/OAuth clients cannot call
it directly, and no endpoint exposes the measurement timeline. All payload
weights are kg and removed unit/mode/movement/loading fields are absent.
`metric_revision: working_sets_v11` identifies the current response: derived
figures and counts read working sets only ([[set.eligibility]];
[training-metrics contract](tech/training-metrics-contract.md) §1–§2).
Live OAuth grant validation, non-member/nonexistent equivalence, read-only routes,
direct-table denial and existing MCP tools remain enforced. Full response
semantics live in [`agent-api/README.md`](../../supabase/functions/agent-api/README.md#optional-bodyweight-calculation-response).

Imported health activities follow the same boundary: OAuth tokens read them
only through `agent-api` under the base read grant ([[agents.health-activities]]),
and only the owner's app session writes them, through a `SECURITY DEFINER` RPC
that rejects OAuth `client_id`s. When changing either path, load
[`tech/health-activities-contract.md`](tech/health-activities-contract.md).

Group prediction writes are the exception to the per-agent permission row below
([[agents.group-predictions]]).
An agent's offers, withdrawals and CoW scheduling are gated by the group's
Predictions setting and by membership, not by `public.agent_plan_permissions`.
Load [`tech/group-predictions-contract.md`](tech/group-predictions-contract.md)
for offers and withdrawals, and
[`tech/group-predictions-agent-contract.md`](tech/group-predictions-agent-contract.md)
for the agent reads and CoW scheduling.

The base OAuth grant stays read-only. A coaching client may read the upcoming
plan queue, create new plans/programmes, edit exercises and set weekly muscle
targets only while an
app-owned, default-denied `public.agent_plan_permissions` row (the app's
write-access switches, [[agents.write-access]]) matches the live grant timestamp; a missing, false or
grant-mismatched row returns `403 PLAN_PERMISSION_REQUIRED` before any
referenced resource is resolved. The planned edit routes for authored plans and
programmes require a separate grant ([[agents.write-access]] records their
implementation status) and specify `403 PLAN_EDIT_PERMISSION_REQUIRED` if
disabled. Agent writes go through service-role-only atomic RPCs. Exercise and
weekly target writes check revisions; plan edits check graph versions. Agent
writes outside the separate logging permission never touch performed rows. For
workout authority and revision-aware app handoff, load [agent workout logging](tech/agent-workout-contract.md)
([[agents.write-access]]). Details for other writes in
[`session-planning-contract.md`](tech/session-planning-contract.md) §6 and the
[agent API contract](../../supabase/functions/agent-api/README.md#exercise-editing)
and [`#muscle-targets`](../../supabase/functions/agent-api/README.md#muscle-targets).

## Practical guidance for API consumers (mobile/app)

- Use client-safe Supabase credentials only (`anon` key), plus the authenticated user session token.
- Mobile auth bootstrap reads `EXPO_PUBLIC_SUPABASE_URL` + `EXPO_PUBLIC_SUPABASE_ANON_KEY`; missing config must not crash the app, and the route layer must stand aside for local-only tracker routes. The sign-in screen still shows the disabled auth state when opened directly.
- Persist and restore the normal `Supabase Auth` session; do not invent an app-specific long-lived token format.
- Assume all user data access is scoped to the authenticated user by backend policy.
- Never assume the client can override ownership (`owner_user_id`) for another user.
- For profile work, read/write `app_public.user_profiles` as the authenticated user and lazily create the row on first profile load/save if it does not exist yet.
- Email and password updates stay on the `Supabase Auth` user object (`auth.updateUser`), not in `app_public.user_profiles`.
- Keep auth/profile failures route-local and inline; sign-in/sign-out/profile errors must not block local-only tracker routes or imply hidden sync side effects.
- Handle auth failures and `RLS` denials as expected runtime outcomes (not exceptional backend bugs by default).
- Do not embed or request `service_role` credentials for any app feature.

## Mobile app login/session routing policy

The mobile app's top-level product contract is **login before use**. App launch
may restore a persisted Supabase Auth session automatically, but cached local
SQLite app data is never treated as proof of identity. Without a live Supabase
session, the route layer must render the sign-in route (or the sign-in-unavailable
state when auth config is missing) before any data screen can paint.

### Decision flow

```mermaid
flowchart TD
  launch[App launch / RootLayout mounts] --> auth_boot[AuthProvider bootstraps auth state]
  auth_boot --> config{Supabase mobile env configured?}

  config -- No --> missing_env[Auth snapshot: ready, no session, disabledReason]
  missing_env --> guard_no_env[Root stack: app access, sign-in still reachable]
  guard_no_env --> sign_in_disabled[/sign-in: show sign-in unavailable + missing env]

  config -- Yes --> restore[Supabase auth.getSession from persisted auth storage]
  restore --> restoring{Restore in flight?}
  restoring -- Yes --> loading[Restore guard shows neutral Loading state]
  loading --> restore
  restoring -- No --> session{Restored session?}

  session -- Yes --> stale{Sync raised AUTH_REQUIRED?}
  stale -- No --> app[Render app screens]
  stale -- Yes --> sign_in[/sign-in: ask user to sign in again]

  session -- No --> sign_in
  sign_in --> credentials[User enters email + password]
  credentials --> success{signInWithPassword succeeds?}
  success -- Yes --> persist[Supabase persists session; auth snapshot has session]
  persist --> app
  success -- No --> inline_error[Stay on /sign-in and show inline error]
```

### Case table

| Case | Expected behavior | Why |
| --- | --- | --- |
| Auth config exists and a persisted Supabase session restores | Auto-enter the app. | The session is the authenticated identity; no manual login prompt is needed. |
| Auth config exists and no session restores | Redirect to `/sign-in`. | The app has a working credential path and no authenticated user. |
| Auth config exists, a stale session is present, and sync reports `AUTH_REQUIRED` | Redirect to `/sign-in`. | The server has rejected the current auth state; route to credential repair instead of showing a generic sync error. |
| Auth config is missing | Route to `/sign-in` and show the disabled auth message. | Misconfiguration must be visible and fail closed; it is not permission to use local-only data screens. |
| User signs in successfully | Persist the Supabase session and allow app screens. | Supabase Auth owns session persistence and token refresh. |
| User signs in unsuccessfully | Stay on `/sign-in` and show inline feedback. | Failed credentials must not transition into app state. |
| User signs out or switches account | Clear the session and wipe local account-scoped data before the next account uses the device. | Prevents one user's local data from leaking into another account or suppressing first-sign-in restore. |
| Device is offline at launch with a valid persisted session | Allow app screens from the restored session; sync waits until reachable. | Offline availability is tied to an already-authenticated cached session, not anonymous use. |
| Device is offline at launch with no persisted session | Show `/sign-in`; sign-in may fail until network/auth is available. | Cached local app data alone is not authentication. |
| A future guest/offline mode is explicitly added | It must be a distinct product mode with clear UI, disabled sync/profile/server features, and separate tests. | Guest/local-only use must be deliberate, not a fallback from broken auth. |

### Implementation ownership

- `apps/mobile/src/auth/supabase.ts` owns mobile Supabase client config and persisted-session options.
- `apps/mobile/src/auth/service.ts` owns bootstrapping/restoring the Supabase Auth session and publishing the shared auth snapshot.
- `apps/mobile/src/sync/use-auth-required-redirect.ts` owns the pure "should route to sign-in?" selector.
- `apps/mobile/src/navigation/root-route-access.ts` owns the root access level (`sign-in` / `sync-setup` / `app`) built on it, and `apps/mobile/components/navigation/root-stack.tsx` enforces it with one `Stack.Protected` group per level (`docs/specs/ui/navigation-contract.md` "Router baseline").
- `apps/mobile/components/navigation/auth-route-guard.tsx` owns the neutral loading view while the session restore is in flight.
- `apps/mobile/app/sign-in.tsx` owns credential entry, inline auth errors, and the missing-auth-config disabled state.

## Local development / test expectations

- Use local Supabase runtime for auth/RLS/API verification when backend authz behavior changes.
- Use deterministic fixture identities (`user_a`, `user_b`) for ownership tests.
- Prefer real local Supabase Auth sign-in flows for auth tests (success/failure), not only mocked tokens.
- For mobile auth bootstrap/session work, cover the no-session, stored-session, and sign-out/session-clear paths before moving to profile UI tasks.
- For profile changes, add local-Supabase contract coverage for `user_profiles` owner read/update/insert behavior plus mobile tests for username/email/password mutation states.
- For final auth/profile proof, run the real iOS simulator happy path against local Supabase using the deterministic fixture credentials exposed by `supabase/scripts/auth-fixture-constants.sh`.
- For group-domain changes, extend `./boga test groups-contract`
  (`supabase/tests/groups-contract.sh`). It provisions its own per-run users
  rather than `user_a`/`user_b`, and covers the role matrix, non-member ≡
  nonexistent `NOT_FOUND`, `AUTH_REQUIRED`/`AGENT_FORBIDDEN` on every RPC, and
  direct-table denial.
- Required test coverage for auth-sensitive API changes:
  - success path
  - unauthenticated denial
  - cross-user denial

## Minimal security hygiene

- Never log passwords, JWTs, refresh tokens, `Authorization` headers, or service-role keys.
- Keep auth error responses generic where user enumeration risk exists.
- Use Supabase built-in auth rate limiting/config hardening (no custom rate limiter required unless scoped by a task).

## Further reading (load when needed)

- Testing requirements for backend auth/RLS/API work:
  - `docs/specs/06-testing-strategy.md`
- Local Supabase runtime and fixture commands:
  - `supabase/README.md`
