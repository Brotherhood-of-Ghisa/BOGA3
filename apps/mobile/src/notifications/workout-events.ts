/** Older builds' completion manifest, and the completion summary's counts built at send time; no scoring arithmetic. */
type Scalar = string | number | boolean | null;
export type CompletionEntity = { type: string; id: string; fields: Record<string, Scalar> };
const COMPLETION_TYPES = new Set(['sessions', 'session_exercises', 'exercise_sets', 'exercise_definitions', 'exercise_group_links']);

export const buildCompletionManifest = (entities: readonly CompletionEntity[]): CompletionEntity[] => {
  const keys = new Set<string>();
  const manifest = entities.map(entity => {
    const key = JSON.stringify([entity.type, entity.id]);
    if (!COMPLETION_TYPES.has(entity.type) || !entity.id || entity.id.length > 160 || keys.has(key)) {
      throw new Error('Invalid completion graph identity');
    }
    keys.add(key);
    for (const [name, value] of Object.entries(entity.fields)) {
      if (name === 'id' || name === 'owner_user_id' || name === 'client_updated_at_ms' || name === 'server_received_at' ||
          name.startsWith('local_') || (value !== null && !['string', 'number', 'boolean'].includes(typeof value)) ||
          (typeof value === 'number' && !Number.isFinite(value))) throw new Error('Invalid completion graph fields');
    }
    return { type: entity.type, id: entity.id, fields: { ...entity.fields } };
  });
  const sessions = manifest.filter(entity => entity.type === 'sessions');
  if (sessions.length !== 1 || sessions[0].fields.status !== 'completed' ||
      typeof sessions[0].fields.completed_at !== 'number' || sessions[0].fields.deleted_at !== null) {
    throw new Error('Completion requires one live completed session');
  }
  return manifest.sort((a, b) => a.type === b.type ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : (a.type < b.type ? -1 : 1));
};

type SummaryMetric = 'volume' | 'e1rm' | 'seconds';
const SUMMARY_METRICS = new Set<string>(['volume', 'e1rm', 'seconds']);

/** One visible board row as the server ranks it at send time. */
export type SummaryRow = { member_user_id: string; value: number };

/**
 * One board (metric x scope) of a summary target, read when the summary is
 * built: its visible rows and the lifter's entry (null without one).
 * `previous_value` is the lifter's best from sessions that started before the
 * entry's session started (null when there was none).
 */
export type SummaryBoard = {
  metric: SummaryMetric; certified: boolean; rows: SummaryRow[];
  lifter: { from_session: boolean; previous_value: number | null } | null;
};
export type SummaryTarget = { group_id: string; group_exercise_id: string; boards: SummaryBoard[] };
export type SummaryContribution = { group_id: string; best_count: number; rank_count: number };

/** Shared places: one more than the rows with a strictly higher value. */
const placesOf = (rows: readonly SummaryRow[]): Map<string, number> =>
  new Map(rows.map(row => [row.member_user_id, 1 + rows.filter(other => other.value > row.value).length]));

/** The lifter's entry on this board when it comes from this workout and is visible; null otherwise. */
const workoutEntry = (board: SummaryBoard, lifterId: string): { value: number; previous: number | null } | null => {
  const row = board.rows.find(candidate => candidate.member_user_id === lifterId);
  if (!row || !board.lifter?.from_session) return null;
  return { value: row.value, previous: board.lifter.previous_value };
};

/** A best: this workout's entry beats the lifter's previous best (equal is not a best). */
export const isWorkoutBest = (board: SummaryBoard, lifterId: string): boolean => {
  const entry = workoutEntry(board, lifterId);
  return entry !== null && (entry.previous === null || entry.value > entry.previous);
};

/**
 * Place changes on one board: every member whose current place differs from
 * the place they would hold if the lifter still had their previous best
 * (no row when there was none). The lifter moves up; those they passed move down.
 */
export const countPlaceChanges = (board: SummaryBoard, lifterId: string): number => {
  const entry = workoutEntry(board, lifterId);
  if (!entry) return 0;
  const others = board.rows.filter(row => row.member_user_id !== lifterId);
  const before = placesOf(entry.previous === null ? others : [...others, { member_user_id: lifterId, value: entry.previous }]);
  const after = placesOf(board.rows);
  let count = 0;
  for (const member of new Set([...before.keys(), ...after.keys()])) {
    if (before.get(member) !== after.get(member)) count += 1;
  }
  return count;
};

/** Per group: bests (one per group exercise x metric, All scope) and place changes (one per member x board). */
export const summaryContributions = (targets: readonly SummaryTarget[], lifterId: string): SummaryContribution[] => {
  const groups = new Map<string, { bests: Set<string>; ranks: number; targets: Set<string> }>();
  for (const target of targets) {
    const group = groups.get(target.group_id) ?? { bests: new Set<string>(), ranks: 0, targets: new Set<string>() };
    if (group.targets.has(target.group_exercise_id)) throw new Error('Duplicate workout comparison');
    group.targets.add(target.group_exercise_id);
    for (const board of target.boards) {
      if (!SUMMARY_METRICS.has(board.metric)) throw new Error('Invalid workout metric');
      if (!board.certified && isWorkoutBest(board, lifterId)) group.bests.add(JSON.stringify([target.group_exercise_id, board.metric]));
      group.ranks += countPlaceChanges(board, lifterId);
    }
    groups.set(target.group_id, group);
  }
  return [...groups].map(([group_id, group]) => ({ group_id, best_count: group.bests.size, rank_count: group.ranks }));
};
