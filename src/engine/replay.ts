import type {
  BallMark,
  BatterCard,
  BowlerCard,
  DismissalKind,
  InningsState,
  MatchEvent,
  MatchSetup,
  MatchState,
  PlayerId,
  Result,
  Wicket,
} from './types';

type BallEvent = Extract<MatchEvent, { type: 'ball' }>;

/** Dismissals the bowler is credited with. */
const BOWLER_WICKETS: ReadonlySet<DismissalKind> = new Set([
  'bowled',
  'caught',
  'lbw',
  'stumped',
  'hitwicket',
]);

/** Only these can happen off a no-ball or a free hit. */
const NO_BALL_SAFE: ReadonlySet<DismissalKind> = new Set(['runout', 'obstructing', 'handled']);
/** A wide cannot be bowled, caught or lbw. */
const WIDE_SAFE: ReadonlySet<DismissalKind> = new Set([
  'stumped',
  'runout',
  'hitwicket',
  'obstructing',
  'handled',
]);
/** Dismissals where the non-striker can be the one out. */
const EITHER_END: ReadonlySet<DismissalKind> = new Set(['runout', 'obstructing', 'retired']);

interface Working extends InningsState {
  /** Runs charged to the bowler in the over in progress (for maidens). */
  overConceded: number;
}

function newInnings(batting: 0 | 1, superOver = false): Working {
  return {
    batting,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    extras: { wide: 0, noball: 0, bye: 0, legbye: 0 },
    batters: [],
    bowlers: [],
    order: [],
    striker: null,
    nonStriker: null,
    bowler: null,
    freeHit: false,
    thisOver: [],
    overs: [],
    fallOfWickets: [],
    needs: 'openers',
    lastOverBowler: null,
    closed: false,
    declared: false,
    ...(superOver ? { superOver: true } : {}),
    overConceded: 0,
  };
}

const other = (team: 0 | 1): 0 | 1 => (team === 0 ? 1 : 0);

function batterCard(inn: Working, player: PlayerId): BatterCard {
  let card = inn.batters.find((b) => b.player === player);
  if (!card) {
    card = { player, runs: 0, balls: 0, fours: 0, sixes: 0 };
    inn.batters.push(card);
    inn.order.push(player);
  }
  return card;
}

function bowlerCard(inn: Working, player: PlayerId): BowlerCard {
  let card = inn.bowlers.find((b) => b.player === player);
  if (!card) {
    card = { player, balls: 0, runs: 0, wickets: 0, maidens: 0, wides: 0, noballs: 0 };
    inn.bowlers.push(card);
  }
  return card;
}

/** Wickets that end the innings: everyone but one, or everyone with last-man-stands. */
function allOutAt(setup: MatchSetup, inn: Working): number {
  const size = setup.teams[inn.batting].players.length;
  return setup.rules.lastManStands ? size : size - 1;
}

function isLastManAlone(setup: MatchSetup, inn: Working): boolean {
  const size = setup.teams[inn.batting].players.length;
  return setup.rules.lastManStands && inn.wickets === size - 1;
}

function computeNeeds(setup: MatchSetup, inn: Working): InningsState['needs'] {
  if (inn.closed) return null;
  if (inn.order.length === 0) return 'openers';
  const alone = isLastManAlone(setup, inn);
  if (!inn.striker || (!inn.nonStriker && !alone)) return 'batter';
  if (!inn.bowler) return 'bowler';
  return null;
}

function markFor(e: BallEvent, legal: boolean): BallMark {
  const runs = e.runs;
  const w = e.wicket ? '+W' : '';
  const fromBat = e.extra === undefined || (e.extra === 'noball' && (e.noBallRunsFrom ?? 'bat') === 'bat');
  const batRuns = fromBat ? runs : 0;
  if (e.extra === 'wide') {
    return { label: `Wd${runs ? `+${String(runs)}` : ''}${w}`, legal, runs, batRuns, kind: e.wicket ? 'wicket' : 'extra' };
  }
  if (e.extra === 'noball') {
    // A boundary off the bat on a no-ball is still a FOUR/SIX (issue 14):
    // kind four/six is what the flip, truck, moment, voice and highlights
    // all key on. The label keeps Nb+ so the over still reads honestly.
    // No-ball byes stay 'extra' — the bat never touched it.
    const kind = e.wicket
      ? 'wicket'
      : e.boundary && fromBat && runs === 6
        ? 'six'
        : e.boundary && fromBat && runs === 4
          ? 'four'
          : 'extra';
    return { label: `Nb${runs ? `+${String(runs)}` : ''}${w}`, legal, runs, batRuns, kind };
  }
  if (e.extra === 'bye' || e.extra === 'legbye') {
    const tag = e.extra === 'bye' ? 'B' : 'Lb';
    return { label: `${String(runs)}${tag}${w}`, legal, runs, batRuns, kind: e.wicket ? 'wicket' : 'extra' };
  }
  if (e.wicket) return { label: runs ? `${String(runs)}+W` : 'W', legal, runs, batRuns, kind: 'wicket' };
  if (e.boundary && runs === 6) return { label: '6', legal, runs, batRuns, kind: 'six' };
  if (e.boundary && runs === 4) return { label: '4', legal, runs, batRuns, kind: 'four' };
  return { label: runs === 0 ? '•' : String(runs), legal, runs, batRuns, kind: runs === 0 ? 'dot' : 'run' };
}

/**
 * Why an event cannot be recorded right now, in plain words — or null if it can.
 * The screen calls this before adding an event, so an impossible score is never stored.
 */
export function problemWith(state: MatchState, e: MatchEvent): string | null {
  const { setup } = state;
  const inn = state.current;
  if (e.type === 'super-over') {
    return state.result?.kind === 'tie' ? null : 'A Super Over can only follow a tied match.';
  }
  if (state.result) return 'The match is over.';
  if (inn.closed) return 'This innings is over.';
  const battingIds = new Set(setup.teams[inn.batting].players.map((p) => p.id));
  const bowlingIds = new Set(setup.teams[other(inn.batting)].players.map((p) => p.id));
  const dismissed = new Set(inn.batters.filter((b) => b.out).map((b) => b.player));

  switch (e.type) {
    case 'openers':
      if (inn.needs !== 'openers') return 'Openers are already in.';
      if (e.striker === e.nonStriker) return 'Choose two different batters.';
      if (!battingIds.has(e.striker) || !battingIds.has(e.nonStriker)) return 'Batters must be from the batting team.';
      if (!bowlingIds.has(e.bowler)) return 'The bowler must be from the other team.';
      return null;
    case 'batter':
      if (inn.needs !== 'batter') return 'No new batter is needed now.';
      if (!battingIds.has(e.player)) return 'The batter must be from the batting team.';
      if (!e.onStrike && inn.nonStriker) return 'The non-striker is already in.';
      if (inn.order.includes(e.player)) {
        // Retired hurt may return; a batter who was dismissed may not.
        const card = inn.batters.find((b) => b.player === e.player);
        if (card?.out?.kind !== 'retired') return 'This batter has already batted.';
      }
      return null;
    case 'bowler':
      if (inn.needs === 'openers') return 'Choose the openers first.';
      if (!bowlingIds.has(e.player)) return 'The bowler must be from the other team.';
      if (e.player === inn.lastOverBowler) return 'A bowler cannot bowl two overs in a row.';
      if (inn.bowler && inn.legalBalls % setup.rules.ballsPerOver !== 0) return 'The bowler can only change at the start of an over.';
      return null;
    case 'swap':
      if (!inn.striker || !inn.nonStriker) return 'Both batters are not in.';
      return null;
    case 'end-innings':
      return null;
    case 'ball': {
      if (inn.needs === 'openers') return 'Choose the openers and bowler first.';
      if (inn.needs === 'batter') return 'Choose the new batter first.';
      if (inn.needs === 'bowler') return 'Choose the bowler for the new over first.';
      if (!Number.isInteger(e.runs) || e.runs < 0 || e.runs > 100) return 'Runs must be 0 to 100.';
      if (e.boundary && e.runs !== 4 && e.runs !== 6) return 'A boundary is 4 or 6.';
      if (e.extra === 'wide' && e.boundary) return 'A wide cannot be a boundary.';
      if (e.boundary && e.runs === 6 && e.extra && !(e.extra === 'noball' && (e.noBallRunsFrom ?? 'bat') === 'bat')) {
        return 'A six comes only off the bat.';
      }
      if (e.noBallRunsFrom && e.extra !== 'noball') return 'This is only for a no-ball.';
      if ((e.extra === 'bye' || e.extra === 'legbye') && e.runs === 0) return 'A bye needs at least 1 run.';
      if (e.wicket) {
        const w = e.wicket;
        if (dismissed.has(w.out)) return 'This batter is already out.';
        if (w.out !== inn.striker && w.out !== inn.nonStriker) return 'The batter out must be in.';
        if (w.out !== inn.striker && !EITHER_END.has(w.kind)) return 'Only the striker can be out this way.';
        if (e.extra === 'wide' && !WIDE_SAFE.has(w.kind)) return 'No bowled, caught or LBW off a wide.';
        if (e.extra === 'noball' && !NO_BALL_SAFE.has(w.kind)) return 'Only a run out off a no-ball.';
        if (w.kind === 'retired' && (e.runs !== 0 || e.extra || e.boundary)) {
          return 'Retiring happens between balls, with no runs or extras.';
        }
        if (inn.freeHit && w.kind !== 'retired' && !NO_BALL_SAFE.has(w.kind)) return 'Only a run out on a free hit.';
        if (w.fielder && !bowlingIds.has(w.fielder)) return 'The fielder must be from the other team.';
      }
      return null;
    }
  }
}

/**
 * Retired out happens between deliveries: it counts as a wicket for the batting side but is not
 * a ball — no ball for the batter or bowler, the over does not move, a free hit is kept.
 */
function retire(setup: MatchSetup, inn: Working, w: Wicket, bowler: PlayerId): void {
  inn.wickets += 1;
  batterCard(inn, w.out).out = { ...w, bowler };
  inn.fallOfWickets.push({ wicket: inn.wickets, runs: inn.runs, balls: inn.legalBalls, player: w.out, dismissal: 'retired' });
  // No mark in thisOver: retiring is not a ball, and anything that counts the marks in the
  // over (highlights, delivery counts, the over display) must not see it as one.
  if (inn.striker === w.out) inn.striker = null;
  if (inn.nonStriker === w.out) inn.nonStriker = null;
  if (isLastManAlone(setup, inn) && !inn.striker && inn.nonStriker) {
    inn.striker = inn.nonStriker;
    inn.nonStriker = null;
  }
}

function applyBall(setup: MatchSetup, inn: Working, e: BallEvent): void {
  const rules = setup.rules;
  const striker = inn.striker as PlayerId;
  const bowler = inn.bowler as PlayerId;
  if (e.wicket?.kind === 'retired') {
    retire(setup, inn, e.wicket, bowler);
    return;
  }
  const legal = e.extra !== 'wide' && e.extra !== 'noball';
  const penalty = e.extra === 'wide' ? rules.wideRuns : e.extra === 'noball' ? rules.noBallRuns : 0;
  const fromBat = e.extra === undefined || (e.extra === 'noball' && (e.noBallRunsFrom ?? 'bat') === 'bat');

  inn.runs += penalty + e.runs;

  // Extras by kind.
  if (e.extra === 'wide') inn.extras.wide += penalty + e.runs;
  if (e.extra === 'noball') {
    inn.extras.noball += penalty;
    if (e.noBallRunsFrom === 'bye') inn.extras.bye += e.runs;
    if (e.noBallRunsFrom === 'legbye') inn.extras.legbye += e.runs;
  }
  if (e.extra === 'bye') inn.extras.bye += e.runs;
  if (e.extra === 'legbye') inn.extras.legbye += e.runs;

  // Batter: faces every ball but a wide; scores only what came off the bat.
  const bat = batterCard(inn, striker);
  if (e.extra !== 'wide') bat.balls += 1;
  if (fromBat) {
    bat.runs += e.runs;
    if (e.boundary && e.runs === 4) bat.fours += 1;
    if (e.boundary && e.runs === 6) bat.sixes += 1;
  }

  // Bowler: charged for wides, no-balls and runs off the bat — never for byes or leg-byes.
  const bowl = bowlerCard(inn, bowler);
  const conceded =
    e.extra === 'wide' ? penalty + e.runs : e.extra === 'noball' ? penalty + (fromBat ? e.runs : 0) : fromBat ? e.runs : 0;
  bowl.runs += conceded;
  inn.overConceded += conceded;
  if (legal) bowl.balls += 1;
  if (e.extra === 'wide') bowl.wides += 1;
  if (e.extra === 'noball') bowl.noballs += 1;

  if (legal) inn.legalBalls += 1;
  inn.thisOver.push({ ...markFor(e, legal), batter: striker, bowler, ...(e.wicket ? { dismissal: e.wicket.kind } : {}), ...(e.speedKmh !== undefined ? { speedKmh: e.speedKmh } : {}) });

  // The batters cross on an odd number of runs actually run (never on a boundary).
  if (!e.boundary && e.runs % 2 === 1 && inn.nonStriker) {
    [inn.striker, inn.nonStriker] = [inn.nonStriker, inn.striker];
  }

  // Free hit follows a no-ball, and carries over a wide bowled on the free hit.
  inn.freeHit = rules.freeHit && (e.extra === 'noball' || (inn.freeHit && e.extra === 'wide'));

  if (e.wicket) {
    const w = e.wicket;
    inn.wickets += 1;
    const outCard = batterCard(inn, w.out);
    outCard.out = { ...w, bowler };
    if (BOWLER_WICKETS.has(w.kind)) bowl.wickets += 1;
    inn.fallOfWickets.push({ wicket: inn.wickets, runs: inn.runs, balls: inn.legalBalls, player: w.out, dismissal: w.kind });
    if (inn.striker === w.out) inn.striker = null;
    if (inn.nonStriker === w.out) inn.nonStriker = null;
    // Last man standing: the survivor keeps (or takes) the strike.
    if (isLastManAlone(setup, inn) && !inn.striker && inn.nonStriker) {
      inn.striker = inn.nonStriker;
      inn.nonStriker = null;
    }
  }

  // End of the over: change ends, record a maiden, and ask for the next bowler.
  if (legal && inn.legalBalls % rules.ballsPerOver === 0) {
    if (inn.overConceded === 0) bowl.maidens += 1;
    inn.overs.push(inn.thisOver);
    inn.thisOver = [];
    inn.overConceded = 0;
    if (inn.nonStriker || inn.striker) [inn.striker, inn.nonStriker] = [inn.nonStriker, inn.striker];
    if (isLastManAlone(setup, inn) && !inn.striker) {
      inn.striker = inn.nonStriker;
      inn.nonStriker = null;
    }
    inn.lastOverBowler = bowler;
    inn.bowler = null;
  }
}

function shouldClose(setup: MatchSetup, inn: Working, target: number | null, isFirst = false): boolean {
  if (inn.superOver) {
    // A Super Over innings is one over and ends at two wickets, whatever the match's size.
    if (inn.wickets >= 2) return true;
    if (inn.legalBalls >= setup.rules.ballsPerOver) return true;
    if (target !== null && inn.runs >= target) return true;
    return false;
  }
  if (inn.wickets >= allOutAt(setup, inn)) return true;
  // A rain cut lowers setup.overs for the chase alone; the first innings keeps
  // the allocation it was actually played under (setup.dls.innings1Overs), or
  // replaying it under the smaller quota would close it early and break the match.
  const quota = isFirst ? (setup.dls?.innings1Overs ?? setup.overs) : setup.overs;
  if (inn.legalBalls >= quota * setup.rules.ballsPerOver) return true;
  if (target !== null && inn.runs >= target) return true;
  return false;
}

function resultOf(setup: MatchSetup, first: Working, second: Working): Result {
  // A rain-revised target (setup.targetOverride) replaces first.runs + 1 wholesale.
  const target = setup.targetOverride ?? first.runs + 1;
  if (second.runs >= target) {
    // Wickets in hand are always players − 1: even with last-man-stands, the last man alone
    // is the final wicket, not a wicket in hand — so the margin is the wickets remaining,
    // not the dismissals left before the innings would end.
    const size = setup.teams[second.batting].players.length;
    return { kind: 'won', winner: second.batting, by: 'wickets', margin: size - 1 - second.wickets };
  }
  if (second.runs === target - 1) return { kind: 'tie' };
  return { kind: 'won', winner: first.batting, by: 'runs', margin: target - 1 - second.runs };
}

/** A Super Over is settled on runs alone: more runs wins it, level scores tie it again. */
function superResult(first: Working, second: Working): Result {
  if (second.runs !== first.runs) {
    const winner = second.runs > first.runs ? second : first;
    return { kind: 'won', winner: winner.batting, by: 'runs', margin: Math.abs(second.runs - first.runs), superOver: true };
  }
  return { kind: 'tie' };
}

/**
 * Rebuilds the whole match from its events. Pure: same inputs, same score, every time.
 * `onStep`, if given, sees the state after each event in one pass; it must copy what it keeps,
 * because the same objects go on changing.
 */
export function replay(
  setup: MatchSetup,
  events: readonly MatchEvent[],
  onStep?: (state: MatchState) => void,
): MatchState {
  const innings: Working[] = [newInnings(setup.battingFirst)];
  let result: Result | null = null;
  const current = () => innings[innings.length - 1] as Working;
  const target = () => {
    if (innings.length === 2) return setup.targetOverride ?? (innings[0] as Working).runs + 1;
    // The second innings of a Super Over pair chases the first one's score + 1.
    const cur = innings[innings.length - 1] as Working;
    if (cur.superOver && innings.length % 2 === 0) return (innings[innings.length - 2] as Working).runs + 1;
    return null;
  };

  for (const e of events) {
    const inn = current();
    switch (e.type) {
      case 'openers':
        batterCard(inn, e.striker);
        batterCard(inn, e.nonStriker);
        inn.striker = e.striker;
        inn.nonStriker = e.nonStriker;
        inn.bowler = e.bowler;
        bowlerCard(inn, e.bowler);
        break;
      case 'batter':
        {
          const card = batterCard(inn, e.player);
          // A retired-hurt batter returns: they are not out any more.
          if (card.out?.kind === 'retired') card.out = undefined;
        }
        if (e.onStrike) {
          if (inn.striker) inn.nonStriker = inn.striker;
          inn.striker = e.player;
        } else if (!inn.nonStriker) {
          inn.nonStriker = e.player;
        } else {
          inn.striker = e.player;
        }
        break;
      case 'bowler':
        inn.bowler = e.player;
        bowlerCard(inn, e.player);
        break;
      case 'swap':
        [inn.striker, inn.nonStriker] = [inn.nonStriker, inn.striker];
        break;
      case 'ball':
        applyBall(setup, inn, e);
        break;
      case 'end-innings':
        inn.closed = true;
        if (e.reason === 'declared') inn.declared = true;
        if (e.reason === 'abandoned') result = { kind: 'abandoned' };
        break;
      case 'super-over':
        // problemWith only lets this through on a tied result. The match is
        // undecided again; the side that batted second in the match bats
        // first in the Super Over.
        result = null;
        innings.push(newInnings((innings[1] as Working).batting, true));
        break;
    }

    // An event that itself opened a new innings (the Super Over) has nothing to close.
    if (current() === inn) {
      if (!inn.closed && shouldClose(setup, inn, target(), inn === innings[0])) inn.closed = true;
      if (inn.closed && !result) {
        if (innings.length === 1) innings.push(newInnings(other(setup.battingFirst)));
        else if (inn.superOver && innings.length % 2 === 1) innings.push(newInnings(other(inn.batting), true));
        else if (inn.superOver) result = superResult(innings[innings.length - 2] as Working, inn);
        else result = resultOf(setup, innings[0] as Working, inn);
      }
    }
    for (const i of innings) i.needs = computeNeeds(setup, i);
    onStep?.({ setup, innings, current: current(), target: target(), result });
  }

  for (const i of innings) i.needs = computeNeeds(setup, i);
  return { setup, innings, current: current(), target: target(), result };
}

/** Overs as cricket writes them: 12 legal balls of 6-ball overs is "2.0", 14 is "2.2". */
export function oversText(legalBalls: number, ballsPerOver = 6): string {
  return `${String(Math.floor(legalBalls / ballsPerOver))}.${String(legalBalls % ballsPerOver)}`;
}

export function runRate(runs: number, legalBalls: number, ballsPerOver = 6): number {
  return legalBalls === 0 ? 0 : (runs * ballsPerOver) / legalBalls;
}

/**
 * The overs THIS innings is played over — never blindly setup.overs: a Super
 * Over innings is one over whatever the match's size, and a rain cut lowers
 * setup.overs for the chase alone while the first innings keeps the
 * allocation it was played under. Every need/RRR/overs/projected figure
 * reads its quota from here, so they cannot disagree.
 */
export function inningsQuotaOvers(state: MatchState, inn: InningsState = state.current): number {
  if (inn.superOver) return 1;
  if (inn === state.innings[0]) return state.setup.dls?.innings1Overs ?? state.setup.overs;
  return state.setup.overs;
}

/** "Team B won by 10 runs (Super Over)" — a Super Over win is never a plain
 * win (types.ts). Null unless the result is a win. The one place the label
 * is written; scoreboard, scorecard and cards all read it from here. */
export function wonByText(state: MatchState): string | null {
  const r = state.result;
  if (r?.kind !== 'won') return null;
  const unit = r.by === 'runs' ? (r.margin === 1 ? 'run' : 'runs') : r.margin === 1 ? 'wicket' : 'wickets';
  return `${state.setup.teams[r.winner].name} won by ${String(r.margin)} ${unit}${r.superOver ? ' (Super Over)' : ''}`;
}

/** What the chasing side needs: runs, balls left, and the required rate. */
export function chase(state: MatchState): { runs: number; balls: number; rate: number } | null {
  if (state.target === null || state.result) return null;
  const inn = state.current;
  const balls = inningsQuotaOvers(state, inn) * state.setup.rules.ballsPerOver - inn.legalBalls;
  const runs = Math.max(0, state.target - inn.runs);
  return { runs, balls, rate: balls > 0 ? (runs * state.setup.rules.ballsPerOver) / balls : 0 };
}
