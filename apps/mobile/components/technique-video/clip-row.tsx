import { Icon, ListRow } from '@/components/ui';
import type { GroupTechniqueClip, TechniqueVideoSource } from '@/src/groups/technique-video-wire';

function videoTime(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function clipRange(clip: GroupTechniqueClip) {
  const start = videoTime(clip.start_seconds);
  return clip.end_seconds === null ? `From ${start}` : `${start}–${videoTime(clip.end_seconds)}`;
}

export const techniqueClipTitle = (clip: GroupTechniqueClip) => clip.title || clipRange(clip);

export const techniqueClipSource = (clip: GroupTechniqueClip): TechniqueVideoSource => ({
  videoId: clip.youtube_id,
  startSeconds: clip.start_seconds,
  endSeconds: clip.end_seconds ?? undefined,
});

export function TechniqueClipRow({ clip, onPlay }: { clip: GroupTechniqueClip; onPlay?: () => void }) {
  const description = [
    clip.title ? clipRange(clip) : null,
    `Shared by ${clip.shared_by.username ?? 'a member'}`,
  ].filter(Boolean).join(' · ');
  return (
    <ListRow density="list" disabled={!onPlay} label={techniqueClipTitle(clip)} description={description}
      leading={<Icon name="play" />} onPress={onPlay} testID={`technique-clip-${clip.id}`} />
  );
}
