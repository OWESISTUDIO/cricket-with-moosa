import { PermissionsAndroid, Platform } from 'react-native';

/**
 * The camera screen's two Android permissions, read together (issue 32).
 * "Check again" used to re-check only the camera: a mic granted in
 * Settings while the screen stayed open never registered, so the live
 * stayed silent until the screen was reopened. Every re-check — the
 * button and returning to the app — reads both and updates both.
 */
export async function readCameraMicPermissions(): Promise<{ camera: boolean; mic: boolean }> {
  if (Platform.OS !== 'android') return { camera: true, mic: true };
  const [camera, mic] = await Promise.all([
    PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.CAMERA),
    PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO),
  ]);
  return { camera, mic };
}
