/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 41C (JS UI): fresh permutations past 40C.
 *
 * REFUSED SEND RESET THE WICKET SHEET: send() silently refused on the
 * bounce stamp / in-flight claim (a remote ball stamps the clock
 * while the sheet is open) or answered a problem, but WicketSheet
 * reset kind/out/runs/fielder after ANY await — the retry recorded
 * bowled/striker instead of the run-out/non-striker still on screen
 * a moment before. send() now reports whether the event landed and
 * the sheet resets only then. The End-innings confirm rides the
 * same hole harder: a remote stamp landing while the dialog sat
 * open silently swallowed the deliberate confirm (dialog closed,
 * innings running, nothing said). The confirm bypasses the bounce
 * (picker/share mount absorbs cover the swap) and a refusal by the
 * in-flight claim now says so.
 *
 * STALE SHEET CHOICES: backing out of the wicket/extra sheet kept
 * its picks armed for the next opening (run-out/non-striker, no-ball
 * runs to byes) with no tap choosing them. Both sheets reset on
 * every opening; a refused send keeps the sheet open, so no reset
 * fires there.
 *
 * GRIDKEY inputs, continued: 40C keyed other matches by
 * innings/result, but the form sub-line derives from their batters —
 * a same-length edit there or a ball in another live match adds or
 * removes a sub-line and shifts the candidate grid. The
 * head-to-head/matchup/rain bars above the pad likewise appear and
 * wrap on team names, the current bowler, the pair's record and a
 * revised target, pushing the pad down unstamped. All join the key.
 * PickOpeners' roster key gains names/team names (a rename wrapping
 * the subtitle or a picked chip shifts its grid, ids unchanged).
 *
 * TILE-SET SHIFT: BroadcastControls' graphic tiles derive from
 * match state (striker out removes Batter/Form/Profile, over end
 * removes Bowler, result replaces the set), its ad rows from the
 * camera catalog, and its header error/note lines push everything
 * down — Replay/Break slate/ad rows slid under taps aimed at the
 * old spot, guarded only by the mount stamp. The layout inputs
 * stamp the same 400 ms absorb. The camera graphics sheet is the
 * same shape inside a modal: its absorb re-arms (absorbKey) when
 * the tile/ad/poll layout shifts while it is open — which also
 * eats the second tap after an ad trash delete slides the next
 * ad's trash into the spot.
 *
 * INSTANT-DELETE lists: voice-clip trash and team-player remove
 * delete with no confirm, so a double tap deleted the row that
 * slid up into the spot too. One shared 400 ms stamp per list.
 *
 * Stale pin updated: replayPass40c (rosterKey exact string).
 *
 * Dispositioned, no change: RecordButton long prepare/stop (busy
 * held across both flips, stamps land with the flip); poll long
 * start (initiation + ack stamps, 38C); web relay Cancel/Save
 * fallthrough (centre overlay, no dangerous control under the
 * spot; Save stamps the live claim); hardware-back bypassing busy
 * locks (acknowledged pattern, Videos — completions are the guard,
 * a beforeRemove sweep is a bigger change than this lane's fixes);
 * graphic/ad Show-Hide toggles flipping back (the control working);
 * teams/new Add/Save swap (draft cleared, second tap only errors).
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('pass 41C JS UI', () => {
  it('send reports landing, and the wicket sheet resets only then', () => {
    const panel = read('src/scoring/ScoringPanel.tsx');
    expect(panel).toContain('const send = async (event: MatchEvent, confirmed = false): Promise<boolean> => {');
    expect(panel).toContain('if (actingRef.current) return false;');
    expect(panel).toContain('if (!confirmed && now - lastBallAt.current < 400) return false;');
    // 42C: a problem also un-stamps the bounce so the retry is not eaten.
    expect(panel).toContain('lastBallAt.current = Date.now() - 400;');
    expect(panel).toContain('const sent = await onSend({ type:');
    expect(panel).toContain('if (sent) {');
    // No unconditional reset after the await any more.
    expect(panel).not.toContain('          await onSend({ type:');
  });

  it('the End-innings confirm cannot be silently swallowed', () => {
    const panel = read('src/scoring/ScoringPanel.tsx');
    expect(panel).toContain("send({ type: 'end-innings', reason: 'declared' }, true)");
    expect(panel).toContain("if (!sent) setMessage('The innings did not end — tap End innings again.');");
  });

  it('wicket and extra sheets start fresh on every opening', () => {
    const panel = read('src/scoring/ScoringPanel.tsx');
    const wicket = panel.slice(panel.indexOf('function WicketSheet'));
    expect(wicket).toContain('const [prevOpen, setPrevOpen] = useState(open);');
    expect(wicket).toContain("setKind('bowled');");
    const extra = panel.slice(panel.indexOf('function ExtraSheet'), panel.indexOf('function WicketSheet'));
    expect(extra).toContain('const [prevExtra, setPrevExtra] = useState(extra);');
    expect(extra).toContain("setFrom('bat');");
    expect(extra).toContain("setWicket('none');");
  });

  it('gridKey carries form-line and above-pad bar inputs', () => {
    const panel = read('src/scoring/ScoringPanel.tsx');
    const key = panel.slice(panel.indexOf('const gridKey'), panel.indexOf('useEffect(() => { lastBallAt.current = Date.now(); }, [gridKey]);'));
    expect(key).toContain('inn.bowler');
    expect(key).toContain('JSON.stringify(h2h)');
    expect(key).toContain('pairNow.m.balls');
    expect(key).toContain('state.setup.targetOverride');
    expect(key).toContain('b.runs');
    expect(key).toContain('t.name');
    // 40C's derived inputs stay.
    expect(key).toContain('inn.lastOverBowler');
    expect(key).toContain('otherStates.map');
  });

  it('the openers roster key carries names, not just ids', () => {
    const panel = read('src/scoring/ScoringPanel.tsx');
    const openers = panel.slice(panel.indexOf('function PickOpeners'));
    expect(openers).toContain('batting.map((p) => `${p.id}:${p.name}`)');
    expect(openers).toContain('state.setup.teams[inn.batting].name');
  });

  it('BroadcastControls absorbs tile-set and header shifts', () => {
    const bc = read('src/team/BroadcastControls.tsx');
    expect(bc).toContain('const shiftedAt = useRef(0);');
    expect(bc).toContain('const absorbed = () => Date.now() - Math.max(mountedAt.current, shiftedAt.current) < 400;');
    expect(bc).toContain('useEffect(() => { shiftedAt.current = Date.now(); }, [layoutKey]);');
    const key = bc.slice(bc.indexOf('const layoutKey'), bc.indexOf('useEffect(() => { shiftedAt.current'));
    expect(key).toContain('remoteGraphics.map((g) => `${g.slot}${g.available ? \'\' : \'!\'}`)');
    expect(key).toContain('catalog?.ads');
    expect(key).toContain('error?.text');
    expect(key).toContain('replayNote?.at');
    // Every guard reads the combined absorb, not mount alone.
    expect(bc).not.toContain('Date.now() - mountedAt.current < 400');
    expect(bc).not.toContain('Date.now() - mountedAt.current >= 400');
  });

  it('the camera graphics sheet re-arms its absorb on layout shift', () => {
    const cam = read('src/camera/CameraStudio.tsx');
    expect(cam).toContain('absorbKey={`${graphicSlotsFor(state).map((g) => `${g.slot}${g.available ? \'\' : \'!\'}`)');
    // 42C: ad names join the key (a rename wraps its row).
    expect(cam).toContain('adsState.ads.map((a) => `${a.id}:${a.kind}:${a.name}`)');
    expect(cam).toContain('<OpenAbsorb key={absorbKey} open={visible} />');
  });

  it('instant-delete lists stamp against the shifted-up row', () => {
    const voice = read('src/app/voice.tsx');
    expect(voice).toContain('const lastDeleteAt = useRef(0);');
    expect(voice).toContain('if (Date.now() - lastDeleteAt.current < 400) return; lastDeleteAt.current = Date.now(); Alert.alert(');
    expect(voice).toContain("style:'destructive',onPress:()=>removeLine(k,uri)");
    const teams = read('src/app/teams/new.tsx');
    expect(teams).toContain('const lastRemoveAt = useRef(0);');
    const remove = teams.slice(teams.indexOf('const remove = (i: number) => {'));
    expect(remove.indexOf('Date.now() - lastRemoveAt.current < 400')).toBeLessThan(remove.indexOf('const gone = players[i];'));
  });
});
