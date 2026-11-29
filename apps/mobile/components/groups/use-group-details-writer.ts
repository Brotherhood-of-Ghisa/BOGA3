import { useEffect, useRef, useState } from 'react';

import { updateGroup, useGroupAction, type GroupSummary, type GroupUpdateInput } from '@/src/groups';

export type GroupDetailsSource = 'details' | 'bodyweight';

/**
 * The group page's one `group_update` writer. `group_update` replaces name,
 * description and the bodyweight switch together and takes no revision, so
 * every write sends only its own change merged onto the newest group this page
 * knows (the latest read, or the latest write's reply), and writes run one at a
 * time: a field save and the switch never send each other's stale values.
 */
export function useGroupDetailsWriter(summary: GroupSummary, onSaved: () => Promise<void>) {
  const latest = useRef(summary);
  useEffect(() => {
    latest.current = summary;
  }, [summary]);
  const [source, setSource] = useState<GroupDetailsSource | null>(null);
  const action = useGroupAction((input: GroupUpdateInput) => updateGroup(summary.group_id, input));
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  // Each write waits for the one before it, then reads the newest group.
  const write = (patch: Partial<GroupUpdateInput>, from: GroupDetailsSource) => {
    const next = queue.current.then(() => writeNow(patch, from));
    queue.current = next.catch(() => undefined);
    return next;
  };

  const writeNow = async (patch: Partial<GroupUpdateInput>, from: GroupDetailsSource) => {
    const base = latest.current;
    setSource(from);
    const result = await action.run({
      name: base.name,
      description: base.description,
      bodyweightCalculationsEnabled: base.bodyweight_calculations_enabled,
      ...patch,
    });
    if (result.ok) {
      latest.current = result.value.group;
      await onSaved();
    } else if (result.error.code === 'FORBIDDEN') {
      await onSaved();
    }
    return result;
  };

  return {
    write,
    pending: action.pending,
    /** The latest failure, with the row that made it. */
    errorFor: (from: GroupDetailsSource) => (source === from ? action.error : null),
  };
}

export type GroupDetailsWriter = ReturnType<typeof useGroupDetailsWriter>;
