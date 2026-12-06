import { createContext, useContext, useLayoutEffect } from 'react';
import { Platform } from 'react-native';
import type { TechniqueVideoSource, TechniqueVideoTarget } from '@/src/groups/technique-video-wire';

export type TechniqueClip = TechniqueVideoSource;
export type TechniqueVideoAccess = TechniqueVideoTarget & { clipId: string };
export const supportsTechniqueVideo = () => Platform.OS === 'ios' || Platform.OS === 'android';

export const TechniqueVideoContext = createContext<{
  play: (clip: TechniqueClip, access?: TechniqueVideoAccess) => void;
  stop?: (groupId: string, clipId?: string) => void;
  cover: () => () => void;
  blocksLoggerKeyboard?: boolean;
  coversOverlays?: boolean;
} | null>(null);

export const useTechniqueVideo = () => useContext(TechniqueVideoContext);

export function useTechniqueVideoCover(visible: boolean) {
  const cover = useTechniqueVideo()?.cover;
  useLayoutEffect(() => (visible ? cover?.() : undefined), [cover, visible]);
}

// A native Modal keeps its children mounted until its dismissal animation ends.
export function TechniqueVideoModalCover() {
  useTechniqueVideoCover(true);
  return null;
}
