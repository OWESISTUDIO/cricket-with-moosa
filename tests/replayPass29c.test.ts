/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 29C (JS UI): sweeping the neighbours of Pass 28C's locks found
 * the same shapes one surface over. ScoringPanel only debounced balls:
 * a double tap on a batter/bowler pick, Strike, Super Over or End
 * innings sent the event twice during the first await, Undo twice
 * undid two balls, Redo bypassed send and recorded the ball twice —
 * and a refused remote undo still offered Redo for a ball still on
 * the score. Voice-off/undo stopped only TTS, so queued recorded
 * clips kept speaking. The match More sheet's rows (and header Back /
 * Live camera) double-pushed/popped through the closing animation,
 * with a second End-match dialog behind them. Directory detail's
 * Follow read stale prefs (the list star already claimed) and its
 * live rows double-pushed; viewer squad rows had the stale-pref
 * shape too. LiveSetup's Close/Privacy stayed live during an OAuth
 * connect/remove. BroadcastControls' manual Refresh raced its own
 * 15 s tick with no unmount guard. CreateSheet Continue double-pushed
 * through the closing sheet, ShareImages Close unmounted the shot
 * refs mid-capture, and the poster family + Videos kept Back live
 * while a capture/share/delete was in flight.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('pass 29C JS UI', () => {
  it('one scoring action in flight across send/undo/redo; redo only after a landed undo', () => {
    const t = read('src/scoring/ScoringPanel.tsx');
    expect(t).toContain('const actingRef = useRef(false);');
    const sendAt = t.indexOf('const send = async (event: MatchEvent, confirmed = false): Promise<boolean> => {'); // 41C landed-report
    expect(t.indexOf('if (actingRef.current) return false;', sendAt)).toBeGreaterThan(sendAt);
    expect(t.indexOf('actingRef.current = true;', sendAt)).toBeLessThan(t.indexOf('await act.record(event)', sendAt));
    expect(t).toContain('const undoOnce = async () => {');
    // Stale pin (35C stamp joined the line; updated in 41C sweep).
    // 42C/44C superseded: the offer arms its length + exact context.
    expect(t).toContain('undoneAtLength.current = match.events.length - 1; undoneAtContext.current =');
    expect(t).toContain('const redoOnce = async () => {');
    expect(t).toContain('undoneAtLength.current = -1; undoneAtContext.current = null; setUndone(null);');
    expect(t.match(/onPress=\{\(\) => void undoOnce\(\)\}/g)).toHaveLength(2);
    expect(t.match(/onPress=\{\(\) => void redoOnce\(\)\}/g)).toHaveLength(2);
    // The old unclaimed handlers are gone.
    expect(t).not.toContain('setMessage(await act.undo())');
    expect(t).not.toContain('if (ev) setMessage(await act.record(ev))');
    // One End-innings confirm at a time, on both pad layouts.
    expect(t).toContain('const askEndInnings = () => {');
    expect(t).toContain("{ text: 'Cancel', style: 'cancel', onPress: cancel }"); // 31C settled dialog
    expect(t.match(/onPress=\{askEndInnings\}/g)).toHaveLength(2);
    expect(t.match(/Alert\.alert\('End innings\?'/g)).toHaveLength(1);
    // Stale pin (35C busy claim replaced the Button claim; 41C sweep).
    expect(t).toContain('void Share.share({ message: summaryText(state, liveUrl(match.liveCode), match.events) })');
  });

  it('voice off and undo silence the queued recorded clips, not only TTS', () => {
    const v = read('src/scoring/Voice.tsx');
    expect(v).toContain('let voiceGeneration = 0;');
    expect(v.match(/voiceGeneration\+\+;/g)).toHaveLength(2);
    expect(v).toContain('const generation = voiceGeneration;');
    expect(v.match(/if \(generation !== voiceGeneration\) return;/g)).toHaveLength(2);
  });

  it('match header and More sheet share one nav claim; one End-match dialog', () => {
    const m = read('src/app/match/[id].tsx');
    expect(m).toContain('const claimNav = useOpenClaim();');
    // 43C superseded: peek before either claim is consumed.
    expect(m).toContain('if (!claimNav.peek()) return; if (!claimBack()) return; claimNav(); if (router.canGoBack()) router.back(); else router.replace(\'/\');');
    expect(m).toContain('if (claimNav()) router.push(`/camera/${match.setup.id}`)');
    expect(m).toContain('if (!claimNav()) return;\n                          setMoreOpen(false);');
    expect(m).toContain('if (!claimNav()) return; setMoreOpen(false); router.push(\'/voice\' as never);');
    const endAt = m.indexOf('const endMatch = () => {');
    expect(m.indexOf('endingRef.current = true;', endAt)).toBeLessThan(m.indexOf('Alert.alert', endAt));
    expect(m).toContain("{ text: 'Cancel', style: 'cancel', onPress: cancel }"); // 31C settled dialog
  });

  it('directory detail follow claims; live rows push once; squad pick claims', () => {
    const d = read('src/app/directory/[code].tsx');
    expect(d).toContain('const followBusyRef = useRef(false);');
    const at = d.indexOf('const toggleFollow = async () => {');
    expect(d.indexOf('followBusyRef.current = true;', at)).toBeLessThan(d.indexOf('await setFollowTournament', at));
    expect(d).toContain('disabled={followBusy}');
    expect(d).toContain('onPress={() => { if (claimOpen()) router.push(`/live/${liveCode}` as never); }}');
    expect(d).not.toContain('onPress={() => router.push(`/live/${liveCode}` as never)}');
    const v = read('src/app/viewer/team.tsx');
    expect(v).toContain('const nameBusyRef = useRef(false);');
    expect(v).toContain('onPress={() => void pickMyName(name)}');
  });

  it('LiveSetup locks Close and Privacy during account connect/remove', () => {
    const t = read('src/camera/LiveSetup.tsx');
    // 33C: Close also stamps the Back claim.
    expect(t).toContain('accessibilityLabel="Close" disabled={saving || !!busy} onPress={() => { markBack(); onClose(); }}');
    expect(t).toContain("if (!savingRef.current && !busyRef.current && claimOpen()) router.push('/privacy')"); // claim added 34C, busy first
  });

  it('BroadcastControls catalog refresh is one at a time, tick and manual alike', () => {
    const t = read('src/team/BroadcastControls.tsx');
    expect(t).toContain('const refreshingRef = useRef(false);');
    expect(t).toContain('if (!refreshCatalog || refreshingRef.current) return;');
    expect(t).toContain('const timer = setInterval(refreshAds, 15000);');
    expect(t).toContain('accessibilityLabel="Refresh ads" onPress={refreshAds}');
    expect(t).toContain('if (!mountedRef.current) return;');
  });

  it('CreateSheet Continue and ShareImages Close claim through closing/busy', () => {
    const c = read('src/ui/CreateSheet.tsx');
    expect(c).toContain('const wentRef = useRef(false);');
    const goAt = c.indexOf('const go = () => {');
    expect(c.indexOf('if (wentRef.current) return;', goAt)).toBeGreaterThan(goAt);
    expect(c.indexOf('wentRef.current = true;', goAt)).toBeLessThan(c.indexOf('router.push', goAt));
    const s = read('src/scoring/ShareImage.tsx');
    expect(s).toContain('onRequestClose={() => { if (!busyRef.current) { markBack(); onClose(); } }}'); // stamp added 34C
    expect(s).toContain('accessibilityLabel="Close" disabled={busy} onPress={() => { markBack(); onClose(); }}');
  });

  it('poster family and Videos lock Back while busy', () => {
    for (const f of [
      'src/app/poster/[id].tsx',
      'src/app/tournament-poster/[id].tsx',
      'src/app/fixtures-poster/[id].tsx',
      'src/app/team-sheet/[id].tsx',
      'src/app/player-card/[name].tsx',
      'src/app/viewer/card.tsx',
      'src/app/videos.tsx',
    ]) {
      const t = read(f);
      expect(t, f).toContain('const goBack = () => { if (busyRef.current) return;');
      expect(t, f).toMatch(/accessibilityLabel="Back" hitSlop=\{10\} disabled=\{!?!?busy\} onPress=\{goBack\}/);
    }
  });
});
