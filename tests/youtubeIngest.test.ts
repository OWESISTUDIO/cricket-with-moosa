import { describe, expect, it } from 'vitest';
import { checkIngest } from '../src/accounts/ingest';

describe('YouTube publication separate from RTMP and viewer count', () => {
  for (const [life, incoming, health, expected] of [
    ['live','active','good','live'],
    ['live','active','ok','live'],
    ['live','active','noData','unknown'],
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
  it('never treats a quota error as proof of an offline feed', async () => {
    await expect(checkIngest('current','token',new AbortController().signal,
      async () => new Response('',{status:403}))).rejects.toThrow('403');
  });
});
