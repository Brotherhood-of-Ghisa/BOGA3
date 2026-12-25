# Navigation contract

Load for routes; update with code. Route owners: `screen-map.md`.

## Router baseline

- File-based `expo-router`: layout `apps/mobile/app/_layout.tsx`, root declarations
  `apps/mobile/components/navigation/root-stack.tsx`.
- Encode links with `apps/mobile/src/navigation/routes.ts` or
  `apps/mobile/src/navigation/active-session-entry.ts`.
- Tab roots live in `apps/mobile/app/(tabs)/`; `(tabs)` never appears in URLs.
  Other screens are root-stack routes.
- **Two kinds of page.** Tabs use `PageHeader` (Groups: a tab header), without Back. Other pages use native headers; Back returns to origin.
  `/exercise-catalog`, `/settings`, `/tools` and `/bench-angle` also keep the tab bar
  (`apps/mobile/components/navigation/tab-owned-page.tsx`).
- **Motion** ([ux-rules](ux-rules.md) Pages 2): a tab press on a page over the
  tabs closes it unanimated (`useOpenMainTabFromPage`); the summary fades.
- The shell is `apps/mobile/src/navigation/main-tabs.ts` — Today / Train /
  Progress / Groups, then More as an in-card ⋮ — drawn by `MainTabBar`
  (`apps/mobile/components/navigation/main-tab-bar.tsx`) on every screen that
  shows tabs. `/stats-history` and
  More’s tab-owned routes select their owner in `resolveMainTab`. Tab roots in
  `apps/mobile/app/(tabs)/_layout.tsx` select no tab unless `main-tabs.ts` maps them.
- Train hosts the workout in progress: the session view replaces its disc, so
  switching tabs mid-workout is a tab switch. Every other way in opens Train
  (`useOpenActiveWorkout`, `dismissTo`); nothing on Today does.
- Sync cadence is route-independent: the scheduler
  (`apps/mobile/src/sync/scheduler.ts`) never reads the active route, and a
  screen's writes reach it only through the shared post-commit nudge
  (`apps/mobile/src/sync/write-nudge.ts`).

### Root route access

The navigator declares every root route under a `Stack.Protected` group;
`useRootRouteAccess` (`apps/mobile/src/navigation/root-route-access.ts`) selects
one access level. Screens never redirect to gate themselves:

| Level | When | What exists |
| --- | --- | --- |
| `sign-in` | auth is configured and there is no session, or a sync cycle reported "no signed-in user" | only `/sign-in`, so a configured-but-signed-out launch never reaches a data screen |
| `sync-setup` | a signed-in user whose first sync has not drained (`sync_runtime_state.bootstrap_completed_at` is null) | only the first-sync block `/sync-setup` |
| `app` | everything else, including an unconfigured build (no working credential path, so no session or first sync can ever exist) | the rest; `/sign-in` stays reachable so a direct open can explain the disabled credential path |

- Anything short of a set bootstrap flag keeps the `sync-setup` block, so an
  unexpected gate state fails closed instead of opening data routes. The block's
  only ways out are the two transitions below; a retryable cycle error offers one
  Retry firing exactly one cycle, and `UPDATE_REQUIRED` explains the required app
  update with no Retry.
- When the level changes, its old routes leave the stack; the router
  lands on the first declared route: `/sign-in`, `/sync-setup`, or `index`
  (which redirects to `/today`). A deep link to another level's route lands the
  same way. Group order in the root stack therefore matters.
- Never unmount the navigator to gate access: expo-router 57 reverts routes
  and loops. Only the restore guard's neutral view precedes its first mount,
  until session restore and the persisted first-sync flag resolve.
- Every root route file must be declared in the root stack: Expo Router appends
  an undeclared one outside every `Stack.Protected` group
  (`__tests__/root-stack-routes.test.ts` fails on one).
- Dev/test routes follow app routes and never become a landing route.
  `/maestro-harness` lifts first sync; `/ui-gallery` uses
  `src/utils/isUiGalleryAllowed.ts` in both navigator and route. Both exclude
  `sign-in`; gallery also excludes release/StoreClient and has no navigation entry.

## Param rules

- **Params open selections.** Keep selections in-route except documented pushes.
  Changed tab params re-enter, identical params do not.
- **A missing, unknown, deleted or unauthorised target renders an in-route
  unavailable state.** No route crashes on a bad param and none redirects away:
  an out-of-reach `groupId` shows the lost-access state, a dead session or group
  exercise "no longer available", a bad `exerciseDefinitionId` an error state.
- **Params carry ids and small enums only.** Never a token,
  session, credential, serialized object, or private reading context, nor OAuth
  state, a callback or a user identifier on the one external transition (the
  first-party `/connect` page); a record sheet never routes private context
  out. Pass an id and let the destination read it.
- Dev/test params (`maestroShare`, `maestroCatalog`, `maestroInsights`) require `isDevMode()`.

| Route | Param | Rule |
| --- | --- | --- |
| `/settings-sprites` | `reaction` | Customise pushes picker ([[sprites.workout-reactions]]). Otherwise Sprites. |
| `/progress`, `/stats-history` | `period=7` | This week; absent or any other value uses the configured window |
| | `breakdown=exercise` | opens exercise browsing; anything else opens muscles |
| `/progress-history` | `exerciseDefinitionId` \| `exerciseDefinitionIds` \| `muscleGroupId` \| `muscleGroupIds` | one scope; plural: JSON arrays (2–5 IDs). Invalid/ambiguous scopes render unavailable |
| | `secondary`, `secondaryVolume` | muscle Sets/Volume: `shown`/`hidden` overrides defaults; otherwise inherits. Re-entry distinguishes three states |
| | `metric=volume\|sets\|1rm\|weight` | combined: Sets/Volume; unsupported/invalid opens on Volume |
| | `view=timeline\|daily\|weekly` | entry override only; absent/invalid uses the saved view. Selector changes still save |
| | `gymId` | either subject’s scope via `src/utils/gym-scope-route.ts` ([[gym.view-filter]]) |
| | `day`, `week` | Muscle/exercise detail: one valid local day/week within History look-back. Invalid/ambiguous links render unavailable |
| `/rm-curve` | `exerciseDefinitionId` | required; trimmed first value when repeated. A changed id remounts chart scope; invalid targets stay unavailable in route. The window anchors on focus |
| `/year-in-review` | `year` | dev-only (`isDevMode()`) override; otherwise active only in December (current year) and January (previous year), else renders unavailable in-route |
| `/sessions` | `week`, `day` | where the list opens; malformed: the top |
| session exercise | `setId` | optional initial row; invalid: first unfinished |
| `/exercise-history` | `exerciseDefinitionId` \| `exerciseDefinitionIds` | one scope; plural follows Progress's bounded JSON encoding |
| | `period` | `week` (legacy `7`), `progress`, `history`; otherwise History look-back ([[comparison.allowed-periods]]) |
| | `tagDefinitionId`, `gymId`, `currentGymId` | pre-applied filters; `currentGymId` applies only under the current-gym past-records preference |
| `/notes` | `exerciseId` | optional; absent: every note |
| `/completed-session/[sessionId]` | `intent=edit` | replaces to `/session/<sessionId>` |
| | `presentation=completion` | the post-submit summary; `summary`, absent and invalid all open View Session with Summary active |
| `/exercise-catalog` | `source=session` | a save returns by `router.back()` |
| | `intent` | `add` auto-opens the create editor once on first load; the session picker passes `manage` |
| `/groups` | `groupId` | selects that group when it is in My groups, else the one last shown this app session, else the first by name |
| | `section`, `library=shared` | selects the group page and Exercises view; absent opens Stream |
| `/group/join` | `code` | prefills the code field and runs the preview once the username gate is satisfied |
| `/group-session/[memberId]/[sessionId]` | `groupId` | required authorised scope, read through the group-scoped safe reader/cache; missing renders generic session unavailable |
| `/session-plan/new` | `edit` | edits that plan: prefill, guarded ordinary edits or atomic version-checked Routine intent; back returns to the plan detail |
| | `from` | prefills a duplicate; Save creates a new plan, never an in-place copy |
| `/session-plan/[planId]` | `planId` | required; missing, unknown or deleted renders the in-route unavailable state |
| `/programme/new` | `edit` | edits that programme: prefill, atomic update on save; back returns to programme detail |
| | `from` | prefills a duplicate; Save creates a new programme |
| `/programme/[programmeId]` | `programmeId` | required; missing, unknown or deleted renders the in-route unavailable state |
| `/group/[groupId]/leaderboards/[exerciseId]`, `…/history` | `metric=volume\|e1rm`, `scope=certified\|all` | absent or invalid metric uses the comparison's current default, absent or invalid scope `certified` |

| `/group/[groupId]/cows`, `…/cows/[cowId]` | `cowId`, `metric=e1rm\|improvement\|volume` | public identity and opening metric; an invalid/disabled one uses the first enabled. Changing it replaces result pages, never pushing |
| `/group/[groupId]/cows/schedule` | `cowId` | absent creates next week; present edits that definition before start only. The static schedule segment wins over cowId |

### List gallery selection

`family=list` selects board/row fixtures; the guard stays unchanged.

## Allowed transitions

Only the transitions below navigate; other routes never navigate on their own.

| From | To | Trigger, method |
| --- | --- | --- |
| `/` | `/today` | root `<Redirect />` |
| validated notification tap | `/group-session/<memberId>/<sessionId>?groupId=<groupId>` | after account/first-sync gates and live authorization (`push` unless already current); failure stays in a sheet |
| any app route | `/sign-in` | a configured launch with no session, a sign-out, or a cycle reporting "no signed-in user": access flips to `sign-in` |
| `/sign-in` | `/sync-setup`, else `index` → `/today` | a successful sign-in removes the route |
| `/sync-setup` | `index` → `/today` | the first sync drains. Neither gate screen ever navigates itself: the stack drops it and the router lands |
| `/sync-setup` | `/sign-in` | the latest cycle outcome is `AUTH_REQUIRED` (no Retry offered) |
| `/today` ↔ `/train` ↔ `/progress` ↔ `/groups` ↔ `/more` | | `MainTabBar` |
| `/sessions`, plan, programme, History, own group session | `/train` (the workout) | every way into a workout (`dismissTo`); Train's start swaps in place; `apps/mobile/src/session-entry/coordinator.ts` serialises requests: never two drafts |
| the workout | `/completed-session/<id>?presentation=completion` | Finish, after its cleanup prompts and the completion write (`push` over the tabs, a fade); Train shows its disc beneath |
| the workout | Train's disc | Abandon after its confirmation, in place |
| `/session/<id>` (completed edit) | the previous screen | `Done`: `back()`, else `replace('/completed-session/<id>')`; completion is never replayed |
| catalogue / exercise histories | `/train` → exercise | [[exercise.quick-entry]]: dismiss sheet, focus Train, push logger; Back returns to Train |
| the workout | `/session/<id>/exercise/<sessionExerciseId>` | an exercise card (`push`); Back, `Complete exercise`, `Remove from session` and the title switcher's `All exercises` return `back()`, or `replace('/train')` with no history. The floating sprite plays a selected reaction before `Complete exercise` returns ([[sprites.workout-reactions]]). The switcher's other rows save, then swap params in place (`setParams`) |
| the workout | `/session/<id>/add-exercise` | `+ Add exercise` (`push`, a modal page sheet); Close, swipe-down and a successful add return `back()`, a failed add stays |
| `/session/<id>/add-exercise` | `/exercise-catalog?source=session&intent=manage` | the picker's Manage (`push`, a second sheet over it); the catalogue's post-save `back()` returns the picker as left |
| the workout | `/session/<id>/compare`, `/gyms` | the ⋮ sheet's `Session vs history` and the gym sheet's `Manage gyms` (sheet closes, then `push`) |
| `/session/<id>/exercise/<id>` | `/progress-history`, `/exercise-history` | the records panel's `Progress` (`progressHistoryHref`) and ⋮ `Exercise history` (`exerciseHistoryHref`, gym per [[gym.view-filter]]); `push` |
| `/session/<id>/exercise/<id>` | `/notes?exerciseId=<id>` | ⋮ `Notes` (`notesHref`); `push` |
| `/session/<id>/exercise/<id>`, `/exercise-catalog` | `/exercise-link?exerciseDefinitionId=<id>` | ⋮ `Link to group exercise…` (sheet closes, then `push`); signed in only, and not for a deleted exercise. The open session is untouched |
| `/progress-history` (exercise scope) | `/exercise-history` | ⋮ `History` preserves ids/gym; plural opens chronological labelled cards without combined bests |
| `/exercise-catalog` | `/exercise-history?exerciseDefinitionId=<id>` | exercise actions `History` (`exerciseHistoryHref`, `push`), no pre-applied filters |
| `/progress`, `/stats-history` | `/progress-history` | Lists use saved view; 3D passes its view; contributors use Timeline. Hold/accessibility selects 2–5 muscles or exercises. Show progress carries the scope. Back restores state/scroll/focus |
| `/progress`, `/stats-history` | `/sessions`, `/year-in-review` | the Sessions link row; seasonal Year in Review row during Dec–Jan (`push`) |
| `/progress-history` | `/progress-history` with `day` or `week` | `historyDetailHref` preserves scope/filters. Plural scopes encode JSON (`muscleGroupIds`, `exerciseDefinitionIds`). Back restores chart |
| `/progress-history` | `/train`, `/completed-session/<id>` | Set card → its workout; active → Train, completed → full session. Muscle card progress action carries metric/gym |
| `/progress-history` | `/rm-curve?exerciseDefinitionId=<id>` | live exercise Options → RM curve (`rmCurveHref`, `push`); chart scope stays local |
| `/rm-curve` | originating History, else `/progress` | Back pops unchanged History metric/week/scroll; without history, replaces to Progress. Workout drafts stay untouched |
| `/progress-history` (exercise scope) | `/progress-history?muscleGroupId=<id>` | ⋮ muscles follow [[muscle.no-breakdown]]; opens whole-muscle progress with gym/metric |
| `/sessions` | `/completed-session/<id>` | a completed row (`push`). `/sessions` never completes an active session directly |
| `/planner` | `/session-plan/new`, `/session-plan/<planId>` | `Plan session` action and plan rows (`push`). Save `replace`s to detail; edit returns `back()` |
| `/planner` | `/programme/new`, `/programme/<programmeId>` | `New programme` action and programme rows (`push`). Save `replace`s to detail; edit returns `back()` |
| `/train` | `/planner` | `Plan a workout` and `Manage planning` (`push`) |
| `/session-plan/<id>` | `/train`, `/session/<id>` | **Start all**, **Add to session** and an attached block's `Open session` open the workout; a consumed block's opens its edit page (`push`). Conflict offers Resume; the ambiguous card choice is a sheet |
| `/session-plan/new` | `/session-plan/new?edit=`, `?from=` | the detail's `Edit` (pencil) and duplicate actions (`push`) |
| `/programme/<id>` | `/train` | **Add to session** on the next unresolved block, as the plan row above |
| `/programme/<id>` | `/session-plan/<planId>` | a child session plan row (`push`) |
| `/programme/<id>` | `/programme/new?edit=`, `?from=` | the detail's `Edit` and duplicate actions (`push`) |
| `/programme/<id>` | Back to `/planner` | confirmed `Delete` (detaches child plans without deleting workouts), returns `back()` |
| `/today` | `/planner`, `/sessions`, `/completed-session/<id>`, `/train`, `/year-in-review` | Plan card's `Planner`, Progress `Sessions`, latest-session row, empty panel's `Open Train`, seasonal Year in Review banner (`push`) |
| `/exercise-history` | `/completed-session/<id>` | a session card or an all-time-best row |
| `/completed-session/<id>` | `/session/<id>` | `Edit` in either section (`push`); a deleted session offers no `Edit`, because the session view edits only a live session |
| `/completed-session/<id>` | `/train` | ⋮ `Resume session` in either section, after reopening the same workout; another active workout blocks it and offers `Open current session`. Deleted/missing targets cannot resume |
| `/completed-session/<id>?presentation=completion` | `/progress` | Done, Android system back, or an unavailable target (`dismissTo`) |
| `/completed-session/<id>` | its originating screen | Back pops once, else `replace('/progress')` with no history. `Summary` / `Sets` switch locally, legacy `presentation=summary` included |
| `/more` | `/planner`, `/exercise-catalog`, `/gyms`, `/notes`, `/injuries`, `/tools`, `/connected-agents`, `/settings`, `/year-in-review` | hub rows (`push`); `Connect an AI` only with an agent connected; Year in Review during Dec–Jan |
| `/tools` | `/bench-angle`; timer modals | Bench angle pushes. Dismissing a timer returns to Tools |
| `/exercise-catalog`, `/settings`, `/tools`, `/bench-angle`, `/injuries`, `/notes` (all notes), `/exercise-history`, `/session/<id>` | a tab | `MainTabBar` (unanimated `dismissTo`, reusing the tabs) |
| `/more` | the first-party `/connect` page, system browser | `Connect an AI` with no agent connected (or signed out); launch failure stays inline. OAuth begins later, in the user's own MCP client |
| `/settings`, `/settings-muscles`, `/settings-appearance`, `/settings-data-sync` | `/profile`, `/body-weight`, `/theme-custom`, `/settings-*` | rows (`push`), Back; enablement follows [[muscle.report-groups]]. Bodyweight always shown, never from workouts |
| `/settings-everything-else` | `/dev-logs` | `View logs` (`push`), only under `isDevMode()` |
| `/profile`, `/connected-agents` | themselves | sign-in/sign-out rerender, and grant load / retry / confirmed revocation, update the route in place |
| `/connected-agents` | `/sign-in` | its auth guard on a signed-out direct entry |
| `/groups`, `/exercise-link` (signed out, auth configured) | `/sign-in` | the sign-in-required card's `Sign in` |
| `/groups` | `/group/mine` | the header's `Manage groups` icon — the only way to group management; nothing else opens a group page |
| `/group/mine` | `/group/<groupId>` | a row tap — the only way to the group page (stream membership items do not navigate) |
| `/groups`, `/group/mine` | `/group/new`, `/group/join` | `Join group` / `Create group` and the empty-state actions (`push`) |
| `/group/new`, `/group/join` | `/group/<groupId>` | after create, join, or `Open group` when already a member (`replace`, so Back returns to where the flow started) |
| `/group/<groupId>` | `/group/<groupId>/members` | `Members` (`push`) |
| `/group/<groupId>/members` | `/group/<groupId>/invite` | owner/admin `Invite` (`push`) |
| Exercises in `/groups` | Group or Shared exercise detail, Group create or edit | row tap or role-gated action (`push`) |
| `/group/<groupId>` | `/groups` | after a successful leave from `Your membership` (`dismissTo('/groups')`); the tab's focus refresh drops the group from the chips |
| `/groups` | `/group/<groupId>/leaderboards/<exerciseId>` | a podium card on the Leaderboards page (`push`, no query: opens on All) |
| `…/leaderboards/<exerciseId>` | `…/history?metric=&scope=` | the header `History`, passing the current toggles and rules revision |
| `/groups`, `/today`, a board | `/group-session/<memberId>/<sessionId>?groupId=<groupId>` | a stream session card, a Today session row, a latest-sessions/GRs row, the row sheet's `View full session` (`push`). Every full-session exit carries `groupId` |
| `/today` | `/groups?groupId=<groupId>`, `/group/mine` | The board card's group name, the week board and the `<n> training now` row, carrying Today's selected group; `Find a group` when there is none. Picking a chip changes the selection Today shares with `/groups`; it does not navigate |
| `/today` | `/group/<groupId>/cows?cowId=…&metric=…` | preview header pushes the browser carrying the displayed CoW/metric; in-card switching never navigates |
| CoWs tab/browser or Stream lifecycle card | CoW standings or schedule | Stream opens its exact challenge; admins schedule/edit next week. Save/cancel returns `back()` |
| CoW schedule | new exercise | Add exercise opens its form; Back retains and revalidates choices. Dismissal refocuses Exercise |
| `boga3://group/join?code=XXXXXXXX` | `/group/join?code=…` | invite link; static `group/join` wins over `[groupId]`. A changed code remounts the form. Signed-out links lose the code through sign-in; reopening works (`__tests__/groups-join-deep-link.test.tsx`) |

Progress filters stay in-route; Sessions last. Muscle 3D discloses the selected muscle’s contributors;
their links open history within [[comparison.history-window]] at the selected metric/gym. Exercise always uses List; breakdown and muscle-layout switches reset scroll.

Modals, sheets and `Alert` stay in-route. A back *gesture* is disabled rather than handled where leaving
would be wrong: the completion summary sets `gestureEnabled: false`.

## Header titles

Title strings live in `apps/mobile/components/navigation/root-stack.tsx`, and in
`apps/mobile/app/(tabs)/_layout.tsx` for the tab group. Conventions:

- A static title is declared in the root stack. Dynamic titles are set in the
  route's `Stack.Screen`, falling back to the placeholder until resolved.
- `headerShown: false` for `(tabs)` routes except Groups (visible shell is `MainTabBar`) and
  screens drawing their own top bar or needing none (`session/[sessionId]/index`,
  the exercise page, picker, `completed-session/[sessionId]`, `sign-in`,
  `sync-setup`). Headerless screens still declare a title for VoiceOver back
  labels. `exercise-history` and the tab-owned pages are hybrids: native
  header (actions in `headerRight`) with `MainTabBar`.
- Headers share `useHeaderStyleOptions()` (`apps/mobile/components/navigation/header-style.ts`): `paper`
  background with no shadow line, the `title` text role (Archivo 700 `pageInk` at
  `lg`), and minimal arrow-only back.
  **Never add a `headerBackTitle`**: react-native-screens builds a custom back
  item that ignores display mode.
- Three screens replace the native back item with the shared `IconButton` arrow
  (`exercise-history`, `body-weight`, `rm-curve`): the shared arrow avoids an
  iOS dispatch bug and pops, or replaces to the owner without history.
