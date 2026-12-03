import { useRef, useState, type ReactNode } from 'react';

import { ListRow, Sheet } from '@/components/ui';
import type { GroupExerciseVoteTally } from '@/src/groups/exercise-vote-wire';
import type { GroupExerciseVoting } from '@/src/groups/use-group-exercise-votes';

import { GroupExerciseRowVotes } from './group-exercise-vote';
import { GroupWriteNotice } from './write-notice';

/** Present dialog/navigation actions only after the sheet's native modal is gone. */
export function useLibraryMenu() {
  const [id, setId] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const next = useRef<(() => void) | null>(null);
  return {
    id,
    visible,
    open: (selectedId: string) => { setId(selectedId); setVisible(true); },
    close: () => setVisible(false),
    afterClose: (action: () => void) => { next.current = action; setVisible(false); },
    dismissed: () => {
      const action = next.current;
      next.current = null;
      setId(null);
      action?.();
    },
  };
}

export function GroupLibraryMenu({ menu, name, vote, children }: {
  menu: ReturnType<typeof useLibraryMenu>;
  name: string | undefined;
  vote?: { tally: GroupExerciseVoteTally; voting: GroupExerciseVoting };
  children: ReactNode;
}) {
  return (
    <Sheet visible={menu.visible && Boolean(name)} title={name}
      onDismiss={menu.close} onDismissed={menu.dismissed} dismissLabel="Dismiss exercise options" testID="group-library-row-menu">
      {vote && name ? <>
        <ListRow label="Vote" density="list" divider={false}
          meta={<GroupExerciseRowVotes name={name} tally={vote.tally} disabled={vote.voting.disabled}
            onVote={direction => void vote.voting.submit(vote.tally, direction)} />} />
        {vote.voting.message ? <GroupWriteNotice message={vote.voting.message} tone="error" testID="group-exercise-vote-error" /> : null}
      </> : null}
      {children}
    </Sheet>
  );
}
