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
