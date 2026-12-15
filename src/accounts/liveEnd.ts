import { facebookStatusEnded, facebookStatusStillLive } from './facebookApi';
import type { LiveSession } from './youtubeApi';

/* ---------------------------------------------------------------------------------------------
 * Ending a live, and finding one still running after an app restart — the wording and the
 * classification, shared by the camera screen, the owner's panel and the host so a Facebook
 * failure can never again tell the scorer to go and end it in YouTube Studio (and vice versa).
 * Kept free of auth/native imports so it is unit-testable; prepare.ts wires the real status
 * reads into stillLivePlatforms.
 * ------------------------------------------------------------------------------------------- */

export type LivePlatform = 'youtube' | 'facebook';

/** The saved broadcast ids a match carries (StoredMatch['liveSession'], structurally). */
export interface SavedLiveSession {
  yt?: { id: string; url: string; watchUrl: string; liveChatId?: string };
  fb?: { id: string; url: string; watchUrl: string; targetId: string };
}

const ORDER: LivePlatform[] = ['youtube', 'facebook'];
const NAME: Record<LivePlatform, string> = { youtube: 'YouTube', facebook: 'Facebook' };
/** Where the scorer ends it by hand when the app cannot. */
const MANUAL: Record<LivePlatform, string> = { youtube: 'YouTube Studio app', facebook: 'Facebook app' };

/** Deduped, YouTube first — the order every warning names them in. */
export function orderedPlatforms(platforms: Iterable<LivePlatform>): LivePlatform[] {
  const set = new Set(platforms);
  return ORDER.filter((p) => set.has(p));
}

export function platformsOfSaved(saved: SavedLiveSession | null | undefined): LivePlatform[] {
  if (!saved) return [];
  return orderedPlatforms([...(saved.yt ? (['youtube'] as const) : []), ...(saved.fb ? (['facebook'] as const) : [])]);
}

export function platformsOfSessions(sessions: readonly Pick<LiveSession, 'platform'>[]): LivePlatform[] {
  return orderedPlatforms(sessions.map((s) => s.platform).filter((p): p is LivePlatform => p === 'youtube' || p === 'facebook'));
}

function names(platforms: LivePlatform[]): string {
  return platforms.map((p) => NAME[p]).join(' aur ');
}

/**
 * "Live band nahi ho saka" for exactly the platforms that failed. A Facebook-only
 * failure names Facebook and the Facebook app — never YouTube Studio. With no
 * platform known it names neither app rather than guessing YouTube.
 */
export function endFailedWarning(platforms: Iterable<LivePlatform>, retryText = 'neeche wala button dabayen'): string {
  const list = orderedPlatforms(platforms);
  const subject = list.length ? `${names(list)} par live` : 'Live';
  const verb = list.length > 1 ? 'sakte hain' : 'sakta hai';
  const manual = list.length ? `, ya ${list.map((p) => MANUAL[p]).join(' / ')} mein ja kar live khatam karen` : '';
  return `WARNING: ${subject} band nahi ho saka — wo abhi bhi LIVE ho ${verb}. Internet check karke ${retryText}${manual}.`;
}

/**
 * The app-restart warning: a previous live found still LIVE on the platform
 * itself. `retry`/`resume` are imperative clauses, so each screen can name its
 * own button ("neeche wala button…" on the camera, the named button on the
 * owner's panel).
 */
export function previousLiveWarning(
  platforms: Iterable<LivePlatform>,
  opts: { retry?: string; resume?: string } = {},
): string {
  const list = orderedPlatforms(platforms);
  const subject = list.length ? `Pichli ${names(list)} live${list.length > 1 ? 's' : ''}` : 'Pichli live';
  const verb = list.length > 1 ? 'hain' : 'hai';
  const retry = opts.retry ?? `Neeche wala button daba kar ${list.length > 1 ? 'unhen' : 'use'} band karen`;
  const resume = opts.resume ?? 'dobara live shuru karke wahi link resume karen';
  return `WARNING: ${subject} abhi bhi LIVE ${verb}. ${retry}, ya ${resume}.`;
}

/** The retry/end button's label, naming the platform(s) it will end. */
export function endRetryLabel(platforms: Iterable<LivePlatform>): string {
  const list = orderedPlatforms(platforms);
  return `■ ${list.length ? `${list.map((p) => NAME[p]).join(' + ')} live` : 'Live'} band karen (dobara)`;
}

export interface StillLiveProbe {
  /** Proven still LIVE on the platform — warn loudly and offer the end button. */
  stillLive: LivePlatform[];
  /** Proven over (or gone) — the save for these can be dropped. */
  ended: LivePlatform[];
  /** Could not be checked (offline, signed out, resumable-but-not-live) — keep the save, claim nothing. */
  unknown: LivePlatform[];
}

const YT_STILL_LIVE = ['live', 'testing', 'liveStarting', 'testStarting'];
const YT_ENDED = ['complete', 'revoked'];

/**
 * Checks each saved platform independently: one platform's failed check (a dead
 * YouTube token, no internet) must never hide the other platform still sitting
 * LIVE. A missing status reader counts as unknown, never as ended.
 */
export async function stillLivePlatforms(
  saved: SavedLiveSession,
  deps: {
    youTubeStatus?: (id: string) => Promise<string | null>;
    facebookStatus?: (fb: NonNullable<SavedLiveSession['fb']>) => Promise<string | null>;
  } = {},
): Promise<StillLiveProbe> {
  const probe: StillLiveProbe = { stillLive: [], ended: [], unknown: [] };
  const checks: Promise<void>[] = [];
  if (saved.yt) {
    checks.push(
      (async () => {
        if (!deps.youTubeStatus) return void probe.unknown.push('youtube');
        try {
          const status = await deps.youTubeStatus(saved.yt!.id);
          if (status && YT_STILL_LIVE.includes(status)) probe.stillLive.push('youtube');
          else if (!status || YT_ENDED.includes(status)) probe.ended.push('youtube');
          else probe.unknown.push('youtube'); // created/ready: resumable, not live, not over
        } catch {
          probe.unknown.push('youtube');
        }
      })(),
    );
  }
  if (saved.fb) {
    checks.push(
      (async () => {
        if (!deps.facebookStatus) return void probe.unknown.push('facebook');
        try {
          const status = await deps.facebookStatus(saved.fb!);
          if (facebookStatusStillLive(status)) probe.stillLive.push('facebook');
          else if (facebookStatusEnded(status)) probe.ended.push('facebook');
          else probe.unknown.push('facebook'); // UNPUBLISHED/SCHEDULED: resumable, not live, not over
        } catch {
          probe.unknown.push('facebook');
        }
      })(),
    );
  }
  await Promise.all(checks);
  probe.stillLive = orderedPlatforms(probe.stillLive);
  probe.ended = orderedPlatforms(probe.ended);
  probe.unknown = orderedPlatforms(probe.unknown);
  return probe;
}

/** The save with the proven-ended platforms dropped; undefined when nothing is left to keep. */
export function savedWithoutEnded(saved: SavedLiveSession, ended: Iterable<LivePlatform>): SavedLiveSession | undefined {
  const drop = new Set(ended);
  const out: SavedLiveSession = {};
  if (saved.yt && !drop.has('youtube')) out.yt = saved.yt;
  if (saved.fb && !drop.has('facebook')) out.fb = saved.fb;
  return out.yt || out.fb ? out : undefined;
}
