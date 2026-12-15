import { captureRef } from 'react-native-view-shot';

/**
 * A view as a picture, `scale` times its laid-out size: a file on a phone.
 * PNG by default (posters, overlay — sharp text, transparency where needed);
 * 'jpg' for photographic pictures that must stay small, like the YouTube
 * thumbnail, whose multipart upload is capped at 2 MiB.
 */
export function snapshot(target: unknown, size: { width: number; height?: number }, scale: number, format: 'png' | 'jpg' = 'png'): Promise<string> {
  return captureRef(target as Parameters<typeof captureRef>[0], {
    format,
    quality: format === 'jpg' ? 0.85 : 1,
    result: 'tmpfile',
    width: size.width * scale,
    ...(size.height ? { height: size.height * scale } : {}),
  });
}
