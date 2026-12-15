import { Platform } from 'react-native';
import { BG_MAX_SIDE, detectBackgroundColor, needsLogoCleaning, removeBackground } from './logoBg';

/**
 * Cleans a logo's background at import time (FAISAL, 2026-12-09: "Koi bhi bg
 * ho nikal de app"). The result is a PNG with the background removed — or
 * the original URI when there is nothing to clean, the background is not a
 * solid colour, or the platform cannot do it:
 *
 * - Web: a canvas does the whole job here (load, pixels, the shared
 *   algorithm in logoBg.ts, export as a data: PNG).
 * - Android: the LiveStudio native module does it with a Bitmap (LogoBg.kt)
 *   and returns a file:// PNG.
 * - iOS: the module is Android-only, so there is no cleaner yet — the logo
 *   is returned untouched rather than failing the pick.
 *
 * Callers treat "same URI back" as "nothing changed", so a miss never breaks
 * a pick, an ad, or a migration.
 */
export async function cleanLogoBackground(uri: string): Promise<string> {
  if (!uri) return uri;
  try {
    if (Platform.OS === 'web') return await cleanOnWeb(uri);
    return await cleanOnNative(uri);
  } catch {
    return uri;
  }
}

/** The cleaned file's name next to the original, so it survives a cache clear. */
export function cleanedNameFor(uri: string): string {
  const base = uri.split('/').pop() ?? 'logo';
  const stem = base.replace(/\.[a-z\d]{1,8}$/i, '').replace(/-clean$/, '');
  return `${stem}-clean.png`;
}

async function cleanOnWeb(uri: string): Promise<string> {
  const doc = (globalThis as unknown as { document?: Document }).document;
  if (!doc) return uri;
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = doc.createElement('img');
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('logo did not load'));
    el.src = uri;
  });
  const naturalW = img.naturalWidth || 0;
  const naturalH = img.naturalHeight || 0;
  if (!naturalW || !naturalH) return uri;
  const scale = Math.min(1, BG_MAX_SIDE / Math.max(naturalW, naturalH));
  const w = Math.max(1, Math.round(naturalW * scale));
  const h = Math.max(1, Math.round(naturalH * scale));
  const canvas = doc.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return uri;
  ctx.drawImage(img, 0, 0, w, h);
  const imageData = ctx.getImageData(0, 0, w, h);
  const bg = detectBackgroundColor(imageData.data, w, h);
  if (!bg) return uri;
  const cleaned = removeBackground(imageData.data, w, h, bg);
  ctx.putImageData(new ImageData(cleaned as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0);
  return canvas.toDataURL('image/png');
}

async function cleanOnNative(uri: string): Promise<string> {
  const { removeLogoBackground } = await import('../../modules/live-studio');
  const cleaned = await removeLogoBackground(uri);
  return cleaned ?? uri;
}

/**
 * Re-processes already-saved logos so their white boxes disappear too: every
 * saved team logo and every saved sponsor image ad that is a gallery file
 * and not yet cleaned gets one cleaning pass, and the stored URI is swapped
 * for the cleaned file. Runs once per launch from the root layout; it never
 * throws and never blocks the UI — a logo that cannot be cleaned simply
 * stays as it is. Returns how many of each it cleaned.
 */
export async function cleanStoredLogos(): Promise<{ teams: number; ads: number }> {
  const done = { teams: 0, ads: 0 };
  try {
    const { allTeams, setTeamLogo } = await import('./teams');
    for (const team of allTeams()) {
      if (!needsLogoCleaning(team.logoUrl)) continue;
      const cleaned = await cleanLogoBackground(team.logoUrl);
      if (cleaned === team.logoUrl) continue;
      // The native cleaner writes to the cache; move the result into the
      // team's own folder so it survives a cache clear. A data: result (web)
      // is stored as-is.
      const durable = await durableCleanedUri(cleaned, 'team-logos');
      await setTeamLogo(team.id, durable);
      done.teams += 1;
    }
  } catch {
    // A team that cannot be cleaned keeps its logo; the rest still run.
  }
  try {
    const { getBroadcastAds, loadBroadcastAds, updateBroadcastAdUri } = await import('../store/broadcastAds');
    await loadBroadcastAds();
    for (const ad of getBroadcastAds().ads) {
      if (ad.kind !== 'image' || !needsLogoCleaning(ad.uri)) continue;
      const cleaned = await cleanLogoBackground(ad.uri);
      if (cleaned === ad.uri) continue;
      const durable = await durableCleanedUri(cleaned, 'broadcast-ads');
      await updateBroadcastAdUri(ad.id, durable);
      done.ads += 1;
    }
  } catch {
    // Same rule as teams: a failed ad never blocks the others.
  }
  return done;
}

/**
 * A cleaned file: from the cache into the durable folder beside the originals
 * (team-logos/ or broadcast-ads/), named `<stem>-clean.png`. A data: result
 * is already durable and comes back unchanged.
 */
async function durableCleanedUri(cleaned: string, folder: string): Promise<string> {
  if (!cleaned.startsWith('file://')) return cleaned;
  try {
    const FS = await import('expo-file-system/legacy');
    const dir = `${FS.documentDirectory ?? ''}${folder}/`;
    await FS.makeDirectoryAsync(dir, { intermediates: true }).catch(() => undefined);
    const to = `${dir}${cleanedNameFor(cleaned)}`;
    await FS.copyAsync({ from: cleaned, to });
    return to;
  } catch {
    return cleaned;
  }
}
