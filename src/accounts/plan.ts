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

export async function loadPlan(hasKey: { youtube: boolean; facebook: boolean }): Promise<LivePlan> {
  try {
    const raw = await AsyncStorage.getItem(PLAN);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LivePlan>;
      // Portrait was removed: a plan saved before that reads back as landscape.
      if (parsed.way !== 'landscape') delete parsed.way;
      return { youtube: 'off', facebook: 'off', privacy: 'public', fbTargetId: '', ...parsed };
    }
  } catch {
    // fall through to the default
  }
  return { youtube: hasKey.youtube ? 'key' : 'off', facebook: hasKey.facebook ? 'key' : 'off', privacy: 'public', fbTargetId: '' };
}

export async function savePlan(p: LivePlan): Promise<void> {
  await AsyncStorage.setItem(PLAN, JSON.stringify(p));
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
  return null;
}


