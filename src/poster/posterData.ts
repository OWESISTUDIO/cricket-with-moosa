import { TEAM_COLOURS } from '@/design/themes';
import { dayText, formatLabel } from '@/engine/labels';
import { playerOfTheMatch } from '@/engine/potm';
import { oversText } from '@/engine/replay';
import { playerStats } from '@/engine/stats';
import { mergeLinkedStats } from '@/engine/career';
import { topBatters, topBowlers } from '@/engine/top';
import { champion, groupTables, isFinalFixture, isSemiFixture, pointsTable, seriesScore, type Fixture, type TableRow, type Tournament } from '@/engine/tournament';
import type { MatchState } from '@/engine/types';
import { liveUrl } from '@/live/links';
import { canonicalTime } from '@/live/inputLimits';
import type { StoredMatch } from '@/store/matches';
import { sanitizeLogoUrl } from '@/team/teamLogo';

/**
 * Everything a match poster prints, worked out from the stored match (and, for a
 * finished match, its replayed state) and nothing else — a poster never invents a
 * date, a score or a player honour. The poster components only draw what is here,
 * so this module is where the truth of both posters is tested.
 */

export interface PosterSide {
  name: string;
  short: string;
  colour: string;
  logoUrl?: string;
}

export interface UpcomingPosterData {
  kind: 'upcoming';
  title: string;
  /** 'T20 · 20 overs' — the wizard's format names, then the overs. */
  formatText: string;
  /** 'Sat, 20 Dec 2026' — the scheduled day when one was picked, else the day the match was made. */
  dateText: string;
  /** '5:30 PM' when a start time was picked with the day, else null (the row is left off). */
  timeText: string | null;
  venue: string | null;
  /** The match's real live code, printed big so it can be typed into the app. */
  code: string;
  /** The live-score link the poster's QR code encodes — the same link the success screen's QR carries. */
  link: string;
  teams: [PosterSide, PosterSide];
  /** The logo of the tournament this match belongs to, when it has one — drawn in the header beside the brand. */
  tournamentLogo?: string | null;
  /** That tournament's name, printed with its logo under the brand row. */
  tournamentName?: string | null;
}

export interface PosterInningsLine {
  side: 0 | 1;
  /** '148/6', or null when that side never batted. */
  scoreText: string | null;
  /** '20 ov' — the overs the innings lasted, as the scorecard writes them. */
  oversText: string | null;
}

export interface PosterPerformer {
  name: string;
  team: 0 | 1;
  /** '62* (38)' for a batter, '3/28 (4 ov)' for a bowler, the engine's own words for the player of the match. */
  figures: string;
}

export interface ResultPosterData {
  kind: 'result';
  title: string;
  /** The day the match was played: the day it started, else the day it was made. */
  dateText: string;
  venue: string | null;
  outcome: 'won' | 'tie' | 'abandoned';
  /** The winning side, or null on a tie / no result. */
  winner: 0 | 1 | null;
  /** 'Royal XI won by 6 wickets', 'Match tied', 'No result' — the scorecard's own sentence. */
  resultText: string;
  /** Both sides in batting order (first innings first). */
  innings: [PosterInningsLine, PosterInningsLine];
  topScorer: PosterPerformer | null;
  bestBowling: PosterPerformer | null;
  /** The engine's player of the match (src/engine/potm.ts), derived from the scorecard alone. */
  playerOfTheMatch: PosterPerformer | null;
  teams: [PosterSide, PosterSide];
  /** The logo of the tournament this match belongs to, when it has one — drawn in the header beside the brand. */
  tournamentLogo?: string | null;
  /** That tournament's name, printed with its logo under the brand row. */
  tournamentName?: string | null;
}

export interface TournamentPosterFixture {
  home: string;
  away: string;
  /** 'Round 2', 'Semi-final', 'Final'. */
  label: string;
}

export interface TournamentPosterTableRow {
  name: string;
  short: string;
  colour: string;
  played: number;
  points: number;
}

export interface TournamentPosterData {
  kind: 'tournament';
  name: string;
  /** The tournament's own logo (a local image), or null — it sits in the header beside the brand. */
  logoUrl: string | null;
  /** 'T20 · 20 overs' — the same format words the match posters use. */
  formatText: string;
  teams: PosterSide[];
  /** '6 of 10 matches played'. */
  progressText: string;
  /** The champion's name once the final has a result, else null. */
  champion: string | null;
  /** True when this "tournament" is a two-team series (the champion line then reads SERIES WINNERS). */
  series?: boolean;
  /** The next fixtures still to play (up to four), or empty once every fixture has a result. */
  fixtures: TournamentPosterFixture[];
  /** The top four of the points table — shown when no fixtures remain (or the league is done). */
  table: TournamentPosterTableRow[];
}

/** A tournament team's colour: the same spread the tournament screen gives it, so poster and screen agree. */
export const tournamentTeamColour = (t: Tournament, teamId: string): string =>
  TEAM_COLOURS[(Math.max(0, t.teams.findIndex((x) => x.id === teamId)) * 5) % TEAM_COLOURS.length] ?? '#D62828';

const fixtureLabel = (f: Fixture, series = false): string =>
  isSemiFixture(f) ? 'Semi-final' : isFinalFixture(f) ? 'Final' : series ? `Match ${String(f.round)}` : `Round ${String(f.round)}`;

/**
 * Everything the tournament poster prints, from the tournament and its matches
 * alone: the teams, then either the next fixtures still to come or — once there
 * are none left — the top of the points table, and the champion when there is one.
 */
export function tournamentPosterData(t: Tournament, matchOf: (matchId: string) => MatchState | undefined): TournamentPosterData {
  const resultOf = (f: Fixture) => (f.matchId ? matchOf(f.matchId)?.result : undefined);
  const played = t.fixtures.filter((f) => !!resultOf(f)).length;
  const upcoming = t.fixtures.filter((f) => !resultOf(f));
  const champ = champion(t, matchOf);
  // A series has no final: its champion is the series winner once decided, and
  // its progress line carries the series score ("Alpha Aces 2 – 1 Charlie Kings").
  const series = t.kind === 'series' ? seriesScore(t, matchOf) : null;
  const seriesWinner = series?.winner ? (t.teams.find((x) => x.id === series.winner)?.name ?? null) : null;
  return {
    kind: 'tournament',
    name: t.name,
    logoUrl: sanitizeLogoUrl(t.logoUrl) ?? null,
    formatText: `${formatLabel(t.overs)} · ${String(t.overs)} overs`,
    teams: t.teams.map((tm) => ({ name: tm.name, short: tm.short, colour: tournamentTeamColour(t, tm.id) })),
    progressText: series
      ? `${t.teams[0]?.name ?? ''} ${String(series.wins[0])} – ${String(series.wins[1])} ${t.teams[1]?.name ?? ''} · ${String(played)} of ${String(t.fixtures.length)} played`
      : `${String(played)} of ${String(t.fixtures.length)} matches played`,
    champion: champ?.name ?? seriesWinner,
    series: t.kind === 'series',
    fixtures: upcoming.slice(0, 4).map((f) => ({
      home: t.teams.find((x) => x.id === f.home)?.name ?? '?',
      away: t.teams.find((x) => x.id === f.away)?.name ?? '?',
      label: fixtureLabel(f, t.kind === 'series'),
    })),
    table: pointsTable(t, matchOf)
      .slice(0, 4)
      .map((r) => ({ name: r.team.name, short: r.team.short, colour: tournamentTeamColour(t, r.team.id), played: r.played, points: r.points })),
  };
}

export interface PointsTablePosterRow {
  name: string;
  short: string;
  colour: string;
  played: number;
  won: number;
  lost: number;
  /** Ties + no-results, the table's own T/NR column. */
  tiedNoResult: number;
  points: number;
  nrr: number;
}

export interface PointsTablePosterPage {
  kind: 'points-table';
  /** The tournament's name — the poster's title. */
  title: string;
  logoUrl: string | null;
  /** 'T20 · 20 overs'. */
  formatText: string;
  /** '6 of 10 matches played'. */
  progressText: string;
  /** 'GROUP A' in a groups tournament, else null. */
  sectionTitle: string | null;
  rows: PointsTablePosterRow[];
  /** The rank of this page's first row (1-based) — page 2 of a big league starts at 11. */
  startRank: number;
  page: number;
  pages: number;
}

/**
 * Rows per points-table poster page: the card leaves ~400pt for rows under
 * the brand, title and table header, so 10 rows at ~40pt is the most a page
 * holds with full team names wrapping to two lines. A bigger league (or a
 * second group) gets another page, never smaller text or cut names.
 */
const TABLE_ROWS_PER_POSTER = 10;

/**
 * The full points table as shareable picture pages (2026-12-21 — FAISAL:
 * "picture bhi banni chahye Whatsapp per send Karne kelye"): every team with
 * its full name and the whole P/W/L/T-NR/PTS/NRR line, from the same
 * pointsTable/groupTables the screen shows, so picture and screen can never
 * disagree. A groups tournament prints one section per group.
 */
export function pointsTablePosterPages(t: Tournament, matchOf: (matchId: string) => MatchState | undefined): PointsTablePosterPage[] {
  const played = t.fixtures.filter((f) => !!(f.matchId ? matchOf(f.matchId)?.result : undefined)).length;
  const row = (r: TableRow): PointsTablePosterRow => ({
    name: r.team.name,
    short: r.team.short,
    colour: tournamentTeamColour(t, r.team.id),
    played: r.played,
    won: r.won,
    lost: r.lost,
    tiedNoResult: r.tied + r.noResult,
    points: r.points,
    nrr: r.nrr,
  });
  const sections =
    t.format === 'groups'
      ? groupTables(t, matchOf).map((g) => ({ sectionTitle: `GROUP ${g.group}`, rows: g.rows.map(row) }))
      : [{ sectionTitle: null, rows: pointsTable(t, matchOf).map(row) }];
  const chunks: { sectionTitle: string | null; rows: PointsTablePosterRow[]; startRank: number }[] = [];
  for (const sec of sections) {
    for (let i = 0; i < Math.max(1, sec.rows.length); i += TABLE_ROWS_PER_POSTER) {
      chunks.push({ sectionTitle: sec.sectionTitle, rows: sec.rows.slice(i, i + TABLE_ROWS_PER_POSTER), startRank: i + 1 });
    }
  }
  return chunks.map((ch, i) => ({
    kind: 'points-table' as const,
    title: t.name,
    logoUrl: sanitizeLogoUrl(t.logoUrl) ?? null,
    formatText: `${formatLabel(t.overs)} · ${String(t.overs)} overs`,
    progressText: `${String(played)} of ${String(t.fixtures.length)} matches played`,
    sectionTitle: ch.sectionTitle,
    rows: ch.rows,
    startRank: ch.startRank,
    page: i + 1,
    pages: chunks.length,
  }));
}

export interface TeamSheetSide {
  name: string;
  short: string;
  colour: string;
  logoUrl?: string;
  /** The picked players' names, in pick order — or the full roster when no squad was picked. */
  players: string[];
  /** True when a squad was actually picked (false = the sheet shows the full roster). */
  picked: boolean;
}

export interface TeamSheetData {
  kind: 'teamsheet';
  title: string;
  formatText: string;
  sides: [TeamSheetSide, TeamSheetSide];
}

/**
 * The team sheet for a match: each side's playing squad for the day. A side
 * with no picked squad shows its full roster (picked: false) — the sheet is
 * shareable either way, and there is no count rule on a pick: 12 or 14 names
 * are printed exactly as picked (FAISAL's ruling — never an enforced XI).
 */
export function teamSheetData(m: StoredMatch): TeamSheetData {
  const sheetSide = (i: 0 | 1): TeamSheetSide => {
    const team = m.setup.teams[i];
    const pickedIds = m.squads?.[i];
    const byId = new Map(team.players.map((p) => [p.id, p.name] as const));
    const picked = !!pickedIds && pickedIds.length > 0;
    return {
      name: team.name,
      short: team.short,
      colour: m.teamColours[i],
      ...(team.logoUrl ? { logoUrl: team.logoUrl } : {}),
      players: picked ? pickedIds.map((id) => byId.get(id)).filter((n): n is string => !!n) : team.players.map((p) => p.name),
      picked,
    };
  };
  return {
    kind: 'teamsheet',
    title: m.setup.title,
    formatText: `${formatLabel(m.setup.overs)} · ${String(m.setup.overs)} overs`,
    sides: [sheetSide(0), sheetSide(1)],
  };
}

const side = (m: StoredMatch, i: 0 | 1): PosterSide => ({
  name: m.setup.teams[i].name,
  short: m.setup.teams[i].short,
  colour: m.teamColours[i],
  ...(m.setup.teams[i].logoUrl ? { logoUrl: m.setup.teams[i].logoUrl } : {}),
});

/** Format and day labels live in the engine now, shared with the live pre-start panel. */
export { formatLabel } from '@/engine/labels';
export { dayText as posterDayText } from '@/engine/labels';

/** 'HH:MM' (24h, as stored) → '5:30 PM' for display. */
export function posterTimeText(t: string): string {
  const [hRaw, mRaw] = (canonicalTime(t) || t).split(':');
  const h = Number(hRaw);
  const mm = (mRaw ?? '00').padStart(2, '0');
  if (!Number.isFinite(h)) return t;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${String(h12)}:${mm} ${suffix}`;
}

export function upcomingPosterData(m: StoredMatch, tournamentLogo?: string | null, tournamentName?: string | null): UpcomingPosterData {
  return {
    kind: 'upcoming',
    title: m.setup.title,
    formatText: `${formatLabel(m.setup.overs)} · ${String(m.setup.overs)} overs`,
    dateText: dayText(m.scheduledDay ?? m.createdAt),
    timeText: m.scheduledTime ? posterTimeText(m.scheduledTime) : null,
    venue: m.venue ?? null,
    code: m.liveCode,
    link: liveUrl(m.liveCode),
    teams: [side(m, 0), side(m, 1)],
    tournamentLogo: sanitizeLogoUrl(tournamentLogo) ?? null,
    tournamentName: tournamentName ?? null,
  };
}

/** The result poster for a finished match, or null while there is no result to announce. */
export function resultPosterData(m: StoredMatch, state: MatchState, tournamentLogo?: string | null, tournamentName?: string | null): ResultPosterData | null {
  const r = state.result;
  if (!r) return null;
  const bpo = m.setup.rules.ballsPerOver;
  const order: (0 | 1)[] = [m.setup.battingFirst, m.setup.battingFirst === 0 ? 1 : 0];
  const line = (s: 0 | 1): PosterInningsLine => {
    const inn = state.innings.find((i) => i.batting === s && i.order.length > 0);
    return inn
      ? { side: s, scoreText: `${String(inn.runs)}/${String(inn.wickets)}`, oversText: `${oversText(inn.legalBalls, bpo)} ov` }
      : { side: s, scoreText: null, oversText: null };
  };
  const bat = topBatters(state, 1)[0];
  const bowl = topBowlers(state, 1)[0];
  const potm = playerOfTheMatch(state, 1)[0];
  return {
    kind: 'result',
    title: m.setup.title,
    dateText: dayText(m.startedAt ?? m.createdAt),
    venue: m.venue ?? null,
    outcome: r.kind,
    winner: r.kind === 'won' ? r.winner : null,
    resultText:
      r.kind === 'won'
        ? r.superOver
          ? `Match tied — ${m.setup.teams[r.winner].name} won the Super Over`
          : `${m.setup.teams[r.winner].name} won by ${String(r.margin)} ${r.by === 'runs' ? (r.margin === 1 ? 'run' : 'runs') : r.margin === 1 ? 'wicket' : 'wickets'}`
        : r.kind === 'tie'
          ? 'Match tied'
          : 'No result',
    innings: [line(order[0]), line(order[1])],
    topScorer: bat ? { name: bat.name, team: bat.team, figures: `${String(bat.runs)}${bat.out ? '' : '*'} (${String(bat.balls)})` } : null,
    bestBowling: bowl ? { name: bowl.name, team: bowl.team, figures: `${String(bowl.wickets)}/${String(bowl.runs)} (${bowl.overs} ov)` } : null,
    playerOfTheMatch: potm ? { name: potm.name, team: potm.team, figures: potm.reason } : null,
    tournamentLogo: sanitizeLogoUrl(tournamentLogo) ?? null,
    tournamentName: tournamentName ?? null,
    teams: [side(m, 0), side(m, 1)],
  };
}

export interface PlayerCardData {
  name: string;
  /** Every team he has played for in the stored matches, most recent last. */
  teams: string[];
  matches: number;
  runs: number;
  wickets: number;
  fours: number;
  sixes: number;
  highest: string;
  bestBowling: string | null;
  /** The small line under the numbers; the default speaks of this phone's matches. A viewer's card (item 91) passes its own — his numbers come from his team's published page. */
  note?: string;
}

/**
 * A player's career-in-app card (item 58): the Player Rankings aggregation
 * (playerStats — grouped by team + name, its documented identity limit)
 * summed across his teams into one career line. His teams are read from the
 * match setups themselves. Null when he has no recorded match.
 */
export function playerCardData(
  playerName: string,
  states: readonly MatchState[],
  links: readonly { name: string; fromTeam: string; toTeam: string }[] = [],
  rosterTeams: readonly { name: string; players: readonly string[] }[] = [],
): PlayerCardData | null {
  // Career card (item 71): when recorded team moves link this player's rows
  // across teams, merge them first so the card shows the whole career.
  const all = links.length ? mergeLinkedStats(playerStats(states), links) : null;
  const rows = (all ?? playerStats(states)).filter((r) => r.name.trim().toLowerCase() === playerName.trim().toLowerCase());
  const teams: string[] = [];
  for (const st of states) {
    for (const t of st.setup.teams) {
      if (t.players.some((p) => p.name.trim().toLowerCase() === playerName.trim().toLowerCase()) && !teams.includes(t.name)) {
        teams.push(t.name);
      }
    }
  }
  for (const t of rosterTeams) {
    if (t.players.some((p) => p.trim().toLowerCase() === playerName.trim().toLowerCase()) && !teams.includes(t.name)) {
      teams.push(t.name);
    }
  }
  // In a squad/roster but never batted or bowled: a zero card, not
  // "Player not found" (2026-12-21). Null only for a truly unknown name.
  if (!rows.length) {
    if (!teams.length) return null;
    return { name: playerName.trim(), teams, matches: 0, runs: 0, wickets: 0, fours: 0, sixes: 0, highest: '0', bestBowling: null };
  }
  const best = rows.reduce((a, b) => (b.bestWickets > a.bestWickets || (b.bestWickets === a.bestWickets && (b.bestRuns === -1 ? 999 : b.bestRuns) < (a.bestRuns === -1 ? 999 : a.bestRuns)) ? b : a), rows[0]!);
  const highestRow = rows.reduce((a, b) => (b.highest > a.highest ? b : a), rows[0]!);
  return {
    name: rows[0]!.name,
    teams,
    matches: rows.reduce((s, r) => s + r.matches, 0),
    runs: rows.reduce((s, r) => s + r.runs, 0),
    wickets: rows.reduce((s, r) => s + r.wickets, 0),
    fours: rows.reduce((s, r) => s + r.fours, 0),
    sixes: rows.reduce((s, r) => s + r.sixes, 0),
    highest: `${String(highestRow.highest)}${highestRow.highestNotOut ? '*' : ''}`,
    bestBowling: best.bestWickets > 0 ? `${String(best.bestWickets)}/${String(Math.max(0, best.bestRuns))}` : null,
  };
}

export interface MonthlyFixtureLine {
  dateText: string;
  teams: string;
  label: string;
}

export interface MonthlyFixturesPage {
  title: string;
  monthText: string;
  page: number;
  pages: number;
  lines: MonthlyFixtureLine[];
  /** Fixtures with no linked match yet — they carry no date, so no month can claim them. */
  undated: number;
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/**
 * Fixtures per poster page: a fixture line is two text rows (teams, then
 * date + label) at ~53pt, and the poster's header, notes and footer leave
 * ~390pt for the card — 6 lines is the most a page holds even with a
 * two-line title and both notes shown. 12 used to be the page size, and a
 * full 12-line page ran ~110pt past the poster's 640pt bottom, cutting the
 * last fixtures (and the footer) off — the same overflow as the team sheet.
 * A dense month simply gets more pages now, never smaller text.
 */
const FIXTURES_PER_POSTER = 6;

/**
 * The whole month's fixtures as one or more posters (item 59 — FAISAL asked
 * for the month, not the week). A fixture's date is its linked match's
 * scheduled day when one was set, else the day the match was created; a
 * fixture with no linked match has no date and is counted, not placed.
 * Dense months paginate at 6 lines a poster rather than shrinking the
 * text. With no tournament, every match on the phone is in scope.
 */
export function monthlyFixturesPages(t: Tournament | null, matches: readonly StoredMatch[], now = new Date()): MonthlyFixturesPage[] {
  const y = now.getFullYear();
  const mo = now.getMonth();
  const inMonth = (ms: number) => {
    const d = new Date(ms);
    return d.getFullYear() === y && d.getMonth() === mo;
  };
  const found: { ms: number; teams: string; label: string }[] = [];
  let undated = 0;
  if (t) {
    const byId = new Map(matches.map((m) => [m.setup.id, m]));
    const name = (id: string) => t.teams.find((x) => x.id === id)?.name ?? '';
    for (const f of t.fixtures) {
      const label = f.stage === 'semi' ? 'Semi-final' : f.stage === 'final' ? 'Final' : t.kind === 'series' ? `Match ${String(f.round)}` : 'League';
      const m = f.matchId ? byId.get(f.matchId) : undefined;
      if (!m) {
        undated++;
        continue;
      }
      const ms = m.scheduledDay ?? m.createdAt;
      if (inMonth(ms)) found.push({ ms, teams: `${name(f.home)} v ${name(f.away)}`, label });
    }
  } else {
    for (const m of matches) {
      const ms = m.scheduledDay ?? m.createdAt;
      if (inMonth(ms)) found.push({ ms, teams: `${m.setup.teams[0].name} v ${m.setup.teams[1].name}`, label: m.tournament?.name ?? m.setup.title });
    }
  }
  found.sort((a, b) => a.ms - b.ms);
  const pages = Math.max(1, Math.ceil(found.length / FIXTURES_PER_POSTER));
  return Array.from({ length: pages }, (_, i) => ({
    title: t ? t.name : 'All Matches',
    monthText: `${MONTH_NAMES[mo] ?? ''} ${String(y)}`,
    page: i + 1,
    pages,
    lines: found.slice(i * FIXTURES_PER_POSTER, (i + 1) * FIXTURES_PER_POSTER).map((l) => {
      const d = new Date(l.ms);
      const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      return { dateText: `${days[d.getDay()] ?? ''}, ${(MONTH_NAMES[d.getMonth()] ?? '').slice(0, 3)} ${String(d.getDate())}`, teams: l.teams, label: l.label };
    }),
    undated,
  }));
}
