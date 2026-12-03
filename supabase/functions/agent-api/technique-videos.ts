import { parseTechniqueVideo } from '../../../apps/mobile/src/groups/technique-video-source.ts';
import { isVideoSecond } from '../../../apps/mobile/src/groups/technique-video-wire.ts';

export const TECHNIQUE_VIDEO_PATH = '/v1/agent/group-technique-videos';

const id = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isId = (value: unknown): value is string => typeof value === 'string' && value.length === 36 && id.test(value);
const fields = new Set(['group_id', 'exercise_id', 'youtube_url', 'start_seconds', 'end_seconds']);

export function techniqueVideoInput(body: Record<string, unknown>) {
  if (Object.keys(body).some(key => !fields.has(key))) return { error: 'Unsupported technique video field.' };
  const { group_id: groupId, exercise_id: exerciseId, youtube_url: link, start_seconds: start, end_seconds: end } = body;
  if (!isId(groupId) || !isId(exerciseId)) {
    return { error: 'Choose a group and exercise from list_technique_video_targets.' };
  }
  if (typeof link !== 'string' || link.length > 2048) return { error: 'Enter a YouTube video link.' };
  if ((start != null && !isVideoSecond(start)) || (end != null && !isVideoSecond(end))) {
    return { error: 'Start and end times must be whole seconds.' };
  }
  const parsed = parseTechniqueVideo(link, start == null ? '' : String(start), end == null ? '' : String(end));
  if ('error' in parsed) return { error: parsed.error };
  return { input: {
    p_group_id: groupId.toLowerCase(),
    p_exercise_id: exerciseId.toLowerCase(),
    p_youtube_id: parsed.source.videoId,
    p_start_seconds: parsed.source.startSeconds,
    p_end_seconds: parsed.source.endSeconds ?? null,
  } };
}
