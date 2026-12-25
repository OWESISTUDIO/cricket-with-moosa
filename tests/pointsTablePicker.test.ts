import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

// posterData reads the live link builder, which reads Platform.
vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));

import { problemWith, replay } from '../src/engine/replay';
import type { Tournament } from '../src/engine/tournament';
import { DEFAULT_RULES, type MatchEvent, type MatchSetup } from '../src/engine/types';
import { pointsTablePosterPages } from '../src/poster/posterData';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// FAISAL, 2026-12-21: points table names cut to "Al M…", "Leg…", "Roy…",
// "Silv…" and NRR +0.00 printed red; and "picture bhi banni chahye
// Whatsapp per send Karne kelye".
describe('points table UI + WhatsApp picture', () => {
  it('table names wrap/shrink instead of ellipsising, on tournament + directory', () => {
    for (const f of ['src/app/tournaments/[id].tsx', 'src/app/directory/[code].tsx']) {
      const src = read(f);
      expect(src, f).toContain('numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.75}');
      expect(src, f).toContain("backgroundColor: '#101B3A'"); // navy header
      expect(src, f).toContain("'#1E7A4C'"); // positive NRR green, not red
      expect(src, f).not.toContain('color: r.nrr >= 0 ? c.primary : c.danger');
    }
  });

  it('table tab offers the share picture and the poster screen shares a PNG', () => {
    expect(read('src/app/tournaments/[id].tsx')).toContain('Share table picture');
    expect(read('src/app/tournaments/[id].tsx')).toContain('/table-poster/${t.id}');
    const screen = read('src/app/table-poster/[id].tsx');
    expect(screen).toContain('PointsTablePoster');
    expect(screen).toContain('Sharing.shareAsync');
    expect(screen).toContain('busyRef'); // Download-vs-Share double-tap guard, like every poster
    expect(read('src/poster/Poster.tsx')).toContain('export function PointsTablePoster');
  });

  const league = (teamCount: number, format?: Tournament['format']): Tournament => ({
    id: 't',
    name: 'Moosa Cup',
    overs: 10,
    createdAt: 0,
    ...(format ? { format } : {}),
    teams: Array.from({ length: teamCount }, (_, i) => ({ id: `tm${String(i)}`, name: `Team Number ${String(i + 1)} Cricket Club`, short: `T${String(i + 1)}` })),
    fixtures:
      format === 'groups'
        ? [
            { id: 'f1', round: 1, home: 'tm0', away: 'tm2', group: 'A' },
            { id: 'f2', round: 1, home: 'tm1', away: 'tm3', group: 'B' },
          ]
        : [{ id: 'f1', round: 1, home: 'tm0', away: 'tm1' }],
  });

  it('poster carries every team with its full name and whole stat line', () => {
    const pages = pointsTablePosterPages(league(5), () => undefined);
    expect(pages).toHaveLength(1);
    expect(pages[0]?.rows).toHaveLength(5);
    expect(pages[0]?.rows.map((r) => r.name)).toContain('Team Number 5 Cricket Club');
    expect(pages[0]?.rows[0]).toMatchObject({ played: 0, won: 0, lost: 0, tiedNoResult: 0, points: 0, nrr: 0 });
    expect(pages[0]?.title).toBe('Moosa Cup');
  });

  it('a big league paginates at 10 rows, ranks continuing, never cut', () => {
    const pages = pointsTablePosterPages(league(14), () => undefined);
    expect(pages).toHaveLength(2);
    expect(pages[0]?.rows).toHaveLength(10);
    expect(pages[1]?.rows).toHaveLength(4);
    expect(pages[1]?.startRank).toBe(11);
    expect(pages[1]?.page).toBe(2);
    expect(pages[1]?.pages).toBe(2);
  });

  it('a groups tournament prints one section per group', () => {
    const pages = pointsTablePosterPages(league(4, 'groups'), () => undefined);
    expect(pages.map((p) => p.sectionTitle)).toEqual(['GROUP A', 'GROUP B']);
    expect(pages[0]?.rows).toHaveLength(2);
    expect(pages[1]?.rows).toHaveLength(2);
  });
});

// FAISAL, 2026-12-21: batting picker card cut at the pad-box edge; and the
// scoring buttons must come back right after EVERY over (regression).
describe('picker card never cut + scoring buttons every over', () => {
  it('picker floats over the desk on owner/remote, inside the pane on camera split', () => {
    const panel = read('src/scoring/ScoringPanel.tsx');
    expect(panel).toContain('bottom: compact ? 0 : -248');
    expect(panel).toContain("overlayMain && !compact");
    expect(panel).toContain("overflow: 'visible'");
    // Player names in the picker wrap/shrink, never ellipsise.
    expect(panel).toContain('numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.75}');
    for (const f of ['src/app/remote/[code].tsx', 'src/app/match/[id].tsx']) {
      const src = read(f);
      // Pad phase clipped (keys can never spill), picker phase visible
      // (card floats over the desk, buttons underneath never move).
      expect(src, f).toContain("overflow: state.result || state.current.needs ? 'visible' : 'hidden'");
      expect(src, f).toContain("state.result ? 'result' : state.current.needs ?? 'pad'");
    }
    expect(read('src/app/remote/[code].tsx')).toContain('height: 224');
    expect(read('src/app/match/[id].tsx')).toContain('height: 260');
  });

  it('every over: bowler picker, then the pad records balls again — 5 overs straight', () => {
    const team = (prefix: string) => ({
      name: `Team ${prefix}`,
      short: prefix,
      players: Array.from({ length: 11 }, (_, i) => ({ id: `${prefix}${String(i + 1)}`, name: `${prefix} ${String(i + 1)}` })),
    });
    const setup: MatchSetup = { id: 'm', title: 'T', teams: [team('A'), team('B')], overs: 10, battingFirst: 0, rules: DEFAULT_RULES };
    const events: MatchEvent[] = [{ type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' }];
    const bowlers = ['B2', 'B1', 'B2', 'B1'];
    for (let over = 0; over < 5; over++) {
      // The pad is live at the start of every over.
      expect(replay(setup, events).current.needs).toBeNull();
      for (let b = 0; b < 6; b++) {
        const e: MatchEvent = { type: 'ball', runs: b === 0 ? 4 : 1, ...(b === 0 ? { boundary: true } : {}) };
        expect(problemWith(replay(setup, events), e)).toBeNull();
        events.push(e);
      }
      const st = replay(setup, events);
      if (over < 4) {
        // Over done -> bowler picker; a ball now is refused, the pick is not.
        expect(st.current.needs).toBe('bowler');
        expect(problemWith(st, { type: 'ball', runs: 1 })).not.toBeNull();
        const pick: MatchEvent = { type: 'bowler', player: bowlers[over] as string };
        expect(problemWith(st, pick)).toBeNull();
        events.push(pick);
      }
    }
    const end = replay(setup, events);
    expect(end.current.legalBalls).toBe(30);
    expect(end.current.runs).toBe(45); // (4+1+1+1+1+1) x 5
    expect(end.innings.length).toBeGreaterThanOrEqual(1);
  });

  it('wicket -> new batter picker -> pad records again, strike choice honoured', () => {
    const team = (prefix: string) => ({
      name: `Team ${prefix}`,
      short: prefix,
      players: Array.from({ length: 11 }, (_, i) => ({ id: `${prefix}${String(i + 1)}`, name: `${prefix} ${String(i + 1)}` })),
    });
    const setup: MatchSetup = { id: 'm', title: 'T', teams: [team('A'), team('B')], overs: 5, battingFirst: 0, rules: DEFAULT_RULES };
    const events: MatchEvent[] = [
      { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' },
      { type: 'ball', runs: 0, wicket: { kind: 'bowled', out: 'A1' } },
    ];
    expect(replay(setup, events).current.needs).toBe('batter');
    events.push({ type: 'batter', player: 'A3', onStrike: true });
    const st = replay(setup, events);
    expect(st.current.needs).toBeNull();
    expect(st.current.striker).toBe('A3');
    expect(problemWith(st, { type: 'ball', runs: 6, boundary: true })).toBeNull();
  });
});

// FAISAL, 2026-12-21 batch: My Matches + Tournaments redesign, Highlights
// button removed inside the match, light mode forced with dark status icons.
describe('redesigns + highlights removal + forced light mode', () => {
  it('My Matches: compact cards, both scores, no View Details, no highlights header icon', () => {
    const card = read('src/ui/MatchCards.tsx');
    expect(card).not.toContain('>View Details<');
    expect(card).toContain('numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.8}');
    const screen = read('src/app/matches.tsx');
    expect(screen).not.toContain('accessibilityLabel="Highlights"');
    expect(screen).not.toContain('Finished matches ke best moments');
  });

  it('Tournaments list/detail: progress cards, navy hero, no View Details', () => {
    const list = read('src/app/tournaments/index.tsx');
    expect(list).not.toContain('>View Details<');
    expect(list).toContain('played}/{total} played');
    expect(read('src/app/tournaments/[id].tsx')).toContain("backgroundColor: '#101B3A'");
  });

  it('Highlights inside the match only, no header icon on My Matches', () => {
    const match = read('src/app/match/[id].tsx');
    expect(match).toContain("key: 'highlights'");
    expect(match).toContain("'/highlights/[id]'");
    expect(read('src/app/matches.tsx')).not.toContain("router.push('/highlights'");
    expect(read('src/app/matches.tsx')).not.toContain('film-outline');
  });

  it('light mode forced: app.json, Appearance, dark status icons everywhere but camera', () => {
    expect(read('app.json')).toContain('"userInterfaceStyle": "light"');
    const layout = read('src/app/_layout.tsx');
    expect(layout).toContain("Appearance.setColorScheme('light')");
    expect(layout).toContain('<StatusBar style="dark"');
    for (const f of ['src/app/index.tsx', 'src/app/join.tsx', 'src/viewer/ViewerHome.tsx']) {
      expect(read(f), f).not.toContain('StatusBar style="light"');
      expect(read(f), f).toContain('StatusBar style="dark"');
    }
    // Camera stays immersive/hidden.
    expect(read('src/camera/CameraStudio.tsx')).toContain('<StatusBar hidden />');
  });
});

describe('future events + rankings redesign', () => {
  it('Future Events: count header, search pill, new-match button', () => {
    const f = read('src/app/future.tsx');
    expect(f).toContain('coming up');
    expect(f).toContain('accessibilityLabel="New match"');
    expect(f).toContain('Search events...');
  });
  it('Rankings: no ground/stadium picture, clean cards, team shown', () => {
    const r = read('src/app/stats.tsx');
    expect(r).not.toContain('stadium-blue');
    expect(r).not.toContain('expo-image');
    expect(r).toContain('{lead.team}');
  });
});
