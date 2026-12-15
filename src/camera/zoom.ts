import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Pinch zoom, remembered for the whole match — separately for the back and
 * front cameras (FAISAL: opening the front camera, or turning the camera off
 * and on again, zoomed back out and the framing he had set was lost).
 *
 * The zoom itself is applied natively (pinch goes straight into the camera,
 * zero lag), but the native camera forgets it: Pedro's closeCamera() resets
 * its zoom level to 1 every time the camera stops or switches, which is
 * exactly a flip, a preview restart, leaving and reopening the studio, or
 * the screen going off and on. So the app owns the remembered values: it
 * passes both to the native view, which restores the current camera's zoom
 * whenever it (re)opens, and it records every pinch here, persisted per
 * match so reopening the camera — even after the app was closed — brings
 * the same framing back. A new match starts at 1× on both cameras.
 */

export type CameraFacing = 'back' | 'front';

export interface CameraZoom {
  back: number;
  front: number;
}

export const DEFAULT_CAMERA_ZOOM: CameraZoom = { back: 1, front: 1 };

/**
 * One zoom level: a finite number kept inside a generous 0.1×–100× (an
 * ultrawide back camera can go below 1×; the native side clamps to the
 * lens's real range when it applies the value), rounded so float noise from
 * the pinch never churns state or storage. Anything else reads as 1×.
 */
export function sanitizeZoomValue(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 1;
  return Math.min(100, Math.max(0.1, Math.round(value * 1000) / 1000));
}

/** Any parsed JSON (or garbage) shaped into a valid pair of zoom levels. */
export function sanitizeCameraZoom(raw: unknown): CameraZoom {
  const src = (typeof raw === 'object' && raw !== null ? raw : {}) as Partial<Record<CameraFacing, unknown>>;
  return { back: sanitizeZoomValue(src.back), front: sanitizeZoomValue(src.front) };
}

/**
 * The pair with one camera's zoom replaced. Returns the SAME object when the
 * value is already what that camera has, so a pinch report that changes
 * nothing (or the echo of a restore) costs no re-render and no save.
 */
export function withCameraZoom(zoom: CameraZoom, facing: CameraFacing, value: unknown): CameraZoom {
  const next = sanitizeZoomValue(value);
  if (next === zoom[facing]) return zoom;
  return { ...zoom, [facing]: next };
}

/**
 * Stored levels with any pinch made before the stored value finished loading
 * laid over them: the operator's fingers, just now, beat what was saved.
 * Only the pinched camera is overridden; the other keeps its stored zoom.
 */
export function mergeCameraZoom(stored: CameraZoom, pinched: Partial<CameraZoom>): CameraZoom {
  return sanitizeCameraZoom({ ...stored, ...pinched });
}

const zoomStorageKey = (matchId: string) => `cwm:cameraZoom:${matchId}`;

export async function loadCameraZoom(matchId: string): Promise<CameraZoom> {
  try {
    const raw = await AsyncStorage.getItem(zoomStorageKey(matchId));
    if (raw) return sanitizeCameraZoom(JSON.parse(raw) as unknown);
  } catch {
    // A broken stored value reads back as 1×; the next pinch replaces it.
  }
  return { ...DEFAULT_CAMERA_ZOOM };
}

export async function saveCameraZoom(matchId: string, zoom: CameraZoom): Promise<void> {
  try {
    await AsyncStorage.setItem(zoomStorageKey(matchId), JSON.stringify(sanitizeCameraZoom(zoom)));
  } catch {
    // The in-memory values still apply for this session.
  }
}
