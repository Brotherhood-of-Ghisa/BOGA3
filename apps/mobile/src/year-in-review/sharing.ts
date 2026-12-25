import { requireSharingAllowed } from '@/src/config/preview';
import * as Sharing from 'expo-sharing';
import type { ViewInstance } from 'react-native';
import { captureRef, releaseCapture } from 'react-native-view-shot';

const YEAR_SHARE_IMAGE_WIDTH_PX = 1080;

export type YearShareCaptureDimensions = {
  width: number;
  height: number;
};

export type YearShareImageClient = {
  isAvailableAsync(): Promise<boolean>;
  shareAsync(
    url: string,
    options?: {
      mimeType?: string;
      UTI?: string;
      dialogTitle?: string;
    },
  ): Promise<void>;
};

export const captureYearShareImage = async (
  target: ViewInstance,
  dimensions: YearShareCaptureDimensions,
): Promise<string> => {
  if (
    !Number.isFinite(dimensions.width) ||
    !Number.isFinite(dimensions.height) ||
    dimensions.width <= 0 ||
    dimensions.height <= 0
  ) {
    throw new Error('Year in review share preview is not ready yet.');
  }

  return captureRef(target, {
    format: 'png',
    result: 'tmpfile',
    width: YEAR_SHARE_IMAGE_WIDTH_PX,
    height: Math.max(
      1,
      Math.round((YEAR_SHARE_IMAGE_WIDTH_PX * dimensions.height) / dimensions.width),
    ),
  });
};

export const shareYearImage = async (
  fileUri: string,
  reviewYear: number,
  client: YearShareImageClient = Sharing,
): Promise<void> => {
  requireSharingAllowed();
  if (!(await client.isAvailableAsync())) {
    throw new Error('Image sharing is unavailable on this device.');
  }

  await client.shareAsync(fileUri, {
    dialogTitle: `Share your ${reviewYear} in review`,
    mimeType: 'image/png',
    UTI: 'public.png',
  });
};

export const releaseYearShareImage = (fileUri: string): void => {
  releaseCapture(fileUri);
};
