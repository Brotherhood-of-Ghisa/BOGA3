import type { RecordingMode } from '@/src/exercise-core/recording-mode';
import type { MergeWireEntity } from '@/src/exercise-core/merge-types';
import type { SessionSetTypeValue } from './set-types';
import type { SessionSetPerformanceStatus } from '@/src/exercise-calculations/set-semantics';

export type SessionDraftStatus = 'active';
export type SessionTimingBaseline = { revision: number; startedAt: Date; completedAt: Date };
export type SessionDraftSetInput = {
  recordingMode?: RecordingMode; durationSec?: number | null;
  id?: string; repsValue: string; weightValue: string; setType?: SessionSetTypeValue;
  plannedRepsValue?: string | null; plannedWeightValue?: string | null; plannedSetType?: SessionSetTypeValue;
  performanceStatus?: SessionSetPerformanceStatus;
  sourcePlanSetId?: string | null; sourcePlanUseId?: string | null;
};
export type SessionDraftExerciseInput = {
  shareIncognitoName?: boolean;
  id?: string; exerciseDefinitionId: string; mergeRevision?: number; name: string; machineName?: string | null; excludeFromGroups?: boolean;
  sets: SessionDraftSetInput[]; sourcePlanExerciseId?: string | null; sourcePlanUseId?: string | null;
};
export type WorkoutEditInput = {
  sessionId?: string; gymId: string | null; startedAt: Date; status?: SessionDraftStatus;
  completedAt?: Date; durationSec?: number; sourcePlanId?: string | null; sourcePlanUseId?: string | null;
  editBaseline?: MergeWireEntity[]; exercises: SessionDraftExerciseInput[];
};

/** Omission is the original anonymous mask, never consent to show a name. */
export function incognitoFields(block: Pick<SessionDraftExerciseInput, 'excludeFromGroups' | 'shareIncognitoName'>) {
  if (!block.excludeFromGroups) return {};
  return block.shareIncognitoName ? { excludeFromGroups: true, shareIncognitoName: true } : { excludeFromGroups: true };
}
