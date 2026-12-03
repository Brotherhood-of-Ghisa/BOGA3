# Group screens

> **Owns:** the group route inventory and the screen rules for group routes
> (`/group/*`, `/group-session/*`). **Not here:** the `/groups` tab, which
> `screen-map.md` owns, or the group rules (`../tech/groups-contract.md`).
> **Load when:** adding, removing, renaming or repurposing a group route, or
> changing a group screen's entry, exit or states.

## Routes

| Route | What it is for | File |
| --- | --- | --- |
| `/group/mine` | Manage groups: active memberships, `Join group` / `Create group` — the way into a group's settings page | `group/mine.tsx` |
| `/group/new` | Create a group (inline username gate first when the username is blank) | `group/new.tsx` |
| `/group/join` | Join by code: code field, preview card, `Join group` | `group/join.tsx` |
| `/group/[groupId]` | The group's settings, edited in place: Name and Description (owner/admin, saved on leaving the field), Members, Your membership (role, Leave), notifications, owner/admin Predictions and Bodyweight calculations, Time zone (owner/admin pick from a list), Exercise library, Shared library. Stream, leaderboards, CoWs and meets live on `/groups` | `group/[groupId]/index.tsx` |
| `/group/[groupId]/exercises` | Exercise library: name filter with owner/admin `Add` beside it, rows with name, link state, and inline voting ([[library.exercise-vote]]); ⋮ “Sort by” and “Show archived”. The name opens the exercise page | `group/[groupId]/exercises/index.tsx` |
| `/group/[groupId]/shared` | Shared library: name filter with `Share` beside it, one-line rows (name; who shared it, when and my state; one quick `Add` or `Link`; Remove for its sharer, owner and admins). A row opens a details sheet: weight entry, leaderboard, every add or link action | `group/[groupId]/shared.tsx` |
| `/group/[groupId]/meets` | Cached upcoming/past meets, online history paging and admin schedule entry | `group/[groupId]/meets/index.tsx` |
| `/group/[groupId]/meets/[meetId]` | The meet's title in the native header beside ⋮; swiped pages (UX pattern 15) `Overview` (a details card: device-time window [[meets.local-time]], venue with a Maps square, message; Join until joined, Leave in ⋮; Going), `Challenges` (search by exercise, a pill ordering A–Z or by the latest ranked set; one card per challenge with framed edit/remove and a standings box), `Records`, `Sessions`, and `Voting` for meets with a ballot ([[meets.exercise-selection]]); admin pre-start cancel | `group/[groupId]/meets/[meetId].tsx` |
| `/group/[groupId]/meets/schedule` | Admin schedule/edit grouped as the meet page (When: one date, start–end in the named group zone [[meets.single-day]]; Where with a Maps square once the address resolves; Message; one Challenges card), permission-free address check and retained-input conflict recovery; ended metadata locked | `group/[groupId]/meets/schedule.tsx` |
| `/group/[groupId]/predictions/[marketId]` | A prediction market's thread, read only: the statement, the current figure when known, then offers, counters, matches, withdrawals, notes and the result; an offer on the viewer's own user is tagged `Own`. Unavailable when the setting is off | `group/[groupId]/predictions/[marketId].tsx` |
| `/group/[groupId]/predictions/history` | Past weeks, online paging: each settled market with its outcome and who won what, then every AI's week; never cached | `group/[groupId]/predictions/history.tsx` |
| `/group/[groupId]/members` | The member list behind the group page's Members row: owner/admin `Invite`, then role actions | `group/[groupId]/members.tsx` |
| `/group/[groupId]/cows` | This week, next week and past CoWs; independent metric preview, online history and admin next-week entry | `group/[groupId]/cows/index.tsx` |
| `/group/[groupId]/cows/[cowId]` | Online full standings, server ranks/units and finality; metric switch replaces pages | `group/[groupId]/cows/[cowId].tsx` |
| `/group/[groupId]/cows/schedule` | Admin create/edit/cancel before start; fixed next week, active exercise picker, independent metric choices and uncertain-write recovery | `group/[groupId]/cows/schedule.tsx` |
| `/group/[groupId]/invite` | Owner/admin invite: the code, its `boga3://` link, Share, Regenerate | `group/[groupId]/invite.tsx` |
| `/group/[groupId]/exercises/new` | Owner/admin add a group exercise, `From catalogue` or `Custom` | `group/[groupId]/exercises/new.tsx` |
| `/group/[groupId]/exercises/[exerciseId]/edit` | The exercise page: `Your link` (my linked exercise and its weight entry, Link / Unlink), a read-only exercise vote tally ([[library.exercise-vote]]), the ranked `Technique videos` library when enabled ([[library.technique-videos]]), and comparison rules editable by owners and admins on active exercises | `group/[groupId]/exercises/[exerciseId]/edit.tsx` |
| `/group/[groupId]/leaderboards/[exerciseId]` | A group exercise's full board: tap-to-cycle metric and sets filters, ranked rows, row detail sheet; options menu: History, Exercise rules (admins) | `group/[groupId]/leaderboards/[exerciseId]/index.tsx` |
| `/group/[groupId]/leaderboards/[exerciseId]/history` | That board's records log, newest first, same filters: new bests and linked #1s (Certified: new #1s); rules changes divide, older entries dimmed | `group/[groupId]/leaderboards/[exerciseId]/history.tsx` |
| `/group-session/[memberId]/[sessionId]` | Shared session detail. An active friend's workout shows a summary and `Watch workout`; Watch shows read-only sets, record bands and cheers under [[notifications.workout-watch]]. Completed detail shows View Session's cards and group records (row → leaderboard). My own adds a full-session action | `group-session/[memberId]/[sessionId].tsx` |

## Screen rules

- A friend's session is read-only, with group #1 bands ([[set.row-figures]])
  and normalized `%BW` rows; ordinary cards
  retain permitted load.
- Invite codes and leaderboard rows are read **online only, never cached**; the
  group stream and the podiums are cached and render offline behind the offline
  marker, never showing an earlier week as if it were this one.
- One personal exercise links to **at most one exercise per group**, and
  archived group exercises are never offered as link targets.
- Exercise library and Shared library rows carry their actions inline (Link /
  Unlink or Add, Archive or Remove) at the operator's request: an exception to
  `ux-rules.md` "Lists and rows" rule 1 for these two lists only.
- Group exercise add / rename / archive is owner/admin only, and a member sees
  an explicit refusal ("You can't add exercises") rather than a missing screen.
  Losing access (`NOT_FOUND`) replaces the screen with "no longer a member" and
  hides the cached data.
