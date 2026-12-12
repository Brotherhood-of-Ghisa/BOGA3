# Group exercises

### library.exercise-scope · definition · accepted

Active Group exercises define the comparisons eligible for Boards, CoW and
Meet challenges. A member explicitly links a personal exercise to participate
under the event's eligibility rules. Shared exercises are catalogue snapshots. Add copies into the personal catalogue
from Stream or Shared (row, menu, details), opening the editor when local setup
is needed; Stream, menu and details also offer Customize. Authors and managers
can delete shares and review deleted entries.

Owners and admins can Adopt a share into a separate Group exercise. Adoption
copies the name and weight entry, uses zero bodyweight contribution, and
defaults to Seconds for a known hold or 1RM otherwise. The share retains its
votes and clips. A known Group counterpart opens for browsing. A name match
prompts review. Retrying adoption returns the same Group exercise.

Why: catalogue recommendations are useful independently of scoring.
Code: `supabase/migrations/20261203191200_group_exercise_libraries.sql`;
`apps/mobile/src/groups/shared-exercise-import.ts`.

### library.exercise-vote · definition · accepted

A Group vote signals whether an exercise belongs in the group's Exercise
library. A Shared vote signals whether the recommendation is helpful.
Each current member can upvote, downvote or tap their selected thumb to clear
it. Each tally belongs to its exercise and counts active membership periods.
Rejoining starts a fresh vote. Members can see both counts and their own
choice. Rating sorts by net votes within the current library, with alphabetical
ties and unrated items after rated ones. Alphabetical is the default.
Archiving pauses voting and preserves votes for restore. Editing keeps votes
attached to the entry. Owners and admins manage the Group library.

Why: members can express preferences about each library independently.
Code: `apps/mobile/components/groups/group-library-menu.tsx`;
`apps/mobile/src/groups/library-sort.ts`.

### library.technique-videos · definition · accepted

Owners and admins can enable technique videos for both exercise libraries.
The setting starts off. Each member can share up to five clips per exercise.
Disabling hides clips and votes until re-enabled. Clips survive departure
and count toward the same member's limit on rejoin. Clip authors and managers
can remove clips.

Clips store absolute YouTube times. Duplicate ranges on the same video and
exercise are rejected. Active members can upvote, downvote or clear. Rank by
net votes, share time ascending, then clip ID. Rejoining starts a fresh vote.
Archived Group exercises allow reading and removal. Offline, only cached lists
and tallies are available. Shared clips play from their exercise detail.
The set logger resolves clips through Group exercise links.

Why: members can find useful demonstrations while browsing or logging sets.
Code: `apps/mobile/components/groups/group-technique-video-library.tsx`;
`supabase/migrations/20261203191200_group_exercise_libraries.sql`.
