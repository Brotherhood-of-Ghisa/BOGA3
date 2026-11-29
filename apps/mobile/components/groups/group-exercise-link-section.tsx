import { ActionButton, FormSection, ListRow } from '@/components/ui';
import { LOAD_INPUT_MODE_LABELS } from '@/src/exercise-core';
import { buildPersonalLinkChoices, type GroupExercise } from '@/src/groups';

import type { GroupExerciseLinkFlow } from './use-group-exercise-link-flow';
import { GroupWriteNotice } from './write-notice';

/**
 * Buttons sit in the row's `meta`, which sizes to them; `trailing` is a fixed
 * tap-target-wide column a compact label would wrap in.
 *
 * The exercise page's `Your link`: each of my exercises linked to this group
 * exercise, by name with its weight entry (`Deleted` when I deleted it), with
 * its own `Unlink`; or `Not linked` with `Link` (an active exercise only).
 */
export function GroupExerciseLinkSection({ exercise, flow }: { exercise: GroupExercise; flow: GroupExerciseLinkFlow }) {
  const { links } = flow;
  const archived = exercise.archived_at_ms !== null;
  const mine = (links.links ?? []).filter((link) => link.groupExerciseId === exercise.group_exercise_id);
  const choices = buildPersonalLinkChoices(mine);
  const byId = new Map(links.exercises.map((personal) => [personal.id, personal]));
  return (
    <>
      <FormSection testID="group-exercise-link-section" title="Your link">
        {links.links === null ? (
          <ListRow density="list" description={links.failed ? "Couldn't read your links on this device." : 'Loading…'}
            label="Your link" testID="group-exercise-link-pending"
            meta={links.failed ? <ActionButton label="Retry" onPress={() => void links.reload()} size="compact"
              testID="group-exercise-link-retry" variant="outline" /> : undefined} />
        ) : choices.length === 0 ? (
          <ListRow density="list" description={archived ? 'Archived exercises take no new links.' : undefined}
            label="Not linked" testID="group-exercise-link-none"
            meta={archived ? undefined : <ActionButton accessibilityHint="Choose which of your exercises this is"
              accessibilityLabel={`Link your exercise to ${exercise.name}`} label="Link" onPress={() => flow.openLink(exercise)}
              size="compact" testID="group-exercise-link-button" variant="outline" />} />
        ) : choices.map((choice, index) => {
          const personal = byId.get(choice.exerciseDefinitionId);
          const detail = personal ? [personal.loadInputMode ? LOAD_INPUT_MODE_LABELS[personal.loadInputMode] : null, personal.deletedAt ? 'Deleted' : null].filter(Boolean).join(' · ') : undefined;
          return (
            <ListRow density="list" description={detail} divider={index > 0} key={choice.exerciseDefinitionId}
              label={choice.label} testID={`group-exercise-linked-${choice.exerciseDefinitionId}`}
              meta={<ActionButton accessibilityLabel={`Unlink ${choice.label} from ${exercise.name}`} disabled={flow.unlinkPending}
                label="Unlink" onPress={() => flow.openUnlink(exercise, [choice])} size="compact"
                testID={`group-exercise-unlink-${choice.exerciseDefinitionId}`} tone="danger" variant="outline" />} />
          );
        })}
      </FormSection>
      {flow.feedback ? <GroupWriteNotice message={flow.feedback.message} testID="group-exercise-link-feedback" tone={flow.feedback.tone} /> : null}
    </>
  );
}
