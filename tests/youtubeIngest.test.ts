import { describe, expect, it } from 'vitest';
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkIngest, mergeIngest, youtubeStatusLabel, youtubeUiLive } from '../src/accounts/ingest';

describe('YouTube publication separate from RTMP and viewer count', () => {
  for (const [life, incoming, health, expected] of [
    ['live','active','good','live'],
    ['live','active','ok','live'],
    ['live','active','noData','live'],
    ['live','active','bad','bad'],
    ['ready','active','good','waiting'],
    ['live','inactive','good','inactive'],
    ['ready','ready','noData','inactive'],
    ['complete','active','good','ended'],
    ['revoked','active','good','ended'],
  ] as const) {
    it([life,incoming,health,expected].join(' '), async () => {
      const urls: string[] = [];
      const request: typeof fetch = async url => {
        urls.push(String(url));
        const item = urls.length === 1 ?
          { status:{lifeCycleStatus:life}, contentDetails:{boundStreamId:'second-innings'} } :
          { status:{streamStatus:incoming,healthStatus:{status:health}} };
        return new Response(JSON.stringify({items:[item]}));
      };
      expect(await checkIngest('current-id','token',new AbortController().signal,request)).toBe(expected);
      expect(urls[0]).toContain('id=current-id');
      if (expected==='ended') expect(urls).toHaveLength(1);
      else expect(urls[1]).toContain('id=second-innings');
    });
  }
  it('a missing broadcast is not live', async () => {
    expect(await checkIngest('old','token',new AbortController().signal,
      async () => new Response('{"items":[]}'))).toBe('unknown');
  });
  it('a live broadcast is live even when one read omits boundStreamId', async () => {
    const urls: string[] = [];
    const result = await checkIngest('live-id','token',new AbortController().signal, async url => {
      urls.push(String(url));
      return Response.json({items:[{status:{lifeCycleStatus:'live'},contentDetails:{}}]});
    });
    expect(result).toBe('live');
    expect(urls).toHaveLength(1);
  });
  it('a created/ready broadcast without a bound stream is starting, not unverified', async () => {
    for (const life of ['created','ready','testing','liveStarting']) {
      await expect(checkIngest('new-id','token',new AbortController().signal,
        async () => Response.json({items:[{status:{lifeCycleStatus:life},contentDetails:{}}]}))).resolves.toBe('waiting');
    }
  });
  it('never treats a quota error as proof of an offline feed', async () => {
    await expect(checkIngest('current','token',new AbortController().signal,
      async () => new Response('',{status:403}))).rejects.toThrow('403');
  });
});

describe('long match status recovery', () => {
  it('refreshes a rejected token once and checks the same broadcast', async () => {
    const {probeYouTube} = await import('../src/accounts/ingest');
    const calls: boolean[] = [];
    let n = 0;
    const result = await probeYouTube('inn2',async force=>{ calls.push(!!force); return 'token'; },
      new AbortController().signal,async url=>{
        n++;
        if (n === 1) return new Response('',{status:401});
        if (n === 2) expect(String(url)).toContain('id=inn2');
        const item = n===2 ? {status:{lifeCycleStatus:'live'},contentDetails:{boundStreamId:'bound2'}}
          : {status:{streamStatus:'active',healthStatus:{status:'good'}}};
        return Response.json({items:[item]});
      });
    expect(calls).toEqual([false,true]);
    expect(result).toBe('live');
  });
  it('does not refresh repeatedly on failures or reuse an aborted request',async()=>{
    const {probeYouTube} = await import('../src/accounts/ingest');
    const c = new AbortController();
    let hits = 0;
    const run = () => probeYouTube('x',async()=>'',c.signal,async()=>{ hits++;return new Response('',{status:401}); });
    expect(await run()).toBe('unknown');
    c.abort();
    expect(await run()).toBe('unknown');
    expect(hits).toBe(2);
  });
});


describe('normal live does not become an unverified error (FAISAL, 2026-12-19)', () => {
  it('stream-key and joined-camera lives show sending while RTMP is live', () => {
    const state = { nativeLive: true, broadcastId: null, ingest: 'checking' as const };
    expect(youtubeUiLive(state)).toBe(true);
    expect(youtubeStatusLabel(state)).toBe('YT sending');
  });
  it('account live with a pending/failed status read still shows sending', () => {
    for (const ingest of ['checking','unknown'] as const) {
      const state = { nativeLive: true, broadcastId: 'B1', ingest };
      expect(youtubeUiLive(state)).toBe(true);
      expect(youtubeStatusLabel(state)).toBe('YT sending');
    }
  });
  it('definite YouTube problems still stop the UI claiming live', () => {
    for (const ingest of ['waiting','inactive','bad','ended'] as const) {
      expect(youtubeUiLive({ nativeLive: true, broadcastId: 'B1', ingest })).toBe(false);
    }
    expect(youtubeStatusLabel({ nativeLive: true, broadcastId: 'B1', ingest: 'inactive' })).toBe('YT no input');
    expect(youtubeStatusLabel({ nativeLive: true, broadcastId: 'B1', ingest: 'bad' })).toBe('YT poor feed');
  });
  it('a transient unknown/checking read never erases confirmed live', () => {
    expect(mergeIngest('live','unknown')).toBe('live');
    expect(mergeIngest('live','checking')).toBe('live');
    expect(mergeIngest('live','inactive')).toBe('inactive');
    expect(mergeIngest('live','ended')).toBe('ended');
  });
  it('every status surface uses the shared rule and none shows YT unverified', () => {
    const read = (path: string) => readFileSync(join(__dirname, '..', path), 'utf8');
    const studio = read('src/camera/CameraStudio.tsx');
    expect(studio).toContain('const youtubeConfirmed = youtubeUiLive(youtubeUi);');
    expect(studio).toContain('const youtubeLabel = youtubeStatusLabel(youtubeUi);');
    expect(studio).toContain('setIngest((previous) => mergeIngest(previous, checked));');
    for (const path of [
      'src/camera/CameraStudio.tsx',
      'src/camera/CameraStudio.web.tsx',
      'src/camera/ScoringSplit.tsx',
      'src/team/BroadcastControls.tsx',
      'src/team/RemoteDesk.tsx',
      'src/team/OwnerLivePanel.tsx',
      'src/app/remote/[code].tsx',
    ]) expect(read(path)).not.toContain('YT unverified');
  });
});
