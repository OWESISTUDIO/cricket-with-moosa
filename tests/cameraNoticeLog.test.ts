import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

const disk = new Map<string, string>();
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (k: string) => Promise.resolve(disk.get(k) ?? null),
    setItem: (k: string, v: string) => { disk.set(k, v); return Promise.resolve(); },
    removeItem: (k: string) => { disk.delete(k); return Promise.resolve(); },
  },
}));
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));

import { cameraNotice } from '@/camera/cameraNotice';
import { appendLog, capLog, formatLog, loadMatchLog, logFileName, logMatchNotice, MATCH_LOG_MAX, parseLog } from '@/store/matchErrorLog';
import { DEFAULT_CONFIG } from '@/pro/publicConfig';

describe('camera notice pill (FAISAL 2026-12-20: no big error on camera)', () => {
  it('the two screenshot errors become short pills', () => {
    const rec = cameraNotice('Recording failed (camera preview is not ready) — this part will not be available for replay or highlights. Check the live status separately.');
    expect(rec).toEqual({ kind: 'error', pill: 'Recording ruk gayi', ms: 6000 });
    const mirror = cameraNotice('Mirror live ruk gaya hai — dobara jodne ki koshish ho rahi hai.');
    expect(mirror.pill).toBe('Mirror jud raha hai…');
    expect(mirror.kind).toBe('error');
  });

  it('guidance is info, live-ended is success, both auto-hide sooner', () => {
    expect(cameraNotice('Instant replay off hai — owner ke phone par on karen.')).toMatchObject({ kind: 'info', ms: 4000 });
    expect(cameraNotice('Live band ho gaya hai.')).toMatchObject({ kind: 'success', pill: 'Live band ho gaya', ms: 4000 });
    expect(cameraNotice('Mirror jud raha hai. Source picture check karen.').kind).toBe('info');
  });

  it('unknown long messages are cut to one short line', () => {
    const n = cameraNotice('Something very long happened on the destination and the operator should check many things in detail');
    expect(n.pill.length).toBeLessThanOrEqual(45);
    expect(n.pill.endsWith('…')).toBe(true);
  });

  it('camera surfaces render the pill, not the big Tap-to-close card', () => {
    const studio = readFileSync('src/camera/CameraStudio.tsx', 'utf8');
    expect(studio).not.toContain('Tap to close');
    expect(studio).toContain('cameraNotice(message)');
    expect(studio).toContain('logMatchNotice(match.setup.id');
    expect(studio).toContain('Match error log');
    const web = readFileSync('src/camera/CameraStudio.web.tsx', 'utf8');
    expect(web).toContain('cameraNotice(full).pill');
    expect(web).toContain('logMatchNotice(match.setup.id');
    expect(web).not.toContain("backgroundColor: 'rgba(194,65,45,0.92)'");
  });
});

describe('per-match error log file', () => {
  it('append dedupes a retry loop and caps the log', () => {
    const e = { at: 1000, kind: 'error' as const, text: 'boom' };
    expect(appendLog([e], { ...e, at: 2000 })).toHaveLength(1);
    expect(appendLog([e], { ...e, at: 100_000 })).toHaveLength(2);
    const many = Array.from({ length: MATCH_LOG_MAX + 5 }, (_, i) => ({ at: i, kind: 'error' as const, text: `e${i}` }));
    expect(capLog(many)).toHaveLength(MATCH_LOG_MAX);
    expect(capLog(many)[0]?.text).toBe('e5');
  });

  it('parse survives junk; format is a readable .log body', () => {
    expect(parseLog(null)).toEqual([]);
    expect(parseLog('not json')).toEqual([]);
    expect(parseLog('[{"at":1,"text":"x"},{"bad":true}]')).toEqual([{ at: 1, kind: 'error', text: 'x' }]);
    const body = formatLog('A vs B', [{ at: 0, kind: 'error', text: 'Recording failed' }]);
    expect(body).toContain('A vs B');
    expect(body).toContain('ERROR: Recording failed');
    expect(formatLog('A vs B', [])).toContain('no errors recorded');
    expect(logFileName('m/1:2')).toBe('m_1_2.log');
  });

  it('notices persist per match, separate from other matches', async () => {
    logMatchNotice('match-1', 'A vs B', 'error', 'Recording failed (preview)');
    logMatchNotice('match-1', 'A vs B', 'info', 'Mirror jud raha hai.');
    logMatchNotice('match-2', 'C vs D', 'error', 'Other match error');
    await new Promise((r) => setTimeout(r, 20));
    const one = await loadMatchLog('match-1');
    expect(one.map((e) => e.text)).toEqual(['Recording failed (preview)', 'Mirror jud raha hai.']);
    expect((await loadMatchLog('match-2')).map((e) => e.text)).toEqual(['Other match error']);
  });
});

describe('Pro price', () => {
  it('1 month is Rs 3,500, 1 year unchanged', () => {
    expect(DEFAULT_CONFIG.plans).toEqual([
      { days: 30, price: 'Rs 3,500', label: '1 month' },
      { days: 365, price: 'Rs 20,000', label: '1 year' },
    ]);
    const admin = readFileSync('tools/pro-admin/index.html', 'utf8');
    expect(admin).not.toContain('Rs 3,000');
    expect(admin).toContain('Rs 3,500');
  });
});
