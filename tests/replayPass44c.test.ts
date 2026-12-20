/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 44C (JS UI): fresh permutations past 43C — identity keying of
 * the screens themselves, same-length context moves, and the auto
 * speed path 42C/43C's pendingSpeed fixes never reached.
 *
 * IDENTITY KEYING: 43C keyed the panels INSIDE the match/remote
 * screens, but every param screen itself was unkeyed, so a param swap
 * (replace / deep link reusing the route) carried the previous
 * identity's state in: the owner camera route's whole studio (armed
 * graphic/ad, scoring sheet), the match screen's open More/QR/OBS/
 * team sheets (End match acting on the new match), the toss coin's
 * winner/choice, the players roster draft (Save writing match A's
 * names into B), the team wizard's draft (Save overwriting team B),
 * the directory page (old tournament's table/follow under the new
 * code), the live viewer's embed start + slow flag, and every other
 * param screen's note/busy/tab. Each route now keys its inner screen
 * by its param (player by name+match, poster by id+kind).
 *
 * TOSS: `acted` recorded the startMatch stamp, so a toss recorded on
 * another phone while this screen sat open never redirected and
 * Proceed overwrote it. The redirect checks every update; only the
 * start stamp is once-per-match, and our own Proceed does not
 * double-replace.
 *
 * AUTO SPEED: the suggestion store is global and untagged — it
 * outlived a remote ball, an innings end and a match swap inside its
 * fresh minute and attached to the following delivery (pendingSpeed
 * cleared on all three since 42C/43C; the auto path had no clear at
 * all, and SpeedTimer's Use armed it after a remote ball). It is now
 * tagged match|balls|innings at both sources and attaches / is
 * offered only on an exact context match. Residual: a remote
 * suggestion delayed past the next ball tags the count at arrival —
 * the wire carries no count, so that permutation needs a protocol
 * field (flagged, not half-built).
 *
 * SAME-LENGTH CONTEXT: the scoring sheet, End-innings/End-match
 * dialogs and the Redo bar all keyed staleness on event COUNT. A
 * remote edit-ball rewrites in place: the sheet stayed confirmable
 * (fielder pick pointing at a removed player), the dialogs ended a
 * score they were never asked over, Redo re-recorded the pre-edit
 * ball onto the edited score. All compare the exact event list (the
 * sheet also rosters + crease/bowler); a refused local send moves
 * none of it, so choices/offers survive the retry. PickOpeners'
 * picks likewise survived their player being removed from the
 * roster remotely.
 *
 * AD PICK TRUTH: BroadcastControls' optimistic adPick overrode the
 * catalog forever — the camera turning the ad off never showed, and
 * the tap meant to turn it back on sent "off". A catalog.active
 * change now clears the override (the switches' pattern).
 *
 * SHIFT STAMPS: the SpeedTimer block grows/shrinks above the pad as
 * a measurement lands (gridKey never carried auto state); the match
 * More sheet's row set shifts when the first remote ball removes the
 * Schedule row; the camera graphics sheet missed the active-ad /
 * sponsor-bug sub-line shift. All stamp/re-arm absorb now.
 *
 * Dispositioned, no change: hardware-back busy bypass (42C/43C
 * residual stands); graphic/bug/ticker local picks with no catalog
 * truth to sync against (needs a protocol field, like the delayed
 * speed); poll start eaten silently inside the 1 s end stamp (retry
 * lands, nothing permanently killed).
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('pass 44C JS UI', () => {
  it('every param screen keys its inner screen by its route param', () => {
    const keyed: [string, string][] = [
      ['src/app/camera/[id].tsx', "return <Camera key={params.id ?? ''} />;"],
      ['src/app/directory/[code].tsx', "return <DirectoryTournament key={params.code ?? ''} />;"],
      ['src/app/fixtures-poster/[id].tsx', "return <FixturesPosterScreen key={params.id ?? ''} />;"],
      ['src/app/highlights/[id].tsx', "return <HighlightsScreen key={params.id ?? ''} />;"],
      ['src/app/live/[code].tsx', "return <LiveViewer key={params.code ?? ''} />;"],
      ['src/app/match/[id].tsx', "return <Scoring key={params.id ?? ''} />;"],
      ['src/app/player-card/[name].tsx', "return <PlayerCardScreen key={params.name ?? ''} />;"],
      ['src/app/players/[id].tsx', "return <Players key={params.id ?? ''} />;"],
      ['src/app/scorecard/[id].tsx', "return <Scorecard key={params.id ?? ''} />;"],
      ['src/app/team-sheet/[id].tsx', "return <TeamSheetScreen key={params.id ?? ''} />;"],
      ['src/app/teams/[id].tsx', "return <TeamDetail key={params.id ?? ''} />;"],
      ['src/app/toss/[id].tsx', "return <TossScreen key={params.id ?? ''} />;"],
      ['src/app/tournament-poster/[id].tsx', "return <TournamentPosterScreen key={params.id ?? ''} />;"],
      ['src/app/tournaments/[id].tsx', "return <TournamentPage key={params.id ?? ''} />;"],
      ['src/app/teams/new.tsx', "return <TeamWizard key={params.id ?? ''} />;"],
      ['src/app/player/[name].tsx', "return <Player key={`${params.name ?? ''}|${params.match ?? ''}`} />;"],
      ['src/app/poster/[id].tsx', "return <MatchPoster key={`${params.id ?? ''}|${params.kind ?? ''}`} />;"],
    ];
    for (const [file, pin] of keyed) expect(read(file), file).toContain(pin);
    // The owner live panel's edit modal/note are keyed too (43C keyed
    // only the BroadcastControls inside it).
    expect(read('src/app/match/[id].tsx')).toContain('<OwnerLivePanel key={match.setup.id}');
  });

  it('a remote toss redirects instead of being overwritten by Proceed', () => {
    const toss = read('src/app/toss/[id].tsx');
    expect(toss).not.toContain('if (!match || acted.current === match.setup.id) return;');
    expect(toss).toContain('if (proceedingRef.current) return;');
    expect(toss).toContain('if (match.startedAt == null && acted.current !== match.setup.id)');
  });

  it('auto speed is tagged by delivery context and only attaches on a match', () => {
    const auto = read('src/live/autoSpeed.ts');
    expect(auto).toContain('context?: string');
    expect(auto).toContain('...(context ? { context } : {})');
    const cam = read('src/camera/CameraStudio.tsx');
    // 2026-12-18 disposition: background measure every ball — the
    // context is the measured job's own (match|balls|innings), and the
    // speed attaches to that ball, not the next scored one.
    expect(cam).toContain('const speedContextOf = (job: SpeedJob) => `${match.setup.id}|${String(job.balls)}|${String(job.innings)}`;');
    expect(cam).toContain('suggestAutoSpeed(speedKmh, band, Date.now(), speedContextOf(job), { key: job.key, applied: true });');
    const host = read('src/team/host.ts');
    expect(host).toContain('speedKeyStillMatches(ballKey, id, m.events, ballIndex)');
    const panel = read('src/scoring/ScoringPanel.tsx');
    expect(panel).toContain('const speedContext = `${match.setup.id}|${String(ballCount)}|${String(state.innings.length)}`;');
    // Next-ball attach removed 2026-12-18 (background attach to the measured ball).
    expect(panel).not.toContain('auto.context === speedContext && now - auto.at');
    expect(panel).toContain('<SpeedTimer key={speedNonce} context={speedContext}');
    const timer = read('src/scoring/SpeedTimer.tsx');
    expect(timer).toContain("if (auto.status !== 'measured' || auto.context !== context || auto.applied) return;");
    expect(timer).toContain("auto.context === context && auto.confidence === 'high'");
    expect(timer).toContain("auto.context === context && auto.confidence === 'medium'");
  });

  it('sheet, end dialogs and Redo refuse same-length context moves', () => {
    const panel = read('src/scoring/ScoringPanel.tsx');
    expect(panel).toContain('const sheetContext = `${match.setup.id}|${JSON.stringify(match.events)}|');
    expect(panel).toContain('if (sheetContextRef.current !== sheetContext && sheetRef.current) setSheet(null);');
    expect(panel).toContain('const askedContext = sheetContextRef.current;');
    expect(panel).toContain('sheetContextRef.current !== askedContext');
    expect(panel).toContain('const undoneAtContext = useRef<string | null>(null);');
    expect(panel).toContain('undoneAtContext.current = `${match.setup.id}|${JSON.stringify(match.events.slice(0, -1))}`;');
    expect(panel).toContain('}, [match.events, match.setup.id, ballCount]);');
    const match = read('src/app/match/[id].tsx');
    expect(match).toContain('const askedContext = eventsContextRef.current;');
    expect(match).toContain('eventsContextRef.current !== askedContext');
  });

  it('openers picks die when their player leaves the roster', () => {
    const panel = read('src/scoring/ScoringPanel.tsx');
    expect(panel).toContain('!batting.some((p) => p.id === striker)');
    expect(panel).toContain('if (bowler && !bowling.some((p) => p.id === bowler)) setBowler(\'\');');
  });

  it('the optimistic ad pick yields when the catalog truth moves', () => {
    const bc = read('src/team/BroadcastControls.tsx');
    expect(bc).toContain('const catalogActiveRef = useRef(catalog?.active);');
    expect(bc).toContain('if (catalog?.active !== catalogActiveRef.current) {');
    expect(bc).toContain('setAdPick(undefined);');
  });

  it('speed block, More rows and bug sub-line shifts stamp absorb', () => {
    const panel = read('src/scoring/ScoringPanel.tsx');
    expect(panel).toContain('const autoSpeedKey = `${autoSpeed.status}|');
    expect(panel).toContain('useEffect(() => { lastBallAt.current = Date.now(); }, [autoSpeedKey]);');
    const match = read('src/app/match/[id].tsx');
    expect(match).toContain("<OpenAbsorb key={`${match.events.some((e) => e.type === 'ball') ? 'ball' : ''}|${match.liveSession?.yt ? 'yt' : ''}|${state.result ? 'result' : ''}|${voice.on ? 'voice' : ''}`} open={moreOpen} />");
    const cam = read('src/camera/CameraStudio.tsx');
    expect(cam).toContain("|${adsState.activeAdId ?? ''}|${adsState.sponsorBugAdId ?? ''}|${mirror ? mirrorState ?? 'on' : ''}`}>");
  });
});
