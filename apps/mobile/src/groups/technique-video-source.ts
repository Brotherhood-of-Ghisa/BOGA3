import { isVideoSecond, isYoutubeVideoId, type TechniqueVideoSource } from './technique-video-wire.ts';

type ParsedLink = { videoId: string; copiedStart: string | null };

const watchHosts = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com']);

export function readTechniqueVideoLink(input: string): ParsedLink | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) return null;

  const segments = url.pathname.split('/').filter(Boolean);
  let id: string | null = null;
  if (url.hostname === 'youtu.be' && segments.length === 1) id = segments[0];
  if (watchHosts.has(url.hostname)) {
    if (url.pathname === '/watch') id = url.searchParams.get('v');
    if (['shorts', 'embed'].includes(segments[0]) && segments.length === 2) id = segments[1];
  }
  if (!isYoutubeVideoId(id)) return null;
  const copiedStart = url.searchParams.get('t') ?? url.searchParams.get('start') ??
    new URLSearchParams(url.hash.slice(1)).get('t');
  return { videoId: id, copiedStart };
}

export function readTechniqueVideoTime(input: string): number | null {
  const text = input.trim().toLowerCase();
  if (/^\d+$/.test(text)) return isVideoSecond(Number(text)) ? Number(text) : null;

  const colon = /^(?:(\d+):)?(\d+):([0-5]\d)$/.exec(text);
  if (colon) {
    const [, hours, minutes, seconds] = colon;
    if (hours && Number(minutes) >= 60) return null;
    const total = Number(hours ?? 0) * 3600 + Number(minutes) * 60 + Number(seconds);
    return isVideoSecond(total) ? total : null;
  }

  const units = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(text);
  if (!units || !text) return null;
  const total = Number(units[1] ?? 0) * 3600 + Number(units[2] ?? 0) * 60 + Number(units[3] ?? 0);
  return isVideoSecond(total) ? total : null;
}

export function parseTechniqueVideo(link: string, start: string, end: string):
  { source: TechniqueVideoSource } | { error: string } {
  const parsed = readTechniqueVideoLink(link);
  if (!parsed) return { error: 'Enter a YouTube video link.' };
  const startSeconds = readTechniqueVideoTime(start.trim() || parsed.copiedStart || '0');
  if (startSeconds === null) return { error: 'Enter a valid start time, such as 1:30 or 90.' };
  if (!end.trim()) return { source: { videoId: parsed.videoId, startSeconds } };
  const endSeconds = readTechniqueVideoTime(end);
  if (endSeconds === null || endSeconds <= startSeconds) {
    return { error: 'Enter an end time after the start time.' };
  }
  return { source: { videoId: parsed.videoId, startSeconds, endSeconds } };
}

export async function readTechniqueVideoTitle(videoId: string): Promise<string | null> {
  if (!isYoutubeVideoId(videoId)) return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2000);
  const watchUrl = encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`);
  try {
    const response = await fetch(`https://www.youtube.com/oembed?url=${watchUrl}&format=json`,
      { signal: controller.signal });
    if (!response.ok) return null;
    const result = await response.json();
    return typeof result?.title === 'string' ? Array.from(result.title.trim()).slice(0, 200).join('') || null : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}
