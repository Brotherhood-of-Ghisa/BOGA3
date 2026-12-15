// The board property suite's operations: a pure model of what the run has
// written, and a generator that draws the next operation from it with a
// seeded generator only. The sequence therefore depends on the seed alone;
// what the database answers never steers it (certification choices carry a
// drawn index the runner resolves against the live board).

import type { Random } from './random.ts';

export const MEMBER_COUNT = 4;
/** Each member's exercise definitions; `row` starts unlinked. */
export const DEFINITIONS = ['bench', 'pullup', 'row'] as const;
export type Definition = (typeof DEFINITIONS)[number];
/** The group's exercises: 0 ranks total load, 1 is bodyweight-aware. */
export const EXERCISES = [
  { name: 'Bench press', contribution: 0 },
  { name: 'Pull-up', contribution: 1 },
] as const;
export const METRICS = ['volume', 'e1rm'] as const;
export type Metric = (typeof METRICS)[number];
export type LoadMode = 'total_load' | 'per_side_load';

const INITIAL_LINKS: Record<Definition, number | null> = { bench: 0, pullup: 1, row: null };
const WEIGHTS: Record<Definition, readonly string[]> = {
  bench: ['40', '50', '60', '70', '80', '90'],
  pullup: ['0', '5', '10', '15'],
  row: ['50', '60', '70'],
};
const CONTRIBUTIONS = [0, 0.5, 1] as const;

export type SetState = {
  id: string;
  order: number;
  weight: string;
  reps: string;
  setType: 'rir_2' | 'rir_1' | 'warm_up';
  performance: 'skipped' | null;
  deleted: boolean;
  createdAt: number;
  updatedAt: number;
};
export type BlockState = {
  id: string;
  definition: Definition;
  order: number;
  excluded: boolean;
  createdAt: number;
  updatedAt: number;
  sets: SetState[];
};
export type SessionState = {
  id: string;
  member: number;
  startedAt: number;
  status: 'active' | 'completed';
  completedAt: number | null;
  deleted: boolean;
  updatedAt: number;
  blocks: BlockState[];
};
export type Model = {
  /** Milliseconds since the run's base time; every operation moves it on. */
  clock: number;
  /** Member 0 owns the group and never leaves. */
  active: boolean[];
  sessions: SessionState[];
  /** The group exercise each member's definition links to, or null. */
  links: Record<Definition, number | null>[];
  linkUpdatedAt: Record<Definition, number>[];
  modes: Record<Definition, LoadMode>[];
  exercises: { loadMode: LoadMode; contribution: number }[];
  bodyweightEnabled: boolean;
  nextSession: number;
};

type SetRef = { member: number; session: string; block: string; set: string };

export type Operation =
  | { kind: 'start_session'; member: number; session: string; block: string; definition: Definition; set: string; weight: string; reps: string }
  | { kind: 'add_block'; member: number; session: string; block: string; definition: Definition; set: string; weight: string; reps: string }
  | { kind: 'add_set'; member: number; session: string; block: string; set: string; weight: string; reps: string }
  | ({ kind: 'edit_set'; weight: string; reps: string } & SetRef)
  | ({ kind: 'set_effort'; setType: SetState['setType']; performance: SetState['performance'] } & SetRef)
  | ({ kind: 'delete_set' | 'restore_set' } & SetRef)
  | { kind: 'complete_session' | 'delete_session' | 'restore_session'; member: number; session: string }
  | { kind: 'exclude_block'; member: number; session: string; block: string; excluded: boolean }
  | { kind: 'link'; member: number; definition: Definition; exercise: number | null }
  | { kind: 'definition_mode'; member: number; definition: Definition; mode: LoadMode }
  | { kind: 'leave' | 'remove' | 'rejoin'; member: number }
  | { kind: 'certify'; certifier: number; exercise: number; metric: Metric; pick: number }
  | { kind: 'withdraw' | 'cancel'; pick: number }
  | { kind: 'exercise_rules'; exercise: number; loadMode: LoadMode; contribution: number }
  | { kind: 'bodyweight_toggle'; enabled: boolean };

export type OperationKind = Operation['kind'];

export const initialModel = (): Model => ({
  clock: 0,
  active: Array.from({ length: MEMBER_COUNT }, () => true),
  sessions: [],
  links: Array.from({ length: MEMBER_COUNT }, () => ({ ...INITIAL_LINKS })),
  linkUpdatedAt: Array.from({ length: MEMBER_COUNT }, () => ({ bench: 0, pullup: 0, row: 0 })),
  modes: Array.from({ length: MEMBER_COUNT }, () => ({ bench: 'total_load', pullup: 'total_load', row: 'total_load' })),
  exercises: EXERCISES.map((exercise) => ({ loadMode: 'total_load', contribution: exercise.contribution })),
  bodyweightEnabled: true,
  nextSession: 0,
});

const liveSessions = (model: Model) => model.sessions.filter((session) => !session.deleted);
const blocksOf = (model: Model) => liveSessions(model).flatMap((session) => session.blocks.map((block) => ({ session, block })));
const setsOf = (model: Model) => blocksOf(model).flatMap(({ session, block }) => block.sets.map((set) => ({ session, block, set })));

const ref = (session: SessionState, block: BlockState, set: SetState): SetRef =>
  ({ member: session.member, session: session.id, block: block.id, set: set.id });

const values = (random: Random, definition: Definition) =>
  ({ weight: random.pick(WEIGHTS[definition]), reps: String(1 + random.int(8)) });

/** Each kind's relative weight, and how to draw it from the model (null when it cannot apply now). */
const GENERATORS: readonly [number, OperationKind, (model: Model, random: Random) => Operation | null][] = [
  [10, 'start_session', (model, random) => {
    const member = random.int(MEMBER_COUNT);
    const definition = random.pick(DEFINITIONS);
    const session = `m${member}-s${model.nextSession}`;
    return { kind: 'start_session', member, session, block: `${session}-b0`, definition, set: `${session}-b0-x0`, ...values(random, definition) };
  }],
  [5, 'add_block', (model, random) => {
    const sessions = liveSessions(model);
    if (sessions.length === 0) return null;
    const session = random.pick(sessions);
    const definition = random.pick(DEFINITIONS);
    const block = `${session.id}-b${session.blocks.length}`;
    return { kind: 'add_block', member: session.member, session: session.id, block, definition, set: `${block}-x0`, ...values(random, definition) };
  }],
  [18, 'add_set', (model, random) => {
    const blocks = blocksOf(model);
    if (blocks.length === 0) return null;
    const { session, block } = random.pick(blocks);
    return { kind: 'add_set', member: session.member, session: session.id, block: block.id,
      set: `${block.id}-x${block.sets.length}`, ...values(random, block.definition) };
  }],
  [12, 'edit_set', (model, random) => {
    const sets = setsOf(model).filter(({ set }) => !set.deleted);
    if (sets.length === 0) return null;
    const { session, block, set } = random.pick(sets);
    return { kind: 'edit_set', ...ref(session, block, set), ...values(random, block.definition) };
  }],
  [5, 'set_effort', (model, random) => {
    const sets = setsOf(model).filter(({ set }) => !set.deleted);
    if (sets.length === 0) return null;
    const { session, block, set } = random.pick(sets);
    const warmUp = random.int(2) === 0;
    return { kind: 'set_effort', ...ref(session, block, set),
      setType: warmUp ? (set.setType === 'warm_up' ? 'rir_1' : 'warm_up') : set.setType,
      performance: warmUp ? set.performance : (set.performance === null ? 'skipped' : null) };
  }],
  [6, 'delete_set', (model, random) => {
    const sets = setsOf(model).filter(({ set }) => !set.deleted);
    if (sets.length === 0) return null;
    const { session, block, set } = random.pick(sets);
    return { kind: 'delete_set', ...ref(session, block, set) };
  }],
  [2, 'restore_set', (model, random) => {
    const sets = setsOf(model).filter(({ set }) => set.deleted);
    if (sets.length === 0) return null;
    const { session, block, set } = random.pick(sets);
    return { kind: 'restore_set', ...ref(session, block, set) };
  }],
  [6, 'complete_session', (model, random) => {
    const sessions = liveSessions(model).filter((session) => session.status === 'active');
    if (sessions.length === 0) return null;
    const session = random.pick(sessions);
    return { kind: 'complete_session', member: session.member, session: session.id };
  }],
  [2, 'delete_session', (model, random) => {
    const sessions = liveSessions(model);
    if (sessions.length === 0) return null;
    const session = random.pick(sessions);
    return { kind: 'delete_session', member: session.member, session: session.id };
  }],
  [1, 'restore_session', (model, random) => {
    const sessions = model.sessions.filter((session) => session.deleted);
    if (sessions.length === 0) return null;
    const session = random.pick(sessions);
    return { kind: 'restore_session', member: session.member, session: session.id };
  }],
  [3, 'exclude_block', (model, random) => {
    const blocks = blocksOf(model);
    if (blocks.length === 0) return null;
    const { session, block } = random.pick(blocks);
    return { kind: 'exclude_block', member: session.member, session: session.id, block: block.id, excluded: !block.excluded };
  }],
  [7, 'link', (model, random) => {
    const member = random.int(MEMBER_COUNT);
    const definition = random.pick(DEFINITIONS);
    const options = [null, ...EXERCISES.map((_, index) => index)].filter((exercise) => exercise !== model.links[member][definition]);
    return { kind: 'link', member, definition, exercise: random.pick(options) };
  }],
  [2, 'definition_mode', (model, random) => {
    const member = random.int(MEMBER_COUNT);
    const definition = random.pick(DEFINITIONS);
    return { kind: 'definition_mode', member, definition,
      mode: model.modes[member][definition] === 'total_load' ? 'per_side_load' : 'total_load' };
  }],
  [3, 'leave', (model, random) => {
    // The owner and one other member stay, so a certifier always exists.
    const leavers = model.active.flatMap((active, member) => (active && member > 0 ? [member] : []));
    if (leavers.length < 2) return null;
    const member = random.pick(leavers);
    return { kind: random.int(3) === 0 ? 'remove' : 'leave', member };
  }],
  [3, 'rejoin', (model, random) => {
    const away = model.active.flatMap((active, member) => (active ? [] : [member]));
    if (away.length === 0) return null;
    return { kind: 'rejoin', member: random.pick(away) };
  }],
  [6, 'certify', (model, random) => {
    const certifiers = model.active.flatMap((active, member) => (active ? [member] : []));
    return { kind: 'certify', certifier: random.pick(certifiers), exercise: random.int(EXERCISES.length),
      metric: random.pick(METRICS), pick: random.int(1000) };
  }],
  [2, 'withdraw', (_model, random) => ({ kind: 'withdraw', pick: random.int(1000) })],
  [1, 'cancel', (_model, random) => ({ kind: 'cancel', pick: random.int(1000) })],
  [2, 'exercise_rules', (model, random) => {
    const exercise = random.int(EXERCISES.length);
    const current = model.exercises[exercise];
    if (random.int(2) === 0) {
      return { kind: 'exercise_rules', exercise, loadMode: current.loadMode === 'total_load' ? 'per_side_load' : 'total_load',
        contribution: current.contribution };
    }
    return { kind: 'exercise_rules', exercise, loadMode: current.loadMode,
      contribution: random.pick(CONTRIBUTIONS.filter((value) => value !== current.contribution)) };
  }],
  [1, 'bodyweight_toggle', (model) => ({ kind: 'bodyweight_toggle', enabled: !model.bodyweightEnabled })],
];

const TOTAL_WEIGHT = GENERATORS.reduce((sum, [weight]) => sum + weight, 0);

/** Every kind the generator can draw. */
export const OPERATION_KINDS: readonly OperationKind[] = [...new Set(GENERATORS.map(([, kind]) => kind)), 'remove'];

/** The next operation: a weighted draw of a kind, redrawn while that kind cannot apply to the model. */
export const nextOperation = (model: Model, random: Random): Operation => {
  for (;;) {
    let roll = random.int(TOTAL_WEIGHT);
    for (const [weight, , draw] of GENERATORS) {
      if (roll < weight) {
        const operation = draw(model, random);
        if (operation) return operation;
        break;
      }
      roll -= weight;
    }
  }
};

const findSession = (model: Model, id: string): SessionState => {
  const session = model.sessions.find((item) => item.id === id);
  if (!session) throw new Error(`no session ${id} in the model`);
  return session;
};
const findBlock = (session: SessionState, id: string): BlockState => {
  const block = session.blocks.find((item) => item.id === id);
  if (!block) throw new Error(`no block ${id} in the model`);
  return block;
};
const findSet = (block: BlockState, id: string): SetState => {
  const set = block.sets.find((item) => item.id === id);
  if (!set) throw new Error(`no set ${id} in the model`);
  return set;
};

const newSet = (id: string, order: number, weight: string, reps: string, at: number): SetState =>
  ({ id, order, weight, reps, setType: 'rir_2', performance: null, deleted: false, createdAt: at, updatedAt: at });

/** Moves the clock on by one to two minutes. */
export const tick = (model: Model, random: Random): void => {
  model.clock += 60_000 + random.int(60_000);
};

const applySetOperation = (model: Model, operation: Extract<Operation, SetRef>): void => {
  const session = findSession(model, operation.session);
  const set = findSet(findBlock(session, operation.block), operation.set);
  set.updatedAt = model.clock;
  if (operation.kind === 'edit_set') Object.assign(set, { weight: operation.weight, reps: operation.reps });
  else if (operation.kind === 'set_effort') Object.assign(set, { setType: operation.setType, performance: operation.performance });
  else set.deleted = operation.kind === 'delete_set';
};

const applySessionOperation = (model: Model, operation: Extract<Operation, { session: string }>): void => {
  const at = model.clock;
  if (operation.kind === 'start_session') {
    model.nextSession += 1;
    model.sessions.push({ id: operation.session, member: operation.member, startedAt: at, status: 'active', completedAt: null,
      deleted: false, updatedAt: at, blocks: [{ id: operation.block, definition: operation.definition, order: 0, excluded: false,
        createdAt: at, updatedAt: at, sets: [newSet(operation.set, 0, operation.weight, operation.reps, at)] }] });
    return;
  }
  const session = findSession(model, operation.session);
  switch (operation.kind) {
    case 'add_block':
      session.blocks.push({ id: operation.block, definition: operation.definition, order: session.blocks.length, excluded: false,
        createdAt: at, updatedAt: at, sets: [newSet(operation.set, 0, operation.weight, operation.reps, at)] });
      return;
    case 'add_set': {
      const block = findBlock(session, operation.block);
      block.sets.push(newSet(operation.set, block.sets.length, operation.weight, operation.reps, at));
      return;
    }
    case 'exclude_block':
      Object.assign(findBlock(session, operation.block), { excluded: operation.excluded, updatedAt: at });
      return;
    case 'complete_session':
      Object.assign(session, { status: 'completed', completedAt: at, updatedAt: at });
      return;
    case 'delete_session':
    case 'restore_session':
      Object.assign(session, { deleted: operation.kind === 'delete_session', updatedAt: at });
      return;
    default:
      applySetOperation(model, operation);
  }
};

/** What the operation writes, recorded in the model at the model's clock. */
export const applyOperation = (model: Model, operation: Operation): void => {
  if ('session' in operation) {
    applySessionOperation(model, operation);
    return;
  }
  switch (operation.kind) {
    case 'link':
      model.links[operation.member][operation.definition] = operation.exercise;
      model.linkUpdatedAt[operation.member][operation.definition] = model.clock;
      return;
    case 'definition_mode':
      model.modes[operation.member][operation.definition] = operation.mode;
      return;
    case 'leave':
    case 'remove':
    case 'rejoin':
      model.active[operation.member] = operation.kind === 'rejoin';
      return;
    case 'exercise_rules':
      model.exercises[operation.exercise] = { loadMode: operation.loadMode, contribution: operation.contribution };
      return;
    case 'bodyweight_toggle':
      model.bodyweightEnabled = operation.enabled;
      return;
    default:
      // Certifications live only in the database; the runner resolves them.
  }
};

/** One line naming the operation, for the run log and failure reports. */
export const describeOperation = (operation: Operation): string => {
  const { kind, ...rest } = operation;
  const fields = Object.entries(rest).map(([name, value]) => `${name}=${value === null ? '-' : String(value)}`);
  return [kind, ...fields].join(' ');
};

/** One step: the clock moves on, the next operation is drawn and recorded in the model. */
export const drawStep = (model: Model, random: Random): Operation => {
  tick(model, random);
  const operation = nextOperation(model, random);
  applyOperation(model, operation);
  return operation;
};

/** The first `steps` operations a seed draws, from a fresh model. */
export const generateOperations = (random: Random, steps: number, model: Model = initialModel()): Operation[] =>
  Array.from({ length: steps }, () => drawStep(model, random));
