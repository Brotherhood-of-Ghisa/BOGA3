import { parseTechniqueVideo, readTechniqueVideoTime, readTechniqueVideoTitle } from '@/src/groups/technique-video-source';
import { isCompetitionCachePayload } from '@/src/groups/competition-cache-guards';

const id = 'M7lc1UVf-VE';
const watch = `https://www.youtube.com/watch?v=${id}`;

describe('group technique videos', () => {
  it.each([
    [watch + '&t=90', 90],
    [`https://youtu.be/${id}?t=1m30s`, 90],
    [`https://youtube.com/shorts/${id}`, 0],
    [`https://m.youtube.com/embed/${id}?start=12`, 12],
    [`https://youtu.be/${id}#t=30`, 30],
  ])('normalizes %s', (link, startSeconds) => {
    expect(parseTechniqueVideo(link, '', '')).toEqual({ source: { videoId: id, startSeconds } });
  });

  it('prefers the explicit start and accepts an absolute end', () => {
    expect(parseTechniqueVideo(watch + '&t=90', '0:05', '1:08'))
      .toEqual({ source: { videoId: id, startSeconds: 5, endSeconds: 68 } });
    expect(parseTechniqueVideo(watch, '60', '60')).toHaveProperty('error');
    expect(parseTechniqueVideo(watch, '1:70', '')).toHaveProperty('error');
  });

  it.each([
    'youtube.com.evil.com/watch?v=' + id, 'https://www.youtube.com/' + id, 'https://youtu.be/too-short',
    `ftp://youtu.be/${id}`, `https://user@youtu.be/${id}`, `https://youtu.be:8443/${id}`,
  ])('rejects unsupported links and hosts %s', link => {
    expect(parseTechniqueVideo(link, '', '')).toHaveProperty('error');
  });

  it.each(['', '-2', '0.5', '1m30ms', '1:63:00', '2147483648'])('rejects invalid time %s', time => {
    expect(readTechniqueVideoTime(time)).toBeNull();
  });

  it('returns the available title or falls back on a failed metadata request', async () => {
    const fetcher = jest.spyOn(global, 'fetch').mockResolvedValueOnce({
      ok: true, json: async () => ({ title: '  Bench press  ' }),
    } as Response).mockRejectedValueOnce(new Error('Offline'));
    try {
      await expect(readTechniqueVideoTitle(id)).resolves.toBe('Bench press');
      expect(fetcher.mock.calls[0][0]).toContain(encodeURIComponent(watch));
      await expect(readTechniqueVideoTitle(id)).resolves.toBeNull();
      await expect(readTechniqueVideoTitle('invalid')).resolves.toBeNull();
      expect(fetcher).toHaveBeenCalledTimes(2);
    } finally {
      fetcher.mockRestore();
    }
  });

  it('accepts scoped cache snapshots and rejects malformed or cross-exercise clips', () => {
    const key = 'technique-videos:v10:group:exercise:v1';
    const clip = {
      id: 'clip', youtube_id: id, start_seconds: 5, end_seconds: 8, title: null, can_remove: true,
      shared_by: { user_id: 'user', username: null }, up_count: 1, down_count: 0, my_vote: 'up',
    };
    const library = { contract_version: 4, group_id: 'group', exercise_id: 'exercise', archived: false, clips: [clip] };
    expect(isCompetitionCachePayload(key, library)).toBe(true);
    expect(isCompetitionCachePayload(key, { ...library, exercise_id: 'other' })).toBe(false);
    expect(isCompetitionCachePayload(key, { ...library, clips: [{ ...clip, end_seconds: 4 }] })).toBe(false);
    expect(isCompetitionCachePayload(key, { ...library, clips: [{ ...clip, up_count: -1 }] })).toBe(false);
    const settings = { contract_version: 4, group_id: 'group', group_name: 'Group', enabled: true, contribution_cap: 3 };
    expect(isCompetitionCachePayload('technique-settings:v10:group:v1', settings)).toBe(true);
    expect(isCompetitionCachePayload('technique-settings:v10:group:v1', { ...settings, contribution_cap: 0 })).toBe(false);
  });
});
