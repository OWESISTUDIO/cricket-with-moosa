/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scoreModel } from '../src/design/scoreModel';
import { problemWith, replay } from '../src/engine/replay';
import { DEFAULT_RULES, type MatchEvent, type MatchSetup } from '../src/engine/types';
import { isSnapshot, type LiveSnapshot } from '../src/live/sync';
import { DEFAULT_LOGO_KEYS, defaultLogoKey, defaultLogoValue, isLocalLogoUrl, sanitizeLogoUrl, sanitizeSetupLogos, sanitizedSetup, sanitizedTeam } from '../src/team/teamLogo';

describe('sanitizeLogoUrl — logos are gallery-picked local images only', () => {
  it('accepts the local URIs a gallery pick produces', () => {
    expect(sanitizeLogoUrl('file:///data/user/0/app/team-logos/logo-abc.jpg')).toBe('file:///data/user/0/app/team-logos/logo-abc.jpg');
    expect(sanitizeLogoUrl('content://media/external/images/media/42')).toBe('content://media/external/images/media/42');
    expect(sanitizeLogoUrl('ph://A1B2C3D4-0000-0000-0000-000000000000')).toBe('ph://A1B2C3D4-0000-0000-0000-000000000000');
    expect(sanitizeLogoUrl('blob:https://localhost:8081/uuid')).toBe('blob:https://localhost:8081/uuid');
    expect(sanitizeLogoUrl('data:image/png;base64,iVBORw0KGgo=')).toBe('data:image/png;base64,iVBORw0KGgo=');
    expect(isLocalLogoUrl('file:///x.jpg')).toBe(true);
  });

  it('rejects every remote URL, so a logo can never make the phone fetch one', () => {
    for (const bad of [
      'https://example.com/logo.png',
      'http://example.com/logo.png',
      'HTTP://EXAMPLE.COM/LOGO.PNG',
      '//example.com/logo.png',
      'https://evil.example/track?x=1',
      'javascript:alert(1)',
      'ftp://example.com/logo.png',
      'file://example.com/logo.png', // a file:// URL with a host is not a local file
    ]) {
      expect(sanitizeLogoUrl(bad), bad).toBeUndefined();
      expect(isLocalLogoUrl(bad)).toBe(false);
    }
  });

  it('rejects non-strings, blanks and absurd lengths', () => {
    expect(sanitizeLogoUrl(undefined)).toBeUndefined();
    expect(sanitizeLogoUrl(null)).toBeUndefined();
    expect(sanitizeLogoUrl(42)).toBeUndefined();
    expect(sanitizeLogoUrl('   ')).toBeUndefined();
    expect(sanitizeLogoUrl('data:text/html,<script>')).toBeUndefined();
    expect(sanitizeLogoUrl(`file://${'a'.repeat(3_000_000)}`)).toBeUndefined();
  });

  it('trims surrounding whitespace off a local URI', () => {
    expect(sanitizeLogoUrl('  file:///x.jpg  ')).toBe('file:///x.jpg');
  });
});

describe('built-in logo markers', () => {
  it('accepts exactly the twelve bundled logos as markers', () => {
    expect(DEFAULT_LOGO_KEYS).toEqual(['lion', 'eagle', 'crown', 'star', 'tiger', 'falcon', 'wolf', 'bull', 'panther', 'stallion', 'cobra', 'phoenix']);
    for (const key of DEFAULT_LOGO_KEYS) {
      expect(defaultLogoKey(defaultLogoValue(key))).toBe(key);
      expect(sanitizeLogoUrl(defaultLogoValue(key))).toBe(defaultLogoValue(key));
      expect(isLocalLogoUrl(defaultLogoValue(key))).toBe(true);
    }
  });

  it('rejects marker-shaped values that are not bundled logos', () => {
    // 35B: 'default:LION' left this list — case/space normalisation to
    // the canonical marker is deliberate (pinned in remoteStoragePass33:
    // ' DEFAULT:LION ' -> 'default:lion'); stale expectation, not a hole:
    // the normalised value still names only a bundled logo, never a fetch.
    expect(defaultLogoKey('default:LION')).toBe('lion');
    expect(sanitizeLogoUrl('default:LION')).toBe('default:lion');
    for (const bad of ['default:dragon', 'default:', 'default:lion.png', 'default:lion/extra', 'xdefault:lion']) {
      expect(defaultLogoKey(bad), bad).toBeUndefined();
      expect(sanitizeLogoUrl(bad), bad).toBeUndefined();
    }
  });
});

describe('sanitizedTeam / sanitizedSetup / sanitizeSetupLogos', () => {
  const team = (logoUrl?: string) => ({
    name: 'Lions',
    short: 'LIO',
    ...(logoUrl === undefined ? {} : { logoUrl }),
    players: [{ id: 'p1', name: 'Ali' }],
  });

  it('keeps a local logo and drops a remote one, leaving the team otherwise untouched', () => {
    expect(sanitizedTeam(team('file:///x.jpg'))).toEqual(team('file:///x.jpg'));
    const dropped = sanitizedTeam(team('https://example.com/logo.png'));
    expect(dropped.logoUrl).toBeUndefined();
    expect(dropped.name).toBe('Lions');
    expect(sanitizedTeam(team())).toEqual(team());
  });

  it('sanitizes both teams of a setup, in a copy and in place', () => {
    const setup: MatchSetup = {
      id: 'm',
      title: 'T',
      teams: [team('file:///a.jpg'), team('https://example.com/b.png')],
      overs: 5,
      battingFirst: 0,
      rules: DEFAULT_RULES,
    };
    const copy = sanitizedSetup(setup);
    expect(copy.teams[0].logoUrl).toBe('file:///a.jpg');
    expect(copy.teams[1].logoUrl).toBeUndefined();
    // The original is untouched by the copying form…
    expect(setup.teams[1].logoUrl).toBe('https://example.com/b.png');
    // …but the in-place form (stored matches, incoming snapshots) strips it.
    sanitizeSetupLogos(setup);
    expect(setup.teams[0].logoUrl).toBe('file:///a.jpg');
    expect(setup.teams[1].logoUrl).toBeUndefined();
  });
});

describe('score bar model carries the logo to the stream', () => {
  const team = (p: string, logoUrl?: string) => ({
    name: `Team ${p}`,
    short: p,
    ...(logoUrl === undefined ? {} : { logoUrl }),
    players: Array.from({ length: 11 }, (_, i) => ({ id: `${p}${String(i + 1)}`, name: `${p} ${String(i + 1)}` })),
  });
  const setup: MatchSetup = { id: 'm', title: 'T', teams: [team('A', 'file:///a.jpg'), team('B', 'https://example.com/b.png')], overs: 5, battingFirst: 0, rules: DEFAULT_RULES };
  const open: MatchEvent = { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' };

  it('passes a local batting logo through and nulls a remote opponent logo', () => {
    expect(problemWith(replay(setup, []), open)).toBeNull();
    const m = scoreModel(replay(setup, [open]), 'classic', ['#D62828', '#118AB2']);
    expect(m.team.logo).toBe('file:///a.jpg');
    expect(m.opponentLogo).toBeNull();
  });

  it('is null for both sides when no logos were picked', () => {
    const plain: MatchSetup = { ...setup, teams: [team('A'), team('B')] };
    const m = scoreModel(replay(plain, [open]), 'classic', ['#D62828', '#118AB2']);
    expect(m.team.logo).toBeNull();
    expect(m.opponentLogo).toBeNull();
  });
});

describe('live snapshots with a remote logo stay viewable but lose the logo', () => {
  const valid: LiveSnapshot = {
    v: 1,
    setup: {
      id: 'm1',
      title: 'A vs B',
      teams: [
        { name: 'A', short: 'A', logoUrl: 'https://example.com/a.png', players: [{ id: 'p1', name: 'Ali' }, { id: 'p2', name: 'Moosa' }] },
        { name: 'B', short: 'B', players: [{ id: 'p3', name: 'Ahmed' }, { id: 'p4', name: 'Bilal' }] },
      ],
      overs: 5,
      battingFirst: 0,
      rules: { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false },
    },
    events: [{ type: 'openers', striker: 'p1', nonStriker: 'p2', bowler: 'p3' }],
    designId: 'broadcast',
    teamColours: ['#111111', '#222222'],
    updatedAt: 1700000000000,
  };

  it('shape validation still accepts the snapshot — stripping happens on receipt, not by rejecting the match', () => {
    expect(isSnapshot(valid)).toBe(true);
    sanitizeSetupLogos(valid.setup);
    expect(valid.setup.teams[0].logoUrl).toBeUndefined();
  });
});

describe('new-match flow — no logo URL can be typed anywhere', () => {
  const src = readFileSync(join(__dirname, '../src/app/new.tsx'), 'utf8');
  const scoreBar = readFileSync(join(__dirname, '../src/design/ScoreBar.tsx'), 'utf8');

  it('has no logo URL field, no URL keyboard, and no pasted-URL assignment', () => {
    expect(src).not.toContain('Team logo image URL');
    expect(src).not.toContain('keyboardType="url"');
    expect(src).not.toContain('https://…/team-logo.png');
    expect(src).not.toContain('logoUrl = logos');
  });

  it('takes logos only from saved teams, sanitised — the wizard itself picks no logo', () => {
    // The Create Match wizard has no logo picker of its own: a team's logo comes
    // with the saved team it was picked from (gallery or built-in, set in My Teams),
    // and is sanitised again when the match is built.
    expect(src).toContain('useTeams');
    expect(src).toContain('sanitizeLogoUrl');
    expect(src).not.toContain('pickTeamLogo');
  });

  it('the stream score bar renders the batting logo and the opponent logo', () => {
    expect(scoreBar).toContain('m.team.logo');
    expect(scoreBar).toContain('m.opponentLogo');
  });
});
