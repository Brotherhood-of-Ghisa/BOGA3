# Notifications

### notifications.audience · definition · accepted

Group workout notifications go to every other current member of the groups
sharing the workout, subject to that recipient's permission and preferences —
not only the person overtaken on a leaderboard. The lifter never receives their
own workout alert.

Code: live recipients and handoff checks in `supabase/migrations/20261014133141_notification_workout_events.sql`
and `supabase/migrations/20261014115352_notification_delivery.sql`.

### notifications.defaults · definition · accepted

After opt-in, Activity, Group exercise bests, Leaderboard changes and each
group's Meets are all enabled by default. Each category can be disabled and a
group muted; app preferences never bypass the iOS notification permission.

Code: `apps/mobile/src/notifications/lifecycle.ts`; `supabase/migrations/20261014115352_notification_delivery.sql`.

### notifications.workout-delivery · definition · accepted

| Workout moment | Notification |
| --- | --- |
| Starts and reaches the server while still active | One start alert |
| Completes | One combined completion summary, including enabled group exercise bests and leaderboard changes |
| First reaches the server already completed | Completion summary only; no misleading start alert |

A recipient gets at most two logical notifications for the same lifter's
workout. Sharing through several groups does not multiply that recipient's
alerts; each summary contains only information from groups they can access.
The summary is built once the workout is completed, any dated MCP entry's
control released and the workout's own sets' group evaluation done or failed
for good (then with what is scored); later sets never revise it.
Workouts pending when summaries first shipped forfeited theirs.
Achievements during training are collected for it, not sent as separate alerts.

Why: limits are logical; external push providers may still show one twice.
Code: `supabase/migrations/20261014133141_notification_workout_events.sql`, `supabase/migrations/20261215090000_notification_send_time_summaries.sql`, `supabase/migrations/20261215220000_notification_pushed_summaries.sql`.

### notifications.workout-watch · definition · accepted

Group members can opt into Watch on a shared active workout for synced sets,
provisional group PRs and GRs, [[exercise.incognito]] cards and recent cheers.
Other members see its summary. Entirely Incognito workouts still
trigger alerts. Lifters see watchers and cheers, naming each source group if several.

Navigation pauses presence; returning in the same run resumes it. Leave and
completion end Watch; completed sessions open the usual detail. Watch ignores
push preferences.

While focused, watchers poll every 15 seconds. A lifter with a shared workout
polls every 15 seconds while the last answer showed a watcher or cheer, else
every 30; focus and foreground poll at once. Failed polls back off to 60
seconds and reset on success. A closed viewer lingers up to 120 seconds.

Code: `apps/mobile/src/groups/use-workout-watch.ts`, `supabase/migrations/20261215210000_group_workout_watch_polling.sql` and `supabase/migrations/20261215231000_group_workout_watch_lease.sql`.

### notifications.achievements · definition · accepted

A best is an All-board entry from the workout that beats the member's own best
from before the workout started on a linked group exercise, under group
competition rules, including below first place; equalling it is no best. A
workout counts one best per group × group exercise × metric. A place change is
a member whose place on the current board differs from the place they would
hold if the lifter still had that earlier best, up or down: at most one per
member × group exercise × metric × board scope × group. Tied values share a
place. Board disclosure and [[exercise.incognito]] apply when the summary is
built, so a hidden row or an Incognito block counts nothing.

Code: `apps/mobile/src/notifications/workout-events.ts`; scoring is owned by
`docs/specs/tech/group-competition-contract.md`.

### notifications.freshness · definition · accepted

Activity older than 24 hours does not generate a notification. Delayed sync does
not restart that window. Retries and provider expiry must retain the event's
original deadline.

Why: avoid bursts from old offline history.
Code: `supabase/migrations/20261014115352_notification_delivery.sql`.

### notifications.meets · definition · accepted

A meet sends one push at its `starts_at` ("<meet> is on at <venue>") and one at
its `ends_at` (results, standings so far) to current members, subject to each
member's per-group Meets preference. A cancelled meet sends nothing, and a
start is not sent once the meet has ended. Results becoming final sends no
second push. The results push names the top three of each challenge (at most
three challenges, then `+N more`), with no figures, or `No results yet`.

Why: one start and one end push keep meets from flooding a group's members.
Code: `supabase/migrations/20261128090000_notification_meets.sql`; `apps/mobile/components/notifications/group-mute-row.tsx`.

### notifications.meets-default · definition · accepted

A group's Meets preference is on by default, and muting a group silences its
meet pushes with its other notifications. Turning Meets off silences only
meets, leaving the group's other notifications alone.

Why: a meet is a rare, scheduled event the member joined the group for.
Code: `supabase/migrations/20261128090000_notification_meets.sql`.
