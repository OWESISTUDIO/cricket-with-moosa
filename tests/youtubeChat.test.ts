import { describe, expect, it, vi } from 'vitest';
import { insertYouTubeChat, listYouTubeChat, startYouTube, youTubeChatInsertBody, youTubeLiveChatId } from '../src/accounts/youtubeApi';
import {
  adaptivePollDelayMillis,
  chatErrorText,
  clampOpacity,
  classifyChatError,
  glassAlpha,
  loadYtChatPrefs,
  mergeChatMessages,
  parseChatListPage,
  parseChatMessage,
  pollDelayMillis,
  quotaBackoffMillis,
  sanitizeYtChatPrefs,
  YouTubeChat,
  MAX_YT_CHAT_MESSAGES,
  QUOTA_POLL_MS,
  WAITING_FAST_POLL_MS,
  type YtChatMessage,
} from '../src/live/youtubeChat';

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: () => Promise.resolve(null), setItem: () => Promise.resolve() },
}));

const item = (id: string, author: string, text: string, at = '2026-12-08T10:00:00Z') => ({
  id,
  snippet: { type: 'textMessageEvent', displayMessage: text, publishedAt: at },
  authorDetails: { displayName: author },
});

describe('parsing YouTube chat pages', () => {
  it('reads text messages with author and time', () => {
    const page = parseChatListPage({ items: [item('m1', 'Ahmed Raza', 'Great shot!')], nextPageToken: 'T2', pollingIntervalMillis: 4321 });
    expect(page.messages).toEqual([{ id: 'm1', author: 'Ahmed Raza', text: 'Great shot!', at: Date.parse('2026-12-08T10:00:00Z') }]);
    expect(page.nextPageToken).toBe('T2');
    expect(page.pollingIntervalMillis).toBe(4321);
  });

  it('skips items that carry no readable text (joins, polls, banners)', () => {
    const page = parseChatListPage({
      items: [
        { id: 'x1', snippet: { type: 'userDeletedEvent' }, authorDetails: { displayName: 'A' } },
        { id: 'x2', snippet: { displayMessage: '   ' }, authorDetails: { displayName: 'B' } },
        item('x3', 'Babar', 'Come on!'),
        'garbage',
        null,
      ],
    });
    expect(page.messages.map((m) => m.id)).toEqual(['x3']);
  });

  it('survives a garbage page', () => {
    expect(parseChatListPage(null)).toEqual({ messages: [] });
    expect(parseChatListPage('nope')).toEqual({ messages: [] });
    expect(parseChatListPage({ items: 'no' })).toEqual({ messages: [] });
    expect(parseChatMessage({})).toBeNull();
  });

  it('names a message with no author plainly', () => {
    const m = parseChatMessage({ id: 'm9', snippet: { displayMessage: 'hi' } });
    expect(m?.author).toBe('YouTube viewer');
    expect(m?.at).toBe(0);
  });
});

describe('merging chat messages', () => {
  const msg = (id: string): YtChatMessage => ({ id, author: 'A', text: `t-${id}`, at: 1 });

  it('dedupes by id and keeps the first copy (a local mark survives the echo)', () => {
    const mine: YtChatMessage = { ...msg('a'), mine: true };
    const merged = mergeChatMessages([mine, msg('b')], [msg('a'), msg('c')]);
    expect(merged.map((m) => m.id)).toEqual(['a', 'b', 'c']);
    expect(merged[0].mine).toBe(true);
  });

  it('caps the list at the newest messages', () => {
    const many = Array.from({ length: MAX_YT_CHAT_MESSAGES + 10 }, (_, i) => msg(`m${String(i)}`));
    const merged = mergeChatMessages([], many);
    expect(merged).toHaveLength(MAX_YT_CHAT_MESSAGES);
    expect(merged[0].id).toBe('m10');
  });
});

describe('poll pacing (quota-slow, still responsive)', () => {
  it("never polls inside YouTube's own interval, and usually slower", () => {
    // A list call costs 5 units of a 10,000/day pool: YouTube's few-second
    // pace over a long match would eat the day, so the floor is 10s.
    expect(pollDelayMillis(4321)).toBe(10_000);
    expect(pollDelayMillis(5000)).toBe(10_000);
    expect(pollDelayMillis(20_000)).toBe(20_000);
    expect(pollDelayMillis(45_000)).toBe(45_000);
  });
  it('never polls faster than the floor or slower than the cap', () => {
    expect(pollDelayMillis(200)).toBe(10_000);
    expect(pollDelayMillis(10 * 60_000)).toBe(120_000);
  });
  it('falls back to the slower default when YouTube gives nothing usable', () => {
    expect(pollDelayMillis(undefined)).toBe(15_000);
    expect(pollDelayMillis(NaN)).toBe(15_000);
    expect(pollDelayMillis(-5)).toBe(15_000);
    expect(pollDelayMillis('5000')).toBe(15_000);
  });
  it('stretches while the chat is quiet and snaps back when comments arrive', () => {
    expect(adaptivePollDelayMillis(5000, 0, 1)).toBe(10_000);
    expect([1, 2, 3, 4, 5, 9].map((q) => adaptivePollDelayMillis(5000, q, 1))).toEqual([15_000, 20_000, 30_000, 45_000, 60_000, 60_000]);
    // A long API interval still wins over the quiet ladder.
    expect(adaptivePollDelayMillis(90_000, 3, 1)).toBe(90_000);
  });
  it('caps the session rate as the poll count passes each budget tier', () => {
    expect(adaptivePollDelayMillis(5000, 0, 599)).toBe(10_000);
    expect(adaptivePollDelayMillis(5000, 0, 600)).toBe(30_000);
    expect(adaptivePollDelayMillis(5000, 0, 1000)).toBe(60_000);
    expect(adaptivePollDelayMillis(5000, 0, 1400)).toBe(120_000);
    expect(adaptivePollDelayMillis(5000, 0, 5000)).toBe(120_000);
  });
  it('backs off doubling on refusals, capped, quota slowest', () => {
    expect([1, 2, 3, 4, 5].map((s) => quotaBackoffMillis('quota', s))).toEqual([60_000, 120_000, 240_000, 300_000, 300_000]);
    expect([1, 2, 3, 4].map((s) => quotaBackoffMillis('rate', s))).toEqual([30_000, 60_000, 120_000, 180_000]);
    expect([1, 2, 3, 4].map((s) => quotaBackoffMillis('retry', s))).toEqual([30_000, 60_000, 120_000, 180_000]);
  });
});

describe('chat error kinds', () => {
  it('tells the failures apart by reason', () => {
    expect(classifyChatError(403, 'liveChatDisabled')).toBe('chat-disabled');
    expect(classifyChatError(403, 'liveChatEnded')).toBe('chat-ended');
    expect(classifyChatError(404, 'liveChatNotFound')).toBe('not-live');
    // FAISAL 2026-12-10/11 ROOT CAUSE: the app called /liveChatMessages, a path
    // that does not exist, so Google returned a bare 404 with empty reason.
    // That must NOT classify as "not live yet" — it hid the bug behind
    // "Starting…" — it surfaces as an error with the status shown.
    expect(classifyChatError(404, '')).toBe('other');
    expect(classifyChatError(404, 'anythingElse')).toBe('other');
    expect(classifyChatError(403, 'quotaExceeded')).toBe('quota');
    expect(classifyChatError(403, 'rateLimitExceeded')).toBe('rate');
    expect(classifyChatError(401, '')).toBe('auth');
    expect(classifyChatError(400, 'messageTextTooLong')).toBe('invalid');
    expect(classifyChatError(500, 'backendError')).toBe('other');
  });
  it('says each one plainly', () => {
    expect(chatErrorText('chat-disabled')).toContain('Chat is off');
    expect(chatErrorText('not-live')).toContain('not ready yet');
    expect(chatErrorText('other', 'weird')).toBe('YouTube chat: weird');
  });
});

describe('the chat endpoint (root-cause regression, FAISAL 2026-12-11)', () => {
  it('list and insert call /liveChat/messages — there is no /liveChatMessages path', async () => {
    const { f, calls } = fakeFetch(() => ({ status: 200, json: { items: [] } }));
    await listYouTubeChat('tok', 'CHAT9', undefined, f);
    await insertYouTubeChat('tok', 'CHAT9', 'hi', f);
    expect(calls[0].url).toBe('https://www.googleapis.com/youtube/v3/liveChat/messages?liveChatId=CHAT9&part=snippet,authorDetails');
    expect(calls[1].url).toBe('https://www.googleapis.com/youtube/v3/liveChat/messages?part=snippet');
    for (const c of calls) expect(c.url).not.toContain('liveChatMessages');
  });
});

describe('the insert payload', () => {
  it('posts one text message to the chat', () => {
    expect(youTubeChatInsertBody('CHAT1', 'Well played!')).toEqual({
      snippet: { liveChatId: 'CHAT1', type: 'textMessageEvent', textMessageDetails: { messageText: 'Well played!' } },
    });
  });
});

describe('chat prefs', () => {
  it('clamps opacity into 0–100 and defaults garbage', () => {
    expect(clampOpacity(-5)).toBe(0);
    expect(clampOpacity(250)).toBe(100);
    expect(clampOpacity(33.6)).toBe(34);
    expect(clampOpacity('50')).toBe(70);
    expect(clampOpacity(undefined)).toBe(70);
  });
  it('sanitizes a stored prefs blob', () => {
    expect(sanitizeYtChatPrefs({ on: true, opacity: 30 })).toEqual({ on: true, opacity: 30 });
    expect(sanitizeYtChatPrefs({ on: 'yes', opacity: -1 })).toEqual({ on: false, opacity: 0 });
    expect(sanitizeYtChatPrefs(null)).toEqual({ on: false, opacity: 70 });
    expect(sanitizeYtChatPrefs('junk')).toEqual({ on: false, opacity: 70 });
  });
  it('maps glass strength straight to alpha', () => {
    expect(glassAlpha(0)).toBe(0);
    expect(glassAlpha(100)).toBe(1);
    expect(glassAlpha(70)).toBeCloseTo(0.7);
  });
  it('loads the defaults when nothing is stored', async () => {
    await expect(loadYtChatPrefs()).resolves.toEqual({ on: false, opacity: 70 });
  });
});

/* A fake fetch answering by URL part; records every call's url, method and body. */
function fakeFetch(handler: (url: string, method: string, body: unknown) => { status: number; json: unknown }) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
    calls.push({ url, method, body });
    const answer = handler(url, method, body);
    return new Response(JSON.stringify(answer.json), { status: answer.status });
  }) as typeof fetch;
  return { f, calls };
}

const errBody = (reason: string, message = 'api said no') => ({ error: { errors: [{ reason }], message } });

describe('where the chat id comes from (the API layer)', () => {
  it("reads the id from the broadcast's snippet — the only place YouTube puts it", async () => {
    const { f, calls } = fakeFetch(() => ({ status: 200, json: { items: [{ id: 'B1', snippet: { liveChatId: 'CHAT9' } }] } }));
    await expect(youTubeLiveChatId('B1', 'tok', f)).resolves.toBe('CHAT9');
    expect(calls[0].url).toContain('part=snippet');
  });

  it('returns null for a response shaped like the old wrong read (id under contentDetails only)', async () => {
    // Regression pin for the stuck-on-"Starting…" bug: YouTube never puts the chat
    // id in contentDetails, so a resolver reading there waits forever on a live stream.
    const { f } = fakeFetch(() => ({ status: 200, json: { items: [{ id: 'B1', contentDetails: { liveChatId: 'CHAT9' } }] } }));
    await expect(youTubeLiveChatId('B1', 'tok', f)).resolves.toBeNull();
  });

  it('returns null when there is no broadcast, no snippet, or the read fails', async () => {
    const empty = fakeFetch(() => ({ status: 200, json: { items: [] } }));
    await expect(youTubeLiveChatId('B1', 'tok', empty.f)).resolves.toBeNull();
    const noSnippet = fakeFetch(() => ({ status: 200, json: { items: [{ id: 'B1' }] } }));
    await expect(youTubeLiveChatId('B1', 'tok', noSnippet.f)).resolves.toBeNull();
    const failing = fakeFetch(() => ({ status: 500, json: errBody('backendError') }));
    await expect(youTubeLiveChatId('B1', 'tok', failing.f)).resolves.toBeNull();
  });

  it("a fresh live's session carries the chat id from the creation response's snippet", async () => {
    const { f } = fakeFetch((url, method) => {
      if (url.includes('/liveBroadcasts/bind')) return { status: 200, json: {} };
      if (url.includes('/liveBroadcasts?') && method === 'POST') return { status: 200, json: { id: 'B1', snippet: { liveChatId: 'CHAT9' } } };
      if (url.includes('/liveStreams?')) {
        return { status: 200, json: { id: 'S1', cdn: { ingestionInfo: { ingestionAddress: 'rtmp://a.rtmp.youtube.com/live2', streamName: 'key-1' } } } };
      }
      throw new Error(`unexpected ${url}`);
    });
    const session = await startYouTube('tok', { title: 'A vs B', privacy: 'public' }, f);
    expect(session.id).toBe('B1');
    expect(session.liveChatId).toBe('CHAT9');
    expect(session.url).toBe('rtmp://a.rtmp.youtube.com/live2/key-1');
  });
});

describe('the chat poller', () => {
  it('resolves the chat id, merges pages, and paces itself slower than the API interval', async () => {
    const { f, calls } = fakeFetch((url, method) => {
      if (url.includes('/liveBroadcasts?')) return { status: 200, json: { items: [{ snippet: { liveChatId: 'CHAT9' } }] } };
      if (url.includes('/liveChat/messages') && method === 'GET') {
        return url.includes('pageToken=T2')
          ? { status: 200, json: { items: [item('m2', 'Babar', 'Second')], pollingIntervalMillis: 6000 } }
          : { status: 200, json: { items: [item('m1', 'Ahmed', 'First')], nextPageToken: 'T2', pollingIntervalMillis: 3000 } };
      }
      throw new Error(`unexpected ${url}`);
    });
    const chat = new YouTubeChat({ broadcastId: 'B1', getToken: () => Promise.resolve('tok'), fetch: f });
    // New comments: the responsive 10s floor, never inside YouTube's 3s/6s.
    expect(await chat.step()).toBe(10_000);
    expect(chat.status).toBe('live');
    expect(chat.getMessages().map((m) => m.id)).toEqual(['m1']);
    expect(await chat.step()).toBe(10_000);
    expect(chat.getMessages().map((m) => m.id)).toEqual(['m1', 'm2']);
    // A re-read page dedupes instead of doubling — and counts as quiet, so
    // the next poll stretches to the first quiet step.
    expect(await chat.step()).toBe(15_000);
    expect(chat.getMessages()).toHaveLength(2);
    expect(calls.filter((c) => c.url.includes('/liveBroadcasts?'))).toHaveLength(1);
    chat.stop();
  });

  it('waits quietly when the chat is not live yet, then recovers', async () => {
    let live = false;
    const { f } = fakeFetch((url) => {
      if (url.includes('/liveBroadcasts?')) return { status: 200, json: { items: [{ snippet: { liveChatId: 'CHAT9' } }] } };
      if (url.includes('/liveChat/messages')) {
        return live ? { status: 200, json: { items: [item('m1', 'A', 'hi')], pollingIntervalMillis: 5000 } } : { status: 404, json: errBody('liveChatNotFound') };
      }
      throw new Error(`unexpected ${url}`);
    });
    const chat = new YouTubeChat({ broadcastId: 'B1', getToken: () => Promise.resolve('tok'), fetch: f });
    expect(await chat.step()).toBe(WAITING_FAST_POLL_MS);
    expect(chat.status).toBe('waiting');
    live = true;
    expect(await chat.step()).toBe(10_000);
    expect(chat.status).toBe('live');
    chat.stop();
  });

  it('stretches a quiet chat up the ladder and snaps back on a new comment', async () => {
    let n = 0;
    const { f } = fakeFetch(() => {
      n += 1;
      return n <= 5
        ? { status: 200, json: { items: [], pollingIntervalMillis: 5000 } }
        : { status: 200, json: { items: [item('m1', 'A', 'hi')], pollingIntervalMillis: 5000 } };
    });
    const chat = new YouTubeChat({ broadcastId: 'B1', liveChatId: 'CHAT9', getToken: () => Promise.resolve('tok'), fetch: f });
    const delays: number[] = [];
    for (let i = 0; i < 6; i++) delays.push(await chat.step());
    expect(delays).toEqual([15_000, 20_000, 30_000, 45_000, 60_000, 10_000]);
    chat.stop();
  });

  it('doubles the backoff on repeated quota refusals and resets after a success', async () => {
    let mode: 'quota' | 'ok' = 'quota';
    const { f } = fakeFetch(() =>
      mode === 'quota'
        ? { status: 403, json: errBody('quotaExceeded') }
        : { status: 200, json: { items: [item('m1', 'A', 'hi')], pollingIntervalMillis: 5000 } },
    );
    const chat = new YouTubeChat({ broadcastId: 'B1', liveChatId: 'CHAT9', getToken: () => Promise.resolve('tok'), fetch: f });
    expect(await chat.step()).toBe(60_000);
    expect(await chat.step()).toBe(120_000);
    expect(await chat.step()).toBe(240_000);
    mode = 'ok';
    expect(await chat.step()).toBe(10_000);
    mode = 'quota';
    expect(await chat.step()).toBe(60_000);
    chat.stop();
  });

  it('stops for good when the chat has ended or is off, and backs off on quota', async () => {
    const mk = (reason: string, status: number) =>
      new YouTubeChat({
        broadcastId: 'B1',
        liveChatId: 'CHAT9',
        getToken: () => Promise.resolve('tok'),
        fetch: fakeFetch(() => ({ status, json: errBody(reason) })).f,
      });
    const ended = mk('liveChatEnded', 403);
    expect(await ended.step()).toBe(0);
    expect(ended.status).toBe('ended');
    const off = mk('liveChatDisabled', 403);
    expect(await off.step()).toBe(0);
    expect(off.status).toBe('disabled');
    const quota = mk('quotaExceeded', 403);
    expect(await quota.step()).toBe(QUOTA_POLL_MS);
    expect(quota.notice).toContain('limiting');
    quota.stop();
  });

  it('posts a reply as the channel and shows it at once, marked mine', async () => {
    const { f, calls } = fakeFetch((url, method) => {
      if (url.includes('/liveChat/messages') && method === 'POST') return { status: 200, json: item('own1', 'Moosa Channel', 'Well played!') };
      throw new Error(`unexpected ${url}`);
    });
    const chat = new YouTubeChat({ broadcastId: 'B1', liveChatId: 'CHAT9', getToken: () => Promise.resolve('tok'), fetch: f });
    await expect(chat.send('  Well played!  ')).resolves.toBeNull();
    const post = calls.find((c) => c.method === 'POST');
    expect(post?.body).toEqual({ snippet: { liveChatId: 'CHAT9', type: 'textMessageEvent', textMessageDetails: { messageText: 'Well played!' } } });
    expect(chat.getMessages()).toEqual([expect.objectContaining({ id: 'own1', mine: true })]);
    chat.stop();
  });

  it('explains a refused or impossible reply instead of swallowing it', async () => {
    const slow = new YouTubeChat({
      broadcastId: 'B1',
      liveChatId: 'CHAT9',
      getToken: () => Promise.resolve('tok'),
      fetch: fakeFetch(() => ({ status: 403, json: errBody('rateLimitExceeded', 'slow down') })).f,
    });
    await expect(slow.send('hello')).resolves.toContain('Too fast');
    slow.stop();

    const notReady = new YouTubeChat({ broadcastId: 'B1', getToken: () => Promise.resolve('tok'), fetch: fakeFetch(() => ({ status: 200, json: {} })).f });
    await expect(notReady.send('hello')).resolves.toContain('not ready');
    await expect(notReady.send('   ')).resolves.toContain('Type a message');
    await expect(notReady.send('x'.repeat(201))).resolves.toContain('200');
  });

  it('drops a poll that lands after stop', async () => {
    let release: ((r: Response) => void) | undefined;
    const f = (() =>
      new Promise<Response>((resolve) => {
        release = resolve;
      })) as unknown as typeof fetch;
    const chat = new YouTubeChat({ broadcastId: 'B1', liveChatId: 'CHAT9', getToken: () => Promise.resolve('tok'), fetch: f });
    chat.start();
    const stepping = chat.step();
    chat.stop();
    release?.(new Response(JSON.stringify({ items: [item('m1', 'A', 'late')] }), { status: 200 }));
    await stepping;
    expect(chat.getMessages()).toEqual([]);
    expect(chat.status).toBe('idle');
  });
});

describe('chat failure honesty (FAISAL 2026-12-10/11)', () => {
  it('a bare empty-body 404 is shown as an error with its status, never as calm waiting', async () => {
    // This is the exact response the wrong-endpoint bug produced. The panel
    // must say so instead of "Starting…" forever.
    const { f } = fakeFetch(() => ({ status: 404, json: {} }));
    const chat = new YouTubeChat({ broadcastId: 'B1', liveChatId: 'CHAT9', getToken: () => Promise.resolve('tok'), fetch: f });
    await chat.step();
    expect(chat.status).toBe('error');
    expect(chat.notice).toContain('404');
    chat.stop();
  });

  it('waiting shows the concrete reason once it drags on (no chat id from broadcast)', async () => {
    const { f } = fakeFetch(() => ({ status: 200, json: { items: [{ id: 'B1', snippet: {} }] } }));
    const chat = new YouTubeChat({ broadcastId: 'B1', getToken: () => Promise.resolve('tok'), fetch: f });
    for (let i = 0; i < 4; i++) await chat.step();
    expect(chat.status).toBe('waiting');
    expect(chat.notice).toContain('not given a chat id');
    chat.stop();
  });

  it('three unclassified failures forget a stale chat id and re-resolve, reason still shown', async () => {
    const { f, calls } = fakeFetch((url) => {
      if (url.includes('/liveBroadcasts?')) return { status: 200, json: { items: [{ snippet: { liveChatId: 'CHAT9' } }] } };
      return { status: 500, json: errBody('backendError') };
    });
    const chat = new YouTubeChat({ broadcastId: 'B1', liveChatId: 'STALE', getToken: () => Promise.resolve('tok'), fetch: f });
    await chat.step();
    await chat.step();
    expect(await chat.step()).toBe(WAITING_FAST_POLL_MS);
    expect(chat.status).toBe('error');
    expect(chat.notice).toContain('500');
    await chat.step();
    expect(calls.some((c) => c.url.includes('/liveBroadcasts?'))).toBe(true);
    chat.stop();
  });
});

describe('chat audit fixes (2026-12-14)', () => {
  it('parses the insert response (textMessageDetails, no displayMessage/author)', () => {
    const m = parseChatMessage({ id: 'm1', snippet: { type: 'textMessageEvent', textMessageDetails: { messageText: 'Well played!' } } });
    expect(m?.text).toBe('Well played!');
  });

  it('forces a fresh token after a 401 instead of reusing the dead cached one', async () => {
    const forced: Array<boolean | undefined> = [];
    let calls = 0;
    const { f } = fakeFetch(() => {
      calls += 1;
      return calls === 1
        ? { status: 401, json: errBody('authError') }
        : { status: 200, json: { items: [], pollingIntervalMillis: 5000 } };
    });
    const chat = new YouTubeChat({
      broadcastId: 'B1',
      liveChatId: 'CHAT9',
      getToken: (force) => { forced.push(force); return Promise.resolve('tok'); },
      fetch: f,
    });
    // 2026-12-19: the refresh+retry happens in the SAME poll, so no
    // "sign-in expired" error flashes between comment pages.
    await chat.step();
    expect(chat.status).toBe('live');
    expect(chat.notice).toBeNull();
    expect(forced).toEqual([false, true]);
    chat.stop();
  });
});

describe('comments, then an error, then comments again (FAISAL 2026-12-19)', () => {
  it('a transient network failure after comments keeps Live, no error line, then recovers', async () => {
    let mode: 'ok' | 'down' = 'ok';
    let n = 0;
    const { f } = fakeFetch(() => {
      if (mode === 'down') throw new Error('network down');
      n += 1;
      return { status: 200, json: { items: [item(`m${String(n)}`, 'A', 'hi')], pollingIntervalMillis: 5000 } };
    });
    const chat = new YouTubeChat({ broadcastId: 'B1', liveChatId: 'CHAT9', getToken: () => Promise.resolve('tok'), fetch: f });
    await chat.step();
    expect(chat.status).toBe('live');
    mode = 'down';
    expect(await chat.step()).toBeLessThanOrEqual(15_000);
    expect(chat.status).toBe('live');
    expect(chat.notice).toBeNull();
    expect(chat.getMessages()).toHaveLength(1);
    mode = 'ok';
    await chat.step();
    expect(chat.status).toBe('live');
    expect(chat.getMessages()).toHaveLength(2);
    chat.stop();
  });

  it('a persistent failure after comments is shown truthfully on the third try', async () => {
    let down = false;
    const { f } = fakeFetch(() => {
      if (down) throw new Error('network down');
      return { status: 200, json: { items: [item('m1', 'A', 'hi')], pollingIntervalMillis: 5000 } };
    });
    const chat = new YouTubeChat({ broadcastId: 'B1', liveChatId: 'CHAT9', getToken: () => Promise.resolve('tok'), fetch: f });
    await chat.step();
    down = true;
    await chat.step();
    await chat.step();
    expect(chat.status).toBe('live');
    await chat.step();
    expect(chat.status).toBe('error');
    expect(chat.notice).toContain('Could not reach YouTube');
    chat.stop();
  });

  it('a momentary liveChatNotFound after comments does not drop the panel to Starting', async () => {
    let mode: 'ok' | 'gone' = 'ok';
    const { f } = fakeFetch(() =>
      mode === 'ok'
        ? { status: 200, json: { items: [item('m1', 'A', 'hi')], pollingIntervalMillis: 5000 } }
        : { status: 404, json: errBody('liveChatNotFound') },
    );
    const chat = new YouTubeChat({ broadcastId: 'B1', liveChatId: 'CHAT9', getToken: () => Promise.resolve('tok'), fetch: f });
    await chat.step();
    mode = 'gone';
    await chat.step();
    expect(chat.status).toBe('live');
    expect(chat.notice).toBeNull();
    mode = 'ok';
    await chat.step();
    expect(chat.status).toBe('live');
    chat.stop();
  });
});
