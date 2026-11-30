# Group exercises

### library.exercise-vote · definition · accepted

A vote expresses whether an existing exercise belongs in the group's Exercise
library. Each current member can keep it, request review or clear their choice.
The tally belongs to the catalogue entry and counts only active membership
periods. Rejoining starts a fresh vote. Every current member can see both
counts and their own choice. Archiving pauses voting and preserves votes for
restore. Editing keeps the vote attached to the entry. The owner and admins
decide whether to edit or archive it.

Why: surface disagreement about which comparisons belong in the library.
Code: `supabase/migrations/20261130163653_group_exercise_votes.sql`.
