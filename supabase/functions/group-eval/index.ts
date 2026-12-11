// group-eval — the group evaluator (docs/specs/tech/groups-contract.md).
//
// Drains app_public.group_eval_queue. The pg_net kick (one per enqueuing
// transaction) and the pg_cron sweep POST here with the Vault-held
// `x-group-eval-secret`; the groups-leaderboards lane calls it directly. Each
// session job's raw set rows are normalized with the app's own TS set rules
// (apps/mobile/src/groups/set-facts.ts, loaded by relative path) into
// group_set_facts; target resolution, the apply seam, and all writes are SQL.
//
// A service-role boundary with no client-facing API: `verify_jwt = false`
// because the caller is Postgres, authenticated by the shared secret.

import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.98.0';

import {
  GROUP_EVAL_RULES_VERSION,
  normalizeGroupSetFacts,
  type GroupEvalSessionRows,
  type GroupSetFact,
} from '../../../apps/mobile/src/groups/set-facts.ts';

import { incognitoBands, type IncognitoSet } from '../../../apps/mobile/src/groups/incognito.ts';
import { evaluateCompetitionGraph, type CompetitionEvaluationGraph } from '../../../apps/mobile/src/groups/competition-evaluation.ts';
import { CoWEvaluationError, evaluateCoWGraph, type CoWEvaluationGraph } from '../../../apps/mobile/src/groups/cow-evaluation.ts';

const CLAIM_LIMIT = 20;
const MAX_CLAIM_ROUNDS = 10;
const RULES_REQUEUE_LIMIT = 50;
const MEET_ADVANCE_LIMIT = 50;
const SQLSTATE_PATTERN = /^[0-9A-Z]{5}$/;
// Recorded as the job's sqlstate when the failure is not a database error.
const NON_DB_ERROR = 'EVALX';

type Job = {
  job_id: number;
  kind: 'session' | 'target';
  member_user_id: string;
  session_id: string | null;
  group_id: string | null;
  group_exercise_id: string | null;
  causes: string[];
  generation: number;
};

type Target = { group_id: string; group_exercise_id: string };

type JobResult = {
  job_id: number;
  kind: Job['kind'];
  member_user_id: string;
  session_id: string | null;
  group_id: string | null;
  group_exercise_id: string | null;
  causes: string[];
  outcome: 'completed' | 'requeued' | 'failed';
  sqlstate: string | null;
  targets: Target[];
};

class RpcError extends Error {
  constructor(readonly sqlstate: string) {
    super(`group-eval rpc failed: ${sqlstate}`);
  }
}

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const requiredEnv = (name: string): string => {
  const value = Deno.env.get(name)?.trim();
  if (!value) {
    throw new Error(`Missing required Edge Function environment variable: ${name}`);
  }
  return value;
};

const rpc = async <T>(db: SupabaseClient, name: string, args: Record<string, unknown>): Promise<T> => {
  const { data, error } = await db.schema('app_public').rpc(name, args);
  if (error) {
    throw new RpcError(error.code && SQLSTATE_PATTERN.test(error.code) ? error.code : NON_DB_ERROR);
  }
  return data as T;
};

const processJob = async (db: SupabaseClient, job: Job): Promise<JobResult> => {
  const base = {
    job_id: job.job_id,
    kind: job.kind,
    member_user_id: job.member_user_id,
    session_id: job.session_id,
    group_id: job.group_id,
    group_exercise_id: job.group_exercise_id,
    causes: job.causes,
  };
  try {
    let facts: GroupSetFact[] | null = null;
    let bands = {};
    if (job.kind === 'session') {
      const rows = await rpc<GroupEvalSessionRows & { incognito_sets: IncognitoSet[] }>(db, 'group_eval_session_rows', {
        p_member_user_id: job.member_user_id,
        p_session_id: job.session_id,
      });
      const { incognito_sets, ...ordinary } = rows;
      facts = normalizeGroupSetFacts(ordinary);
      bands = incognitoBands(incognito_sets);
    }
    const done = await rpc<{ completed: boolean; targets: Target[] }>(db, 'group_eval_complete', {
      p_job_id: job.job_id,
      p_generation: job.generation,
      p_facts: facts,
      p_bands: bands,
    });
    return { ...base, outcome: done.completed ? 'completed' : 'requeued', sqlstate: null, targets: done.targets };
  } catch (error) {
    const sqlstate = error instanceof RpcError ? error.sqlstate : NON_DB_ERROR;
    try {
      await rpc(db, 'group_eval_fail', { p_job_id: job.job_id, p_sqlstate: sqlstate });
    } catch (failError) {
      // The lease expires and the sweep retries the job; say so loudly.
      console.error(`group-eval: could not record failure of job ${job.job_id}`, failError);
    }
    return { ...base, outcome: 'failed', sqlstate, targets: [] };
  }
};

type MetricJob = {
  job_id: number;
  group_id: string;
  group_exercise_id: string;
  generation: number;
  claim_id: string;
  causes: string[];
};
type MetricJobResult = MetricJob & {
  outcome: 'completed' | 'requeued' | 'failed';
  sqlstate: string | null;
};

const processMetricJob = async (db: SupabaseClient, job: MetricJob): Promise<MetricJobResult> => {
  const claim = { p_job_id: job.job_id, p_generation: job.generation, p_claim_id: job.claim_id };
  try {
    const prepared = await rpc<{ prepared: boolean; frozen?: boolean; graph?: CompetitionEvaluationGraph }>(
      db, 'group_metric_eval_prepare', claim);
    if (!prepared.prepared) return { ...job, outcome: 'requeued', sqlstate: null };
    if (!prepared.frozen && !prepared.graph) throw new Error('Missing comparison source graph');
    const evaluation = prepared.frozen ? null : evaluateCompetitionGraph(prepared.graph!);
    const done = await rpc<{ completed: boolean }>(db, 'group_metric_eval_publish', {
      ...claim, p_evaluation: evaluation,
    });
    return { ...job, outcome: done.completed ? 'completed' : 'requeued', sqlstate: null };
  } catch (error) {
    const sqlstate = error instanceof RpcError ? error.sqlstate : NON_DB_ERROR;
    try {
      await rpc(db, 'group_metric_eval_fail', { ...claim, p_sqlstate: sqlstate });
    } catch {
      console.error(`group-eval: could not record comparison failure for job ${job.job_id}`);
    }
    return { ...job, outcome: 'failed', sqlstate };
  }
};

type CoWJob = { cow_id: string; generation: number; claim_id: string };
// One `group_meet_eval_advance` call: the meet it advanced (if any) and what fired.
type MeetStep = { advanced: boolean; done?: ('on' | 'results' | 'snapshot' | 'deferred')[]; failed?: boolean };
type MeetAdvance = { on: number; results: number; snapshots: number; deferred: number; failed: number };
type CoWJobResult = CoWJob & { outcome: 'completed' | 'requeued' | 'failed'; sqlstate: string | null };
const processCoWJob = async (db: SupabaseClient, job: CoWJob): Promise<CoWJobResult> => {
  const claim = { p_cow_id: job.cow_id, p_generation: job.generation, p_claim_id: job.claim_id };
  try {
    const prepared = await rpc<{ prepared: boolean; graph?: CoWEvaluationGraph }>(db, 'group_cow_eval_prepare', claim);
    if (!prepared.prepared) return { ...job, outcome: 'requeued', sqlstate: null };
    if (!prepared.graph) throw new Error('Missing CoW source graph');
    const result = evaluateCoWGraph(prepared.graph);
    const done = await rpc<{ completed: boolean }>(db, 'group_cow_eval_publish', { ...claim,
      p_before_us: prepared.graph.window.readBeforeUs, p_source_token: prepared.graph.sourceToken, p_result: result });
    return { ...job, outcome: done.completed ? 'completed' : 'requeued', sqlstate: null };
  } catch (error) {
    const sqlstate = error instanceof RpcError || error instanceof CoWEvaluationError ? error.sqlstate : NON_DB_ERROR;
    await rpc(db, 'group_cow_eval_fail', { ...claim, p_sqlstate: sqlstate })
      .catch(() => console.error(`group-eval: could not record CoW failure ${job.cow_id}`));
    return { ...job, outcome: 'failed', sqlstate };
  }
};

export const handleRequest = async (request: Request): Promise<Response> => {
  if (request.method !== 'POST') {
    return json(405, { error: 'METHOD_NOT_ALLOWED' });
  }

  const db = createClient(requiredEnv('SUPABASE_URL'), requiredEnv('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { autoRefreshToken: false, detectSessionInUrl: false, persistSession: false },
  });

  try {
    const authorized = await rpc<boolean>(db, 'group_eval_check_secret', {
      p_secret: request.headers.get('x-group-eval-secret') ?? '',
    });
    if (authorized !== true) {
      return json(401, { error: 'UNAUTHORIZED' });
    }
    // The hourly pg_cron sweep marks its kicks; member kicks send an empty body.
    const fromSweep = ((await request.json().catch(() => null)) as { source?: unknown } | null)?.source === 'sweep';

    const rulesRequeued = await rpc<number>(db, 'group_eval_requeue_rules', {
      p_rules_version: GROUP_EVAL_RULES_VERSION,
      p_limit: RULES_REQUEUE_LIMIT,
    });

    const jobs: JobResult[] = [];
    for (let round = 0; round < MAX_CLAIM_ROUNDS; round += 1) {
      const { jobs: claimed } = await rpc<{ jobs: Job[] }>(db, 'group_eval_claim', { p_limit: CLAIM_LIMIT });
      if (claimed.length === 0) {
        break;
      }
      for (const job of claimed) {
        jobs.push(await processJob(db, job));
      }
    }

    // Source jobs above coalesce a complete comparison rebuild. Target-specific
    // mathematics runs once per claimed graph; publication rechecks the graph
    // and revision under ordered locks before exposing any new board rows.
    const metricJobs: MetricJobResult[] = [];
    for (let round = 0; round < MAX_CLAIM_ROUNDS; round += 1) {
      const { jobs: claimed } = await rpc<{ jobs: MetricJob[] }>(db, 'group_metric_eval_claim', { p_limit: CLAIM_LIMIT });
      if (claimed.length === 0) break;
      for (const job of claimed) metricJobs.push(await processMetricJob(db, job));
    }
    const cowJobs: CoWJobResult[] = [];
    for (let round = 0; round < MAX_CLAIM_ROUNDS; round += 1) {
      const { jobs: claimed } = await rpc<{ jobs: CoWJob[] }>(db, 'group_cow_eval_claim', { p_limit: CLAIM_LIMIT });
      if (claimed.length === 0) break;
      for (const job of claimed) cowJobs.push(await processCoWJob(db, job));
    }
    // Meet transitions (start and end stream items, the cutoff snapshot) run
    // last, so the snapshot reads scores this run has just published. One meet
    // per call, so each commits on its own; a failed or deferred meet backs off.
    const meets: MeetAdvance = { on: 0, results: 0, snapshots: 0, deferred: 0, failed: 0 };
    for (let call = 0; call < MEET_ADVANCE_LIMIT; call += 1) {
      const step = await rpc<MeetStep>(db, 'group_meet_eval_advance', {});
      if (!step.advanced) break;
      const done = step.done ?? [];
      meets.on += done.includes('on') ? 1 : 0;
      meets.results += done.includes('results') ? 1 : 0;
      meets.snapshots += done.includes('snapshot') ? 1 : 0;
      meets.deferred += done.includes('deferred') ? 1 : 0;
      meets.failed += step.failed ? 1 : 0;
    }
    const count = (outcome: JobResult['outcome']) =>
      [...jobs, ...metricJobs, ...cowJobs].filter(job => job.outcome === outcome).length;
    const meetTransitions = meets.on + meets.results + meets.snapshots;
    const work = {
      rules_requeued: rulesRequeued,
      claimed: jobs.length + metricJobs.length + cowJobs.length,
      metric_claimed: metricJobs.length,
      cow_claimed: cowJobs.length,
      meet_transitions: meetTransitions,
      completed: count('completed'),
      requeued: count('requeued'),
      failed: count('failed') + meets.failed,
    };
    // A sweep-started run that did anything records how much; its drain stands
    // even if the record fails.
    if (fromSweep && work.rules_requeued + work.claimed + work.meet_transitions > 0) {
      await rpc(db, 'sweep_record_work', { p_event: 'group.eval_sweep_work', p_work: work })
        .catch(() => console.error('group-eval: sweep work record failed'));
    }
    return json(200, {
      rules_version: GROUP_EVAL_RULES_VERSION,
      ...work,
      jobs,
      metric_jobs: metricJobs,
      cow_jobs: cowJobs,
      meets,
    });
  } catch (error) {
    const sqlstate = error instanceof RpcError ? error.sqlstate : NON_DB_ERROR;
    console.error('group-eval: drain failed', sqlstate);
    return json(500, { error: 'INTERNAL', sqlstate });
  }
};

Deno.serve(handleRequest);
