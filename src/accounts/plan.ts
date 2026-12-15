import AsyncStorage from '@react-native-async-storage/async-storage';
import type { StreamKeys } from '@/store/streamKeys';
import type { Privacy } from './youtubeApi';

/* ---------------------------------------------------------------------------------------------
 * Where to go live (no secrets): per platform off / account / stream key, plus small choices.
 * ------------------------------------------------------------------------------------------- */

export type Route = 'off' | 'account' | 'key';
export interface LivePlan {
  youtube: Route;
  facebook: Route;
  privacy: Privacy;
  fbTargetId: string;
  /** Stream height: 1080 (Full HD, needs good upload) or 720 (weak network). */
  quality?: 720 | 1080;
  /** Stream frame rate: 30 (default) or 60. A phone that cannot sustain 60 fps at the
   * chosen quality falls back to 30 natively instead of failing to start. */
  fps?: 30 | 60;
  /** The video's way round: horizontal (TV) only. Portrait was removed — streaming is
   * landscape-only, so the screen locks to it. Old saved plans that said portrait are
   * read back as landscape in loadPlan. */
  way?: 'landscape';
  /** Phone microphone in the live (ground sound, commentary from the speaker). */
  mic?: boolean;
  /** Who sees a Facebook profile live (a Page live is always public). */
  fbPrivacy?: FbPrivacy;
  /** How big the scoreboard sits on the video. */
  barSize?: 'small' | 'medium';
  /** Record the clean camera picture on the phone while live (for highlights, reels and replays; no scoreboard burned in). */
  record?: boolean;
  /** When the camera closes, save the whole clean recorded match to the gallery. */
  saveFull?: boolean;
}

export type FbPrivacy = 'EVERYONE' | 'ALL_FRIENDS' | 'SELF';

const PLAN = 'cwm:livePlan';

/** A stored plan shaped into known fields only — a damaged record's
 *  wrong-typed route/target used to flow into go-live and crash there. */
export function sanitizePlan(raw: unknown): LivePlan {
  const p = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Partial<LivePlan>;
  const route = (v: unknown): Route => (v === 'account' || v === 'key' ? v : 'off');
  const bool = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined);
  return {
    youtube: route(p.youtube),
    facebook: route(p.facebook),
    privacy: p.privacy === 'unlisted' ? 'unlisted' : 'public',
    fbTargetId: typeof p.fbTargetId === 'string' ? p.fbTargetId.slice(0, 128) : '',
    ...(p.quality === 720 || p.quality === 1080 ? { quality: p.quality } : {}),
    ...(p.fps === 30 || p.fps === 60 ? { fps: p.fps } : {}),
    // Portrait was removed: a plan saved before that reads back as landscape.
    ...(p.way === 'landscape' ? { way: p.way } : {}),
    ...(bool(p.mic) !== undefined ? { mic: bool(p.mic) } : {}),
    ...(p.fbPrivacy === 'EVERYONE' || p.fbPrivacy === 'ALL_FRIENDS' || p.fbPrivacy === 'SELF' ? { fbPrivacy: p.fbPrivacy } : {}),
    ...(p.barSize === 'small' || p.barSize === 'medium' ? { barSize: p.barSize } : {}),
    ...(bool(p.record) !== undefined ? { record: bool(p.record) } : {}),
    ...(bool(p.saveFull) !== undefined ? { saveFull: bool(p.record) === false ? false : bool(p.saveFull) } : {}),
  };
}

export async function loadPlan(hasKey: { youtube: boolean; facebook: boolean }): Promise<LivePlan> {
  try {
    const raw = await AsyncStorage.getItem(PLAN);
    if (raw) return sanitizePlan(JSON.parse(raw) as unknown);
  } catch {
    // fall through to the default
  }
  return { youtube: hasKey.youtube ? 'key' : 'off', facebook: hasKey.facebook ? 'key' : 'off', privacy: 'public', fbTargetId: '' };
}

export async function savePlan(p: LivePlan): Promise<void> {
  await AsyncStorage.setItem(PLAN, JSON.stringify(sanitizePlan(p)));
}

/** The plan's frame rate, normalised: only an explicit 60 means 60; anything else is the 30 default. */
export function planFps(plan: Pick<LivePlan, 'fps'> | null | undefined): 30 | 60 {
  return plan?.fps === 60 ? 60 : 30;
}

/** True when the plan names at least one destination — the Go Live gate's whole question. */
export function hasDestination(plan: Pick<LivePlan, 'youtube' | 'facebook'>): boolean {
  return plan.youtube !== 'off' || plan.facebook !== 'off';
}

/**
 * Why a plan like this cannot actually stream, or null when it can. A route set to "stream key"
 * with no key saved is the trap: preparing the live then produces no address and no error, so
 * the caller used to reopen the destination sheet in silence and the choice looked unsavable.
 */
export function planProblem(plan: LivePlan, keys: StreamKeys): string | null {
  if (plan.youtube === 'key' && !keys.youtube.trim()) {
    return 'YouTube is set to use a stream key, but no key is saved. Paste the key, or switch YouTube to Account.';
  }
  if (plan.facebook === 'key' && !keys.facebook.trim()) {
    return 'Facebook is set to use a stream key, but no key is saved. Paste the key, or switch Facebook to Account.';
  }
  if (plan.facebook === 'key') {
    // Live Producer shows a server address AND a key; pasting only the address
    // (…/rtmp/) or the Producer page link used to save fine and then stream
    // to nowhere with a generic failure. Name the trap at save time.
    const fb = keys.facebook.replace(/\s+/g, '');
    if (/\/rtmp\/?$/i.test(fb)) {
      return 'That is the Facebook server address, not the stream key. Paste the stream key from Live Producer (it starts with FB-), or the full address with the key at the end.';
    }
    if (!/^rtmps?:\/\//i.test(fb) && /[/:]/.test(fb)) {
      return 'That does not look like a Facebook stream key. Paste only the key from Live Producer (it starts with FB-), not a page link.';
    }
  }
  return null;
}


