// sync_push envelopes for what an operation wrote, in the wire shape the app
// sends (the builders of supabase/tests/lib/groups-fixtures.sh). Built from the
// model after the operation is applied, so each push carries the entity's
// whole current state, stamped at the model's clock.

import { DEFINITIONS, type BlockState, type Definition, type LoadMode, type Model, type Operation, type SessionState, type SetState } from './operations.ts';

export type Entity = { type: string; id: string; client_updated_at_ms: number; fields: Record<string, unknown> };

const DEFINITION_NAMES: Record<Definition, string> = { bench: 'Bench press', pullup: 'Pull-up', row: 'Barbell row' };

export const definitionEntity = (definition: Definition, mode: LoadMode, at: number): Entity => ({
  type: 'exercise_definitions', id: definition, client_updated_at_ms: at,
  fields: { name: DEFINITION_NAMES[definition], load_input_mode: mode, bodyweight_contribution: definition === 'pullup' ? 1 : 0,
    created_at: at, updated_at: at, deleted_at: null },
});

export const linkEntity = (groupId: string, definition: Definition, groupExerciseId: string | null, fallbackExerciseId: string,
  createdAt: number, at: number): Entity => ({
  type: 'exercise_group_links', id: `${groupId}:${definition}`, client_updated_at_ms: at,
  // An unlink tombstones the link; it keeps naming the exercise it pointed at.
  fields: { exercise_definition_id: definition, group_id: groupId, group_exercise_id: groupExerciseId ?? fallbackExerciseId,
    created_at: createdAt, updated_at: at, deleted_at: groupExerciseId === null ? at : null },
});

const sessionEntity = (session: SessionState, base: number): Entity => ({
  type: 'sessions', id: session.id, client_updated_at_ms: base + session.updatedAt,
  fields: { merge_revision: 0, gym_id: null, status: session.status, started_at: base + session.startedAt,
    completed_at: session.completedAt === null ? null : base + session.completedAt,
    duration_sec: session.completedAt === null ? null : Math.round((session.completedAt - session.startedAt) / 1000),
    created_at: base + session.startedAt, updated_at: base + session.updatedAt,
    deleted_at: session.deleted ? base + session.updatedAt : null },
});

const blockEntity = (session: SessionState, block: BlockState, base: number): Entity => ({
  type: 'session_exercises', id: block.id, client_updated_at_ms: base + block.updatedAt,
  fields: { session_id: session.id, exercise_definition_id: block.definition, order_index: block.order,
    name: DEFINITION_NAMES[block.definition], machine_name: null, exclude_from_groups: block.excluded,
    created_at: base + block.createdAt, updated_at: base + block.updatedAt, deleted_at: null },
});

const setEntity = (block: BlockState, set: SetState, base: number): Entity => ({
  type: 'exercise_sets', id: set.id, client_updated_at_ms: base + set.updatedAt,
  fields: { session_exercise_id: block.id, order_index: set.order, weight_value: set.weight, reps_value: set.reps,
    set_type: set.setType, planned_weight_value: null, planned_reps_value: null, planned_set_type: null,
    performance_status: set.performance, created_at: base + set.createdAt, updated_at: base + set.updatedAt,
    deleted_at: set.deleted ? base + set.updatedAt : null },
});

const sessionIn = (model: Model, id: string): SessionState => {
  const session = model.sessions.find((item) => item.id === id);
  if (!session) throw new Error(`no session ${id} in the model`);
  return session;
};

/** The member's sync_push entities for a session operation, after `applyOperation`; null for any other operation. */
export const sessionEntities = (model: Model, operation: Operation, base: number): Entity[] | null => {
  if (!('session' in operation)) return null;
  const session = sessionIn(model, operation.session);
  const block = 'block' in operation ? session.blocks.find((item) => item.id === operation.block) : undefined;
  const set = block && 'set' in operation ? block.sets.find((item) => item.id === operation.set) : undefined;
  switch (operation.kind) {
    case 'start_session':
      return [sessionEntity(session, base), blockEntity(session, block!, base), setEntity(block!, set!, base)];
    case 'add_block':
      return [blockEntity(session, block!, base), setEntity(block!, set!, base)];
    case 'exclude_block':
      return [blockEntity(session, block!, base)];
    case 'complete_session':
    case 'delete_session':
    case 'restore_session':
      return [sessionEntity(session, base)];
    default:
      return [setEntity(block!, set!, base)];
  }
};

/** Every definition a member starts with, stamped at `at`. */
export const initialDefinitions = (at: number): Entity[] =>
  DEFINITIONS.map((definition) => definitionEntity(definition, 'total_load', at));
