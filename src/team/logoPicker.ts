import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';
import { newUid } from '@/live/random';
import { sanitizeLogoUrl } from './teamLogo';

export type LogoPickResult = { ok: true; uri: string } | { ok: false; reason: 'denied' | 'cancelled' | 'failed' };

/**
 * Team logos come from the device gallery only — there is no URL field anywhere in
 * the app. The scorer picks one square-cropped image per team; on a phone the file
 * is copied into the app's own `team-logos/` folder, so the logo survives the
 * gallery picker cache being cleared and keeps working after a restart. On web
 * there is no app folder, so the picker URI itself is kept.
 */
export async function pickTeamLogo(): Promise<LogoPickResult> {
  try {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return { ok: false, reason: 'denied' };
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.85,
    });
    if (res.canceled || !res.assets?.[0]?.uri) return { ok: false, reason: 'cancelled' };
    const uri = res.assets[0].uri;
    if (Platform.OS === 'web') return { ok: true, uri: await cleanPickedLogo(uri) };
    try {
      // Same pattern as voice clips: the legacy file-system module, loaded lazily.
      const FS = await import('expo-file-system/legacy');
      const dir = `${FS.documentDirectory ?? ''}team-logos/`;
      await FS.makeDirectoryAsync(dir, { intermediates: true }).catch(() => undefined);
      const to = `${dir}logo-${newUid()}.jpg`;
      await FS.copyAsync({ from: uri, to });
      return { ok: true, uri: await cleanPickedLogo(to) };
    } catch {
      // The copy is a durability nicety, not the pick: a picker URI still shows the logo.
      return { ok: true, uri };
    }
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

/**
 * A picked logo's background comes off at import (FAISAL, 2026-12-09): the
 * cleaned PNG is stored beside the original as `logo-<uid>-clean.png`, so
 * the white box never reaches a badge or the sponsor bug. A logo that cannot
 * be cleaned — a photo-like background, or a platform without a cleaner —
 * is kept as picked; the pick never fails over it.
 */
async function cleanPickedLogo(uri: string): Promise<string> {
  try {
    const { cleanLogoBackground, cleanedNameFor } = await import('./logoBgClean');
    const cleaned = await cleanLogoBackground(uri);
    if (cleaned === uri) return uri;
    // A cleaned logo load/save would refuse (over sanitizeLogoUrl's cap,
    // or a scheme it never allows — https:, data:video/, empty) was
    // dropped whole on save, losing the logo the user just picked:
    // keep the original, like the ad cleaner already does.
    const usable = sanitizeLogoUrl(cleaned);
    if (!usable) return uri;
    if (!usable.startsWith('file://')) return usable;
    if (Platform.OS === 'web') return usable;
    const FS = await import('expo-file-system/legacy');
    const dir = `${FS.documentDirectory ?? ''}team-logos/`;
    await FS.makeDirectoryAsync(dir, { intermediates: true }).catch(() => undefined);
    const to = `${dir}${cleanedNameFor(usable)}`;
    await FS.copyAsync({ from: usable, to });
    return to;
  } catch {
    return uri;
  }
}
