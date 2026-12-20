import { runsPerOver } from '@/engine/charts';
import { parScore } from '@/engine/dls';
import { isThriller } from '@/engine/thriller';
import { winProbability } from '@/engine/winProb';
import { partnership as standOf } from '@/engine/partnership';
import { chase, inningsQuotaOvers, oversText, wonByText } from '@/engine/replay';
import type { BallMark, MatchState } from '@/engine/types';
import { sanitizeLogoUrl } from '@/team/teamLogo';
import { designById, readableOn, type Layout, type Palette } from './themes';
import { clashAdjustedColours } from './clash';

/**
 * Everything the scoreboard shows, already decided: texts, and the colour of every chip.
 * The app's scoreboard (React Native) and the camera's burned-in scoreboard (canvas) both draw
 * from this, so the two can never disagree — and contrast is decided once, here.
 */
export interface Chip {
  label: string;
  bg: string;
  fg: string;
  border: string | null;
  /** What the ball was, so a layout can colour the ball its own way (the Pro Bug /
   * Glass League / Grand balls are circles in fixed colours, not palette chips).
   * 'empty' is a slot not yet bowled: the six circles stand from the over's
   * first moment and fill left to right as balls are bowled (FAISAL,
   * 2026-12-18) — every design, every renderer, same model. */
  kind: BallMark['kind'] | 'empty';
}

export interface ScoreModel {
  palette: Palette;
  layout: Layout;
  corner: number;
  team: { short: string; name: string; colour: string; text: string; /** Gallery-picked local logo, or null: never a remote URL. */ logo: string | null };
  opponent: string;
  /** The bowling side's full name, for the designs that spell both teams out. */
  opponentName: string;
  /** The bowling side's own innings score ("152/8") once they have batted, else null —
   * the full-width designs show it where the demo says YET TO BAT. */
  opponentScore: string | null;
  /** The overs of that innings ("20.0"), when opponentScore is set. */
  opponentOvers: string | null;
  /** The bowling side's team colour, for its badge on the TV bug. */
  opponentColour: string;
  /** The other side's gallery-picked local logo, or null. */
  opponentLogo: string | null;
  /** The match's title ("City T20 Final") for the designs that carry it; '' when unset. */
  title: string;
  /** Where the match is played, when the creator named a ground (display-only). */
  venue: string | null;
  /** Current run rate as "8.00", once a legal ball has been bowled and the match is live. */
  crr: string | null;
  /** The standing partnership as "56 (34)", under the same conditions as crr. */
  partnership: string | null;
  score: string;
  overs: string;
  batters: { name: string; runs: number; balls: number; onStrike: boolean }[];
  bowler: { id: string; name: string; figures: string } | null;
  /** The rotating broadcast facts (toss, rates, projection, milestones…), in show order.
   * Only the facts that are true right now are here; the bars cycle through them. */
  facts: RotFact[];
  chips: Chip[];
  /** Total deliveries bowled in the match so far. The renderers watch it change to
   * time the in-bar event flip and the truck / duck runs: a new ball is the only
   * thing that may start them, and undo (the count falling) never does. */
  deliveries: number;
  /** The event the last ball made (four / six / wicket), for the in-bar flip: while a
   * renderer is inside its flip window it swaps the score zone for this word. */
  event: { kind: 'four' | 'six' | 'wicket'; label: string; colour: string } | null;
  /** A batsman crossing a multiple of 50 on the last ball: the truck's number and name. */
  milestone: { runs: number; name: string } | null;
  /** The last ball dismissed a batsman for 0: the duck walks for him. */
  duck: { name: string } | null;
  /** The chase target as a number (the PSL bar prints it in its navy block), else null. */
  target: number | null;
  /** Inside the powerplay overs (the PSL bar's P badge): the first six overs of the
   * innings, ten in a 40+ over match. Display-only — no engine rule hangs off it. */
  powerplay: boolean;
  /** The line under the bar: result, free hit, or what the chase needs. */
  banner: string | null;
  /** The single orange line under the TV bug's centre block, from the same facts as the
   * strip: the chase line when a target is set, the rates and partnership in the first
   * innings, the result once the match is done, FREE HIT while one is live. */
  bugStrip: string | null;
  /** The thin information strip under the bar, as on TV: rates, target, partnership. */
  strip: StripItem[];
  /** True while the chase is a thriller (engine/thriller's rule): the bars frame
   * themselves in red and an urgent THRILLER fact leads the rotation. */
  thriller: boolean;
  /** True only while the free-hit delivery is in play (item 74): the bars give
   * it its own gold frame state, cleared the moment that delivery is bowled. */
  freeHit: boolean;
  /** True when the two kit colours clashed and the second team's colour was
   * replaced by a derived alternate FOR THE GRAPHICS (item 72) — the teams'
   * own colours are untouched; the UI says the away colour was adjusted. */
  clashAdjusted: boolean;
  /** The app-drawn board's measured box in stream units, filled in by the
   * camera screen from the capture (zero box in the plain model): the native
   * lane rides this box over the picture so the truck drives on the
   * board actually drawn, every design (2026-12-15 recheck). */
  boardBox: { x: number; y: number; w: number; h: number };
}

export interface StripItem {
  text: string;
  /** Shown in the accent colour: the one thing that matters most right now. */
  hot: boolean;
}

/**
 * One broadcast fact for the scoreboard's rotating info area: a label and a value in the
 * strip's style ("CRR 8.00", "P'SHIP 56 (34)"), plus the one-line `text` for renderers
 * that draw a single string. `urgent` marks the fact that just happened (a wicket in the
 * last over, a free hit): the rotators jump straight to it instead of waiting their turn.
 */
export interface RotFact {
  key: string;
  label: string;
  value: string;
  text: string;
  /** Always present (not omitted when false): the native painter reads it by name and
   * the overlay contract test holds every read field to exist in the model. */
  urgent: boolean;
}

/** A big moment for the full-width sweep: what happened, in whose colour, and who did it. */
export interface Moment {
  label: string;
  colour: string;
  sub: string;
  accent: string;
  /** For a wicket, how it fell (bowled, caught, lbw, runout, stumped…), so it gets its own animation. */
  how?: string;
}

export function chipFor(b: BallMark, p: Palette): Chip {
  switch (b.kind) {
    case 'six':
      return { label: b.label, bg: p.six, fg: readableOn(p.six), border: null, kind: b.kind };
    case 'four':
      return { label: b.label, bg: p.four, fg: readableOn(p.four), border: null, kind: b.kind };
    case 'wicket':
      return { label: b.label, bg: p.wicket, fg: readableOn(p.wicket), border: null, kind: b.kind };
    case 'extra':
      return { label: b.label, bg: p.accent, fg: readableOn(p.accent), border: null, kind: b.kind };
    case 'dot':
      // Outlined, so a dot reads on light and dark designs alike.
      return { label: '•', bg: 'transparent', fg: p.text, border: p.muted, kind: b.kind };
    default:
      return { label: b.label, bg: p.panel, fg: p.text, border: p.muted, kind: b.kind };
  }
}

/** A this-over slot not yet bowled: an empty outlined circle, no label. */
export function emptyChip(p: Palette): Chip {
  return { label: '', bg: 'transparent', fg: 'transparent', border: p.muted, kind: 'empty' };
}

/**
 * This over's circles, left to right: the balls bowled so far in order,
 * then one empty circle for every legal ball still to come — so six
 * circles stand before the first ball and fill one by one (FAISAL,
 * 2026-12-18). Extras are deliveries too: a wide takes its own circle
 * and the remaining legal balls keep theirs, so the row only grows past
 * six when extras stretch the over, never reorders.
 */
export function thisOverChips(balls: readonly BallMark[], p: Palette, ballsPerOver: number): Chip[] {
  const legal = balls.filter((b) => b.legal).length;
  const remaining = Math.max(0, ballsPerOver - legal);
  return [...balls.map((b) => chipFor(b, p)), ...Array.from({ length: remaining }, () => emptyChip(p))];
}

export function scoreModel(state: MatchState, designId: string, teamColours: [string, string], venue?: string | null): ScoreModel {
  const d = designById(designId);
  const p = d.palette;
  const inn = state.current;
  const bat = state.setup.teams[inn.batting];
  const bowl = state.setup.teams[inn.batting === 0 ? 1 : 0];
  // Kit clash (item 72): if the two chosen colours read as the same colour,
  // the second team's slot is swapped for a derived alternate — here, and
  // only here, so every bar and graphic built on this model stays readable.
  const clash = clashAdjustedColours(teamColours);
  const colour = clash.colours[inn.batting];
  const names = new Map(state.setup.teams.flatMap((t) => t.players.map((x) => [x.id, x.name] as const)));
  const card = (id: string) => inn.batters.find((b) => b.player === id);
  const bowler = inn.bowlers.find((b) => b.player === inn.bowler);
  const need = chase(state);
  // This-over chips are the CURRENT over only. The engine keeps a completed
  // over in thisOver until the next over starts, while the bowler already
  // shows the next bowler (0-0 (0.0)) — that put the old bowler's balls under
  // the new bowler's name (FAISAL, 2026-12-11). A completed over's chips are
  // empty until the new over's first ball.
  const bpoEarly = state.setup.rules.ballsPerOver;
  const overComplete = inn.thisOver.filter((b) => b.legal).length >= bpoEarly;
  const recent: BallMark[] = overComplete ? [] : inn.thisOver;
  const r = state.result;
  const strip = stripFor(state);
  // The other side's own innings, once they have batted (the full-width designs show it
  // where the first innings says YET TO BAT). It is never the current innings: the current
  // one belongs to the batting side.
  // Innings come in pairs (the match, then each Super Over): the opponent
  // score is the other half of THIS pair. The first innings of a pair has
  // none yet — showing the main match's score during a Super Over, or the
  // last Super Over's during the next, would be a different contest's score.
  const innIdx = state.innings.indexOf(inn);
  const oppInn = innIdx % 2 === 1 ? state.innings[innIdx - 1] : undefined;
  // The rates as single facts (the strip carries the same numbers as text): the Pro Bug's
  // chips and the Grand's rates line read them directly. Nothing before the first legal
  // ball, and nothing once the match has a result (the result line takes over).
  const bpo = state.setup.rules.ballsPerOver;
  const stand = standOf(inn);
  const live = !r && inn.legalBalls > 0;

  return {
    palette: p,
    layout: d.layout,
    corner: d.shape === 'pill' ? 999 : d.shape === 'soft' ? 14 : 3,
    team: { short: bat.short, name: bat.name, colour, text: readableOn(colour), logo: sanitizeLogoUrl(bat.logoUrl) ?? null },
    opponent: bowl.short,
    opponentName: bowl.name,
    opponentScore: oppInn ? `${String(oppInn.runs)}/${String(oppInn.wickets)}` : null,
    opponentOvers: oppInn ? oversText(oppInn.legalBalls, bpo) : null,
    opponentColour: clash.colours[inn.batting === 0 ? 1 : 0],
    opponentLogo: sanitizeLogoUrl(bowl.logoUrl) ?? null,
    title: state.setup.title,
    venue: venue ?? null,
    crr: live ? rate(inn.runs, inn.legalBalls, bpo) : null,
    partnership: live ? `${String(stand.runs)} (${String(stand.balls)})` : null,
    score: `${String(inn.runs)}-${String(inn.wickets)}`,
    overs: `${oversText(inn.legalBalls, state.setup.rules.ballsPerOver)} / ${String(inningsQuotaOvers(state, inn))}`,
    batters: [inn.striker, inn.nonStriker]
      .filter((id): id is string => !!id)
      .map((id, i) => ({ name: names.get(id) ?? '', runs: card(id)?.runs ?? 0, balls: card(id)?.balls ?? 0, onStrike: i === 0 && id === inn.striker })),
    bowler: bowler
      ? { id: bowler.player, name: names.get(bowler.player) ?? '', figures: `${String(bowler.wickets)}-${String(bowler.runs)} (${oversText(bowler.balls, state.setup.rules.ballsPerOver)})` }
      : null,
    facts: rotatingFacts(state, venue),
    deliveries: deliveries(state),
    event: eventFor(state, p),
    milestone: milestoneFor(state),
    duck: duckFor(state),
    target: state.target,
    powerplay: !r && !inn.closed && !inn.superOver && inn.legalBalls < (state.setup.overs >= 40 ? 10 : 6) * bpo,
    chips: thisOverChips(recent, p, bpoEarly),
    strip,
    thriller: isThriller(state),
    freeHit: !!inn.freeHit && !state.result,
    clashAdjusted: clash.adjusted,
    boardBox: { x: 0, y: 0, w: 0, h: 0 },
    bugStrip: bugStripFor(state, strip),
    banner: r
      ? r.kind === 'won'
        ? wonByText(state)
        : r.kind === 'tie'
          ? 'Match tied'
          : 'No result'
      : inn.freeHit
        ? 'FREE HIT'
        : need
          ? `Need ${String(need.runs)} off ${String(need.balls)}`
          : null,
  };
}

const rate = (runs: number, balls: number, bpo: number) => (balls > 0 ? (runs * bpo) / balls : 0).toFixed(2);

/**
 * The last delivery's measured speed, km/h, or null when it was not measured.
 * One source for the strip, the rotating facts and the TV bug line, so the
 * three can never disagree about whether a speed exists.
 */
export function lastBallSpeedKmh(state: MatchState): number | null {
  const inn = state.current;
  const lastBall = inn.thisOver[inn.thisOver.length - 1] ?? inn.overs[inn.overs.length - 1]?.at(-1);
  if (lastBall) return lastBall.speedKmh ?? null;
  // Innings break (issue 25): the current innings is the empty chase,
  // so reading it alone made the last ball of the innings just ended
  // lose its speed the moment the innings closed. Until the chase's
  // first delivery, the freshest measured ball is still that one.
  // Once a chase ball exists (lastBall above) the old speed is gone.
  const prev = state.innings[state.innings.length - 2];
  if (!prev) return null;
  const prevLast = prev.thisOver[prev.thisOver.length - 1] ?? prev.overs[prev.overs.length - 1]?.at(-1);
  return prevLast?.speedKmh ?? null;
}

/** CRR, and in a chase the target, what is needed and the required rate; the partnership. */
export function stripFor(state: MatchState): StripItem[] {
  const inn = state.current;
  const bpo = state.setup.rules.ballsPerOver;
  const r = state.result;
  if (r) {
    const text =
      r.kind === 'won'
        ? `${state.setup.teams[r.winner].name.toUpperCase()} WON BY ${String(r.margin)} ${r.by === 'runs' ? 'RUNS' : 'WICKETS'}${r.superOver ? ' (SUPER OVER)' : ''}`
        : r.kind === 'tie'
          ? 'MATCH TIED'
          : 'NO RESULT';
    // The match-winning/last ball keeps its measured speed beside the
    // result (issue 25) — it used to vanish the moment the result
    // replaced the strip.
    const resultSpeed = lastBallSpeedKmh(state);
    return resultSpeed
      ? [{ text, hot: true }, { text: `LAST BALL ${String(resultSpeed)} KM/H (EST)`, hot: false }]
      : [{ text, hot: true }];
  }
  const out: StripItem[] = [];
  if (inn.freeHit) out.push({ text: 'FREE HIT', hot: true });
  const need = chase(state);
  if (need && state.target !== null) {
    out.push({ text: `NEED ${String(need.runs)} OFF ${String(need.balls)}`, hot: !inn.freeHit });
    out.push({ text: `TARGET ${String(state.target)}`, hot: false });
  }
  // Last ball's measured speed (ballSpeed.ts) — always an estimate. It sits
  // ahead of the rates: it is the freshest fact on the bar, and the designs
  // that draw only the first strip item (or first two) must reach it before
  // the next ball replaces it. It was last-but-one here and, worse, absent
  // from rotatingFacts — every renderer prefers facts over the strip once a
  // legal ball is bowled, so a measured speed never showed on any design
  // (FAISAL, 2026-12-18).
  const speed = lastBallSpeedKmh(state);
  if (speed) out.push({ text: `LAST BALL ${String(speed)} KM/H (EST)`, hot: false });
  if (inn.legalBalls > 0) out.push({ text: `CRR ${rate(inn.runs, inn.legalBalls, bpo)}`, hot: false });
  if (need && need.balls > 0) out.push({ text: `RRR ${rate(need.runs, need.balls, bpo)}`, hot: false });
  const stand = standOf(inn);
  if (inn.legalBalls > 0) out.push({ text: `P'SHIP ${String(stand.runs)} (${String(stand.balls)})`, hot: false });
  return out;
}

/**
 * The TV bug's orange line, from the same facts as the strip (same source, same conditions):
 * the chase line "TARGET: N | NEED X OFF Y BALLS (RRR r)" when a target is set; in the first
 * innings the same items the strip shows (run rate, last ball's speed, partnership); the
 * result once the match is done; FREE HIT while one is live. Null when there is nothing to
 * say yet (no ball bowled in the first innings).
 */
export function bugStripFor(state: MatchState, strip: StripItem[]): string | null {
  // Result plus the last ball's speed when measured (issue 25).
  if (state.result) return strip.length ? strip.map((s) => s.text).join(' · ') : null;
  if (state.current.freeHit) return 'FREE HIT';
  // A thriller chase keeps this line's pinned format (the TV-bug design fixes
  // it, and a test holds it): the thriller shows in the bar's red frame and
  // its urgent THRILLER fact instead.
  const need = chase(state);
  if (need && state.target !== null) {
    const speed = lastBallSpeedKmh(state);
    const line = `TARGET: ${String(state.target)} | NEED ${String(need.runs)} OFF ${String(need.balls)} BALLS (RRR ${need.rate.toFixed(2)})`;
    return speed ? `${line} · LAST BALL ${String(speed)} KM/H (EST)` : line;
  }
  return strip.length ? strip.map((s) => s.text).join(' · ') : null;
}

/** Runs a ball's mark added to the score: its own runs plus the wide / no-ball penalty the
 * mark leaves out (the same accounting as the Manhattan chart). */
const markRuns = (b: BallMark, rules: MatchState['setup']['rules']) =>
  b.runs + (b.label.startsWith('Wd') ? rules.wideRuns : b.label.startsWith('Nb') ? rules.noBallRuns : 0);

/**
 * The facts the scoreboard's info area rotates through, in show order — only the ones that
 * are true right now. The toss leads while the first innings is young; the rates and the
 * chase follow; then the story of the innings so far (projection, this over, the last
 * dozen balls, boundaries, top scorer, last wicket, a milestone approaching); the venue
 * and the match title close the cycle. A free hit and a just-fallen wicket are `urgent`:
 * they jump the queue. Nothing once the match has a result — the result line takes over.
 */
export function rotatingFacts(state: MatchState, venue?: string | null): RotFact[] {
  const inn = state.current;
  const bpo = state.setup.rules.ballsPerOver;
  if (state.result) {
    // Nothing rotates once the result is in — except the last ball's
    // measured speed, which must not vanish with the result (issue
    // 25); the result line itself rides the strip/banner.
    const resultSpeed = lastBallSpeedKmh(state);
    return resultSpeed
      ? [{ key: 'speed', label: 'LAST BALL', value: `${String(resultSpeed)} KM/H (EST)`, text: `LAST BALL ${String(resultSpeed)} KM/H (EST)`, urgent: false }]
      : [];
  }
  const names = new Map(state.setup.teams.flatMap((t) => t.players.map((x) => [x.id, x.name] as const)));
  const nameOf = (id: string | null | undefined) => (id ? (names.get(id) ?? '') : '').toUpperCase();
  const out: RotFact[] = [];
  const push = (key: string, label: string, value: string, urgent = false) =>
    out.push({ key, label, value, text: `${label} ${value}`, urgent });

  // The last ball's measured speed leads the rotation: it is only true until
  // the next delivery, so it cannot queue behind the toss/rates/story facts.
  // Not urgent — urgent pins the native/canvas fact window (and would outrank
  // a free hit or a fresh wicket); leading the list puts it in the first
  // rotation windows on every renderer instead. Without this fact the speed
  // lived only in the strip, which no renderer draws once facts exist.
  const speed = lastBallSpeedKmh(state);
  if (speed) push('speed', 'LAST BALL', `${String(speed)} KM/H (EST)`);

  // The toss, while the first innings is young (its first four overs).
  const toss = state.setup.toss;
  if (toss && state.innings.length <= 1 && inn.legalBalls <= 4 * bpo) {
    push('toss', 'TOSS', `${state.setup.teams[toss.winner].name.toUpperCase()} CHOSE TO ${toss.chose === 'bat' ? 'BAT' : 'BOWL'}`);
  }
  // A free hit is the next ball's whole story: it jumps the queue like a wicket.
  if (inn.freeHit) push('freehit', 'FREE', 'HIT', true);
  // A thriller chase (engine/thriller) leads the facts while it lasts: the bar
  // frames itself in red and this fact holds the window like a wicket does.
  if (isThriller(state)) {
    const needNow = chase(state);
    if (needNow) push('thriller', 'THRILLER', `NEED ${String(needNow.runs)} OFF ${String(needNow.balls)}`, true);
  }

  const live = inn.legalBalls > 0;
  const need = chase(state);
  if (live) push('crr', 'CRR', rate(inn.runs, inn.legalBalls, bpo));
  if (need) push('rrr', 'RRR', need.rate.toFixed(2));
  if (need && state.target !== null) push('need', 'NEED', `${String(need.runs)} OFF ${String(need.balls)}`);
  // A rain-affected chase carries its par score with the other chase facts:
  // the score needed right now to be level under the simplified DLS-style guide.
  if (state.setup.targetOverride != null && state.innings.length === 2) {
    const par = parScore(state);
    if (par != null) push('par', 'PAR (DLS GUIDE)', String(par));
  }
  // The win-probability estimate rides with the chase facts too (see
  // engine/winProb for the simple model — it is an estimate, and the label says so).
  const wp = winProbability(state);
  if (wp) push('winprob', 'WIN PROB (EST)', `${state.setup.teams[inn.batting].short.toUpperCase()} ${String(wp.batting)}%`);
  const lastWicket = inn.fallOfWickets[inn.fallOfWickets.length - 1];
  const stand = standOf(inn);
  if (live) push('pship', "P'SHIP", `${String(stand.runs)} (${String(stand.balls)})`);

  // Projected score: the current rate over the balls that remain. Only once the innings
  // has a shape (three overs) and only while balls remain.
  const ballsLeft = inningsQuotaOvers(state, inn) * bpo - inn.legalBalls;
  if (live && !inn.closed && inn.legalBalls >= 3 * bpo && ballsLeft > 0) {
    push('proj', 'PROJ', String(inn.runs + Math.round((inn.runs / inn.legalBalls) * ballsLeft)));
  }
  // This over so far — the over in progress, or the one just completed until the next
  // begins (the same convention as the this-over chips: `runsPerOver` already reads so).
  const overBars = runsPerOver(inn, state.setup.rules);
  if (overBars.length) push('over', 'THIS OVER', String(overBars.at(-1)?.runs ?? 0));
  // The last dozen deliveries, once a dozen exist.
  const marks = [...inn.overs.flat(), ...inn.thisOver];
  if (marks.length >= 12) {
    push('last12', 'LAST 12', String(marks.slice(-12).reduce((s, b) => s + markRuns(b, state.setup.rules), 0)));
  }
  const fours = inn.batters.reduce((s, b) => s + b.fours, 0);
  const sixes = inn.batters.reduce((s, b) => s + b.sixes, 0);
  if (fours + sixes > 0) push('bounds', 'BOUNDARIES', `4s ${String(fours)} · 6s ${String(sixes)}`);
  const top = inn.batters.reduce<(typeof inn.batters)[number] | null>((best, b) => (b.runs > (best?.runs ?? 0) ? b : best), null);
  if (top && top.runs >= 10) push('top', 'TOP SCORER', `${nameOf(top.player)} ${String(top.runs)} (${String(top.balls)})`);
  if (lastWicket) {
    const card = inn.batters.find((b) => b.player === lastWicket.player);
    push('wkt', 'LAST WKT', `${nameOf(lastWicket.player)} ${String(card?.runs ?? 0)} (${String(card?.balls ?? 0)})`, inn.legalBalls - lastWicket.balls <= bpo);
  }
  // A milestone approaching for a batter at the crease: a hundred watch beats a fifty.
  let milestone: { name: string; away: number; mark: number } | null = null;
  for (const id of [inn.striker, inn.nonStriker]) {
    const card = id ? inn.batters.find((b) => b.player === id) : undefined;
    if (!card) continue;
    for (const mark of [100, 50] as const) {
      const away = mark - card.runs;
      if (away > 0 && away <= (mark === 100 ? 20 : 15) && (!milestone || mark > milestone.mark)) {
        milestone = { name: nameOf(card.player), away, mark };
      }
    }
  }
  if (milestone) push('mile', 'MILESTONE', `${milestone.name} ${String(milestone.away)} FROM ${milestone.mark === 100 ? 'HUNDRED' : 'FIFTY'}`);
  if (venue) push('venue', 'VENUE', venue.toUpperCase());
  if (state.setup.title) push('match', 'MATCH', state.setup.title.toUpperCase());
  return out;
}

const HOW: Record<string, string> = {
  bowled: 'BOWLED',
  caught: 'CAUGHT',
  lbw: 'LBW',
  stumped: 'STUMPED',
  runout: 'RUN OUT',
  hitwicket: 'HIT WICKET',
  obstructing: 'OBSTRUCTING',
  handled: 'HANDLED BALL',
};

/**
 * The moment the last ball made, for the full-width sweep on the app and the stream: a fifty or
 * hundred first (it is the bigger story), then six, four, wicket. Retiring is not a wicket taken.
 */
export function momentFor(state: MatchState, p: Palette): Moment | null {
  for (let i = state.innings.length - 1; i >= 0; i--) {
    const inn = state.innings[i];
    if (!inn) continue;
    const b = inn.thisOver[inn.thisOver.length - 1] ?? inn.overs[inn.overs.length - 1]?.at(-1);
    if (!b) continue;
    const names = new Map(state.setup.teams.flatMap((t) => t.players.map((x) => [x.id, x.name] as const)));
    const card = inn.batters.find((c) => c.player === b.batter);
    const name = (names.get(b.batter ?? '') ?? '').toUpperCase();
    const gained = b.batRuns ?? (b.kind === 'run' || b.kind === 'four' || b.kind === 'six' ? b.runs : 0);
    if (card && gained > 0) {
      for (const [mark, label] of [[100, 'HUNDRED'], [50, 'FIFTY']] as const) {
        if (card.runs >= mark && card.runs - gained < mark) {
          return { label, colour: p.accent, sub: `${name} · ${String(card.runs)} (${String(card.balls)})`, accent: p.panel };
        }
      }
    }
    if (b.kind === 'six') return { label: 'SIX', colour: p.six, sub: name, accent: p.accent };
    if (b.kind === 'four') return { label: 'FOUR', colour: p.four, sub: name, accent: p.accent };
    if (b.kind === 'wicket' && b.dismissal !== 'retired') {
      const outId = inn.fallOfWickets[inn.fallOfWickets.length - 1]?.player ?? b.batter ?? '';
      const outCard = inn.batters.find((c) => c.player === outId);
      const who = (names.get(outId) ?? '').toUpperCase();
      const how = HOW[b.dismissal ?? ''] ?? 'OUT';
      return {
        label: 'WICKET',
        how: b.dismissal ?? 'out',
        colour: p.wicket,
        sub: outCard ? `${who} · ${how} · ${String(outCard.runs)} (${String(outCard.balls)})` : `${who} · ${how}`,
        accent: p.accent,
      };
    }
    return null;
  }
  return null;
}

/**
 * The replay card for the last ball — EVERY ball (FAISAL, 2026-12-18:
 * "har ball ka replay dekh saken, sirf boundaries aur wickets ka nahi").
 * A 4/6/wicket/milestone keeps its moment card and animation; an ordinary
 * ball (dot, single, wide…) gets a plain card naming what happened, so the
 * Replay button and the "Show replay?" prompt always target the latest
 * delivery instead of an older boundary. Null only when no ball exists.
 */
export function replayCardFor(state: MatchState, p: Palette): Moment | null {
  const moment = momentFor(state, p);
  if (moment) return moment;
  const b = lastBall(state);
  if (!b) return null;
  const names = new Map(state.setup.teams.flatMap((t) => t.players.map((x) => [x.id, x.name] as const)));
  const name = (names.get(b.batter ?? '') ?? '').toUpperCase();
  const label =
    b.kind === 'dot'
      ? 'DOT BALL'
      : b.kind === 'run'
        ? `${String(b.runs)} ${b.runs === 1 ? 'RUN' : 'RUNS'}`
        : b.kind === 'extra'
          ? b.label.startsWith('Wd')
            ? 'WIDE'
            : b.label.startsWith('Nb')
              ? 'NO BALL'
              : b.label.includes('Lb')
                ? 'LEG BYE'
                : 'BYE'
          : 'REPLAY';
  return { label, colour: p.accent, sub: name, accent: p.panel };
}

/** The event the last ball made, for the score zone's flip (see ScoreModel.event). */
export function eventFor(state: MatchState, p: Palette): ScoreModel['event'] {
  const b = lastBall(state);
  if (!b) return null;
  if (b.kind === 'six') return { kind: 'six', label: 'SIX', colour: p.six };
  if (b.kind === 'four') return { kind: 'four', label: 'FOUR', colour: p.four };
  if (b.kind === 'wicket' && b.dismissal !== 'retired') return { kind: 'wicket', label: 'WICKET', colour: p.wicket };
  return null;
}

/**
 * A milestone crossed on the last ball: the striker's card passed a multiple of 50
 * (50, 100, 150, 200…) with that ball's runs. The truck carries the number reached.
 * Walks the innings back like momentFor — the ball that ends one innings is still
 * the last ball when the next, empty innings has already opened.
 */
export function milestoneFor(state: MatchState): { runs: number; name: string } | null {
  for (let i = state.innings.length - 1; i >= 0; i--) {
    const inn = state.innings[i];
    if (!inn) continue;
    const b = inn.thisOver[inn.thisOver.length - 1] ?? inn.overs[inn.overs.length - 1]?.at(-1);
    if (!b) continue;
    const card = inn.batters.find((c) => c.player === b.batter);
    if (!card) return null;
    const gained = b.batRuns ?? (b.kind === 'run' || b.kind === 'four' || b.kind === 'six' ? b.runs : 0);
    if (gained <= 0) return null;
    const names = new Map(state.setup.teams.flatMap((t) => t.players.map((x) => [x.id, x.name] as const)));
    for (const mark of [200, 150, 100, 50]) {
      if (card.runs >= mark && card.runs - gained < mark) {
        return { runs: mark, name: (names.get(card.player) ?? '').toUpperCase() };
      }
    }
    return null;
  }
  return null;
}

/**
 * A duck on the last ball: it took a wicket (retiring is not a dismissal) and the
 * batsman who fell had scored nothing. Golden or not — any duck walks.
 */
export function duckFor(state: MatchState): { name: string } | null {
  for (let i = state.innings.length - 1; i >= 0; i--) {
    const inn = state.innings[i];
    if (!inn) continue;
    const b = inn.thisOver[inn.thisOver.length - 1] ?? inn.overs[inn.overs.length - 1]?.at(-1);
    if (!b) continue;
    if (b.kind !== 'wicket' || b.dismissal === 'retired') return null;
    const outId = inn.fallOfWickets[inn.fallOfWickets.length - 1]?.player ?? b.batter ?? '';
    const card = inn.batters.find((c) => c.player === outId);
    if (!card || card.runs !== 0) return null;
    const names = new Map(state.setup.teams.flatMap((t) => t.players.map((x) => [x.id, x.name] as const)));
    return { name: (names.get(outId) ?? '').toUpperCase() };
  }
  return null;
}

/** The ball that just happened, if it deserves a celebration. */
export function celebrationFor(b: BallMark | undefined, p: Palette): { label: string; colour: string } | null {
  if (!b) return null;
  if (b.kind === 'six') return { label: 'SIX!', colour: p.six };
  if (b.kind === 'four') return { label: 'FOUR!', colour: p.four };
  // Retiring is not a wicket taken; nothing to celebrate on the stream.
  if (b.kind === 'wicket' && b.dismissal !== 'retired') return { label: 'WICKET!', colour: p.wicket };
  return null;
}

/** Total deliveries so far — grows with each ball, shrinks on undo. */
export function deliveries(state: MatchState): number {
  return state.innings.reduce((n, i) => n + i.thisOver.length + i.overs.reduce((a, o) => a + o.length, 0), 0);
}

/**
 * The latest delivery of the match. The ball that ends the first innings also opens the second
 * (still empty), so the search walks back through earlier innings instead of stopping there.
 */
export function lastBall(state: MatchState): BallMark | undefined {
  for (let i = state.innings.length - 1; i >= 0; i--) {
    const inn = state.innings[i];
    if (!inn) continue;
    const last = inn.thisOver[inn.thisOver.length - 1] ?? inn.overs[inn.overs.length - 1]?.at(-1);
    if (last) return last;
  }
  return undefined;
}
