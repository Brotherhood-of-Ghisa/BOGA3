import { useRef, useState } from 'react';
import { AccessibilityInfo, findNodeHandle, type ViewInstance } from 'react-native';

import { useOpenExerciseEditor, type ExerciseEditorSaveInput } from '@/components/exercise-catalog/exercise-editor-request';
import type { ExerciseCatalogExercise } from '@/src/data/exercise-catalog';
import { createExerciseWithGroupLink, linkExercise } from '@/src/data/exercise-group-links';
import {
  groupExerciseLinkedMessage,
  useMyGroupExerciseLinks,
  type GroupExercise,
  type LinkableExercise,
} from '@/src/groups';
import { buildAddAsNewPrefill } from '@/src/groups/add-as-new';
import type { PersonalExerciseLinkChoice } from '@/src/groups/exercise-view-model';
import { useExerciseUnlink, type ExerciseUnlinkTarget } from '@/src/groups/use-exercise-unlink';

import { GroupExercisePickSheet, type GroupExercisePickTarget } from './group-exercise-pick-sheet';
import { GroupExerciseUnlinkSheet } from './group-exercise-unlink-sheet';

export type GroupExerciseLinkFeedback = { tone: 'error' | 'success'; message: string };

/**
 * Linking my exercises to a group's exercise, wherever a group exercise shows
 * (the Exercise library rows, the exercise page): `Link` opens the pick sheet in
 * link-only mode (a local write, so it works offline; nothing is added to a
 * session), with "Add as new" opening the exercise editor over the page;
 * `Unlink` confirms first, through a chooser when several of mine are linked.
 * After the confirmation (or the chooser's dismissal) VoiceOver focus returns
 * to the element registered with `focusRef` for that exercise (the library
 * row); a page that registers none keeps focus where it is. Render `sheets` once on the page.
 */
export function useGroupExerciseLinkFlow({ groupId, groupName, offline }: { groupId: string; groupName: string; offline: boolean }) {
  const links = useMyGroupExerciseLinks(groupId);
  const openExerciseEditor = useOpenExerciseEditor();
  const [feedback, setFeedback] = useState<GroupExerciseLinkFeedback | null>(null);
  const [pickTarget, setPickTarget] = useState<GroupExercisePickTarget | null>(null);
  const unlink = useExerciseUnlink({ offline, reloadLinks: links.reload, onNotice: setFeedback });
  const [unlinkExercise, setUnlinkExercise] = useState<GroupExercise | null>(null);
  const [unlinkChoices, setUnlinkChoices] = useState<PersonalExerciseLinkChoice[]>([]);
  const [chooserVisible, setChooserVisible] = useState(false);
  const selectedUnlink = useRef<ExerciseUnlinkTarget | null>(null);
  const focusKey = useRef<string | null>(null);
  const focusNodes = useRef(new Map<string, ViewInstance>());

  const restoreFocus = () => {
    const node = focusNodes.current.get(focusKey.current ?? '');
    const handle = node ? findNodeHandle(node) : null;
    if (typeof handle === 'number') AccessibilityInfo.setAccessibilityFocus(handle);
  };
  const unlinkTarget = (exercise: GroupExercise, choice: PersonalExerciseLinkChoice): ExerciseUnlinkTarget => ({
    personalExerciseId: choice.exerciseDefinitionId, personalExerciseName: choice.label,
    groupId, groupName, groupExerciseId: exercise.group_exercise_id, groupExerciseName: exercise.name,
    archived: exercise.archived_at_ms !== null, inactive: false,
  });

  const openUnlink = (exercise: GroupExercise, choices: PersonalExerciseLinkChoice[]) => {
    if (unlink.pending || links.links === null) return;
    focusKey.current = exercise.group_exercise_id;
    if (choices.length === 1) {
      unlink.confirmUnlink(unlinkTarget(exercise, choices[0]), restoreFocus);
    } else if (choices.length > 1) {
      selectedUnlink.current = null;
      setUnlinkExercise(exercise);
      setUnlinkChoices(choices);
      setChooserVisible(true);
    }
  };
  const finishChooser = () => {
    const target = selectedUnlink.current;
    selectedUnlink.current = null;
    setUnlinkExercise(null);
    if (target) unlink.confirmUnlink(target, restoreFocus);
    else restoreFocus();
  };

  const openLink = (exercise: GroupExercise) => {
    setFeedback(null);
    setPickTarget({ groupId, groupName, groupExercise: exercise, mode: 'link', linkedExercises: [] });
  };
  // A local write; a failure rejects into the sheet's inline error.
  const linkFromSheet = async (exercise: LinkableExercise) => {
    const target = pickTarget;
    if (!target) return;
    await linkExercise(exercise.id, groupId, target.groupExercise.group_exercise_id);
    setPickTarget(null);
    await links.reload();
    setFeedback({ tone: 'success', message: groupExerciseLinkedMessage(exercise.name, target.groupExercise.name) });
  };
  // "Add as new": my exercise and its link commit in one local transaction.
  const openAddAsNew = () => {
    const target = pickTarget?.groupExercise ?? null;
    setPickTarget(null);
    if (!target) return;
    openExerciseEditor({
      prefill: buildAddAsNewPrefill(target),
      title: 'Add as new exercise',
      onSave: async (input: ExerciseEditorSaveInput): Promise<ExerciseCatalogExercise> =>
        (await createExerciseWithGroupLink(input, { groupId, groupExerciseId: target.group_exercise_id })).exercise,
      onSaved: (exercise) => {
        void links.reload();
        setFeedback({ tone: 'success', message: groupExerciseLinkedMessage(exercise.name, target.name) });
      },
    });
  };

  const sheets = (
    <>
      <GroupExerciseUnlinkSheet
        choices={unlinkChoices}
        groupExerciseName={unlinkExercise?.name ?? ''}
        groupName={groupName}
        onClose={() => { selectedUnlink.current = null; setChooserVisible(false); }}
        onDismissed={finishChooser}
        onSelect={(choice) => {
          if (!unlinkExercise) return;
          selectedUnlink.current = unlinkTarget(unlinkExercise, choice);
          setChooserVisible(false);
        }}
        visible={chooserVisible}
      />
      <GroupExercisePickSheet
        exercises={links.exercises}
        links={links.allLinks}
        onAddAsNew={openAddAsNew}
        onLinkAndAdd={linkFromSheet}
        onRequestClose={() => setPickTarget(null)}
        purpose="link-only"
        target={pickTarget}
      />
    </>
  );

  return {
    links,
    feedback,
    setFeedback,
    openLink,
    openUnlink,
    unlinkPending: unlink.pending,
    /** Registers the control VoiceOver returns to after an unlink, by group exercise id. */
    focusRef: (groupExerciseId: string) => (node: ViewInstance | null) => {
      if (node) focusNodes.current.set(groupExerciseId, node);
      else focusNodes.current.delete(groupExerciseId);
    },
    sheets,
  };
}

export type GroupExerciseLinkFlow = ReturnType<typeof useGroupExerciseLinkFlow>;
