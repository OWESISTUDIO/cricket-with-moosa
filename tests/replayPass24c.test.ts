/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 24C (JS UI): Pass 23 guarded the fixture card, poll vote, team
 * logo picker and Start Now. Sweeping the neighbouring surfaces found:
 * the TOURNAMENT logo picker still unguarded (two pickers; Create/Remove
 * racing the pick; denied/failed silent), LiveSetup Remove racing
 * Reconnect/Save (AccountsCard already claimed, this sheet did not) and
 * YouTube-Account-with-nothing-connected saving fine, the join code
 * boxes overflowing a 360pt phone, and the scheduled-match card
 * double-pushing its toss/match screen (poster cross included).
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('pass 24C JS UI', () => {
  it('tournament logo picker claims once and blocks Create/Remove mid-pick', () => {
    const t = read('src/app/tournaments/new.tsx');
    expect(t).toContain('const pickingLogoRef = useRef(false);');
    expect(t).toContain('if (pickingLogoRef.current || busyRef.current) return;\n    pickingLogoRef.current = true;');
    expect(t).toContain('if (busyRef.current || pickingLogoRef.current) return;');
    expect(t).toContain("disabled={pickingLogo || busy} onPress={() => void pickLogo()}");
    expect(t).toContain('disabled={busy || pickingLogo}');
    expect(t).toContain("res.reason === 'denied'");
    expect(t).not.toContain('const res = await pickTeamLogo();\n                if (res.ok) setLogo(res.uri);');
  });

  it('LiveSetup remove shares the connect claim; save waits; YT account needs a connection', () => {
    const s = read('src/camera/LiveSetup.tsx');
    expect(s).toContain('const removeYouTube = async () => {\n    if (busyRef.current || savingRef.current) return;');
    expect(s).toContain('const removeFacebook = async () => {\n    if (busyRef.current || savingRef.current) return;');
    expect(s).toContain("setNote('Wait for the account change to finish, then Save.');");
    expect(s).toContain("if (p.youtube === 'account' && ytLoaded && !ytEmail) {");
    expect(s).toContain('if (!accountTouchedRef.current) setYtEmail(email);');
    expect(s).not.toContain('disconnectYouTube().then(');
    expect(s).not.toContain('disconnectFacebook().then(');
  });

  it('join code boxes fit narrow phones', () => {
    const j = read('src/app/join.tsx');
    expect(j).toContain('useWindowDimensions');
    expect(j).toContain('box(i, box6,');
    expect(j).toContain('box(i + 6, box10,');
    expect(j).not.toContain('box(i, 46, 20)');
    expect(j).not.toContain('box(i + 6, 30, 15)');
    for (const w of [320, 360, 390]) {
      const available = Math.min(w, 720) - 40;
      const box6 = Math.max(28, Math.min(46, Math.floor((available - 9 * 5) / 6)));
      const box10 = Math.max(18, Math.min(30, Math.floor((available - 5 * 9) / 10)));
      expect(box6 * 6 + 9 * 5).toBeLessThanOrEqual(available);
      expect(box10 * 10 + 5 * 9).toBeLessThanOrEqual(available);
    }
  });

  it('scheduled card and its poster share one open claim', () => {
    const m = read('src/ui/MatchCards.tsx');
    expect(m).toContain('const lastOpenRef = useRef(0);');
    expect(m).toContain('onPress={() => { if (!claimOpen()) return; void startMatch(m.setup.id);');
    expect(m).toContain('onPress={() => { if (claimOpen()) router.push(`/poster/${m.setup.id}?kind=upcoming`); }}');
  });
});
