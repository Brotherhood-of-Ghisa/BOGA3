# Group exercises

### library.exercise-vote · definition · accepted

A vote expresses whether an existing exercise belongs in the group's Exercise
library. Each current member can vote up, vote down or clear their choice
from the list. The exercise detail shows a read-only tally.
The tally belongs to the catalogue entry and counts only active membership
periods. Rejoining starts a fresh vote. Every current member can see both
counts and their own choice in the list. Most fav ranks exercises by net vote
score, with alphabetical ties. Alphabetical is the default. Archiving pauses voting and preserves votes for
restore. Editing keeps the vote attached to the entry. The owner and admins
decide whether to edit or archive it.

Why: surface disagreement about which comparisons belong in the library.
Code: `apps/mobile/components/groups/group-exercises-page.tsx`;
`apps/mobile/src/groups/exercise-view-model.ts`;
`supabase/migrations/20261130163653_group_exercise_votes.sql`.

### library.technique-videos · definition · accepted

Owners and admins can enable shared technique videos. The library starts off.
Each member can share up to five clips per group exercise. Existing clips stay
if a member already shared more than five. Disabling hides clips and votes until
re-enabled. Clips survive departure and count toward the same member’s limit
when they rejoin. The sharer, owners and admins can remove clips.

Clips store absolute YouTube times. Duplicate ranges on the same video and
exercise are rejected. Active members can vote up, vote down or clear. Rank by
net votes, share time ascending, then clip ID. Rejoining starts a fresh vote.
Archived exercises allow reading and removal. Offline, only cached lists and
tallies are available.

Why: share the most helpful demonstration for the exercise while logging sets.
Code: `apps/mobile/components/groups/group-technique-video-library.tsx`,
`supabase/migrations/20261203114139_group_technique_video_limit.sql`.
