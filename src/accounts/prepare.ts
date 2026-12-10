import { ingestUrls, type StreamKeys } from '@/store/streamKeys';
import { facebookSaved, youTubeToken } from './auth';
import type { LivePlan } from './plan';
import { AccountError, accountText } from './errors';
import { checkFacebookResume, resumeFacebook, startFacebook } from './facebookApi';
import { checkYouTubeResume, resumeYouTube, startYouTube, youTubeLiveChatId, type LiveSession } from './youtubeApi';
import type { StoredMatch } from '@/store/matches';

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
 * Works out where the video goes: a stream key is used as it is; a connected account first
 * creates the live on YouTube / Facebook. One platform failing never stops the other.
 */
export async function prepareLive(plan: LivePlan, keys: StreamKeys, title: string): Promise<Prepared> {
  const urls: [string, string] = ['', ''];
  const sessions: LiveSession[] = [];
  const problems: string[] = [];
  const watch: [string, string] = ['', ''];
  const keyed = ingestUrls(keys);
  if (plan.youtube === 'key') urls[0] = keyed[0];
  if (plan.facebook === 'key') urls[1] = keyed[1];
  if (plan.youtube === 'account') {
    try {
      const s = await startYouTube(await youTubeToken(), { title, privacy: plan.privacy });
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
      const s = await startFacebook(target, title, fetch, plan.fbPrivacy ?? 'EVERYONE');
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
      const token = await youTubeToken();
      await checkYouTubeResume(saved.yt.id, token);
      // The chat id rides along when the save has one; older saves do not, so read it
      // back from YouTube (best effort — the chat panel keeps waiting without it).
      const chatId = (await youTubeLiveChatId(saved.yt.id, token)) ?? saved.yt.liveChatId ?? undefined;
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
        await checkFacebookResume(saved.fb.id, target);
        sessions.push(resumeFacebook(saved.fb.id, saved.fb.url, saved.fb.watchUrl, target));
        urls[1] = saved.fb.url;
        watch[1] = saved.fb.watchUrl;
      } else {
        problems.push('Facebook: saved page not found.');
      }
    } catch (e) {
      problems.push(accountText('Facebook', e));
    }
  }
  return { urls, sessions, problems, watch };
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
