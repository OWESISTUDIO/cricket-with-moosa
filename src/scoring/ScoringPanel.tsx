import { Ionicons } from '@expo/vector-icons';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Modal, Platform, Pressable, ScrollView, Share, Vibration, View, type ViewStyle } from 'react-native';
import { markBack } from '@/ui/backClaim';
import { Text, TextInput } from '@/ui/Text';
import { parScore } from '@/engine/dls';
import { batsmanForm, formLine, headToHead, matchup, matchupLine, type Matchup } from '@/engine/history';
import { summaryText } from '@/engine/summary';
import { liveUrl } from '@/live/links';
import type { DismissalKind, Extra, MatchEvent, MatchState, NoBallRunsFrom, PlayerId } from '@/engine/types';
import { clearAutoSpeed, useAutoSpeed, useAutoSpeedEnabled } from '@/live/autoSpeed';
import { record, stateOf, undo, useMatches, usePersistError, usePublishError, type StoredMatch } from '@/store/matches';
import { Button, Choice, Label } from '@/ui/kit';
import { RUN_OUT_RUNS, buildExtraBall, extraRunOptions, extraWicketOptions, undoMessageFor, type ExtraWicket } from './padOptions';
import { ResultCard } from './ResultCard';
import { SpeedTimer } from './SpeedTimer';
import { radius, space, useColors, type Colors } from '@/ui/tokens';

const DISMISSALS: { value: DismissalKind; label: string }[] = [
  { value: 'bowled', label: 'Bowled' },
  { value: 'caught', label: 'Caught' },
  { value: 'lbw', label: 'LBW' },
  { value: 'runout', label: 'Run out' },
  { value: 'stumped', label: 'Stumped' },
  { value: 'hitwicket', label: 'Hit wicket' },
  { value: 'retired', label: 'Retired out' },
];

type Sheet = { kind: 'extra'; extra: Extra } | { kind: 'wicket' } | null;

/**
 * One tap to send the score on WhatsApp: the same text summary the match
 * screen's share sheet sends (scores, result, live link), through the same
 * share sheet — shown at the innings break and at the result, the two moments
 * anyone actually wants to send it.
 */
function ShareScoreButton({ match, state }: { match: StoredMatch; state: MatchState }) {
  // One share sheet at a time (35C): this was the last unclaimed share —
  // a double tap opened two sheets, like every other share before its claim.
  const busyRef = useRef(false);
  // Mount absorb (36C): this button swaps in where the pad was at the
  // innings break / result, so the second tap of a ball double tap
  // opened the share sheet unasked.
  // Infinity until the mount effect stamps it (37C): 0 read as "long
  // ago", so a tap landing before the effect flushed passed the guard.
  const mountedAt = useRef(Number.POSITIVE_INFINITY);
  useEffect(() => { mountedAt.current = Date.now(); }, []);
  return (
    <Button
      title="Share score on WhatsApp"
      tone="secondary"
      icon={<Ionicons name="logo-whatsapp" size={18} color="#1E7A4C" />}
      onPress={() => {
        if (busyRef.current || Date.now() - mountedAt.current < 400) return;
        busyRef.current = true;
        void Share.share({ message: summaryText(state, liveUrl(match.liveCode), match.events) }).then(
          () => { busyRef.current = false; },
          () => { busyRef.current = false; },
        );
      }}
    />
  );
}

/**
 * Everything the scorer touches: who comes in, the keypad, extras, wickets, undo. Used on the
 * scoring screen and on top of the camera, so both behave exactly the same.
 */
/** Where a scored ball goes: this phone's match (the default), or the owner's phone over the net. */
export interface ScoreActions {
  record: (event: MatchEvent) => Promise<string | null>;
  undo: () => Promise<string | null>;
}

/**
 * Perf caches for the history lines (head-to-head, pair record, form,
 * the bounce-guard key's other-matches part). All keyed by object
 * identity — a stored match object is replaced on every change to it,
 * so identity is exactly "did this actually change": a ball in the
 * match being scored leaves every other match object untouched and
 * none of these recompute. Module-level WeakMaps, like the store's
 * stateOf cache; entries die with the objects they key on.
 */
const matchTokens = new WeakMap<StoredMatch, number>();
let nextMatchToken = 1;
function tokenOf(m: StoredMatch): number {
  let token = matchTokens.get(m);
  if (token === undefined) {
    token = nextMatchToken++;
    matchTokens.set(m, token);
  }
  return token;
}

/** otherStates arrays by the token key of the matches they came from (bounded; a miss just recomputes). */
const otherStatesCache = new Map<string, MatchState[]>();

interface HistoryCache {
  pair: Map<string, Matchup | null>;
  form: Map<string, string>;
}
const historyCaches = new WeakMap<MatchState[], HistoryCache>();
function historyCacheFor(states: MatchState[]): HistoryCache {
  let cache = historyCaches.get(states);
  if (!cache) {
    cache = { pair: new Map(), form: new Map() };
    historyCaches.set(states, cache);
  }
  return cache;
}

/** The bounce-guard key's other-matches hash, per otherStates identity. */
const otherGridKeys = new WeakMap<MatchState[], string>();

export function ScoringPanel({ match, state, compact, actions, allowEndInnings, split, cameraOpen, floatPickers, shiftKey }: { match: StoredMatch; state: MatchState; compact?: boolean; actions?: ScoreActions; allowEndInnings?: boolean; split?: boolean; cameraOpen?: boolean; floatPickers?: boolean; shiftKey?: string }) {
  const act: ScoreActions = actions ?? {
    record: (event) => record(match.setup.id, event),
    undo: async () => {
      await undo(match.setup.id);
      return null;
    },
  };
  const c = useColors();
  const [sheet, setSheet] = useState<Sheet>(null);
  const [message, setMessage] = useState<string | null>(null);
  // Stays on screen until a later save succeeds: the last ball may not be on this phone.
  const persistError = usePersistError();
  // Issue 42: live score not reaching viewers must say so here.
  const publishError = usePublishError();
  const storeError = persistError || publishError;
  // The ball just undone, so a stray tap on Undo can be put back in one touch.
  const [undone, setUndone] = useState<MatchEvent | null>(null);
  // Speed measured for the next ball (SpeedTimer) — attached to it when recorded, then cleared.
  const [pendingSpeed, setPendingSpeed] = useState<number | null>(null);
  // Bumps when a ball is recorded, so the timer remounts fresh for the next ball.
  const [speedNonce, setSpeedNonce] = useState(0);
  // 42C: Redo and the measured speed belong to the exact moment they
  // were armed. A remote ball/undo after a local undo left the Redo
  // bar offering to re-record a ball that was no longer "the last
  // ball undone" on top of the remote one; a remote ball likewise
  // left a measured speed armed to attach to the FOLLOWING delivery.
  // Both clear when the event/ball count moves from the armed point
  // (a local send clears them itself; these effects only catch the
  // other phone). -1 = nothing armed.
  const undoneAtLength = useRef(-1);
  // 44C: the Redo offer's context is the exact post-undo event list,
  // not just its length — a same-length remote edit while the bar sat
  // up left Redo re-recording the pre-edit ball onto the edited score.
  const undoneAtContext = useRef<string | null>(null);
  const speedAtBalls = useRef(-1);
  const names = useMemo(
    () => new Map(match.setup.teams.flatMap((t) => t.players.map((p) => [p.id, p.name] as const))),
    [match.setup.teams],
  );
  const name = (p: PlayerId | null) => (p ? (names.get(p) ?? '?') : '—');
  // History from the OTHER matches on this phone: the head-to-head line
  // (item 27) and each incoming batter's recent form (item 28). On a phone
  // without the history both simply stay empty and nothing extra shows.
  const allMatches = useMatches();
  // Identity-stable states of the OTHER matches: a ball in THIS match
  // replaces the store map and the sorted array, but not the other
  // match objects — history must not be rescanned for it. The token
  // key names the other match objects in order; while it is unchanged
  // the same otherStates array comes back, and a ball, edit or delete
  // in another match replaces that object (new token) and moves it —
  // exactly when history answers can change.
  const otherCandidates = allMatches.filter((m) => m.setup.id !== match.setup.id);
  const othersKey = otherCandidates.map(tokenOf).join(',');
  const otherStates = useMemo(() => {
    const cached = otherStatesCache.get(othersKey);
    if (cached) return cached;
    const states = [...otherCandidates].sort((a, b) => a.createdAt - b.createdAt).map(stateOf);
    if (otherStatesCache.size >= 8) otherStatesCache.clear();
    otherStatesCache.set(othersKey, states);
    return states;
    // otherCandidates is rebuilt every render; othersKey is its identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [othersKey]);
  const team0Name = match.setup.teams[0].name;
  const team1Name = match.setup.teams[1].name;
  const h2h = useMemo(() => headToHead(team0Name, team1Name, otherStates), [team0Name, team1Name, otherStates]);
  const inn = state.current;
  // History answers that scan every stored match (the pair record, a
  // batter's form line), cached per otherStates identity: worked out
  // once per pair/batter, and again only when another match actually
  // changed — never for a ball in this match.
  const historyPair = useCallback(
    (sName: string, bName: string): Matchup | null => {
      const key = `${sName}\n${bName}`;
      const cache = historyCacheFor(otherStates).pair;
      if (!cache.has(key)) cache.set(key, matchup(sName, bName, otherStates));
      return cache.get(key) ?? null;
    },
    [otherStates],
  );
  const formSubFor = useCallback(
    (playerName: string, teamName: string): string => {
      const key = `${teamName}\n${playerName}`;
      const cache = historyCacheFor(otherStates).form;
      if (!cache.has(key)) cache.set(key, formLine(batsmanForm(playerName, teamName, otherStates)));
      return cache.get(key) ?? '';
    },
    [otherStates],
  );
  // The live pair's all-time matchup (item 37): striker vs the current bowler,
  // across every stored match including this one so far. Null when they have
  // never met — nothing shows rather than a line of zeros. The history part
  // comes from the cache above; only this match's own part is recounted as
  // balls land, so the pair record still updates after every ball (and a
  // same-length edit-ball, which a length key would miss, moves it too —
  // `state` is a new object for every version of this match).
  const sName = inn.striker ? names.get(inn.striker) : undefined;
  const bName = inn.bowler ? names.get(inn.bowler) : undefined;
  const currentPair = useMemo(
    () => (sName && bName ? matchup(sName, bName, [state]) : null),
    [sName, bName, state],
  );
  const pairNow = useMemo(() => {
    if (!sName || !bName) return null;
    const past = historyPair(sName, bName);
    const balls = (past?.balls ?? 0) + (currentPair?.balls ?? 0);
    if (!balls) return null;
    const m: Matchup = {
      balls,
      runs: (past?.runs ?? 0) + (currentPair?.runs ?? 0),
      outs: (past?.outs ?? 0) + (currentPair?.outs ?? 0),
    };
    return { sName, bName, m };
  }, [sName, bName, currentPair, historyPair]);
  const batting = match.setup.teams[inn.batting];
  const bowling = match.setup.teams[inn.batting === 0 ? 1 : 0];

  // Two deliveries are always seconds apart; a second ball inside 400 ms is a thumb bouncing
  // on the key in the sun, not cricket. It is ignored so it never becomes a phantom ball.
  const lastBallAt = useRef(Number.POSITIVE_INFINITY); // until the mount stamp below (37C, see ShareScoreButton)
  // Mount absorb (35C): the pad appearing under a double tap — card tap
  // into the match screen, "Also score" on the remote screen, the camera
  // Score tool — recorded a phantom ball from the second tap. Balls in
  // the first 400 ms after the panel mounts are that bounce, not cricket.
  useEffect(() => { lastBallAt.current = Date.now(); }, []);
  // Swap absorb from ANY source (37C): the stamps above cover this
  // phone's own ball/pick, but a remote scorer's ball ending the over
  // (or their undo restoring the pad) swapped picker↔pad under a tap
  // already aimed at the old surface, with no local stamp. Every
  // needs/result/innings change re-stamps the bounce clock.
  useEffect(() => { lastBallAt.current = Date.now(); }, [inn.needs, state.result?.kind, state.innings.length]);
  // 38C: needs can stay 'batter' across a remote event (another wicket
  // / retired return while the picker is open) — the candidate grid
  // shifts under a tap aimed at the old name, with no needs change to
  // stamp. Every event-count change re-stamps; a local ball's own
  // guard already runs 400 ms, so this only extends it to the render.
  useEffect(() => { lastBallAt.current = Date.now(); }, [match.events.length]);
  // 39C: length alone missed same-length shifts of the candidate grid —
  // an edit-ball turning the last ball retired→bowled removes the
  // retired candidate with needs and length unchanged, and a roster
  // add/reorder arriving remotely shifts every row. The grid's inputs
  // (both rosters in order, the last event's record) re-stamp too; a
  // rename keeps ids and spots, so it needs no stamp.
  // 40C: the last event alone missed same-length edits to EARLIER
  // balls — retired→bowled two overs ago removes a candidate, an
  // edited previous over changes lastOverBowler — and the askStrike
  // choice appearing/disappearing shifts the grid down. The derived
  // candidate inputs (batting side, order, dismissal kinds,
  // lastOverBowler, the pair at the crease) and other matches'
  // results (the form sub-line under a name) re-stamp too.
  // 41C: 40C keyed other matches by innings/result alone, but the form
  // sub-line derives from their batters (a same-length edit there, or a
  // ball in another live match, adds/removes a sub-line and shifts the
  // grid), and the head-to-head / matchup / rain bars above the pad
  // appear and wrap on their own inputs (team names, the current
  // bowler, the pair's record, a revised target) — each appearance
  // pushed the pad down unstamped. All of those inputs join the key.
  // Perf: this key was rebuilt whole on every render, including a
  // string over every other match's rosters and batters. The other
  // matches' part is now hashed (two independent 32-bit hashes over
  // exactly the same fields) once per actual change to another match
  // and reused while they are untouched; this match's own part is
  // small and rebuilt only when its inputs move. The stamp behavior
  // is unchanged: any grid-shifting input still changes the key.
  const gridKey = useMemo(() => {
    let otherKey = otherGridKeys.get(otherStates);
    if (otherKey === undefined) {
      let h1 = 0x811c9dc5;
      let h2 = 5381;
      const feed = (text: string) => {
        for (let at = 0; at < text.length; at++) {
          const ch = text.charCodeAt(at);
          h1 = Math.imul(h1 ^ ch, 0x01000193);
          h2 = (Math.imul(h2, 33) ^ ch) | 0;
        }
      };
      for (const part of otherStates.map((s) => `${s.setup.teams.map((t) => `${t.name}:${t.players.map((p) => p.name).join(',')}`).join('|')}:${s.innings.map((i) => `${i.batting}[${i.batters.map((b) => `${b.player}:${b.runs}:${b.out ? 1 : 0}`).join(',')}]`).join(';')}:${s.result?.kind ?? ''}`)) {
        feed(part);
        feed('#');
      }
      otherKey = `${String(otherStates.length)}:${(h1 >>> 0).toString(36)}.${(h2 >>> 0).toString(36)}`;
      otherGridKeys.set(otherStates, otherKey);
    }
    return `${match.setup.teams.map((t) => `${t.name}/${t.short}:${t.players.map((p) => p.id).join(',')}`).join('|')}#${match.events.length ? JSON.stringify(match.events[match.events.length - 1]) : ''}#${inn.batting}|${inn.order.join(',')}|${inn.batters.map((b) => `${b.player}:${b.out?.kind ?? ''}`).join(',')}|${inn.lastOverBowler ?? ''}|${inn.bowler ?? ''}|${inn.striker ?? ''}|${inn.nonStriker ?? ''}#${JSON.stringify(h2h)}|${pairNow ? `${pairNow.sName}v${pairNow.bName}:${pairNow.m.balls}/${pairNow.m.runs}/${pairNow.m.outs}` : ''}|${state.setup.targetOverride ?? ''}#${otherKey}`;
  }, [match.setup.teams, match.events, inn.batting, inn.order, inn.batters, inn.lastOverBowler, inn.bowler, inn.striker, inn.nonStriker, h2h, pairNow, state.setup.targetOverride, otherStates]);
  useEffect(() => { lastBallAt.current = Date.now(); }, [gridKey]);
  const ballCount = match.events.filter((e) => e.type === 'ball').length;
  useEffect(() => {
    if (undoneAtLength.current >= 0 && match.events.length !== undoneAtLength.current) {
      undoneAtLength.current = -1;
      undoneAtContext.current = null;
      setUndone(null);
    }
    if (undoneAtContext.current !== null && undoneAtContext.current !== `${match.setup.id}|${JSON.stringify(match.events)}`) {
      undoneAtLength.current = -1;
      undoneAtContext.current = null;
      setUndone(null);
    }
    if (speedAtBalls.current >= 0 && ballCount !== speedAtBalls.current) {
      speedAtBalls.current = -1;
      setPendingSpeed(null);
    }
  }, [match.events, match.setup.id, ballCount]);
  // 43C: a measured speed also dies with its innings. End-innings
  // (local or remote) and the Super Over change no ball count, so the
  // speed stayed armed and attached to the next innings' first ball.
  const speedAtInnings = useRef(-1);
  useEffect(() => {
    if (speedAtInnings.current >= 0 && state.innings.length !== speedAtInnings.current) {
      speedAtInnings.current = -1;
      speedAtBalls.current = -1;
      setPendingSpeed(null);
    }
  }, [state.innings.length]);
  // 43C: an open extra/wicket sheet belongs to the ball it was opened
  // for. A remote event while it sat open (ball, undo, swap, end of
  // over/innings) left it confirmable against the new pair/bowler —
  // the extra sheet shows no player name at all, so nothing on it
  // said the context had changed. Any event-count move closes it;
  // a refused local send moves no count, so its choices survive.
  const sheetRef = useRef<Sheet>(null);
  useEffect(() => { sheetRef.current = sheet; }, [sheet]);
  const sheetAtLength = useRef(match.events.length);
  useEffect(() => {
    if (match.events.length !== sheetAtLength.current && sheetRef.current) setSheet(null);
    sheetAtLength.current = match.events.length;
  }, [match.events.length]);
  // 44C: length alone missed SAME-LENGTH context moves while the
  // sheet sat open — a remote edit-ball (bowler/pair/score rewritten
  // in place) or a roster rename/removal (the wicket sheet's fielder
  // pick pointing at a player no longer there) left the sheet
  // confirmable against a context it was never opened for, the
  // 39C/40C gridKey lesson on the sheet itself. The full event list,
  // rosters and crease/bowler are the sheet's context; any move
  // closes it. A refused local send moves none of it, so its choices
  // still survive the retry.
  const sheetContext = `${match.setup.id}|${JSON.stringify(match.events)}|${match.setup.teams.map((t) => t.players.map((p) => `${p.id}:${p.name}`).join(',')).join('|')}|${String(inn.batting)}|${inn.striker ?? ''}|${inn.nonStriker ?? ''}|${inn.bowler ?? ''}`;
  const sheetContextRef = useRef(sheetContext);
  useEffect(() => {
    if (sheetContextRef.current !== sheetContext && sheetRef.current) setSheet(null);
    sheetContextRef.current = sheetContext;
  }, [sheetContext]);
  // 43C: the message/persist bars sit ABOVE Undo/Strike/End, so one
  // appearing (async persist failure, a refusal) pushed those rows
  // down and one clearing pulled End up into Undo's spot — a tap
  // aimed at the old row hit its neighbour, unstamped. A separate
  // shift stamp guards only the rows below the bars: stamping
  // lastBallAt here would re-eat the pad/sheet retry 42C freed.
  const layoutShiftAt = useRef(0);
  useEffect(() => { layoutShiftAt.current = Date.now(); }, [message, storeError]);
  // 43C: a host line above the panel (the match screen's note)
  // appearing/clearing shifts the whole pad under a tap aimed at a
  // key. The host passes it as shiftKey; the bounce clock stamps.
  useEffect(() => { if (shiftKey !== undefined) lastBallAt.current = Date.now(); }, [shiftKey]);
  // 44C: the auto-speed suggestion is tagged with the delivery it was
  // measured for (match|balls|innings); it attaches / is offered only
  // while this panel is still on that exact context. Untagged or
  // stale-context suggestions never attach (a remote ball, innings
  // end or match swap inside the fresh minute used to inherit it).
  const speedContext = `${match.setup.id}|${String(ballCount)}|${String(state.innings.length)}`;
  // 44C: the SpeedTimer block above the pad grows/shrinks as a
  // measurement lands (measuring → measured/failed, Use row), pushing
  // the pad under a tap aimed at a key with no stamp — gridKey never
  // carried the auto state. Its status/confidence/switch stamp the
  // bounce clock like every other shift input.
  const autoSpeed = useAutoSpeed();
  const autoSpeedOn = useAutoSpeedEnabled();
  const autoSpeedKey = `${autoSpeed.status}|${autoSpeed.status === 'measured' ? autoSpeed.confidence : ''}|${autoSpeedOn ? 'on' : 'off'}`;
  useEffect(() => { lastBallAt.current = Date.now(); }, [autoSpeedKey]);
  // One scoring action in flight across send/undo/redo: only balls had
  // the 400 ms bounce guard, so a double tap on a batter/bowler pick,
  // Strike, Super Over or End innings sent the event twice while the
  // first await (a remote ack can take seconds) was still running —
  // and Undo twice undid two balls, Redo twice recorded the ball twice
  // (it bypassed send entirely). The pad stays live to look at; a tap
  // inside the claim is the bounce, not the next ball, whose base the
  // owner would refuse as stale anyway.
  const actingRef = useRef(false);
  // 41C: send reports whether the event landed. The wicket sheet reset
  // its choices after ANY await, so a bounce/acting refusal (a remote
  // ball stamps the clock while the sheet is open) silently reset
  // run-out/non-striker back to bowled/striker — the retry recorded
  // the wrong wicket. A problem answer keeps the choices too.
  // `confirmed` is for the End-innings dialog's deliberate confirm:
  // the bounce stamp (possibly a remote ball's, landing while the
  // dialog sat open) must not silently swallow it; the picker/share
  // surfaces it swaps in carry their own mount absorb.
  const [savingEntry,setSavingEntry]=useState(false);
  const [moreRuns,setMoreRuns]=useState(false);
  const [runText,setRunText]=useState('');
  const send = async (event: MatchEvent, confirmed = false): Promise<boolean> => {
    if (actingRef.current) return false;
    // Bounce guard for EVERY event (36C), not just balls: the reverse
    // swap was unguarded — a ball that ended an over/innings swapped
    // the pad for the batter/bowler picker (or Super Over at a tie),
    // and the second tap of the double tap picked that player / started
    // the super over. A pick swapping back to the pad was already
    // covered by the completion stamp; now the stamp guards both
    // directions, and a double tap on Strike cannot swap twice.
    // Checked before setUndone so a bounce tap keeps the Redo offer.
    const now = Date.now();
    if (!confirmed && now - lastBallAt.current < 400) return false;
    lastBallAt.current = now;
    // 42C: the Redo offer clears only when this event lands (below).
    // Clearing it before the await lost it on a refused send, when
    // the undone ball was still the last thing that happened.
    if (event.type === 'ball' && pendingSpeed !== null) {
      // Only a speed the scorer explicitly armed (pendingSpeed) rides
      // the ball being scored. Background measurement attaches to the
      // ball it measured, after scoring (CameraStudio) — the old
      // suggestion attach put the previous delivery's speed on this one.
      event = { ...event, speedKmh: pendingSpeed };
    }
    actingRef.current = true; setSavingEntry(true);
    try {
      const problem = await act.record(event);
      if (!problem && event.type === 'ball') tick(true);
      setMessage(problem);
      if (problem) {
        // 42C: nothing landed and no surface swapped, so the bounce
        // stamp must not silently eat the deliberate retry tap that
        // follows a fast refusal (sheet confirm included).
        lastBallAt.current = Date.now() - 400;
        return false;
      }
      undoneAtLength.current = -1;
      undoneAtContext.current = null;
      setUndone(null);
      // Stamp the bounce clock at completion, for every event (35C):
      // a batter/bowler/openers pick swaps the picker for the keypad
      // and a sheet ball closes the sheet over the pad, so the second
      // tap of a double tap landed on a pad key and recorded a phantom
      // ball — the 400 ms guard only ran from a ball's start, and a
      // slow remote ack closed the sheet long after it expired.
      lastBallAt.current = Date.now();
      setSheet(null);
      if (event.type === 'ball') {
        speedAtBalls.current = -1;
        speedAtInnings.current = -1;
        setPendingSpeed(null);
        // The delivery is scored: forget its auto suggestion so it can never
        // leak onto the next ball.
        clearAutoSpeed();
        setSpeedNonce((n) => n + 1);
      }
      return true;
    } finally {
      actingRef.current = false; setSavingEntry(false);
    }
  };

  // Undo/Redo share send's claim (above). Redo is offered only when the
  // undo actually landed — a refused remote undo used to leave Redo up
  // for a ball still on the score, and tapping it recorded it twice —
  // and a refused redo keeps its offer instead of clearing it first.
  const undoOnce = async () => {
    if (actingRef.current) return;
    // Sheet-close fallthrough (35C): the wicket/extra confirm sits over
    // the Undo row, so a double tap undid the ball just recorded.
    if (Date.now() - lastBallAt.current < 400 || Date.now() - layoutShiftAt.current < 400) { setMessage('Wait for the score to settle and tap again.'); return; }
    actingRef.current = true; setSavingEntry(true);
    const ev = match.events[match.events.length - 1] ?? null;
    try {
      setMessage(null);
      const problem = await act.undo();
      setMessage(problem);
      if (!problem) { lastBallAt.current = Date.now(); undoneAtLength.current = match.events.length - 1; undoneAtContext.current = `${match.setup.id}|${JSON.stringify(match.events.slice(0, -1))}`; setUndone(ev); }
    } finally {
      actingRef.current = false; setSavingEntry(false);
    }
  };
  const redoOnce = async () => {
    if (actingRef.current || !undone) return;
    // The Redo bar appears where the double tap on Undo already is (35C).
    if (Date.now() - lastBallAt.current < 400 || Date.now() - layoutShiftAt.current < 400) { setMessage('Wait for the score to settle and tap again.'); return; }
    actingRef.current = true; setSavingEntry(true);
    const ev = undone;
    try {
      const problem = await act.record(ev);
      setMessage(problem);
      if (!problem) { lastBallAt.current = Date.now(); undoneAtLength.current = -1; undoneAtContext.current = null; setUndone(null); }
    } finally {
      actingRef.current = false; setSavingEntry(false);
    }
  };
  // One End-innings confirm at a time: a fast double tap queued two
  // dialogs, and confirming both ended the next innings too. Cancel
  // (and Android's dismiss) releases the claim.
  const endingRef = useRef(false);
  const askEndInnings = () => {
    // Same swap (36C): End innings appears under the pad a pick just
    // restored — the pick's double tap must not open this dialog.
    if (endingRef.current || Date.now() - lastBallAt.current < 400 || Date.now() - layoutShiftAt.current < 400) return;
    endingRef.current = true;
    // 43C: the dialog can sit open while the other phone scores or
    // ends the innings; end-innings is always engine-valid, so a
    // stale confirm ended the NEXT innings. Refuse if the event
    // count moved since the dialog opened.
    const askedAtLength = match.events.length;
    // 44C: same-length edits too — the score the dialog was asked
    // over must still be the score being ended (see sheetContext).
    const askedContext = sheetContextRef.current;
    const release = () => { endingRef.current = false; };
    // Settled once, claim held until the send lands: releasing in
    // end() let a second End dialog queue while the first innings
    // was still ending, and confirming it ended the NEXT innings.
    let settled = false;
    const end = () => {
      if (settled) return;
      settled = true;
      markBack(); // 35C: alert-dismiss fallthrough to Back underneath
      if (sheetAtLength.current !== askedAtLength || sheetContextRef.current !== askedContext) {
        setMessage('The score changed on another phone — check it, then tap End innings again.');
        release();
        return;
      }
      void send({ type: 'end-innings', reason: 'declared' }, true).then(
        (sent) => {
          // 41C: a confirm refused by the in-flight claim closed the
          // dialog with the innings still running and nothing said.
          if (!sent) setMessage('The innings did not end — tap End innings again.');
          release();
        },
        release,
      );
    };
    const cancel = () => { if (!settled) { settled = true; markBack(); release(); } };
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && window.confirm('End this innings now?')) end();
      else cancel();
    } else {
      Alert.alert('End innings?', 'This innings will end now.', [
        { text: 'Cancel', style: 'cancel', onPress: cancel },
        { text: 'End', onPress: end },
      ], { onDismiss: cancel });
    }
  };

  let main: ReactNode;
  if (state.result) {
    main = (
      <View style={{ gap: space(3) }}>
        <ResultCard state={state} colours={match.teamColours} />
        {state.result.kind === 'tie' ? (
          <Button title="Play a Super Over" onPress={() => send({ type: 'super-over' })} />
        ) : null}
        <ShareScoreButton match={match} state={state} />
      </View>
    );
  } else if (inn.needs === 'openers') {
    main = (
      <View style={{ gap: space(3) }}>
        {state.innings.length >= 2 && inn.order.length === 0 ? <ShareScoreButton match={match} state={state} /> : null}
        <PickOpeners state={state} onDone={send} />
      </View>
    );
  } else if (inn.needs === 'batter') {
    const candidates = batting.players.filter((p) => !inn.order.includes(p.id) || inn.batters.find((b) => b.player === p.id)?.out?.kind === 'retired').map((p) => p.id);
    // Each candidate's last-five-innings form, shown under his name (item 28).
    const subs = new Map<PlayerId, string>();
    for (const id of candidates) {
      const line = formSubFor(name(id), batting.name);
      if (line) subs.set(id, `Last 5: ${line}`);
    }
    main = (
      <PickOne
        // 42C: keyed by the crease/order so the On-strike choice made
        // for one incoming batter cannot stay armed for the next when
        // a remote wicket keeps this picker mounted (needs stays
        // 'batter'). A refused pick keeps the key, so its choice and
        // the grid survive the retry.
        key={`${inn.order.length}-${inn.striker ?? ''}-${inn.nonStriker ?? ''}`}
        title="New batter"
        players={candidates}
        name={name}
        subs={subs}
        askStrike={!!inn.striker || !!inn.nonStriker}
        onPick={(p, onStrike) => send({ type: 'batter', player: p, onStrike })}
      />
    );
  } else if (inn.needs === 'bowler') {
    main = (
      <PickOne
        title="Who bowls the next over?"
        players={bowling.players.map((p) => p.id).filter((p) => p !== inn.lastOverBowler)}
        name={name}
        onPick={(p) => send({ type: 'bowler', player: p })}
      />
    );
  } else {
    main = (
      <Keypad
        c={c}
        compact={compact}
        fill={split}
        onMore={() => { setRunText(''); setMoreRuns(true); }}
        onRuns={(runs) => {
          if (!actingRef.current && Date.now() - lastBallAt.current < 400) {
            setMessage('Quick tap ignored. Check the last entry.');
            return;
          }
          void send({ type: 'ball', runs, ...(runs === 4 || runs === 6 ? { boundary: true } : {}) });
        }}
        onExtra={(extra) => setSheet({ kind: 'extra', extra })}
        onWicket={() => setSheet({ kind: 'wicket' })}
        settleBottom={!!floatPickers}
      />
    );
  }

  // The pad is a fixed-size block, and anything that is not the pad — the
  // pickers, the result card — floats over it in an overlay (own internal
  // scroll) instead of pushing the page down. Camera split always floated
  // them; owner/remote scoring screens now do too (FAISAL, 2026-12-18:
  // graphics buttons below must never move after an over/wicket — the
  // inline picker pushed them down, then the pad's return jumped them
  // back up). The 2026-12-14 clipping ("Who is on strike?" cut off) was
  // the inline picker inside a fixed-height box with no scroll of its
  // own; the overlay scrolls, so nothing is cut.
  const overlayMain = !!floatPickers && (state.result !== null || inn.needs !== null);
  const inlineMain = !overlayMain && (state.result !== null || inn.needs !== null);

  return (
    <View style={split && !inlineMain ? (overlayMain && !compact ? { flex: 1, minHeight: 0, height: '100%', maxHeight: '100%', overflow: 'visible', gap: space(2), zIndex: 10 } : { flex: 1, minHeight: 0, height: '100%', maxHeight: '100%', overflow: 'hidden', gap: space(2) }) : { gap: space(3) }}>
      {/* Ball speed belongs to the camera (FAISAL, 2026-12-08): the panel shows
          only where the studio passes cameraOpen — its scoring sheet, with the
          camera measuring. On the plain scoring screen and on a remote scorer's
          phone there is no camera, so the option is hidden there entirely. The
          split never shows it either: that pane must fit without scrolling, and
          high-confidence speeds still attach to the ball by themselves (send). */}
      {!split && cameraOpen && !state.result && inn.needs === null ? <SpeedTimer key={speedNonce} context={speedContext} onMeasured={(v) => { speedAtBalls.current = ballCount; speedAtInnings.current = state.innings.length; setPendingSpeed(v); }} /> : null}
      {/* Head-to-head (item 27): the all-time record between these two teams on
          this phone — wins for both sides, ties counted, no-results kept
          separate. App-only by FAISAL's ruling: never on a poster. */}
      {!split && h2h ? (
        <Text style={{ color: c.muted, fontSize: 12.5, fontWeight: '700', textAlign: 'center' }}>
          {`HEAD TO HEAD · ${match.setup.teams[0].short} ${String(h2h.wins[0])} — ${String(h2h.wins[1])} ${match.setup.teams[1].short}${h2h.tied ? ` · ${String(h2h.tied)} tied` : ''}${h2h.noResult ? ` · ${String(h2h.noResult)} no result` : ''} · ${String(h2h.played)} played`}
        </Text>
      ) : null}
      {/* Matchup (item 37): the striker's record against this bowler, small and
          quiet under the head-to-head — only when the pair has actually met. */}
      {!split && pairNow ? (
        <Text style={{ color: c.muted, fontSize: 12, fontWeight: '600', textAlign: 'center' }}>
          {`${pairNow.sName} v ${pairNow.bName} · ${matchupLine(pairNow.m)}`}
        </Text>
      ) : null}
      {!split && !state.result && state.setup.targetOverride != null && state.innings.length === 2
        ? (() => {
            const par = parScore(state);
            return par != null ? (
              <View style={{ backgroundColor: c.surface2, borderRadius: radius.md, padding: space(3) }}>
                <Text style={{ color: c.text, fontWeight: '700', textAlign: 'center' }}>
                  🌧 Rain-affected — revised target {String(state.target ?? '')} · Par score now {String(par)}
                </Text>
                <Text style={{ color: c.muted, fontSize: 12, textAlign: 'center', marginTop: 2 }}>A DLS-style guide, not official DLS.</Text>
              </View>
            ) : null;
          })()
        : null}
      {overlayMain ? <View style={{ flex: 1 }} /> : main}
      {!split && undone ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space(3), backgroundColor: c.surface2, borderRadius: radius.md, padding: space(3) }}>
          <Text style={{ flex: 1, color: c.text }}>{undoMessageFor(undone, (id) => name(id))}</Text>
          <Pressable accessibilityLabel="Redo"
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => void redoOnce()}
          >
            <Text style={{ color: c.primary, fontWeight: '800' }}>Redo</Text>
          </Pressable>
        </View>
      ) : null}
      {!split && storeError ? (
        <View style={{ backgroundColor: c.dangerSoft, borderRadius: radius.md, padding: space(3) }}>
          <Text style={{ color: c.danger, fontWeight: '700', textAlign: 'center' }}>{storeError}</Text>
        </View>
      ) : null}
      {!split && message ? (
        <View style={{ backgroundColor: c.dangerSoft, borderRadius: radius.md, padding: space(3) }}>
          <Text style={{ color: c.danger, fontWeight: '700', textAlign: 'center' }}>{message}</Text>
        </View>
      ) : null}
      {inlineMain ? null : split ? (
        // One compact row in the split (FAISAL, 2026-12-14): Undo, Strike and
        // End innings share a single short row so the pad keeps the height.
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Button
            title="↶ Undo"
            tone="secondary"
            style={{ flex: 1, minHeight: 38, paddingHorizontal: 4 }}
            disabled={match.events.length === 0}
            onPress={() => void undoOnce()}
          />
          {!state.result && inn.striker && inn.nonStriker ? (
            <Button title="⇄ Strike" tone="secondary" style={{ flex: 1, minHeight: 38, paddingHorizontal: 4 }} onPress={() => { if (Date.now() - layoutShiftAt.current >= 400) void send({ type: 'swap' }); }} />
          ) : null}
          {!state.result && allowEndInnings && inn.order.length > 0 ? (
            <Button
              title="End innings"
              tone="ghost"
              style={{ flex: 1, minHeight: 38, paddingHorizontal: 4 }}
              onPress={askEndInnings}
            />
          ) : null}
        </View>
      ) : (
        <>
          {match.events.length === 0 ? null : (
            <View style={{ flexDirection: 'row', gap: space(3) }}>
              <Button
                title="↶ Undo"
                tone="secondary"
                style={{ flex: 1 }}
                disabled={match.events.length === 0}
                onPress={() => void undoOnce()}
              />
              {!state.result && inn.striker && inn.nonStriker ? (
                <Button title="⇄ Strike" tone="secondary" style={{ flex: 1 }} onPress={() => { if (Date.now() - layoutShiftAt.current >= 400) void send({ type: 'swap' }); }} />
              ) : null}
            </View>
          )}
          {!state.result && (!compact || allowEndInnings) && inn.order.length > 0 ? (
            <Button
              title="End innings"
              tone="ghost"
              onPress={askEndInnings}
            />
          ) : null}
        </>
      )}
      {overlayMain ? (
        // The pickers and the result card float over the pad (own internal scroll for a
        // long player list) — the pane behind them stays fixed and never scrolls.
        <View
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            // Batting/bowler picker card cut (FAISAL, 2026-12-21): the card
            // is taller than the fixed pad box (224 remote / 260 owner), so
            // inside the box it was sliced at the bottom and its inner
            // scroll fought the page scroll — the last players were hard
            // or impossible to reach. On owner/remote the picker now
            // floats DOWN over the graphics desk: the whole card shows,
            // and the desk buttons underneath never move — they are
            // covered while picking and exactly where they were after.
            // Camera split (compact) keeps the overlay inside its pane.
            bottom: compact ? 0 : -248,
            backgroundColor: '#F7F5EF',
            borderRadius: radius.xl,
            zIndex: 10,
            elevation: 10,
            shadowColor: '#000',
            shadowOpacity: 0.18,
            shadowRadius: 16,
            shadowOffset: { width: 0, height: 6 },
          }}
        >
          <ScrollView contentContainerStyle={{ padding: space(2), gap: space(3) }} keyboardShouldPersistTaps="handled">
            {main}
          </ScrollView>
        </View>
      ) : null}
      {split && undone ? (
        <View style={{ position: 'absolute', left: space(2), right: space(2), bottom: space(2), zIndex: 20, flexDirection: 'row', alignItems: 'center', gap: space(3), backgroundColor: c.surface2, borderRadius: radius.md, padding: space(3), shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 6 }}>
          <Text style={{ flex: 1, color: c.text }}>{undoMessageFor(undone, (id) => name(id))}</Text>
          <Pressable accessibilityLabel="Redo"
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => void redoOnce()}
          >
            <Text style={{ color: c.primary, fontWeight: '800' }}>Redo</Text>
          </Pressable>
        </View>
      ) : null}

      {/* Close locks while a ball is sending (backdrop and Android
          back alike): closing mid-send hid the refusal message and
          lost the wicket choices the scorer had picked. */}
      {split && (message||storeError)?<View style={{position:'absolute',left:space(2),right:space(2),bottom:52,zIndex:30,backgroundColor:c.dangerSoft,borderRadius:radius.md,padding:space(2)}}><Text accessibilityLiveRegion="polite" numberOfLines={2} style={{color:c.danger,fontSize:12,fontWeight:'700',textAlign:'center'}}>{storeError||message}</Text></View>:null}
      {savingEntry ? <View pointerEvents="none" style={{position:'absolute',top:space(2),alignSelf:'center',zIndex:30,backgroundColor:c.surface2,borderRadius:radius.pill,paddingHorizontal:space(3),paddingVertical:4}}><Text accessibilityLiveRegion="polite" style={{color:c.text,fontSize:12,fontWeight:'700'}}>Saving entry…</Text></View> : null}
      <BottomSheet title="Completed runs · no boundary" open={moreRuns} onClose={() => {if(!actingRef.current)setMoreRuns(false);}}>
        <TextInput accessibilityLabel="Completed runs" keyboardType="number-pad" maxLength={3} placeholder="0 – 100" value={runText} onChangeText={setRunText} style={{color:c.text,padding:12,backgroundColor:c.surface2}} />
        <View style={{flexDirection:'row', gap:8}}>{[4,5,6].map(n=><Key key={n} label={String(n)} bg={c.surface2} fg={c.text} onPress={()=>setRunText(String(n))}/>)}</View>
        <Button title="Record runs" disabled={savingEntry || !/^\d+$/.test(runText) || Number(runText)>100} onPress={async()=>{if(await send({type:'ball',runs:Number(runText)})) setMoreRuns(false);}}/>
      </BottomSheet>
      <ExtraSheet wide={match.setup.rules.wideRuns} noBall={match.setup.rules.noBallRuns} sheet={sheet} state={state} name={name} onClose={() => { if (!actingRef.current) setSheet(null); }} onSend={send} />
      <WicketSheet open={sheet?.kind === 'wicket'} state={state} name={name} onClose={() => { if (!actingRef.current) setSheet(null); }} onSend={send} />
    </View>
  );
}

/** A short tick under the finger on phones, so a scorer feels every entry go in. */
function tick(strong = false): void {
  if (Platform.OS === 'android') Vibration.vibrate(strong ? 35 : 12);
}

function Key({ label, sub, onPress, bg, fg, big, strong, fill, wide }: { label: string; sub?: string; onPress: () => void; bg: string; fg: string; big?: boolean; strong?: boolean; fill?: boolean; wide?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={sub ? `${label} ${sub}` : label}
      onPress={() => {

        onPress();
      }}
      style={({ pressed }) => ({
        flexGrow: wide ? 1.7 : 1,
        flexShrink: fill ? 1 : 0,
        minHeight: fill ? 0 : undefined,
        flexBasis: fill ? '0%' : '22%',
        // FAISAL, 2026-12-15: scoring buttons at 70% of their old height.
        ...(fill ? {} : { height: big ? 49 : 38 }),
        borderRadius: 20,
        backgroundColor: bg,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.85 : 1,
        transform: [{ scale: pressed ? 0.94 : 1 }],
        shadowColor: '#000',
        shadowOpacity: pressed ? 0.04 : 0.1,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 3 },
        elevation: pressed ? 1 : 3,
      })}
    >
      {/* In the split the rows share a short landscape pane: label + sub must
          fit by construction (FAISAL, 2026-12-14 — 0 DOT / 4 FOUR clipped). */}
      {/* The number sits dead centre (FAISAL, 2026-12-15): the sub-label
          (DOT/FOUR/SIX) is pinned to the bottom edge instead of pushing
          the number up off centre. */}
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={{ color: fg, fontSize: fill ? (big ? 20 : 14) : big ? 26 : 16, lineHeight: fill ? (big ? 22 : 16) : undefined, fontWeight: '800', paddingHorizontal: 4, textAlign: 'center' }}>
        {label}
      </Text>
      {sub ? (
        fill ? (
          // Split rows are short (landscape pane): the sub-label sits
          // UNDER the number in normal flow, never pinned over it —
          // DOT/FOUR/SIX overlapped the numbers when rows squashed
          // (FAISAL screenshot, 2026-12-15). 22 + 10 fits any row.
          <Text numberOfLines={1} style={{ textAlign: 'center', color: fg, fontSize: 8, lineHeight: 10, fontWeight: '700', opacity: 0.85, letterSpacing: 1 }}>{sub}</Text>
        ) : (
          <Text numberOfLines={1} style={{ position: 'absolute', bottom: 4, left: 0, right: 0, textAlign: 'center', color: fg, fontSize: 9, lineHeight: 11, fontWeight: '700', opacity: 0.85, letterSpacing: 1 }}>{sub}</Text>
        )
      ) : null}
    </Pressable>
  );
}

function Keypad({
  c,
  compact,
  fill,
  onMore,
  onRuns,
  onExtra,
  onWicket,
  settleBottom: _settleBottom,
}: {
  c: Colors;
  compact?: boolean | undefined;
  fill?: boolean | undefined;
  settleBottom?: boolean | undefined;
  onMore: () => void;
  onRuns: (runs: number) => void;
  onExtra: (e: Extra) => void;
  onWicket: () => void;
}) {
  // In fill mode (the camera split) the three rows share the pane height evenly, so the
  // whole pad is always on screen at once — no fixed key heights, nothing to scroll.
  const row: ViewStyle = fill ? { flexDirection: 'row', gap: 8, flex: 1, minHeight: 0 } : { flexDirection: 'row', gap: 8 };
  return (
    // Fill: the pad takes the whole pane height — no empty gap above
    // the buttons (FAISAL, 2026-12-15) and rows never squash.
    <View style={fill ? { flex: 1, minHeight: 0, gap: 8 } : { gap: 8 }}>
      {/* Design 1 demo exactly (FAISAL 2026-12-12/13): same rounded shape as
          the "4" button for every key — 0-3 white with navy numbers, 4 blue,
          6 purple, OUT red, extras light. */}
      <View style={row}>
        {([0, 1, 2, 3] as const).map((r) => (
          <Key key={r} fill={fill} big={!compact || fill} strong label={String(r)} sub={r === 0 ? 'DOT' : undefined} bg="#FFFFFF" fg="#0A1F44" onPress={() => onRuns(r)} />
        ))}
      </View>
      <View style={row}>
        <Key fill={fill} big={!compact || fill} strong label="4" sub="FOUR" bg="#1D6FD1" fg="#FFFFFF" onPress={() => onRuns(4)} />
        <Key fill={fill} big={!compact || fill} strong label="6" sub="SIX" bg="#7C3AED" fg="#FFFFFF" onPress={() => onRuns(6)} />
        <Key fill={fill} label="5+" sub="RUNS" bg="#E1EDFF" fg="#112746" onPress={onMore} />
        <Key fill={fill} big={!compact || fill} strong label="OUT" wide bg="#E11D2E" fg="#FFFFFF" onPress={onWicket} />
      </View>
      <View style={row}>
        <Key fill={fill} strong label="Wide" bg="#EEF1F6" fg="#0A1F44" onPress={() => onExtra('wide')} />
        <Key fill={fill} strong label="No ball" bg="#EEF1F6" fg="#0A1F44" onPress={() => onExtra('noball')} />
        <Key fill={fill} strong label="Bye" bg="#EEF1F6" fg="#0A1F44" onPress={() => onExtra('bye')} />
        <Key fill={fill} strong label="Leg bye" bg="#EEF1F6" fg="#0A1F44" onPress={() => onExtra('legbye')} />
      </View>
    </View>
  );
}

function BottomSheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const c = useColors();
  // Open absorb (35C): a double tap on Wide/No ball/OUT put the second
  // tap on the sheet's own options as it slid up over the pad — an extra
  // (or wicket) sent that the scorer never chose. The sheet eats taps
  // for its slide-in, like the launch intro eats its skip's second tap.
  // 38C: mount-open absorbs too, like OpenAbsorb — this copy still
  // initialised absorb=false, so a sheet mounting already open ate
  // no tap at all.
  const [absorb, setAbsorb] = useState(open);
  const [prevOpen, setPrevOpen] = useState(open);
  const [opens, setOpens] = useState(open ? 1 : 0); // reopen restarts the timer (37C, see OpenAbsorb)
  if (prevOpen !== open) {
    setPrevOpen(open);
    setAbsorb(open);
    if (open) setOpens((n) => n + 1);
  }
  useEffect(() => {
    if (!absorb) return undefined;
    const t = setTimeout(() => setAbsorb(false), 350);
    return () => clearTimeout(t);
  }, [absorb, opens]);
  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={() => { markBack(); onClose(); }} supportedOrientations={['portrait', 'landscape']}>
      <Pressable pointerEvents={open ? 'auto' : 'none'} accessibilityRole="button" accessibilityLabel="Close" style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' }} onPress={() => { markBack(); onClose(); }} />
      {/* At most most of the screen tall, and scrolling inside, so the last choices are reachable. */}
      <View pointerEvents={open ? 'auto' : 'none'} style={{ backgroundColor: c.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '88%', maxWidth: 720, width: '100%', alignSelf: 'center' }}>
        <ScrollView contentContainerStyle={{ padding: space(5), paddingBottom: space(8), gap: space(3) }} keyboardShouldPersistTaps="handled">
          <View style={{ alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: c.line, marginBottom: 4 }} />
          <Text style={{ color: c.text, fontSize: 20, fontWeight: '800' }}>{title}</Text>
          {children}
        </ScrollView>
      </View>
      {/* 39C: the absorb covers the backdrop too, like OpenAbsorb — it
          sat inside the sheet alone, so the opener's second tap landing
          above the sheet (the Wide key in the split pane) hit the
          backdrop and closed the sheet it had just opened. */}
      {absorb ? <Pressable accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} onPress={() => undefined} /> : null}
    </Modal>
  );
}

function ExtraSheet({ wide, noBall, sheet, state, name, onClose, onSend }: { wide:number; noBall:number; sheet: Sheet; state: MatchState; name: (p: PlayerId | null) => string; onClose: () => void; onSend: (e: MatchEvent) => Promise<boolean> }) {
  const c = useColors();
  const inn = state.current;
  const [from, setFrom] = useState<NoBallRunsFrom>('bat');
  const [wicket, setWicket] = useState<ExtraWicket>('none');
  const [out, setOut] = useState<'striker' | 'nonStriker'>('striker');
  const [fielder, setFielder] = useState<PlayerId | ''>('');
  const extra = sheet?.kind === 'extra' ? sheet.extra : null;
  // 41C: choices reset on every opening. Backing out of a no-ball
  // sheet with "Bye" picked left it picked for the next no-ball, whose
  // runs then went to byes instead of the bat with no tap choosing it.
  // Same for the wicket choice (issue 13): a stumped/run-out left armed
  // must never ride the next plain wide.
  const [prevExtra, setPrevExtra] = useState(extra);
  // 42C, as WicketSheet: choices belong to a crease pair; a remote ball
  // swapping the pair while the sheet sat open resets who is out.
  const crease = `${inn.striker ?? ''}|${inn.nonStriker ?? ''}`;
  const [prevCrease, setPrevCrease] = useState(crease);
  if (prevExtra !== extra || (extra !== null && prevCrease !== crease)) {
    setPrevExtra(extra);
    setPrevCrease(crease);
    if (extra) {
      setFrom('bat');
      setWicket('none');
      setOut('striker');
      setFielder('');
    }
  }
  const title =
    extra === 'wide' ? 'Wide · additional runs' : extra === 'noball' ? 'No-ball: runs?' : extra === 'bye' ? 'Bye: runs?' : 'Leg-bye: runs?';
  const options = extra ? extraRunOptions(extra) : [];
  const wicketOptions = extra ? extraWicketOptions(extra, inn.freeHit) : ['none' as const];
  const bowling = state.setup.teams[inn.batting === 0 ? 1 : 0];
  const outPlayer = wicket === 'runout' && out === 'nonStriker' ? inn.nonStriker : inn.striker;
  return (
    <BottomSheet open={extra !== null} onClose={onClose} title={title}>
      {extra === 'noball' ? (
        <Choice
          value={from}
          onChange={setFrom}
          options={[
            { value: 'bat', label: 'Off the bat' },
            { value: 'bye', label: 'Bye' },
            { value: 'legbye', label: 'Leg-bye' },
          ]}
        />
      ) : null}
      {/* Issue 13: a wicket can fall on an extra — stumped off a wide,
          run out off a wide/no-ball/bye. Pick it here, then tap the runs
          completed; the runs keys below send the whole ball. */}
      <Label>Wicket on this ball?</Label>
      <Choice
        value={wicket}
        onChange={setWicket}
        options={wicketOptions.map((w) => ({
          value: w,
          label: w === 'none' ? 'No wicket' : w === 'stumped' ? 'Stumped' : 'Run out',
        }))}
      />
      {wicket === 'runout' && inn.nonStriker ? (
        <>
          <Label>Who is out?</Label>
          <Choice
            value={out}
            onChange={setOut}
            options={[
              { value: 'striker', label: name(inn.striker) },
              { value: 'nonStriker', label: name(inn.nonStriker) },
            ]}
          />
        </>
      ) : null}
      {wicket !== 'none' ? (
        <>
          <Label>Fielder (optional)</Label>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <Choice value={fielder} onChange={setFielder} options={[{ value: '', label: '—' }, ...bowling.players.map((p) => ({ value: p.id, label: p.name }))]} />
          </ScrollView>
          <Label>{wicket === 'stumped' ? `${name(inn.striker)} stumped · tap additional runs` : `${name(outPlayer)} run out · tap runs completed`}</Label>
        </>
      ) : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {options.map((r) => (
          <Key
            key={r}
            label={String(r)}
            sub={extra==='wide'||extra==='noball' ? '+' + (r+(extra==='wide'?wide:noBall))+' total' : r===4 && wicket==='none' ? 'boundary' : undefined}
            bg={wicket !== 'none' ? c.dangerSoft : c.surface2}
            fg={c.text}
            onPress={() => {
              if (!extra) return;
              if (wicket !== 'none' && !outPlayer) return;
              void onSend(buildExtraBall({
                extra,
                runs: r,
                from,
                ...(wicket !== 'none' && outPlayer
                  ? { wicketKind: wicket, out: outPlayer, ...(fielder ? { fielder } : {}) }
                  : {}),
              }));
            }}
          />
        ))}
      </View>
    </BottomSheet>
  );
}

function WicketSheet({
  open,
  state,
  name,
  onClose,
  onSend,
}: {
  open: boolean;
  state: MatchState;
  name: (p: PlayerId | null) => string;
  onClose: () => void;
  onSend: (e: MatchEvent) => Promise<boolean>;
}) {
  const inn = state.current;
  const [kind, setKind] = useState<DismissalKind>('bowled');
  const [out, setOut] = useState<'striker' | 'nonStriker'>('striker');
  const [runs, setRuns] = useState(0);
  const [fielder, setFielder] = useState<PlayerId | ''>('');
  // 41C: fresh choices on every opening, like ExtraSheet — backing out
  // of a run-out/non-striker pick left it armed for the next wicket,
  // whose confirm then recorded that dismissal instead of bowled.
  const [prevOpen, setPrevOpen] = useState(open);
  // 42C: choices are made for a crease pair. A remote ball/wicket
  // while the sheet sat open swapped the pair, leaving run-out /
  // non-striker armed for a different person than the one picked.
  const crease = `${inn.striker ?? ''}|${inn.nonStriker ?? ''}`;
  const [prevCrease, setPrevCrease] = useState(crease);
  if (prevOpen !== open || (open && prevCrease !== crease)) {
    setPrevOpen(open);
    setPrevCrease(crease);
    if (open) {
      setKind('bowled');
      setOut('striker');
      setRuns(0);
      setFielder('');
    }
  }
  const bowling = state.setup.teams[inn.batting === 0 ? 1 : 0];
  const either = kind === 'runout' || kind === 'retired';
  const needsFielder = kind === 'caught' || kind === 'runout' || kind === 'stumped';
  const outPlayer = either && out === 'nonStriker' ? inn.nonStriker : inn.striker;

  return (
    <BottomSheet open={open} onClose={onClose} title="How out?">
      <Choice value={kind} onChange={setKind} options={DISMISSALS} />
      {either && inn.nonStriker ? (
        <>
          <Label>Who is out?</Label>
          <Choice
            value={out}
            onChange={setOut}
            options={[
              { value: 'striker', label: name(inn.striker) },
              { value: 'nonStriker', label: name(inn.nonStriker) },
            ]}
          />
        </>
      ) : null}
      {kind === 'runout' ? (
        <>
          <Label>Runs completed before the run out</Label>
          <Choice value={runs} onChange={setRuns} options={RUN_OUT_RUNS.map((r) => ({ value: r, label: String(r) }))} />
        </>
      ) : null}
      {needsFielder ? (
        <>
          <Label>Fielder (optional)</Label>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <Choice value={fielder} onChange={setFielder} options={[{ value: '', label: '—' }, ...bowling.players.map((p) => ({ value: p.id, label: p.name }))]} />
          </ScrollView>
        </>
      ) : null}
      <Button
        title={`${name(outPlayer)} out`}
        tone="danger"
        onPress={async () => {
          // A tap through the closing sheet must not send the wicket
          // the scorer just cancelled with the backdrop/back.
          if (!open || !outPlayer) return;
          // 41C: reset only when the wicket landed — a refused send
          // (bounce stamp from a remote ball, another send in flight,
          // a problem answer) keeps the sheet open, and resetting
          // here made the retry record bowled/striker instead.
          const sent = await onSend({ type: 'ball', runs: kind === 'runout' ? runs : 0, wicket: { kind, out: outPlayer, ...(fielder ? { fielder } : {}) } });
          if (sent) {
            setKind('bowled');
            setOut('striker');
            setRuns(0);
            setFielder('');
          }
        }}
      />
    </BottomSheet>
  );
}

/** Players as a tidy two-column list: number and name on one line, one tap each. */
function PlayerGrid({ players, value, onPick, exclude, subs }: { players: { id: PlayerId; name: string }[]; value?: string; onPick: (id: PlayerId) => void; exclude?: string[]; subs?: Map<PlayerId, string> }) {
  const c = useColors();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 8 }}>
      {players.map((p, i) => {
        if (exclude?.includes(p.id)) return null;
        const on = p.id === value;
        return (
          <Pressable
            key={p.id}
            accessibilityRole="button"
            accessibilityLabel={p.name}
            onPress={() => onPick(p.id)}
            style={({ pressed }) => ({
              width: '48.5%',
              flexDirection: 'row',
              alignItems: 'center',
              gap: 10,
              paddingVertical: 8,
              paddingHorizontal: 10,
              borderRadius: radius.md,
              backgroundColor: on ? c.primarySoft : pressed ? c.surface2 : c.bg,
              borderWidth: 1,
              borderColor: on ? c.primary : c.line,
            })}
          >
            <View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: on ? c.primary : c.surface2, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: on ? c.onPrimary : c.muted, fontWeight: '800', fontSize: 12 }}>{i + 1}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ color: c.text, fontWeight: on ? '800' : '600', fontSize: 13.5, lineHeight: 16 }} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.75}>
                {p.name}
              </Text>
              {subs?.get(p.id) ? (
                <Text style={{ color: c.muted, fontSize: 11, fontWeight: '600' }} numberOfLines={1}>
                  {subs.get(p.id)}
                </Text>
              ) : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

function PickOne({
  title,
  players,
  name,
  onPick,
  askStrike,
  subs,
}: {
  title: string;
  players: PlayerId[];
  name: (p: PlayerId) => string;
  onPick: (p: PlayerId, onStrike: boolean) => Promise<boolean>;
  askStrike?: boolean;
  subs?: Map<PlayerId, string>;
}) {
  const c = useColors();
  const [onStrike, setOnStrike] = useState(true);
  return (
    <View style={{ backgroundColor: c.surface, borderRadius: radius.xl, padding: space(4), gap: space(3) }}>
      <Text style={{ color: c.text, fontSize: 20, fontWeight: '800' }}>{title}</Text>
      {askStrike ? (
        <Choice
          value={onStrike ? 1 : 0}
          onChange={(v) => setOnStrike(v === 1)}
          options={[
            { value: 1, label: 'On strike' },
            { value: 0, label: 'Non-striker' },
          ]}
        />
      ) : null}
      <PlayerGrid players={players.map((id) => ({ id, name: name(id) }))} subs={subs} onPick={(id) => void onPick(id, onStrike)} />
    </View>
  );
}

/** One question at a time: striker, then the other batter, then the opening bowler. */
function PickOpeners({ state, onDone }: { state: MatchState; onDone: (e: MatchEvent) => Promise<boolean> }) {
  const c = useColors();
  const inn = state.current;
  const batting = state.setup.teams[inn.batting].players;
  const bowling = state.setup.teams[inn.batting === 0 ? 1 : 0].players;
  const [striker, setStriker] = useState('');
  const [nonStriker, setNonStriker] = useState('');
  const [bowler, setBowler] = useState('');
  // Step-swap fallthrough (35C): each question's grid sits where the last
  // one was, so a double tap on the striker picked the same-spot player
  // as non-striker (then bowler, then Start). Picks/changes/Start inside
  // 400 ms of the previous one are the bounce, not the next answer.
  const lastPickAt = useRef(Number.POSITIVE_INFINITY); // until the mount stamp below (37C)
  // Mount absorb (36C): the openers grid swaps in after the last ball /
  // End innings / Super Over tap, whose double tap picked the striker.
  useEffect(() => { lastPickAt.current = Date.now(); }, []);
  // 40C: the parent's gridKey stamp guards send(), which the openers
  // grid never calls — a roster add/reorder arriving remotely (or the
  // batting side swapping) shifted these rows under a tap with no
  // stamp on this clock at all.
  // 41C: names and team names too — a rename wrapping the subtitle or
  // a picked chip to two lines shifts the grid with ids unchanged.
  const rosterKey = `${state.setup.teams[inn.batting].name}|${state.setup.teams[inn.batting === 0 ? 1 : 0].name}|${batting.map((p) => `${p.id}:${p.name}`).join(',')}|${bowling.map((p) => `${p.id}:${p.name}`).join(',')}`;
  useEffect(() => { lastPickAt.current = Date.now(); }, [rosterKey]);
  // 42C: picks belong to one innings. A remote end-innings while
  // this grid sat open swapped the batting side under it, leaving
  // the first innings' striker/non-striker/bowler armed on the
  // "Ready to start" step for the second innings.
  const inningsKey = `${state.innings.length}|${inn.batting}`;
  const [prevInnings, setPrevInnings] = useState(inningsKey);
  if (prevInnings !== inningsKey) {
    setPrevInnings(inningsKey);
    setStriker('');
    setNonStriker('');
    setBowler('');
  }
  // 44C: a picked player removed from the roster on another phone
  // stayed armed (name blank on Ready) and Start sent his id anyway.
  // An invalid batter pick re-asks both batters; an invalid bowler
  // re-asks only the bowler.
  if ((striker && !batting.some((p) => p.id === striker)) || (nonStriker && !batting.some((p) => p.id === nonStriker))) {
    setStriker('');
    setNonStriker('');
  }
  if (bowler && !bowling.some((p) => p.id === bowler)) setBowler('');
  const pick = (set: (id: string) => void, id: string) => {
    if (Date.now() - lastPickAt.current < 400) return;
    lastPickAt.current = Date.now();
    set(id);
  };
  const step = !striker ? 0 : !nonStriker ? 1 : !bowler ? 2 : 3;
  const nameOf = (id: string) => [...batting, ...bowling].find((p) => p.id === id)?.name ?? '';
  const questions = ['Who is on strike?', 'Who is the other batter?', 'Who bowls the first over?'];

  const picked = (label: string, id: string, clear: () => void) =>
    id ? (
      <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${label} ${nameOf(id)}`} onPress={() => { if (Date.now() - lastPickAt.current < 400) return; lastPickAt.current = Date.now(); clear(); }} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 6, paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: c.primarySoft }}>
        <Text style={{ color: c.muted, fontSize: 12 }}>{label}</Text>
        <Text style={{ color: c.primary, fontWeight: '700', fontSize: 13 }}>{nameOf(id)}</Text>
        <Ionicons name="close" size={14} color={c.primary} />
      </Pressable>
    ) : null;

  return (
    <View style={{ backgroundColor: c.surface, borderRadius: radius.xl, padding: space(4), gap: space(3) }}>
      <View style={{ flexDirection: 'row', gap: 6 }}>
        {[0, 1, 2].map((i) => (
          <View key={i} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: i <= step ? c.primary : c.line }} />
        ))}
      </View>
      <Text style={{ color: c.muted, fontWeight: '600', fontSize: 13 }}>{state.innings.length === 2 ? 'Second innings' : 'Start of match'}</Text>
      {step < 3 ? (
        <>
          {striker || nonStriker ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {picked('Strike', striker, () => {
                setStriker('');
                setNonStriker('');
              })}
              {picked('Non-striker', nonStriker, () => setNonStriker(''))}
            </View>
          ) : null}
          <View style={{ gap: 2 }}>
            <Text style={{ color: c.text, fontSize: 20, fontWeight: '800' }}>{questions[step]}</Text>
            <Text style={{ color: c.muted, fontSize: 13 }}>{step < 2 ? `${state.setup.teams[inn.batting].name} batting` : `${state.setup.teams[inn.batting === 0 ? 1 : 0].name} bowling`}</Text>
          </View>
          {step === 0 ? <PlayerGrid players={batting} onPick={(id) => pick(setStriker, id)} /> : null}
          {step === 1 ? <PlayerGrid players={batting} onPick={(id) => pick(setNonStriker, id)} exclude={[striker]} /> : null}
          {step === 2 ? <PlayerGrid players={bowling} onPick={(id) => pick(setBowler, id)} /> : null}
        </>
      ) : (
        <>
          <Text style={{ color: c.text, fontSize: 20, fontWeight: '800' }}>Ready to start</Text>
          <View style={{ borderRadius: radius.lg, borderWidth: 1, borderColor: c.line, overflow: 'hidden' }}>
            {(
              [
                ['On strike', striker, 'baseball', () => { setStriker(''); setNonStriker(''); }],
                ['Non-striker', nonStriker, 'person', () => setNonStriker('')],
                ['Bowler', bowler, 'ellipse', () => setBowler('')],
              ] as const
            ).map(([role, id, icon, clear], k) => (
              <View key={role} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: space(4), paddingVertical: 12, borderTopWidth: k ? 1 : 0, borderTopColor: c.line }}>
                <View style={{ width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: k < 2 ? c.primarySoft : c.surface2 }}>
                  <Ionicons name={icon} size={16} color={k < 2 ? c.primary : c.text} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: c.muted, fontSize: 12 }}>{role}</Text>
                  <Text style={{ fontWeight: '800', fontSize: 15 }} numberOfLines={1}>
                    {nameOf(id)}
                  </Text>
                </View>
                <Pressable accessibilityRole="button" accessibilityLabel={`Change ${role}`} onPress={() => { if (Date.now() - lastPickAt.current < 400) return; lastPickAt.current = Date.now(); clear(); }} hitSlop={8}>
                  <Text style={{ color: c.primary, fontWeight: '700' }}>Change</Text>
                </Pressable>
              </View>
            ))}
          </View>
          <Button title="Start the first ball" onPress={() => { if (Date.now() - lastPickAt.current < 400) { Alert.alert("Ready", "Confirm the players and tap Start again."); return; } lastPickAt.current = Date.now(); onDone({ type: 'openers', striker, nonStriker, bowler }); }} />
        </>
      )}
    </View>
  );
}

