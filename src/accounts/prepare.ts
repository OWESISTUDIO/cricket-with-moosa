import { ingestUrls, type StreamKeys } from '@/store/streamKeys';
import { facebookSaved, youTubeToken } from './auth';
import type { LivePlan } from './plan';
import { AccountError, accountText } from './errors';
import { canResumeFacebookAfterCheck, checkFacebookResume, endFacebookLive, facebookLiveStatus, resumeFacebook, startFacebook, type FbTarget } from './facebookApi';
import { checkYouTubeResume, resumeYouTube, startYouTube, youTubeLifeCycle, youTubeLiveChatId, type LiveSession, type YouTubeThumbnailSource } from './youtubeApi';
import { stillLivePlatforms, type SavedLiveSession, type StillLiveProbe } from './liveEnd';
import type { StoredMatch } from '@/store/matches';

export {
  endFailedWarning,
  endRetryLabel,
  platformsOfSaved,
  platformsOfSessions,
  previousLiveWarning,
  savedWithoutEnded,
  type LivePlatform,
  type StillLiveProbe,
} from './liveEnd';

/**
 * A Facebook session whose end re-reads the saved sign-in at end time. The
 * token captured at go-live is short-lived (1-2 hours) and routinely dead by
 * the last over; if the scorer reconnected Facebook during the match, ending
 * must use that fresh token, not demand sign-in again while the live sits
 * running on Facebook (FAISAL, 2026-12-18).
 */
function withFreshFacebookEnd(session: LiveSession, fallback: FbTarget): LiveSession {
  if (!session.id || !session.targetId) return session;
  const id = session.id;
  const targetId = session.targetId;
  return {
    ...session,
    end: async () => {
      const fresh = (await facebookSaved().catch(() => [] as FbTarget[])).find((t) => t.id === targetId);
      await endFacebookLive(id, fresh ?? fallback);
    },
  };
}

export interface Prepared {
  /** YouTube and Facebook addresses ('' where that one is off or failed). */
  urls: [string, string];
  /** Lives made through an account, to end when streaming stops. */
  sessions: LiveSession[];
  /** One plain line per platform that could not be prepared. */
  problems: string[];
  /** Where people watch (YouTube, Facebook), when the live was made through an account. */
  watch: [string, string];
}

/**
 * A YouTube call with the account token; on a 401 the cached token is thrown
 * away and the call retried once with a forced-fresh one. getTokens() can hand
 * back a token Google already considers dead, and go-live used to fail with
 * "sign-in expired, reconnect" for a sign-in that was perfectly fine.
 */
async function withYouTubeToken<T>(fn: (token: string) => Promise<T>): Promise<T> {
  try {
    return await fn(await youTubeToken());
  } catch (e) {
    if (e instanceof AccountError && e.reason === 'expired') return fn(await youTubeToken(true));
    throw e;
  }
}

/**
 * Works out where the video goes: a stream key is used as it is; a connected account first
 * creates the live on YouTube / Facebook. One platform failing never stops the other.
 * `thumbnail` is the match poster picture for a fresh YouTube broadcast: it is
 * set in the background after creation and can never delay or fail the live
 * (see startYouTube). Resume deliberately takes none — the broadcast already
 * has its picture, and re-setting it would re-spend the quota every reconnect.
 */
export async function prepareLive(plan: LivePlan, keys: StreamKeys, title: string, thumbnail?: YouTubeThumbnailSource): Promise<Prepared> {
  const urls: [string, string] = ['', ''];
  const sessions: LiveSession[] = [];
  const problems: string[] = [];
  const watch: [string, string] = ['', ''];
  const keyed = ingestUrls(keys);
  if (plan.youtube === 'key') urls[0] = keyed[0];
  if (plan.facebook === 'key') urls[1] = keyed[1];
  if (plan.youtube === 'account') {
    try {
      const s = await withYouTubeToken((token) => startYouTube(token, { title, privacy: plan.privacy, getToken: youTubeToken, thumbnail }));
      sessions.push(s);
      urls[0] = s.url;
      watch[0] = s.watchUrl;
    } catch (e) {
      problems.push(accountText('YouTube', e));
    }
  }
  if (plan.facebook === 'account') {
    try {
      const target = (await facebookSaved()).find((t) => t.id === plan.fbTargetId);
      if (!target) throw new AccountError('no-target');
      const s = withFreshFacebookEnd(await startFacebook(target, title, fetch, plan.fbPrivacy ?? 'EVERYONE'), target);
      sessions.push(s);
      urls[1] = s.url;
      watch[1] = s.watchUrl;
    } catch (e) {
      problems.push(accountText('Facebook', e));
    }
  }
  return { urls, sessions, problems, watch };
}

/** Rebuilds a Prepared session from a saved match liveSession so the same stream link resumes. */
export async function resumePrepared(
  saved: NonNullable<StoredMatch['liveSession']>,
  plan: LivePlan,
  keys: StreamKeys,
): Promise<Prepared> {
  const urls: [string, string] = ['', ''];
  const sessions: LiveSession[] = [];
  const problems: string[] = [];
  const watch: [string, string] = ['', ''];
  const keyed = ingestUrls(keys);
  if (plan.youtube === 'key') urls[0] = keyed[0];
  else if (plan.youtube === 'account' && saved.yt) {
    try {
      const chatId = await withYouTubeToken(async (token) => {
        await checkYouTubeResume(saved.yt!.id, token);
        // The chat id rides along when the save has one; older saves do not, so read it
        // back from YouTube (best effort — the chat panel keeps waiting without it).
        return (await youTubeLiveChatId(saved.yt!.id, token)) ?? saved.yt!.liveChatId ?? undefined;
      });
      sessions.push(resumeYouTube(saved.yt.id, saved.yt.url, saved.yt.watchUrl, youTubeToken, fetch, chatId));
      urls[0] = saved.yt.url;
      watch[0] = saved.yt.watchUrl;
    } catch (e) {
      problems.push(accountText('YouTube', e));
    }
  }
  if (plan.facebook === 'key') urls[1] = keyed[1];
  else if (plan.facebook === 'account' && saved.fb) {
    try {
      const target = (await facebookSaved()).find((t) => t.id === saved.fb?.targetId);
      if (target) {
        try {
          await checkFacebookResume(saved.fb.id, target);
        } catch (e) {
          // Only a proven-ended live blocks resume. An expired sign-in is
          // the normal mid-innings case and the live is still running on
          // Facebook — resume sending on the saved address and say plainly
          // that chat/end need a reconnect, instead of demanding sign-in
          // again and again while viewers watch (FAISAL, 2026-12-18).
          if (!canResumeFacebookAfterCheck(e)) throw e;
          problems.push('Facebook live resume ho raha hai. Sign-in expire hai — comments aur live band karne ke liye Live setup mein Facebook reconnect kar len.');
        }
        sessions.push(withFreshFacebookEnd(resumeFacebook(saved.fb.id, saved.fb.url, saved.fb.watchUrl, target), target));
        urls[1] = saved.fb.url;
        watch[1] = saved.fb.watchUrl;
      } else {
        // No saved sign-in at all: the saved stream address can still resume
        // the running live; only chat/end are unavailable until reconnect.
        problems.push('Facebook live resume ho raha hai. Comments aur live band karne ke liye Facebook account dobara connect karen.');
        sessions.push({
          platform: 'facebook',
          id: saved.fb.id,
          targetId: saved.fb.targetId,
          url: saved.fb.url,
          watchUrl: saved.fb.watchUrl,
          end: async () => {
            const fresh = (await facebookSaved().catch(() => [] as FbTarget[])).find((t) => t.id === saved.fb?.targetId);
            if (!fresh) throw new AccountError('expired');
            await endFacebookLive(saved.fb!.id, fresh);
          },
        });
        urls[1] = saved.fb.url;
        watch[1] = saved.fb.watchUrl;
      }
    } catch (e) {
      problems.push(accountText('Facebook', e));
    }
  }
  return { urls, sessions, problems, watch };
}

/**
 * Rebuilds endable sessions from a saved liveSession, whatever the current
 * destination plan says. Ending must never depend on the plan still pointing
 * at the account: after an app restart, a plan change to stream key, or a
 * failed first end, the saved broadcast still has to be ended on YouTube /
 * Facebook (FAISAL). Ids in `exclude` are already being ended another way.
 * A saved Facebook live whose Page/profile is no longer connected comes back
 * as a problem, not silence.
 */
export async function savedSessions(
  saved: NonNullable<StoredMatch['liveSession']>,
  exclude: ReadonlySet<string> = new Set(),
): Promise<{ sessions: LiveSession[]; problems: string[] }> {
  const sessions: LiveSession[] = [];
  const problems: string[] = [];
  if (saved.yt && !exclude.has(saved.yt.id)) {
    sessions.push(resumeYouTube(saved.yt.id, saved.yt.url, saved.yt.watchUrl, youTubeToken, fetch, saved.yt.liveChatId));
  }
  if (saved.fb && !exclude.has(saved.fb.id)) {
    const target = (await facebookSaved()).find((t) => t.id === saved.fb?.targetId);
    if (target) sessions.push(withFreshFacebookEnd(resumeFacebook(saved.fb.id, saved.fb.url, saved.fb.watchUrl, target), target));
    else problems.push('Facebook: saved page not found, so that live could not be ended from here.');
  }
  return { sessions, problems };
}

/**
 * Ends every saved account live and reports plainly what could not be ended.
 * "Start new live" MUST run this first: the save holds one broadcast per
 * platform, so overwriting it without ending the old one orphaned a YouTube
 * broadcast that could sit LIVE for hours (pre-auto-stop broadcasts) with no
 * screen left that knew its id. Callers abort the new live when problems
 * come back, keeping the save (and the retry paths) intact.
 */
export async function endSavedSessions(saved: NonNullable<StoredMatch['liveSession']>): Promise<string[]> {
  const { sessions, problems } = await savedSessions(saved).catch(() => ({
    sessions: [] as LiveSession[],
    problems: ['The previous live could not be checked. Check the internet and try again.'],
  }));
  const results = await Promise.allSettled(sessions.map((s) => s.end()));
  const failed = sessions.filter((_, i) => results[i].status === 'rejected');
  return [
    ...problems,
    ...failed.map((s) => `The previous ${s.platform === 'facebook' ? 'Facebook' : 'YouTube'} live could not be ended — it may still be LIVE. Check the internet and tap Start new live again, or end it in ${s.platform === 'facebook' ? 'Facebook' : 'YouTube Studio'}.`),
  ];
}

/**
 * The app-restart check, wired to the real accounts: is a saved live still LIVE
 * on YouTube and/or Facebook? Each platform is checked independently, so a dead
 * YouTube token never hides a Facebook live still running (and vice versa). A
 * saved Facebook live whose Page/profile is no longer connected is "unknown" —
 * the save stays, and the end paths report that plainly when tapped.
 */
export async function probeSavedLive(saved: SavedLiveSession): Promise<StillLiveProbe> {
  return stillLivePlatforms(saved, {
    youTubeStatus: async (id) => youTubeLifeCycle(id, await youTubeToken()),
    facebookStatus: async (fb) => {
      const target = (await facebookSaved()).find((t) => t.id === fb.targetId);
      if (!target) throw new Error('Facebook: saved page not found.');
      return facebookLiveStatus(fb.id, target);
    },
  });
}

/** Converts active LiveSessions into a serializable object for StoredMatch.liveSession. */
export function serializeSessions(sessions: readonly LiveSession[]): StoredMatch['liveSession'] {
  const out: NonNullable<StoredMatch['liveSession']> = {};
  for (const s of sessions) {
    if (s.platform === 'youtube' && s.id) out.yt = { id: s.id, url: s.url, watchUrl: s.watchUrl, liveChatId: s.liveChatId };
    if (s.platform === 'facebook' && s.id && s.targetId) out.fb = { id: s.id, url: s.url, watchUrl: s.watchUrl, targetId: s.targetId };
  }
  return out.yt || out.fb ? out : undefined;
}
