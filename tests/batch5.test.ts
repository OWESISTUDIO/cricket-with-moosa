import { readFileSync, existsSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { parseTrialState, resolveTrialState, trialStateWire } from '../src/pro/trial';
import { facebookTargets, revokeFacebookPermissions, chunkFbTargets, type FbTarget } from '../src/accounts/facebookApi';
import { AccountError, accountText, googleSignInDetail } from '../src/accounts/errors';
import worker, { __setFetchForTests, __resetRateLimitForTests, type TokenEnv } from '../backend/token-service/worker';

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const DEVICE = 'AB12-CD34-EF';
const START = Date.UTC(2026, 11, 15, 10, 0, 0);

describe('45 Pro admin early publish cannot wipe live config', () => {
  it('publish/pause blocked until live config loaded or both relays confirm none', () => {
    const html = src('tools/pro-admin/index.html');
    expect(html).toContain('liveConfigReady');
    expect(html).toContain('SUBACK');
    // Guard inside the handlers, not only disabled buttons.
    expect(html).toMatch(/quickPauseResume[\s\S]{0,400}liveConfigReady\(\)/);
    expect(html).toMatch(/btn-publish[\s\S]{0,600}liveConfigReady\(\)/);
    expect(html).toContain('Live settings abhi load ho rahi hain');
  });
  it('editor typed before load is merged, paused list preserved (union)', () => {
    const html = src('tools/pro-admin/index.html');
    expect(html).toContain('mergeEditorWithLive');
  });
});

describe('47 trial reset wins over installed phone cache', () => {
  it('tombstone with newer epoch beats the old cached start', () => {
    const old = parseTrialState(JSON.stringify({ v: 1, device: DEVICE, startedAt: START }), DEVICE, START);
    const tomb = parseTrialState(JSON.stringify({ v: 1, device: DEVICE, resetAt: START + 1000, epoch: START + 1000 }), DEVICE, START + 2000);
    expect(old?.record?.startedAt).toBe(START);
    expect(tomb?.record).toBeNull();
    const resolved = resolveTrialState([old, tomb]);
    expect(resolved?.record).toBeNull();
    expect(resolved?.epoch).toBe(START + 1000);
  });
  it('a fresh start after reset (higher epoch) wins; earliest in same epoch still wins', () => {
    const tomb = parseTrialState(JSON.stringify({ v: 1, device: DEVICE, resetAt: START, epoch: START }), DEVICE, START);
    const fresh = parseTrialState(JSON.stringify({ v: 1, device: DEVICE, startedAt: START + 5000, epoch: START + 1 }), DEVICE, START + 6000);
    const laterSameEpoch = parseTrialState(JSON.stringify({ v: 1, device: DEVICE, startedAt: START + 9000, epoch: START + 1 }), DEVICE, START + 10_000);
    expect(resolveTrialState([tomb, laterSameEpoch, fresh])?.record?.startedAt).toBe(START + 5000);
  });
  it('end (expired start, bumped epoch) also beats cache; wire round-trips', () => {
    const end = { device: DEVICE, epoch: START + 5, record: { device: DEVICE, startedAt: START - 3 * 24 * 3600_000, epoch: START + 5 } };
    const parsed = parseTrialState(trialStateWire(end), DEVICE, START + 10);
    expect(parsed?.record?.startedAt).toBe(START - 3 * 24 * 3600_000);
    expect(parsed?.epoch).toBe(START + 5);
  });
  it('trial-admin publishes epoch tombstone, not an empty clear', () => {
    const js = src('tools/trial-admin/trial.js');
    expect(js).toContain('resetAt');
    expect(js).toContain('epoch');
    expect(js).not.toContain("publish(topic, '')");
  });
  it('app sync/start resolve by epoch and never republish a superseded cache', () => {
    const t = src('src/pro/trial.ts');
    expect(t).toContain('resolveTrialState');
    expect(t).not.toContain('earliestTrial([remote.record, cached])');
  });
});

describe('49 privacy truthful + terms linked', () => {
  it('privacy covers chat read/reply, camera/mic, MQTT, trial code, Pro codes', () => {
    const p = src('src/app/privacy.tsx').toLowerCase();
    for (const word of ['comments', 'reply', 'camera', 'microphone', 'relay', 'trial', 'pro', 'phone code']) {
      expect(p).toContain(word);
    }
    expect(p).not.toContain('does not read');
    expect(src('src/ui/legalLinks.ts')).toContain('https://owesistudio.github.io/cricket-live/privacy/');
    expect(src('src/app/privacy.tsx')).toContain('PRIVACY_URL');
  });
  it('terms screen exists and settings links privacy + terms (both roles)', () => {
    expect(existsSync(new URL('../src/app/terms.tsx', import.meta.url))).toBe(true);
    const s = src('src/app/settings.tsx');
    expect(s.match(/\/terms/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(src('src/ui/legalLinks.ts')).toContain('https://owesistudio.github.io/cricket-live/terms/');
    expect(src('src/app/terms.tsx')).toContain('TERMS_URL');
  });
});

describe('50 web assets bundled + publish check', () => {
  it('stadium + 12 logos are required from code and a dist checker exists', () => {
    const logos = src('src/team/defaultLogos.ts');
    expect(logos.match(/logo-default-/g)?.length).toBe(12);
    expect(src('src/app/index.tsx')).toContain('stadium-blue.jpg');
    expect(existsSync(new URL('../tools/check-web-assets.mjs', import.meta.url))).toBe(true);
    const check = src('tools/check-web-assets.mjs');
    expect(check).toContain('stadium-blue');
    expect(check).toContain('logo-default-');
  });
});

describe('52 Facebook disconnect revokes + many Pages', () => {
  it('revoke calls DELETE /me/permissions best-effort', async () => {
    const calls: { url: string; method?: string }[] = [];
    const f = (async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method });
      return new Response(JSON.stringify({ success: true }));
    }) as typeof fetch;
    await revokeFacebookPermissions('utok', f);
    expect(calls[0]?.method).toBe('DELETE');
    expect(calls[0]?.url).toContain('/me/permissions');
    const auth = src('src/accounts/auth.ts');
    expect(auth).toContain('revokeFacebookPermissions');
  });
  it('pages paginate and dedupe; one bad page does not fail connect', async () => {
    const answers: unknown[] = [
      { id: 'U1', name: 'Moosa' },
      { data: [{ id: 'P1', name: 'One', access_token: 't1' }, { id: 'P2', name: 'NoToken' }], paging: { next: 'https://graph.facebook.com/v22.0/me/accounts?after=x' } },
      { data: [{ id: 'P1', name: 'One again', access_token: 't1b' }, { id: 'P3', name: 'Three', access_token: 't3' }] },
      { data: [] },
    ];
    const f = (async () => new Response(JSON.stringify(answers.shift()))) as typeof fetch;
    const { targets, pagesError } = await facebookTargets('utok', f);
    expect(pagesError).toBeNull();
    expect(targets.map((t) => t.id)).toEqual(['P1', 'P3', 'U1']);
  });
  it('targets chunk under secure-store size and reassemble in order', () => {
    const many: FbTarget[] = Array.from({ length: 80 }, (_, i) => ({
      id: `P${i}`, name: `Page number ${i} with a longish name`, kind: 'page' as const, token: 'x'.repeat(220),
    }));
    const chunks = chunkFbTargets(many);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(new TextEncoder().encode(c).length).toBeLessThanOrEqual(1800);
    const back = chunks.flatMap((c) => JSON.parse(c) as FbTarget[]);
    expect(back.map((t) => t.id)).toEqual(many.map((t) => t.id));
    expect(src('src/accounts/auth.ts')).toContain('chunkFbTargets');
  });
});

describe('53/56 small phone + large font', () => {
  it('My Teams name wraps to two lines with room', () => {
    const t = src('src/app/teams.tsx');
    expect(t).toMatch(/team\.name[\s\S]{0,200}numberOfLines=\{2\}|numberOfLines=\{2\}[\s\S]{0,200}team\.name/);
    expect(t).toContain('maxFontSizeMultiplier');
  });
  it('home tiles, nav tab and filter pills shrink/wrap instead of truncating', () => {
    expect(src('src/app/index.tsx')).toContain('maxFontSizeMultiplier');
    expect(src('src/ui/Nav.tsx')).toContain('maxFontSizeMultiplier');
    expect(src('src/ui/Nav.tsx')).toContain('adjustsFontSizeToFit');
    expect(src('src/app/matches.tsx')).toContain('flexWrap');
    expect(src('src/app/tournaments/index.tsx')).toContain('flexWrap');
  });
});

describe('54 match create error is shown', () => {
  it('create() catches and shows a plain message above the footer', () => {
    const n = src('src/app/new.tsx');
    expect(n).toContain('Match nahi ban saka');
    expect(n).toMatch(/catch[\s\S]{0,300}setError/);
  });
});

describe('55 highlights inside the match only', () => {
  it('no Highlights entry on My Matches; the match menu opens its highlights', () => {
    expect(src('src/app/matches.tsx')).not.toContain("'/highlights'");
    expect(src('src/app/match/[id].tsx')).toContain("'/highlights/[id]'");
  });
});

describe('9 Google sign-in real reason', () => {
  it('developer/SHA error, network, play services and cancel read plainly', () => {
    expect(googleSignInDetail({ code: '10', message: 'DEVELOPER_ERROR' })).toContain('SHA');
    expect(accountText('YouTube', new AccountError('signin', googleSignInDetail({ code: '10' })))).toContain('SHA');
    expect(accountText('YouTube', new AccountError('signin', googleSignInDetail({ code: '7' })))).toContain('internet');
    expect(accountText('YouTube', new AccountError('signin', googleSignInDetail({ code: '2' })))).toContain('Play services');
    expect(src('src/accounts/auth.ts')).toContain('googleSignInDetail');
  });
});

describe('8/10 token service hardening (not deployed)', () => {
  const env = (): TokenEnv => ({
    META_APP_ID: 'app', META_APP_SECRET: 'secret', GOOGLE_WEB_CLIENT_ID: 'web', GOOGLE_CLIENT_SECRET: 'gsecret',
    TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
    VAULT: { idFromName: (n: string) => n, get: () => ({ fetch: async () => new Response('{}') }) },
  });
  it('secrets go in POST bodies, never in provider URLs', async () => {
    __resetRateLimitForTests();
    const seen: { url: string; method?: string; body: string }[] = [];
    __setFetchForTests((async (url: string, init?: RequestInit) => {
      seen.push({ url, method: init?.method, body: String(init?.body ?? '') });
      if (url.includes('/oauth/access_token')) return new Response(JSON.stringify({ access_token: 'longtok', expires_in: 1000 }));
      if (url.includes('/me/accounts')) return new Response(JSON.stringify({ data: [{ id: 'P1', name: 'Club', access_token: 'ptok' }] }));
      if (url.includes('/me/permissions')) return new Response(JSON.stringify({ data: [] }));
      return new Response(JSON.stringify({ id: 'U1', name: 'Moosa' }));
    }) as typeof fetch);
    const r = await worker.fetch(new Request('https://tokens.example/v1/facebook/exchange', {
      method: 'POST', headers: { 'cf-connecting-ip': '1.2.3.4' }, body: JSON.stringify({ shortLivedToken: 'shorttok' }),
    }), env());
    expect(r.status).toBe(200);
    for (const call of seen) {
      expect(call.url).not.toContain('secret');
      expect(call.url).not.toContain('shorttok');
      expect(call.url).not.toContain('longtok');
      expect(call.method).toBe('POST');
    }
    expect(seen[0]?.body).toContain('fb_exchange_token=shorttok');
  });
  it('rate limit returns 429 after the burst allowance', async () => {
    __resetRateLimitForTests();
    __setFetchForTests((async () => new Response('{}')) as typeof fetch);
    let last = 0;
    for (let i = 0; i < 40; i++) {
      const r = await worker.fetch(new Request('https://tokens.example/v1/facebook/exchange', {
        method: 'POST', headers: { 'cf-connecting-ip': '5.6.7.8' }, body: JSON.stringify({ shortLivedToken: 'x' }),
      }), env());
      last = r.status;
    }
    expect(last).toBe(429);
  });
  it('app token-service URL stays empty (not deployed)', () => {
    expect(src('src/accounts/config.ts')).toContain("url: ''");
  });
});
