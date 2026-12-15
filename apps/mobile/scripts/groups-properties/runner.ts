// One board property run, inside one transaction that is rolled back. A group
// of MEMBER_COUNT members with two group exercises is built through the real
// RPCs. Each step then applies the seed's next operation the way the app or
// an admin would (sync_push, membership, certification and rules RPCs), and
// drains the evaluator with the group-eval mirror. Every comparison
// publication runs twice from the same state: first the full-rebuild path
// (the whole source graph, scored by the app's TS, published by
// group_metric_eval_rebuild) inside a savepoint that is rolled back, then the
// live publisher. The group's published state and what its owner reads must
// be equal; the first difference fails the run, naming the step and seed.

import type { Client } from 'pg';

import { evaluateCompetitionGraph, type CompetitionEvaluationGraph } from '../../src/groups/competition-evaluation.ts';
import { runGroupEval, type Rpc } from '../perf/groups/group-eval-mirror.ts';
import { Tier1Session, type Caller } from '../perf/groups/session.ts';
import { routingProblem } from './checks.ts';
import { canonicalize, DIGEST_SQL, divergenceMessage, snapshotDifference, STATE_SQL, type Divergence, type Snapshot } from './compare.ts';
import { definitionEntity, initialDefinitions, linkEntity, sessionEntities } from './entities.ts';
import {
  DEFINITIONS, drawStep, describeOperation, EXERCISES, initialModel, MEMBER_COUNT, METRICS,
  type Definition, type Model, type Operation,
} from './operations.ts';
import { createRandom } from './random.ts';

/** A planted divergence: after one live publication, one wrong entry, place or event. */
export type Plant = 'entry' | 'place' | 'event';
export const PLANTS: readonly Plant[] = ['entry', 'place', 'event'];

/** What a run's `after` hook gets: the group's state after the last step, in the run's open transaction. */
export type RunContext = {
  groupId: string;
  exercises: string[];
  memberIds: string[];
  exec: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<T[]>;
  /** Runs `work` in a savepoint that is rolled back, so the hook leaves the run's state as it was. */
  scope: <T>(work: () => Promise<T>) => Promise<T>;
};

export type RunOptions = {
  seed: number;
  steps: number;
  plant?: Plant | null;
  log?: (line: string) => void;
  /** Called once after the last step of a passing run, before the transaction ends. */
  after?: (context: RunContext) => Promise<void>;
  /** Commit the run's state instead of rolling it back (the caller deletes it afterwards). */
  commit?: boolean;
};

export type RunResult = {
  seed: number;
  steps: number;
  /** One line per step: the operation and what its call answered. */
  operations: string[];
  /** The outcome digest after each step (`DIGEST_SQL`). */
  digests: string[];
  publications: number;
  /** Publications of jobs marked full_rebuild. */
  fullRebuilds: number;
  /** Publications that published their delta (the rest took the full rebuild). */
  deltaPublications: number;
  planted: boolean;
  divergence: Divergence | null;
  /** Evaluator failures or harness errors; a passing run has none. */
  failures: string[];
};

/** A harness bound per call; wall-clock is machine-specific, so it is no hosted limit. */
const CALL_BUDGET_MS = 60_000;
const MAX_DRAINS = 20;
const BOARD_LIMIT = 50;
const SERVICE: Caller = { role: 'service_role' };

const memberId = (index: number): string => `00000000-0000-4000-8000-${(0x6b0a0000 + index).toString(16).padStart(12, '0')}`;

class DivergenceFound extends Error {}

type Fixture = { groupId: string; exercises: string[]; code: string; base: number };

const PLANT_SQL: Record<Plant, string> = {
  // A previous best the board does not show: only the entry tables tell it apart.
  entry: `update app_public.group_metric_board_entries e set previous_value=coalesce(e.previous_value,0)+1
    where (e.group_exercise_id,e.rules_revision,e.member_user_id,e.metric,e.certified)=(
      select x.group_exercise_id,x.rules_revision,x.member_user_id,x.metric,x.certified
        from app_public.group_metric_board_entries x where x.group_id=$1 and x.group_exercise_id=$2
        order by x.member_user_id,x.metric,x.certified limit 1)`,
  // The last place on an All board with two or more entries moves to first.
  place: `with board as (select x.rules_revision,x.metric from app_public.group_metric_board_entries x
      join app_public.group_exercises ge on ge.id=x.group_exercise_id and ge.rules_revision=x.rules_revision
      where x.group_id=$1 and x.group_exercise_id=$2 and not x.certified
      group by x.rules_revision,x.metric having count(distinct x.value)>1 order by x.metric limit 1)
    update app_public.group_metric_board_entries e set value=(select max(y.value)+1 from app_public.group_metric_board_entries y
        where y.group_exercise_id=e.group_exercise_id and y.rules_revision=e.rules_revision and y.metric=e.metric and not y.certified)
      from board b
      where e.group_exercise_id=$2 and e.rules_revision=b.rules_revision and e.metric=b.metric and not e.certified
        and e.member_user_id=(select z.member_user_id from app_public.group_metric_board_entries z
          where z.group_exercise_id=$2 and z.rules_revision=b.rules_revision and z.metric=b.metric and not z.certified
          order by z.value, z.member_user_id limit 1)`,
  // One record or lead-change event of this publication's exercise carries a wrong payload.
  event: `update app_public.group_events e set payload=e.payload||'{"planted":true}'::jsonb
    where e.id=(select x.id from app_public.group_events x where x.group_id=$1 and x.group_exercise_id=$2
      and x.kind in ('record','lead_change') order by x.seq desc limit 1)`,
};

/** The first partial-graph entry ($1: job id) that is not the whole graph's entry for its key, or null. */
export const GRAPH_DRIFT_SQL = `with q as (select * from app_public.group_metric_eval_queue where id=$1),
  graphs as (select app_public.group_metric_eval_delta_graph(q) as partial,
      app_public.group_metric_eval_source_graph(q.group_id,q.group_exercise_id) as whole from q)
select coalesce(
  (select 'set '||(r->>'member_user_id')||'/'||(r->>'set_id')||' differs from the whole graph'
     from graphs g, jsonb_array_elements(g.partial->'sets') r
    where not exists(select 1 from jsonb_array_elements(g.whole->'sets') w where w=r) limit 1),
  (select 'member '||(m->>'member_user_id')||' differs from the whole graph'
     from graphs g, jsonb_array_elements(g.partial->'members') m
    where not exists(select 1 from jsonb_array_elements(g.whole->'members') w where w=m) limit 1),
  (select 'previous winner '||(b->>'member_user_id')||'/'||(b->>'set_id')||' differs from the whole graph'
     from graphs g, jsonb_array_elements(g.partial->'ordinary_baselines') b
    where not exists(select 1 from jsonb_array_elements(g.whole->'ordinary_baselines') w where w=b) limit 1),
  (select 'the rules differ from the whole graph' from graphs g where g.partial->'rules' is distinct from g.whole->'rules')
) as drift`;

export class PropertyRun {
  private readonly session: Tier1Session;
  private readonly random;
  private readonly model: Model = initialModel();
  private fixture!: Fixture;
  private step = 0;
  private operation = 'setup';
  private publications = 0;
  private fullRebuilds = 0;
  private deltaPublications = 0;
  private planted = false;
  private divergence: Divergence | null = null;
  /** Publications that took the wrong path for their causes. */
  private readonly problems: string[] = [];
  /** The exercise each member's definition last linked to, and when its link row was created. */
  private readonly linkTargets: (Record<Definition, number | null>)[] = [];
  private readonly linkCreatedAt: Record<Definition, number | null>[] = [];

  constructor(client: Client, private readonly options: RunOptions) {
    this.session = new Tier1Session(client, CALL_BUDGET_MS);
    this.random = createRandom(options.seed);
  }

  private member(index: number): Caller {
    return { role: 'authenticated', userId: memberId(index), sharedPlaces: true };
  }

  private rpc(caller: Caller): Rpc {
    return <T>(name: string, args: Record<string, unknown> = {}) => this.session.call<T>(caller, name, args, false);
  }

  private async push(member: number, entities: unknown[]): Promise<void> {
    const result = await this.rpc(this.member(member))<{ ok?: boolean }>('sync_push', { entities });
    if (result?.ok !== true) throw new Error(`sync_push for member ${member} was not accepted: ${JSON.stringify(result)}`);
  }

  async run(): Promise<RunResult> {
    const operations: string[] = [];
    const digests: string[] = [];
    const failures: string[] = [];
    let committed = false;
    await this.session.begin();
    try {
      // Function call counts in this transaction tell which publish path ran.
      await this.session.exec("set local track_functions = 'all'");
      await this.setup();
      failures.push(...await this.drain());
      for (this.step = 1; this.step <= this.options.steps && failures.length === 0 && !this.divergence; this.step += 1) {
        const operation = drawStep(this.model, this.random);
        this.operation = describeOperation(operation);
        const outcome = await this.execute(operation);
        const line = `step ${this.step}: ${this.operation} → ${outcome}`;
        operations.push(line);
        this.options.log?.(line);
        failures.push(...await this.drain());
        const [{ digest }] = await this.session.exec<{ digest: string }>(DIGEST_SQL, [this.fixture.groupId]);
        digests.push(digest);
      }
      if (this.options.after && failures.length === 0 && !this.divergence) await this.options.after(this.context());
      if (this.options.commit && failures.length === 0 && !this.divergence) committed = true;
    } catch (error) {
      if (!(error instanceof DivergenceFound)) failures.push(`step ${this.step} (${this.operation}): ${(error as Error).message}`);
    } finally {
      if (committed) await this.session.commit().catch((error: Error) => { failures.push(`commit failed: ${error.message}`); });
      else await this.session.rollback().catch(() => undefined);
    }
    return { seed: this.options.seed, steps: this.options.steps, operations, digests, publications: this.publications,
      fullRebuilds: this.fullRebuilds, deltaPublications: this.deltaPublications, planted: this.planted,
      divergence: this.divergence, failures };
  }

  private context(): RunContext {
    let scopes = 0;
    return {
      groupId: this.fixture.groupId,
      exercises: this.fixture.exercises,
      memberIds: Array.from({ length: MEMBER_COUNT }, (_, index) => memberId(index)),
      exec: (sql, params) => this.session.exec(sql, params),
      scope: async (work) => {
        const savepoint = `properties_scope_${(scopes += 1)}`;
        await this.session.exec(`savepoint ${savepoint}`);
        try {
          return await work();
        } finally {
          await this.session.exec(`rollback to savepoint ${savepoint}`);
        }
      },
    };
  }

  // --- setup -------------------------------------------------------------------

  private async setup(): Promise<void> {
    const [{ now }] = await this.session.exec<{ now: string }>('select floor(extract(epoch from now())*1000)::bigint as now');
    const base = Number(now) + 1000;
    await this.session.exec(`insert into auth.users(id,aud,role,email)
      select u.id,'authenticated','authenticated','groups-properties-'||u.n||'@example.test'
        from unnest($1::uuid[]) with ordinality as u(id,n)`, [Array.from({ length: MEMBER_COUNT }, (_, index) => memberId(index))]);
    await this.session.exec(`insert into app_public.user_profiles(id,username)
      select u.id,'properties_'||u.n from unnest($1::uuid[]) with ordinality as u(id,n)`,
    [Array.from({ length: MEMBER_COUNT }, (_, index) => memberId(index))]);
    // A bodyweight reading before every session, so bodyweight-aware scores have one.
    await this.session.exec(`insert into app_public.body_weight_measurements(owner_user_id,id,weight_kg,measured_at,created_at,updated_at,client_updated_at_ms)
      select u.id,'properties-bw',70+u.n*3,$2::bigint-86400000,$2::bigint-86400000,$2::bigint-86400000,$2::bigint-86400000
        from unnest($1::uuid[]) with ordinality as u(id,n)`, [Array.from({ length: MEMBER_COUNT }, (_, index) => memberId(index)), base]);
    const owner = this.rpc(this.member(0));
    const { group_id: groupId } = await owner<{ group_id: string }>('group_create',
      { p_name: 'Board properties', p_description: null, p_time_zone: 'UTC' });
    await owner('group_update', { p_group_id: groupId, p_name: 'Board properties', p_description: null,
      p_bodyweight_calculations_enabled: this.model.bodyweightEnabled });
    const exercises: string[] = [];
    for (const exercise of EXERCISES) {
      const created = await owner<{ exercise: { group_exercise_id: string } }>('group_competition_exercise_create', { p_group_id: groupId,
        p_name: exercise.name, p_load_input_mode: 'total_load', p_source_exercise_id: null,
        p_bodyweight_contribution: exercise.contribution, p_default_metric: 'e1rm' });
      exercises.push(created.exercise.group_exercise_id);
    }
    const { code } = await owner<{ code: string }>('group_invite_get', { p_group_id: groupId });
    this.fixture = { groupId, exercises, code, base };
    for (let member = 0; member < MEMBER_COUNT; member += 1) {
      if (member > 0) await this.rpc(this.member(member))('group_join', { p_code: code });
      this.linkTargets.push({ ...this.model.links[member] });
      this.linkCreatedAt.push(Object.fromEntries(DEFINITIONS.map((definition) =>
        [definition, this.model.links[member][definition] === null ? null : base])) as Record<Definition, number | null>);
      const links = DEFINITIONS.flatMap((definition) => {
        const exercise = this.model.links[member][definition];
        return exercise === null ? [] : [linkEntity(groupId, definition, exercises[exercise], exercises[exercise], base, base)];
      });
      await this.push(member, [...initialDefinitions(base), ...links]);
    }
  }

  // --- operations --------------------------------------------------------------

  /** Applies one operation; returns `ok`, the error token a call answered, or `none` when nothing qualified. */
  private async execute(operation: Operation): Promise<string> {
    const at = this.fixture.base + this.model.clock;
    if ('session' in operation) {
      await this.push(operation.member, sessionEntities(this.model, operation, this.fixture.base)!);
      return 'ok';
    }
    const { groupId } = this.fixture;
    switch (operation.kind) {
      case 'link':
        return this.link(operation.member, operation.definition, operation.exercise, at);
      case 'definition_mode':
        await this.push(operation.member, [definitionEntity(operation.definition, operation.mode, at)]);
        return 'ok';
      case 'leave':
        return this.call(this.member(operation.member), 'group_leave', { p_group_id: groupId });
      case 'remove':
        return this.call(this.member(0), 'group_remove_member', { p_group_id: groupId, p_user_id: memberId(operation.member) });
      case 'rejoin':
        return this.call(this.member(operation.member), 'group_join', { p_code: this.fixture.code });
      case 'certify':
        return this.certify(operation);
      case 'withdraw':
      case 'cancel':
        return this.endCertification(operation.kind, operation.pick);
      case 'exercise_rules': {
        const id = this.fixture.exercises[operation.exercise];
        const [{ revision }] = await this.session.exec<{ revision: string }>(
          'select rules_revision as revision from app_public.group_exercises where id=$1', [id]);
        return this.call(this.member(0), 'group_competition_exercise_update', { p_group_id: groupId, p_exercise_id: id,
          p_expected_revision: Number(revision), p_name: EXERCISES[operation.exercise].name, p_load_input_mode: operation.loadMode,
          p_bodyweight_contribution: operation.contribution, p_default_metric: 'e1rm' });
      }
      case 'bodyweight_toggle':
        return this.call(this.member(0), 'group_update', { p_group_id: groupId, p_name: 'Board properties', p_description: null,
          p_bodyweight_calculations_enabled: operation.enabled });
      default:
        throw new Error(`no executor for ${describeOperation(operation as Operation)}`);
    }
  }

  private async call(caller: Caller, name: string, args: Record<string, unknown>): Promise<string> {
    try {
      await this.rpc(caller)(name, args);
      return 'ok';
    } catch (error) {
      const token = /([A-Z_]+):/.exec((error as Error).message.replace(/^[^:]*: /, ''))?.[1];
      if ((error as { sqlstate?: string }).sqlstate === 'P0001' && token) return token;
      throw error;
    }
  }

  private async link(member: number, definition: Definition, exercise: number | null, at: number): Promise<string> {
    const previous = this.linkTargets[member][definition];
    if (exercise === null && previous === null) return 'none';
    const created = this.linkCreatedAt[member][definition] ?? at;
    this.linkCreatedAt[member][definition] = created;
    if (exercise !== null) this.linkTargets[member][definition] = exercise;
    const { groupId, exercises } = this.fixture;
    await this.push(member, [linkEntity(groupId, definition, exercise === null ? null : exercises[exercise],
      exercises[(exercise ?? previous)!], created, at)]);
    return 'ok';
  }

  private async certify(operation: Extract<Operation, { kind: 'certify' }>): Promise<string> {
    const exercise = this.fixture.exercises[operation.exercise];
    const candidates = await this.session.exec<{ member: string; set_id: string; token: string; revision: string }>(
      `select e.member_user_id as member, e.set_id, s.write_token as token, ge.rules_revision as revision
         from app_public.group_metric_board_entries e
         join app_public.group_exercises ge on ge.id=e.group_exercise_id and ge.rules_revision=e.rules_revision
         join app_public.group_metric_set_scores s on s.group_exercise_id=e.group_exercise_id and s.rules_revision=e.rules_revision
           and s.member_user_id=e.member_user_id and s.set_id=e.set_id and s.metric=e.metric
        where e.group_exercise_id=$1 and e.metric=$2 and not e.certified and e.member_user_id<>$3
        order by e.member_user_id`, [exercise, operation.metric, memberId(operation.certifier)]);
    if (candidates.length === 0) return 'none';
    const chosen = candidates[operation.pick % candidates.length];
    return this.call(this.member(operation.certifier), 'group_competition_certify', { p_group_id: this.fixture.groupId,
      p_group_exercise_id: exercise, p_member_user_id: chosen.member, p_set_id: chosen.set_id, p_metric: operation.metric,
      p_expected_revision: Number(chosen.revision), p_write_token: chosen.token });
  }

  private async endCertification(action: 'withdraw' | 'cancel', pick: number): Promise<string> {
    // A withdrawal comes from its certifier while still a member; a cancellation from the owner.
    const rows = await this.session.exec<{ id: string; metric: string; certified_by: string }>(
      `select c.id, c.metric, c.certified_by from app_public.group_metric_certifications c
        where c.group_id=$1 and c.ended_at is null and c.witness_certification_id is null
          and ($2='cancel' or exists(select 1 from app_public.group_memberships m
            where m.group_id=c.group_id and m.user_id=c.certified_by and m.ended_at is null))
        order by c.member_user_id, c.set_id, c.metric`, [this.fixture.groupId, action]);
    if (rows.length === 0) return 'none';
    const row = rows[pick % rows.length];
    const actor = action === 'cancel' ? this.member(0) : { role: 'authenticated' as const, userId: row.certified_by, sharedPlaces: true };
    return this.call(actor, 'group_competition_certification_end', { p_group_id: this.fixture.groupId,
      p_certification_id: row.id, p_metric: row.metric, p_action: action });
  }

  // --- drain and comparison ------------------------------------------------------

  /** group-eval runs until a run claims nothing; returns the failures it recorded. */
  private async drain(): Promise<string[]> {
    const service = this.compared(this.rpc(SERVICE));
    for (let run = 0; run < MAX_DRAINS; run += 1) {
      const summary = await runGroupEval(service);
      if (this.divergence) throw new DivergenceFound(divergenceMessage(this.divergence));
      if (this.problems.length > 0) return this.problems.splice(0);
      if (summary.failures.length > 0) return summary.failures.map((failure) => `step ${this.step} (${this.operation}): ${failure}`);
      if (summary.claimed === 0) return [];
    }
    return [`step ${this.step} (${this.operation}): the evaluator still had work after ${MAX_DRAINS} runs`];
  }

  /** The worker's RPC, with every publication compared against the full rebuild from the same state. */
  private compared(service: Rpc): Rpc {
    return async <T>(name: string, args: Record<string, unknown> = {}): Promise<T> => {
      if (name !== 'group_metric_eval_publish') return service<T>(name, args);
      this.publications += 1;
      const [job] = await this.session.exec<{ group_exercise_id: string; causes: string[]; full_rebuild: boolean; delta: boolean }>(
        `select q.group_exercise_id, q.causes, q.full_rebuild, app_public.group_metric_eval_is_delta(q) as delta
           from app_public.group_metric_eval_queue q where q.id=$1`, [args.p_job_id]);
      if (job?.delta) {
        this.deltaPublications += 1;
        const drift = await this.graphDrift(args.p_job_id);
        if (drift) this.problems.push(`step ${this.step} (${this.operation}), job ${String(args.p_job_id)}: ${drift}`);
      }
      const savepoint = `properties_publish_${this.publications}`;
      await this.session.exec(`savepoint ${savepoint}`);
      const full = await this.rebuild(service, args, job?.group_exercise_id);
      const fullState = await this.snapshot();
      await this.session.exec(`rollback to savepoint ${savepoint}`);
      const rebuildsBefore = await this.rebuildCalls();
      const live = await service<{ completed?: boolean }>(name, args);
      const routing = job ? routingProblem(job, (await this.rebuildCalls()) - rebuildsBefore) : null;
      if (job?.full_rebuild) this.fullRebuilds += 1;
      if (routing) this.problems.push(`step ${this.step} (${this.operation}), job ${String(args.p_job_id)}: ${routing}`);
      if (this.options.plant && !this.planted && live?.completed && job) await this.plant(job.group_exercise_id);
      const liveState = await this.snapshot();
      await this.session.exec(`release savepoint ${savepoint}`);
      const difference = full?.completed !== live?.completed
        ? `completed: ${String(full?.completed)} ≠ ${String(live?.completed)}`
        : snapshotDifference(fullState, liveState);
      if (difference && !this.divergence) {
        const exercise = job ? EXERCISES[this.fixture.exercises.indexOf(job.group_exercise_id)]?.name : 'unknown exercise';
        this.divergence = { seed: this.options.seed, steps: this.options.steps, step: this.step, operation: this.operation,
          publication: `#${this.publications}, job ${String(args.p_job_id)} (${exercise}; causes ${job?.causes.join(',') ?? '-'}`
            + `${job?.full_rebuild ? '; full rebuild' : ''})`, difference };
      }
      return live as T;
    };
  }

  /**
   * A delta job's partial graph must hold the whole graph's rows: every set,
   * member and previous winner it ships is the whole graph's entry for that
   * key, so the two builders cannot drift apart. Null when they agree.
   */
  private async graphDrift(jobId: unknown): Promise<string | null> {
    const [row] = await this.session.exec<{ drift: string | null }>(GRAPH_DRIFT_SQL, [jobId]);
    return row?.drift ?? null;
  }

  /** Calls of the full-rebuild function so far in this transaction (track_functions is on for the run). */
  private async rebuildCalls(): Promise<number> {
    const [{ calls }] = await this.session.exec<{ calls: string }>(`select coalesce(sum(calls),0) as calls from pg_stat_xact_user_functions
      where funcid='app_public.group_metric_eval_rebuild(bigint,bigint,uuid,jsonb)'::regprocedure`);
    return Number(calls);
  }

  /** The full-rebuild path for the claimed job: the whole source graph, scored by the app's TS, then group_metric_eval_rebuild. */
  private async rebuild(service: Rpc, args: Record<string, unknown>, exercise: string | undefined): Promise<{ completed?: boolean }> {
    let evaluation: unknown = null;
    if (exercise) {
      const [{ graph }] = await this.session.exec<{ graph: CompetitionEvaluationGraph | null }>(
        'select app_public.group_metric_eval_source_graph($1,$2) as graph', [this.fixture.groupId, exercise]);
      evaluation = graph ? evaluateCompetitionGraph(graph) : null;
    }
    return service<{ completed?: boolean }>('group_metric_eval_rebuild', { ...args, p_evaluation: evaluation });
  }

  private async plant(exercise: string): Promise<void> {
    if (this.step < 1) return;
    const sql = PLANT_SQL[this.options.plant!];
    const [{ count }] = await this.session.exec<{ count: string }>(
      `with planted as (${sql} returning 1) select count(*) as count from planted`, [this.fixture.groupId, exercise]);
    this.planted = Number(count) > 0;
  }

  /** The group's state and what its owner reads: boards for every exercise, metric and scope, and both podiums. */
  private async snapshot(): Promise<Snapshot> {
    const [{ state }] = await this.session.exec<{ state: Record<string, unknown> & { event_ids: Record<string, number> } }>(
      STATE_SQL, [this.fixture.groupId]);
    const owner = this.rpc(this.member(0));
    const read = async (name: string, args: Record<string, unknown>): Promise<unknown> => {
      try {
        return await owner(name, args);
      } catch (error) {
        return { error: (error as Error).message };
      }
    };
    const boards: unknown[] = [];
    const podiums: unknown[] = [];
    for (const certified of [false, true]) {
      podiums.push(await read('group_competition_podiums', { p_group_id: this.fixture.groupId, p_certified: certified }));
      for (const exercise of this.fixture.exercises) {
        for (const metric of METRICS) {
          boards.push(await read('group_competition_board', { p_group_id: this.fixture.groupId, p_group_exercise_id: exercise,
            p_metric: metric, p_certified: certified, p_limit: BOARD_LIMIT, p_cursor: null }));
        }
      }
    }
    const { event_ids: eventIds, ...tables } = state;
    return canonicalize({ ...tables, boards, podiums }, eventIds) as Snapshot;
  }
}

export const runProperties = (client: Client, options: RunOptions): Promise<RunResult> => new PropertyRun(client, options).run();
