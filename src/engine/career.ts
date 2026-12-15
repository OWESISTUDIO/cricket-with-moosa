import { nameKeyOf } from '../live/inputLimits';
import type { PlayerStats } from './stats';

/**
 * Career merging (item 71): playerStats rows are per (team, player). The
 * player-links registry records explicit moves ("this Ahmed Raza of Alpha
 * Aces is now the Ahmed Raza of City Kings"), and this merges the rows a
 * link chain connects into ONE career row: counting fields add up, highest
 * takes the max (keeping its not-out flag), best bowling takes the better
 * figures, and `teams` lists every team the career spans. Rows with no
 * link pass through untouched (teams = [their team]). Identity is by
 * (team name, player name), case-insensitive — the same key playerStats
 * itself uses — so a link only ever merges what the move action recorded.
 */
export interface CareerRow extends PlayerStats {
  /** Every team this career covers, in first-seen order. */
  teams: string[];
}

export interface CareerLink {
  name: string;
  fromTeam: string;
  toTeam: string;
}

const norm = (s: string) => nameKeyOf(s);
const keyOf = (team: string, name: string) => `${norm(team)}\n${norm(name)}`;

export function mergeLinkedStats(rows: readonly PlayerStats[], links: readonly CareerLink[]): CareerRow[] {
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    let root = k;
    while (parent.get(root) && parent.get(root) !== root) root = parent.get(root) as string;
    return root;
  };
  const union = (a: string, b: string) => {
    if (!parent.has(a)) parent.set(a, a);
    if (!parent.has(b)) parent.set(b, b);
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  for (const r of rows) {
    const k = keyOf(r.team, r.name);
    if (!parent.has(k)) parent.set(k, k);
  }
  for (const l of links) {
    const a = keyOf(l.fromTeam, l.name);
    const b = keyOf(l.toTeam, l.name);
    if (parent.has(a) && parent.has(b)) union(a, b);
  }
  const groups = new Map<string, PlayerStats[]>();
  for (const r of rows) {
    const root = find(keyOf(r.team, r.name));
    const g = groups.get(root);
    if (g) g.push(r);
    else groups.set(root, [r]);
  }
  const out: CareerRow[] = [];
  for (const g of groups.values()) {
    const first = g[0] as PlayerStats;
    if (g.length === 1) {
      out.push({ ...first, teams: [first.team] });
      continue;
    }
    const merged: CareerRow = {
      ...first,
      teams: [...new Set(g.map((r) => r.team))],
      matches: g.reduce((n, r) => n + r.matches, 0),
      innings: g.reduce((n, r) => n + r.innings, 0),
      runs: g.reduce((n, r) => n + r.runs, 0),
      balls: g.reduce((n, r) => n + r.balls, 0),
      fours: g.reduce((n, r) => n + r.fours, 0),
      sixes: g.reduce((n, r) => n + r.sixes, 0),
      outs: g.reduce((n, r) => n + r.outs, 0),
      hundreds: g.reduce((n, r) => n + r.hundreds, 0),
      fifties: g.reduce((n, r) => n + r.fifties, 0),
      wickets: g.reduce((n, r) => n + r.wickets, 0),
      ballsBowled: g.reduce((n, r) => n + r.ballsBowled, 0),
      runsConceded: g.reduce((n, r) => n + r.runsConceded, 0),
      highest: 0,
      highestNotOut: false,
      bestWickets: 0,
      bestRuns: -1,
    };
    for (const r of g) {
      if (r.highest > merged.highest) {
        merged.highest = r.highest;
        merged.highestNotOut = r.highestNotOut;
      } else if (r.highest === merged.highest && r.highestNotOut) {
        merged.highestNotOut = true;
      }
      if (r.bestWickets > merged.bestWickets || (r.bestWickets === merged.bestWickets && (merged.bestRuns < 0 || r.bestRuns < merged.bestRuns))) {
        merged.bestWickets = r.bestWickets;
        merged.bestRuns = r.bestRuns;
      }
    }
    out.push(merged);
  }
  return out;
}
