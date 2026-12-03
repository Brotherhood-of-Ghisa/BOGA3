export const isYoutubeVideoId = (value: unknown): value is string =>
  typeof value === 'string' && value.length === 11 && /^[a-zA-Z0-9_-]{11}$/.test(value);

export const isVideoSecond = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 2_147_483_647;

export type TechniqueVideoSource = {
  videoId: string;
  startSeconds: number;
  endSeconds?: number;
};

export type TechniqueVideoVote = 'up' | 'down' | null;

export type TechniqueVideoTarget = {
  groupId: string;
  exerciseId: string;
  shared?: boolean;
};

export type TechniqueVideoSettings = {
  contract_version: 4;
  group_id: string;
  group_name: string;
  enabled: boolean;
  contribution_cap: number;
};

export type GroupTechniqueClip = {
  id: string;
  youtube_id: string;
  start_seconds: number;
  end_seconds: number | null;
  title: string | null;
  shared_by: { user_id: string; username: string | null };
  can_remove: boolean;
  up_count: number;
  down_count: number;
  my_vote: TechniqueVideoVote;
};

type TechniqueVideoScope = {
  contract_version: 4;
  group_id: string;
  exercise_id: string;
};

export type GroupTechniqueLibrary = TechniqueVideoScope & { archived: boolean; clips: GroupTechniqueClip[] };
export type TechniqueVideoReceipt = TechniqueVideoScope & { clip_id: string };
export type TechniqueVideoVoteResult = TechniqueVideoScope & { clip: GroupTechniqueClip };

const exact = (value: unknown, keys: string[]): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const id = (value: unknown) => typeof value === 'string' && value.trim().length > 0;
const count = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const nullableString = (value: unknown) => value === null || typeof value === 'string';

const isSharer = (value: unknown) =>
  exact(value, ['user_id', 'username']) && id(value.user_id) && nullableString(value.username);

function isGroupTechniqueClip(value: unknown): value is GroupTechniqueClip {
  return exact(value, ['id', 'youtube_id', 'start_seconds', 'end_seconds', 'title', 'shared_by', 'can_remove',
    'up_count', 'down_count', 'my_vote']) && id(value.id) && isYoutubeVideoId(value.youtube_id) &&
    isVideoSecond(value.start_seconds) &&
    (value.end_seconds === null || (isVideoSecond(value.end_seconds) && value.end_seconds > value.start_seconds)) &&
    nullableString(value.title) && isSharer(value.shared_by) && typeof value.can_remove === 'boolean' &&
    count(value.up_count) && count(value.down_count) &&
    (value.my_vote === null || value.my_vote === 'up' || value.my_vote === 'down');
}

const scope = (value: unknown, fields: string[]): value is Record<string, unknown> =>
  exact(value, ['contract_version', 'group_id', 'exercise_id', ...fields]) &&
  value.contract_version === 4 && id(value.group_id) && id(value.exercise_id);

export const isTechniqueVideoSettings = (value: unknown): value is TechniqueVideoSettings =>
  exact(value, ['contract_version', 'group_id', 'group_name', 'enabled', 'contribution_cap']) &&
  value.contract_version === 4 && id(value.group_id) && typeof value.group_name === 'string' &&
  typeof value.enabled === 'boolean' && isVideoSecond(value.contribution_cap) && value.contribution_cap > 0;

export const isGroupTechniqueLibrary = (value: unknown): value is GroupTechniqueLibrary =>
  scope(value, ['archived', 'clips']) && typeof value.archived === 'boolean' &&
  Array.isArray(value.clips) && value.clips.every(isGroupTechniqueClip);

export const isTechniqueVideoReceipt = (value: unknown): value is TechniqueVideoReceipt =>
  scope(value, ['clip_id']) && id(value.clip_id);

export const isTechniqueVideoVoteResult = (value: unknown): value is TechniqueVideoVoteResult =>
  scope(value, ['clip']) && isGroupTechniqueClip(value.clip);
