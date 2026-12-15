import type { StoredMatch } from '@/store/matches';
import { sanitizeLogoUrl } from '@/team/teamLogo';
import { canonicalText, canonicalId, nameKeyOf } from '@/live/inputLimits';

export interface MyTeam {
  name: string;
  short: string;
  /** The colour of the newest match the team played in. */
  colour: string;
  /** The newest gallery logo, or null. */
  logoUrl: string | null;
  /** Every player name the team ever fielded, A–Z. */
  players: string[];
  /** The team's matches, newest first. */
  matches: StoredMatch[];
}

/** How many capital letters a name has — the best-cased spelling wins the display name. */
const upper = (s: string) => [...s].filter((ch) => ch >= 'A' && ch <= 'Z').length;

/**
 * The distinct teams across the phone's saved matches. A team is keyed by its name
 * (case-insensitive): the same name in two matches is one team, its colour and logo come
 * from the newest match, and its players are the union of every roster it fielded.
 */
export function teamsFromMatches(matches: StoredMatch[]): MyTeam[] {
  const ordered = [...matches].sort((a, b) => b.updatedAt - a.updatedAt);
  const byKey = new Map<string, MyTeam>();
  for (const m of ordered) {
    m.setup.teams.forEach((t, i) => {
      const name = canonicalText(t.name);
      if (!name) return;
      // Same key as the team store: "Royal  XI" and "Royal XI" are one
      // team, not two migration rows.
      const key = nameKeyOf(name);
      const colour = canonicalId(m.teamColours[i]) || '#D62828';
      const logoUrl = sanitizeLogoUrl(t.logoUrl) ?? null;
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, {
          name,
          short: canonicalText(t.short) || (name.split(' ').length > 1 ? name.split(' ').slice(0, 3).map((w) => w[0]?.toUpperCase() ?? '').join('') : name.slice(0, 3).toUpperCase()),
          colour,
          logoUrl,
          players: [...new Map(t.players.map((p) => canonicalText(p.name)).filter(Boolean).map((n) => [nameKeyOf(n), n] as const)).values()],
          matches: [m],
        });
        return;
      }
      if (!existing.logoUrl && logoUrl) existing.logoUrl = logoUrl;
      if (upper(name) > upper(existing.name)) existing.name = name;
      const seen = new Set(existing.players.map((p) => nameKeyOf(p)));
      for (const p of t.players) {
        const n = canonicalText(p.name);
        if (n && !seen.has(nameKeyOf(n))) {
          seen.add(nameKeyOf(n));
          existing.players.push(n);
        }
      }
      if (!existing.matches.includes(m)) existing.matches.push(m);
    });
  }
  const teams = [...byKey.values()];
  for (const t of teams) {
    t.players.sort((a, b) => a.localeCompare(b));
    t.matches.sort((a, b) => b.updatedAt - a.updatedAt);
  }
  teams.sort((a, b) => a.name.localeCompare(b.name));
  return teams;
}
