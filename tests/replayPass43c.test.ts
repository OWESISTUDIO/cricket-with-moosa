/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 43C (JS UI): fresh permutations past 42C — stale surfaces that
 * outlive a remote event, a match/code swap, or their own dialog.
 *
 * SHEET/DIALOG STALENESS: an open extra/wicket sheet stayed
 * confirmable after a remote ball/undo/swap/end-of-over (the extra
 * sheet names no player, so nothing showed the context changed);
 * any event-count move now closes it, while a refused local send
 * (no count move) keeps its choices. The End-innings and End-match
 * dialogs could sit open across a remote end/result and their
 * confirm then ended the NEXT innings / abandoned a finished match
 * (end-innings is always engine-valid); both refuse visibly when
 * the count moved since the dialog opened. A measured speed also
 * outlived its innings (end-innings/super-over move no ball count)
 * and attached to the next innings' first ball.
 *
 * LAYOUT SHIFTS: the panel's message/persist bars insert above
 * Undo/Strike/End, pushing them down (or pulling End into Undo's
 * spot when they clear) unstamped; a separate shift stamp guards
 * only those rows so the pad/sheet retry 42C freed stays free. The
 * match screen's note line shifts the whole pad — it rides in as
 * shiftKey and stamps the bounce clock. Edit-match ball rows shift
 * when a remote ball inserts at the top of the newest-first list
 * (or the note bar inserts); row taps absorb for 400 ms. Camera
 * sheet absorbKeys missed the kit-clash line, replay label, feed
 * quality and Camera-2 identity rows.
 *
 * MATCH/CODE SWAP: ScoringPanel/BroadcastControls/CameraStudio were
 * unkeyed, so a reused screen carried the old match's Redo ball,
 * sheet, speed and armed graphic/ad picks into the new match (same
 * event count = 42C's clear never fired). Keyed by match/code now.
 * Edit-match kept the old match's overs draft/note/open editor, and
 * a plain ball event is identical across matches, so 42C's
 * same-ball check could pass on the new match. Reset on id change;
 * the editor also refuses when an earlier-ball edit changed who
 * faced the ball while its own event stayed identical.
 *
 * CLAIM REFUSALS: Settings' update claim released synchronously on
 * the no-checksum path (Home/ViewerHome held theirs since 36C), so
 * a double tap opened the browser twice. The match screen's Back
 * claimed the global Back claim before the per-screen nav claim
 * could refuse (and Join the same shape) — a refused Back ate the
 * claim and the retry was dead for a second though nothing
 * happened. Both peek before either claim is consumed.
 *
 * INSTANT DELETE, continued: the camera graphics sheet's ad trash
 * slid the next ad's trash into the spot (42C poll/team shape).
 *
 * Dispositioned, no change: hardware-back busy bypass (42C's
 * flagged residual stands); split Redo bar covering Undo/Strike/End
 * until a ball/redo (visible, pad live, not a silent kill);
 * graphic/ad toggle double-taps flipping back (the control
 * working); poll custom-form text surviving a remote poll (the
 * host's own draft, preserved on purpose).
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('pass 43C JS UI', () => {
  it('an open scoring sheet closes when a remote event moves the count', () => {
    const panel = read('src/scoring/ScoringPanel.tsx');
    expect(panel).toContain('if (match.events.length !== sheetAtLength.current && sheetRef.current) setSheet(null);');
    expect(panel).toContain('sheetAtLength.current = match.events.length;');
  });

  it('a measured speed dies with its innings, not just its ball count', () => {
    const panel = read('src/scoring/ScoringPanel.tsx');
    expect(panel).toContain('const speedAtInnings = useRef(-1);');
    expect(panel).toContain('state.innings.length !== speedAtInnings.current');
    expect(panel).toContain('speedAtInnings.current = state.innings.length; setPendingSpeed(v);');
  });

  it('stale End-innings / End-match confirms refuse instead of ending the next innings', () => {
    const panel = read('src/scoring/ScoringPanel.tsx');
    expect(panel).toContain('const askedAtLength = match.events.length;');
    // 44C superseded: same-length edits added a context compare beside the count.
    expect(panel).toContain('if (sheetAtLength.current !== askedAtLength || sheetContextRef.current !== askedContext)');
    expect(panel).toContain("setMessage('The score changed on another phone — check it, then tap End innings again.');");
    const match = read('src/app/match/[id].tsx');
    expect(match).toContain('const askedAtLength = match.events.length;');
    expect(match).toContain('if (eventsLengthRef.current !== askedAtLength || eventsContextRef.current !== askedContext)');
    expect(match).toContain("setNote('The score changed on another phone — check it, then tap End match again.');");
  });

  it('message/persist bars and the host note stamp the rows they shift', () => {
    const panel = read('src/scoring/ScoringPanel.tsx');
    expect(panel).toContain('useEffect(() => { layoutShiftAt.current = Date.now(); }, [message, storeError]);'); // issue 42 publish error joins the bar
    expect(panel.match(/layoutShiftAt\.current < 400/g)?.length).toBeGreaterThanOrEqual(3);
    expect(panel).toContain("if (shiftKey !== undefined) lastBallAt.current = Date.now();");
    const match = read('src/app/match/[id].tsx');
    expect(match).toContain("shiftKey={note ?? ''}");
  });

  it('panels are keyed by match/code so armed state cannot cross matches', () => {
    const match = read('src/app/match/[id].tsx');
    expect(match).toContain('<ScoringPanel key={`${match.setup.id}-');
    const remote = read('src/app/remote/[code].tsx');
    expect(remote).toContain('<CameraStudio key={code ?? \'\'}');
    expect(remote).toContain('<ScoringPanel key={`${code ?? \'\'}-');
    expect(remote).toContain("<RemoteDesk key={'desk-'+code}");
    const owner = read('src/team/OwnerLivePanel.tsx');
    expect(owner).toContain('key={matchId}\n        sections={sections}');
  });

  it('edit-match resets on id change, stamps row shifts, and checks the batter', () => {
    const edit = read('src/app/edit/[id].tsx');
    expect(edit).toContain('if (shownId !== id)');
    expect(edit).toContain('setEditing(null);');
    expect(edit).toContain('rowsShiftedAt.current = Date.now(); }, [match?.events.length, note]);');
    expect(edit).toContain('if (Date.now() - rowsShiftedAt.current < 400) return; setEditing(');
    expect(edit).toContain('nowBatter !== editing.batter');
    expect(edit).toContain('key={`${match.setup.id}-${editing.index}`}');
  });

  it('settings update claim holds a second like Home (36C neighbour)', () => {
    const settings = read('src/app/settings.tsx');
    expect(settings.match(/setTimeout\(\(\) => \{ updateBusyRef\.current = false; \}, 1000\);/g)).toHaveLength(2);
    expect(settings).not.toContain('updateBusyRef.current = false;\n    }');
  });

  it('a refused Back consumes neither claim (peek before claiming)', () => {
    const cards = read('src/ui/MatchCards.tsx');
    expect(cards).toContain('claim.peek = () => Date.now() - lastOpenRef.current >= 1000;');
    const match = read('src/app/match/[id].tsx');
    expect(match).toContain('if (!claimNav.peek()) return; if (!claimBack()) return; claimNav();');
    const join = read('src/app/join.tsx');
    expect(join).toContain('if (wentRef.current) return; if (!claimBack()) return; if (claimNav()) { if (router.canGoBack()) router.back();');
  });

  it('ad trash stamps against the shifted-up ad; camera absorb keys carry clash/feed rows', () => {
    const cam = read('src/camera/CameraStudio.tsx');
    expect(cam).toContain('const lastAdRemoveAt = useRef(0);');
    expect(cam).toContain('if (Date.now() - lastAdRemoveAt.current < 400) return; lastAdRemoveAt.current = Date.now(); removeBroadcastAd(ad.id);');
    expect(cam).toContain("model.clashAdjusted ? 'clash' : ''");
    expect(cam).toContain('${feedQualityState}');
    expect(cam).toContain("isSecondCamera ? 'second' : ''");
  });
});
