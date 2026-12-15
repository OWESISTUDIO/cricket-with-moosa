import type { MatchSetup, TeamSetup } from '@/engine/types';
import { canonicalEnum, canonicalTrim } from '@/live/inputLimits';

/**
 * Team logos, gallery-only — plus the twelve built-in logos bundled with the app.
 *
 * `logoUrl` on a team used to be any pasted image URL. It is now only ever a local
 * image the scorer picked from the device gallery (see `logoPicker.ts`), or a
 * `default:<key>` marker naming one of the built-in logos (below): a file the
 * app copied into its own folder (`file://…/team-logos/…`), a gallery `content://`
 * URI on Android, or a `blob:` / `data:image/` URI on web. A remote `http(s)` URL
 * must never be stored, published, or fetched from a logo — a spoofed live snapshot
 * must not make a viewer's phone fetch an arbitrary URL, and a logo must not phone
 * home to a server the scorer never chose.
 *
 * Everything that reads a logo goes through `sanitizeLogoUrl` first, so a legacy
 * match (or a hostile snapshot) carrying a remote URL simply shows no logo: the
 * coloured initials/dot fallback, never a network fetch.
 */

/** A `data:` logo from the web picker can be long; anything past this is not a logo. */
const MAX_LOGO_URL_LENGTH = 2_000_000;

/**
 * The built-in logos a team can pick in the Create Team wizard instead of a gallery
 * photo. They are stored as a marker — `default:lion` — not a file path: the marker
 * names an image bundled with the app itself (see `defaultLogos.ts`), so it survives
 * restarts and backups, and a phone receiving the team in a live snapshot resolves
 * the same bundled image locally. It is not a URL and never causes a fetch. Only
 * these twelve exact markers are valid; anything else in that shape is not a logo.
 */
export const DEFAULT_LOGO_KEYS = ['lion', 'eagle', 'crown', 'star', 'tiger', 'falcon', 'wolf', 'bull', 'panther', 'stallion', 'cobra', 'phoenix'] as const;
export type DefaultLogoKey = (typeof DEFAULT_LOGO_KEYS)[number];

/** The stored `logoUrl` value for a built-in logo. */
export const defaultLogoValue = (key: DefaultLogoKey): string => `default:${key}`;

// Built from the key list so the accepted markers can never drift from it.
const DEFAULT_LOGO_RE = new RegExp(`^default:(${DEFAULT_LOGO_KEYS.join('|')})$`, 'i');

/** The built-in logo a stored value names, or undefined when it is not one. */
export function defaultLogoKey(value: unknown): DefaultLogoKey | undefined {
  if (typeof value !== 'string') return undefined;
  const clean = canonicalTrim(value);
  const m = DEFAULT_LOGO_RE.exec(clean);
  if (m) return (m[1] as string).toLowerCase() as DefaultLogoKey;
  // A marker typed/stored with homoglyph or fullwidth letters is the same logo.
  const parts = clean.split(':');
  if (parts.length === 2 && canonicalEnum(parts[0]) === 'default') {
    const key = canonicalEnum(parts[1]);
    if ((DEFAULT_LOGO_KEYS as readonly string[]).includes(key)) return key as DefaultLogoKey;
  }
  return undefined;
}

/** The only logo value the app ever shows: a gallery-picked local image, a built-in logo marker, or nothing. */
export function sanitizeLogoUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const uri = canonicalTrim(value);
  if (!uri || uri.length > MAX_LOGO_URL_LENGTH) return undefined;
  const key = defaultLogoKey(uri);
  if (key) return defaultLogoValue(key);
  const lower = uri.toLowerCase();
  for (const scheme of ['content://', 'ph://', 'blob:', 'data:image/']) {
    if (lower.startsWith(scheme)) return scheme + uri.slice(scheme.length);
  }
  // A local file only: `file:///path` (or localhost). `file://some-host/path` is a
  // network reference, not a file on this phone, so it is not a logo.
  if (lower.startsWith('file://')) {
    const rest = uri.slice('file://'.length);
    if (rest.startsWith('/') || rest.toLowerCase().startsWith('localhost/')) return `file://${rest}`;
  }
  return undefined;
}

export function isLocalLogoUrl(value: unknown): boolean {
  return sanitizeLogoUrl(value) !== undefined;
}

/** A copy of the team with a remote (or otherwise unusable) logo dropped. */
export function sanitizedTeam<T extends TeamSetup>(team: T): T {
  const logo = sanitizeLogoUrl(team.logoUrl);
  if (logo === team.logoUrl) return team;
  const next = { ...team };
  if (logo) next.logoUrl = logo;
  else delete next.logoUrl;
  return next;
}

/** A copy of the setup with every team's logo sanitised (see `sanitizedTeam`). */
export function sanitizedSetup(setup: MatchSetup): MatchSetup {
  return { ...setup, teams: [sanitizedTeam(setup.teams[0]), sanitizedTeam(setup.teams[1])] };
}

/** Drops remote logos from a setup in place (stored matches, incoming snapshots). */
export function sanitizeSetupLogos(setup: MatchSetup): void {
  for (const team of setup.teams) {
    const logo = sanitizeLogoUrl(team.logoUrl);
    if (logo) team.logoUrl = logo;
    else delete team.logoUrl;
  }
}
