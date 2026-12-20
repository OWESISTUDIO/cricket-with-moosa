import { describe, expect, it, vi } from 'vitest';
import type { FbTarget } from '../src/accounts/facebookApi';
import {
  classifyFbChatError,
  FacebookChat,
  fbChatErrorText,
  mergeFbMessages,
  parseFbComment,
  parseFbCommentsPage,
  FB_AUTH_POLL_MS,
  FB_POLL_MS,
  FB_RATE_POLL_MS,
  FB_WAITING_POLL_MS,
  MAX_FB_CHAT_MESSAGES,
  type FbChatMessage,
} from '../src/live/facebookChat';

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: () => Promise.resolve(null), setItem: () => Promise.resolve() },
}));

const target: FbTarget = { id: 'PAGE1', name: 'Cricket Page', kind: 'page', token: 'page-token' };

const comment = (id: string, author: string | null, text: string, at = '2026-12-12T10:00:00+0000') => ({
  id,
  ...(author ? { from: { id: `u-${id}`, name: author } } : {}),
  message: text,
  created_time: at,
});

type Reply = { status?: number; json: unknown };
/** A fetch that answers by URL substring and records every call (url + method + body). */
function fakeFetch(handler: (url: string, init?: RequestInit) => Reply) {
  const calls: { url: string; method: string; body: string }[] = [];
  const f = ((url: string, init?: RequestInit) => {
    calls.push({ url: String(url), method: init?.method ?? 'GET', body: String(init?.body ?? '') });
    const r = handler(String(url), init);
    return Promise.resolve({ ok: (r.status ?? 200) < 400, status: r.status ?? 200, json: () => Promise.resolve(r.json) });
  }) as unknown as typeof fetch;
  return { f, calls };
}

const errBody = (code: number, message = 'nope') => ({ error: { code, message } });

describe('parsing Facebook comments', () => {
  it('reads a comment with author and time, newest-first page turned oldest-first', () => {
    const page = parseFbCommentsPage({
      data: [comment('c2', 'Babar', 'Six!', '2026-12-12T10:01:00+0000'), comment('c1', 'Ahmed', 'Great shot!')],
    });
    expect(page.map((m) => m.id)).toEqual(['c1', 'c2']);
    expect(page[0]).toEqual({ id: 'c1', author: 'Ahmed', text: 'Great shot!', at: Date.parse('2026-12-12T10:00:00+0000') });
  });

  it('a comment with no author (permission not granted) reads as Facebook viewer, never invented', () => {
    expect(parseFbComment(comment('c1', null, 'Hello'))?.author).toBe('Facebook viewer');
  });

  it('skips text-less comments and survives garbage', () => {
    expect(parseFbCommentsPage({ data: [{ id: 'x', message: '  ' }, { id: 'y' }, 'junk', null, comment('c1', 'A', 'hi')] }).map((m) => m.id)).toEqual(['c1']);
    expect(parseFbCommentsPage(null)).toEqual([]);
    expect(parseFbCommentsPage({ data: 'no' })).toEqual([]);
    expect(parseFbComment({})).toBeNull();
  });

  it('merge dedupes overlapping pages, keeps the mine mark, caps the list', () => {
    const mine: FbChatMessage = { id: 'c1', author: 'Cricket Page', text: 'hi', at: 1, mine: true };
    const merged = mergeFbMessages([mine], [
      { id: 'c1', author: 'Cricket Page', text: 'hi', at: 1 },
      { id: 'c2', author: 'B', text: 'yo', at: 2 },
    ]);
    expect(merged).toHaveLength(2);
    expect(merged[0].mine).toBe(true);
    const many = Array.from({ length: MAX_FB_CHAT_MESSAGES + 5 }, (_, i) => ({ id: `m${String(i)}`, author: 'A', text: 'x', at: i }));
    expect(mergeFbMessages([], many)).toHaveLength(MAX_FB_CHAT_MESSAGES);
  });
});

describe('classifying Graph errors', () => {
  it('tells auth, permission, rate, blocked and not-found apart', () => {
    expect(classifyFbChatError(400, 190)).toBe('auth');
    expect(classifyFbChatError(400, 10)).toBe('permission');
    expect(classifyFbChatError(400, 200)).toBe('permission');
    expect(classifyFbChatError(400, 613)).toBe('rate');
    expect(classifyFbChatError(400, 368)).toBe('blocked');
    expect(classifyFbChatError(400, 100)).toBe('not-found');
    expect(classifyFbChatError(500, 1)).toBe('other');
    expect(fbChatErrorText('permission')).toContain('Reconnect Facebook');
  });
});

describe('the Facebook chat poller', () => {
  it('account live: resolves live -> video, polls comments on the video edge with the Page token', async () => {
    const { f, calls } = fakeFetch((url) => {
      if (url.includes('/LIVE1?')) return { json: { status: 'LIVE', video: { id: 'VID1' } } };
      if (url.includes('/VID1/comments')) return { json: { data: [comment('c1', 'Ahmed', 'Great shot!')] } };
      return { status: 404, json: errBody(100) };
    });
    const chat = new FacebookChat({ target, liveId: 'LIVE1', fetch: f });
    expect(await chat.step()).toBe(FB_POLL_MS);
    expect(chat.status).toBe('live');
    expect(chat.getMessages().map((m) => m.text)).toEqual(['Great shot!']);
    const commentsCall = calls.find((c) => c.url.includes('/comments'));
    expect(commentsCall?.url).toContain('order=reverse_chronological');
    expect(commentsCall?.url).toContain('access_token=page-token');
    chat.stop();
  });

  it('stream-key live with account connected: finds the running live on the Page', async () => {
    const { f } = fakeFetch((url) => {
      if (url.includes('/PAGE1/live_videos')) {
        return {
          json: {
            data: [
              { id: 'OLD', status: 'VOD', video: { id: 'V0' }, creation_time: '2026-12-12T09:00:00+0000' },
              { id: 'LIVE9', status: 'LIVE', video: { id: 'VID9' }, creation_time: '2026-12-12T10:00:00+0000' },
            ],
          },
        };
      }
      if (url.includes('/VID9/comments')) return { json: { data: [comment('c1', 'Babar', 'Six!')] } };
      return { status: 404, json: errBody(100) };
    });
    const chat = new FacebookChat({ target, liveId: null, fetch: f });
    expect(await chat.step()).toBe(FB_POLL_MS);
    expect(chat.getMessages().map((m) => m.author)).toEqual(['Babar']);
    chat.stop();
  });

  it('no live running yet: waits calmly and says so', async () => {
    const { f } = fakeFetch(() => ({ json: { data: [] } }));
    const chat = new FacebookChat({ target, liveId: null, fetch: f });
    expect(await chat.step()).toBe(FB_WAITING_POLL_MS);
    expect(chat.status).toBe('waiting');
    expect(chat.notice).toContain('No Facebook live found');
    chat.stop();
  });

  it('an ended live stops for good', async () => {
    const { f } = fakeFetch(() => ({ json: { status: 'LIVE_STOPPED', video: { id: 'VID1' } } }));
    const chat = new FacebookChat({ target, liveId: 'LIVE1', fetch: f });
    expect(await chat.step()).toBe(0);
    expect(chat.status).toBe('ended');
    chat.stop();
  });

  it('permission refusal is shown plainly, never as waiting', async () => {
    const { f } = fakeFetch((url) =>
      url.includes('/LIVE1?') ? { json: { status: 'LIVE', video: { id: 'VID1' } } } : { status: 403, json: errBody(10, 'permission denied') },
    );
    const chat = new FacebookChat({ target, liveId: 'LIVE1', fetch: f });
    expect(await chat.step()).toBe(FB_AUTH_POLL_MS);
    expect(chat.status).toBe('error');
    expect(chat.notice).toContain('did not allow reading comments');
    chat.stop();
  });

  it('rate limit backs off a minute and keeps a live panel live', async () => {
    let n = 0;
    const { f } = fakeFetch((url) => {
      if (url.includes('/LIVE1?')) return { json: { status: 'LIVE', video: { id: 'VID1' } } };
      n += 1;
      return n === 1 ? { json: { data: [] } } : { status: 400, json: errBody(613, 'too many calls') };
    });
    const chat = new FacebookChat({ target, liveId: 'LIVE1', fetch: f });
    await chat.step();
    expect(chat.status).toBe('live');
    expect(await chat.step()).toBe(FB_RATE_POLL_MS);
    expect(chat.status).toBe('live');
    // 2026-12-19: first transient refusal after comments shows no error
    // line (backoff unchanged); a persistent one still says so.
    expect(chat.notice).toBeNull();
    await chat.step();
    await chat.step();
    expect(chat.status).toBe('live');
    expect(chat.notice).toContain('limiting');
    chat.stop();
  });

  it('expired saved token: no network call, calm line, rare retry (live still runs)', async () => {
    const { f, calls } = fakeFetch(() => ({ json: {} }));
    const chat = new FacebookChat({ target: { ...target, expiresAt: Date.now() - 1000 }, liveId: 'LIVE1', fetch: f });
    expect(await chat.step()).toBe(FB_AUTH_POLL_MS);
    expect(chat.notice).toContain('live chal raha hai');
    expect(chat.notice).toContain('comments');
    expect(calls).toHaveLength(0);
    chat.stop();
  });

  it('reply posts to the video comments edge and shows as mine; echo does not duplicate', async () => {
    let posted = false;
    const { f, calls } = fakeFetch((url, init) => {
      if (url.includes('/LIVE1?')) return { json: { status: 'LIVE', video: { id: 'VID1' } } };
      if (init?.method === 'POST') {
        posted = true;
        return { json: { id: 'c9' } };
      }
      return { json: { data: posted ? [comment('c9', 'Cricket Page', 'Shukriya!')] : [] } };
    });
    const chat = new FacebookChat({ target, liveId: 'LIVE1', fetch: f });
    await chat.step();
    expect(await chat.send('Shukriya!')).toBeNull();
    const post = calls.find((c) => c.method === 'POST');
    expect(post?.url).toContain('/VID1/comments');
    expect(post?.body).toContain('message=Shukriya');
    expect(chat.getMessages()).toHaveLength(1);
    expect(chat.getMessages()[0].mine).toBe(true);
    await chat.step();
    expect(chat.getMessages()).toHaveLength(1);
    chat.stop();
  });

  it('reply refused for permission explains the reconnect, never fakes success', async () => {
    const { f } = fakeFetch((url, init) => {
      if (url.includes('/LIVE1?')) return { json: { status: 'LIVE', video: { id: 'VID1' } } };
      if (init?.method === 'POST') return { status: 403, json: errBody(200, 'permission') };
      return { json: { data: [] } };
    });
    const chat = new FacebookChat({ target, liveId: 'LIVE1', fetch: f });
    await chat.step();
    const problem = await chat.send('Hello');
    expect(problem).toContain('did not allow replying');
    expect(chat.getMessages()).toHaveLength(0);
    chat.stop();
  });

  it('notices the live ended while comments were flowing, and stops polling', async () => {
    let liveStatus = 'LIVE';
    const { f } = fakeFetch((url) => {
      if (url.includes('/LIVE1?')) return { json: { status: liveStatus, video: { id: 'VID1' } } };
      return { json: { data: [] } };
    });
    const chat = new FacebookChat({ target, liveId: 'LIVE1', fetch: f });
    expect(await chat.step()).toBe(FB_POLL_MS);
    liveStatus = 'LIVE_STOPPED';
    let delay = FB_POLL_MS;
    for (let i = 0; i < 20 && delay !== 0; i += 1) delay = await chat.step();
    expect(delay).toBe(0);
    expect(chat.status).toBe('ended');
    chat.stop();
  });

  it('a late-surfacing older comment lands in time order, not at the bottom', () => {
    const merged = mergeFbMessages(
      [{ id: 'c2', author: 'B', text: 'second', at: 2000 }],
      [{ id: 'c1', author: 'A', text: 'first', at: 1000 }],
    );
    expect(merged.map((m) => m.id)).toEqual(['c1', 'c2']);
  });

  it('a poll landing after stop is dropped', async () => {
    let release: (v: unknown) => void = () => undefined;
    const f = (() =>
      new Promise((resolve) => {
        release = (json) => resolve({ ok: true, status: 200, json: () => Promise.resolve(json) });
      })) as unknown as typeof fetch;
    const chat = new FacebookChat({ target, liveId: 'LIVE1', fetch: f });
    const stepping = chat.step();
    chat.stop();
    release({ status: 'LIVE', video: { id: 'VID1' } });
    expect(await stepping).toBe(0);
    expect(chat.getMessages()).toEqual([]);
    expect(chat.status).toBe('idle');
  });
});

describe('comments, then an error, then comments again (FAISAL 2026-12-19)', () => {
  it('a transient Graph failure after comments keeps Live, no error line, then recovers', async () => {
    let mode: 'ok' | 'down' = 'ok';
    const { f } = fakeFetch((url) => {
      if (url.includes('/LIVE1?')) return { json: { status: 'LIVE', video: { id: 'VID1' } } };
      if (mode === 'down') return { status: 500, json: errBody(1, 'temporary') };
      return { json: { data: [comment('c1', 'Babar', 'Six!')] } };
    });
    const chat = new FacebookChat({ target, liveId: 'LIVE1', fetch: f });
    await chat.step();
    expect(chat.status).toBe('live');
    mode = 'down';
    await chat.step();
    expect(chat.status).toBe('live');
    expect(chat.notice).toBeNull();
    expect(chat.getMessages()).toHaveLength(1);
    mode = 'ok';
    await chat.step();
    expect(chat.status).toBe('live');
    chat.stop();
  });

  it('a single transient auth refusal after comments retries soon; a persistent one shows', async () => {
    let mode: 'ok' | 'auth' = 'ok';
    const { f } = fakeFetch((url) => {
      if (url.includes('/LIVE1?')) return { json: { status: 'LIVE', video: { id: 'VID1' } } };
      if (mode === 'auth') return { status: 400, json: errBody(190, 'token expired') };
      return { json: { data: [] } };
    });
    const chat = new FacebookChat({ target, liveId: 'LIVE1', fetch: f });
    await chat.step();
    mode = 'auth';
    expect(await chat.step()).toBe(FB_WAITING_POLL_MS);
    expect(chat.status).toBe('live');
    expect(chat.notice).toBeNull();
    expect(await chat.step()).toBe(FB_AUTH_POLL_MS);
    expect(chat.status).toBe('error');
    expect(chat.notice).toContain('comments');
    chat.stop();
  });
});
