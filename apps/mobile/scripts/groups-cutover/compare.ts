// What the board cutover compare reads and how it names a difference. One
// group exercise's stored board is snapshotted before and after the full
// rebuild; the two snapshots are compared row by row, so a difference names
// its section, its row's key and the columns that moved. Pure helpers plus
// the snapshot SQL, so Jest covers the comparison and the lane covers the SQL.
//
// Generated or time-stamped columns are left out: a rebuild regenerates them
// (write tokens, evaluation and application times, event ids and arrival
// times) without changing what a member reads. Event ids are replaced by
// stream positions, so the links between events still compare.

export type Row = Record<string, unknown>;

export const SECTIONS = ['entries', 'scores', 'certifications', 'events', 'board_state'] as const;
export type Section = (typeof SECTIONS)[number];
export type Snapshot = Record<Section, Row[]>;

/** The columns a row is keyed by, so one stored row is compared with its rebuilt row. */
const KEYS: Record<Exclude<Section, 'events'>, readonly string[]> = {
  entries: ['rules_revision', 'member_user_id', 'metric', 'certified'],
  scores: ['rules_revision', 'member_user_id', 'set_id', 'metric'],
  certifications: ['id'],
  board_state: ['rules_revision', 'member_user_id'],
};

/** One section's rows of one group exercise ($1), the volatile columns removed. */
export const SECTION_SQL: Record<Section, string> = {
  entries: `select to_jsonb(e)-'updated_at' as doc from app_public.group_metric_board_entries e
    where e.group_exercise_id=$1 order by e.rules_revision,e.member_user_id,e.metric,e.certified`,
  scores: `select to_jsonb(s)-'evaluated_at'-'write_token' as doc from app_public.group_metric_set_scores s
    where s.group_exercise_id=$1 order by s.rules_revision,s.member_user_id,s.set_id,s.metric`,
  certifications: `select to_jsonb(c) as doc from app_public.group_metric_certifications c
    where c.group_exercise_id=$1 order by c.id`,
  board_state: `select to_jsonb(b)-'applied_at' as doc from app_public.group_metric_board_state b
    where b.group_exercise_id=$1 order by b.rules_revision,b.member_user_id`,
  // Stream order is the key: the position replaces each id and each link.
  events: `with ev as (select e.*, row_number() over (order by e.seq) as position from app_public.group_events e
      where e.group_exercise_id=$1)
    select (to_jsonb(e)-'id'-'seq'-'occurred_at'-'related_event_id'-'position')
      || jsonb_build_object('position',e.position,'related',(select r.position from ev r where r.id=e.related_event_id)) as doc
    from ev e order by e.position`,
};

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

const canonical = (value: unknown): string => JSON.stringify(value, (_key, item: unknown) =>
  item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item as Row).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    : item);

/** `a=1, b=2` for the columns of `row` the key names. */
const keyLabel = (columns: readonly string[], row: Row): string => columns.map((column) => `${column}=${String(row[column])}`).join(', ');

const rowKey = (section: Section, row: Row): string =>
  section === 'events' ? String(row.position) : KEYS[section].map((column) => String(row[column])).join('|');

const rowLabel = (section: Section, row: Row): string => {
  if (section === 'events') {
    const member = row.member_user_id ? `, member ${String(row.member_user_id)}` : '';
    const set = row.set_id ? `, set ${String(row.set_id)}` : '';
    return `event #${String(row.position)} (${String(row.kind)}${member}${set})`;
  }
  return keyLabel(KEYS[section], row);
};

export type Difference = {
  section: Section;
  /** `changed` rows exist on both sides; `missing` only stored; `extra` only in the rebuild. */
  kind: 'changed' | 'missing' | 'extra';
  /** The row's key, in words: its columns (entries, scores, certifications, board state) or its stream position (events). */
  row: string;
  /** For a changed row, each column that moved: `column: stored → rebuilt`. */
  columns: string[];
};

const columnChanges = (stored: Row, rebuilt: Row): string[] => {
  const names = [...new Set([...Object.keys(stored), ...Object.keys(rebuilt)])].sort();
  return names.filter((name) => canonical(stored[name]) !== canonical(rebuilt[name]))
    .map((name) => `${name}: ${canonical(stored[name])} → ${canonical(rebuilt[name])}`);
};

/**
 * A record whose stored rescore baseline is null and which the rebuild settles
 * (nothing else differs) is not a difference: records written before baselines
 * settled in the call that writes them hold none, and any rebuild gives them one.
 */
const isSettledBaseline = (section: Section, stored: Row, rebuilt: Row): boolean =>
  section === 'events' && stored.kind === 'record' && stored.rule_rescore_baseline === null && rebuilt.rule_rescore_baseline !== null
  && columnChanges(stored, rebuilt).every((change) => change.startsWith('rule_rescore_baseline:'));

/** How many stored records a rebuild settles a baseline for; informational, never a difference. */
export const settledBaselines = (stored: Snapshot, rebuilt: Snapshot): number => {
  const after = new Map(rebuilt.events.map((row) => [rowKey('events', row), row]));
  return stored.events.filter((row) => {
    const other = after.get(rowKey('events', row));
    return other !== undefined && isSettledBaseline('events', row, other);
  }).length;
};

const sectionDifferences = (section: Section, stored: Row[], rebuilt: Row[]): Difference[] => {
  const after = new Map(rebuilt.map((row) => [rowKey(section, row), row]));
  const seen = new Set<string>();
  const found: Difference[] = [];
  for (const row of stored) {
    const key = rowKey(section, row);
    seen.add(key);
    const other = after.get(key);
    if (!other) {
      found.push({ section, kind: 'missing', row: rowLabel(section, row), columns: [] });
      continue;
    }
    const columns = columnChanges(row, other);
    if (columns.length > 0 && !isSettledBaseline(section, row, other)) found.push({ section, kind: 'changed', row: rowLabel(section, row), columns });
  }
  for (const row of rebuilt) {
    if (!seen.has(rowKey(section, row))) found.push({ section, kind: 'extra', row: rowLabel(section, row), columns: [] });
  }
  return found;
};

/** Every difference between the stored snapshot and the rebuilt one, section by section. */
export const snapshotDifferences = (stored: Snapshot, rebuilt: Snapshot): Difference[] =>
  SECTIONS.flatMap((section) => sectionDifferences(section, stored[section], rebuilt[section]));

/** Event positions replace uuids inside the payloads too (an event's payload can name another). */
export const withPositions = (rows: Row[], ids: Readonly<Record<string, number>>): Row[] =>
  rows.map((row) => JSON.parse(JSON.stringify(row).replace(UUID, (id) => (id in ids ? `#event:${ids[id]}` : id))) as Row);

/** One report line, naming the group exercise and the row: what an operator reads when the run stops. */
export const describeDifference = (exercise: { id: string; group_id: string; name: string }, difference: Difference): string => {
  const verb = difference.kind === 'missing' ? 'stored but not rebuilt' : difference.kind === 'extra' ? 'rebuilt but not stored' : 'differs';
  const where = `group ${exercise.group_id}, exercise "${exercise.name}" (${exercise.id})`;
  const columns = difference.columns.length > 0 ? `: ${difference.columns.join('; ')}` : '';
  return `${where}: ${difference.section} row ${difference.row} ${verb}${columns}`;
};
