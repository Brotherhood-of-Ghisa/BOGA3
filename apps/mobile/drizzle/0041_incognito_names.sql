ALTER TABLE `session_exercises` ADD `share_incognito_name` integer DEFAULT false NOT NULL;
--> statement-breakpoint
-- An older app could pull a named block without storing the permission.
-- Replay only its layer, keeping edits, pending moves and all other cursors.
UPDATE sync_runtime_state
SET pull_cursor = json_remove(pull_cursor, '$."4"', '$.applied_version')
WHERE json_valid(pull_cursor)
  AND EXISTS (SELECT 1 FROM session_exercises WHERE exclude_from_groups = 1);
