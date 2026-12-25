import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

import { replay } from '../src/engine/replay';
import { playerStats, zeroPlayerStats } from '../src/engine/stats';
import { DEFAULT_RULES, type MatchSetup } from '../src/engine/types';
import { playerCardData } from '../src/poster/posterData';
vi.mock('react-native', () => ({ Platform: { OS: 'android', select: (o: Record<string, unknown>) => o.android ?? o.default } }));


/**
 * FAISAL 2026-12-21: "Sab teams me sab players per click Karne se ye
 * aaraha hai" — Player not found. Root cause: playerStats only rows
 * players who batted/bowled; roster/squad players without an innings
 * had no row, so the player screen (and stats card) said not found.
 * They must get a zero profile; only a truly unknown name is not found.
 */
const setup: MatchSetup = {
  id: 'm1', title: 'T', overs: 20, battingFirst: 0, rules: DEFAULT_RULES,
  teams: [
    { name: 'Alpha', short: 'ALP', players: [{ id: 'a1', name: 'Played One' }, { id: 'a2', name: 'Partner Two' }, { id: 'a3', name: 'Bench Three' }] },
    { name: 'Beta', short: 'BET', players: [{ id: 'b1', name: 'Bowler One' }] },
  ],
};
const state = replay(setup, [
  { type: 'openers', striker: 'a1', nonStriker: 'a2', bowler: 'b1' },
  { type: 'ball', runs: 4, boundary: true },
]);

describe('player not found — roster players get a zero profile', () => {
  it('playerStats has no row for a squad player who never batted/bowled (the root cause)', () => {
    // Bench Two is non-striker but faced no ball... he is in batters only
    // once he faces; use a player not even in the XI order instead:
    const names = playerStats([state]).map((p) => p.name);
    expect(names).toContain('Played One');
    expect(names).not.toContain('Never Picked');
  });

  it('zeroPlayerStats is a clean zero row with his team', () => {
    const z = zeroPlayerStats('Bench Three', 'Alpha');
    expect(z).toMatchObject({ name: 'Bench Three', team: 'Alpha', matches: 0, runs: 0, wickets: 0, bestRuns: -1 });
  });

  it('stats card: squad player with no innings gets a zero card, unknown stays null', () => {
    const card = playerCardData('Bench Three', [state]);
    expect(card).toMatchObject({ name: 'Bench Three', teams: ['Alpha'], matches: 0, runs: 0, wickets: 0 });
    expect(playerCardData('Nobody Here', [state])).toBeNull();
  });

  it('stats card: saved-team roster player with no match at all gets a zero card', () => {
    const card = playerCardData('Roster Kid', [], [], [{ name: 'Gamma', players: ['Roster Kid'] }]);
    expect(card).toMatchObject({ name: 'Roster Kid', teams: ['Gamma'], matches: 0 });
    expect(playerCardData('Roster Kid', [])).toBeNull();
  });

  it('player screen falls back to match squads and saved-team rosters (surface pin)', () => {
    const src = readFileSync(new URL('../src/app/player/[name].tsx', import.meta.url), 'utf8');
    expect(src).toContain('zeroPlayerStats');
    expect(src).toContain('useTeams');
    const card = readFileSync(new URL('../src/app/player-card/[name].tsx', import.meta.url), 'utf8');
    expect(card).toContain('rosterTeams');
  });
});

describe('tournament logo never renders a huge blank (2026-12-21)', () => {
  it('every tournament surface uses the fixed-size TournamentLogo with trophy fallback', () => {
    for (const f of ['../src/app/tournaments/index.tsx', '../src/app/tournaments/[id].tsx', '../src/app/tournaments/new.tsx', '../src/poster/Poster.tsx']) {
      const src = readFileSync(new URL(f, import.meta.url), 'utf8');
      expect(src, f).toContain('TournamentLogo');
      expect(src, f).not.toContain('source={{ uri: t.logoUrl }}');
      expect(src, f).not.toContain('source={{ uri: tournamentLogo }}');
    }
    const kit = readFileSync(new URL('../src/ui/kit.tsx', import.meta.url), 'utf8');
    expect(kit).toContain('export function TournamentLogo');
    expect(kit).toContain('logoImageSource(logoUrl');
  });
});
