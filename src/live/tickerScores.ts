import type { Tournament } from '@/engine/tournament';
import type { PublicCard } from './sync';
import { canonicalText, canonicalId, canonicalCode, nameKeyOf } from './inputLimits';

/**
 * The ticker segments for OTHER live matches in the same tournament
 * (item 51). The public directory cards carry no tournament id, so a card
 * counts as a tournament match when its two teams are exactly a fixture
 * pairing of this tournament — the honest join the published data allows.
 * The host's own match (same code) and cards with no score yet are skipped.
 * Each segment is the card's own score line plus the other side's short
 * name, e.g. "CK 124/3 (14.2) v DD".
 */
export function tournamentTickerScores(cards: readonly PublicCard[], tournament: Tournament, ownCode: string): string[] {
  const norm = (s: string) => nameKeyOf(s);
  const pairings = new Set(
    tournament.fixtures.map((f) => {
      const a = tournament.teams.find((t) => canonicalId(t.id) === canonicalId(f.home))?.name ?? '';
      const b = tournament.teams.find((t) => canonicalId(t.id) === canonicalId(f.away))?.name ?? '';
      // JSON, not a '|' join: "A|B" v "C" collided with "A" v "B|C".
      return JSON.stringify([norm(a), norm(b)].sort());
    }),
  );
  const out: string[] = [];
  const seenCodes = new Set<string>();
  for (const card of cards) {
    if (canonicalCode(card.code) === canonicalCode(ownCode)) continue;
    if (!canonicalText(card.score)) continue;
    // The same card from both brokers is one match, one segment.
    if (seenCodes.has(canonicalCode(card.code))) continue;
    const key = JSON.stringify([norm(card.teams[0].name), norm(card.teams[1].name)].sort());
    if (!pairings.has(key)) continue;
    seenCodes.add(canonicalCode(card.code));
    // A short name may contain a space ("R XI 124/3"): match the longest
    // team short the score line actually starts with.
    const score = canonicalText(card.score);
    const batting = [...card.teams].sort((a, b) => canonicalText(b.short).length - canonicalText(a.short).length)
      .find((t) => score === canonicalText(t.short) || score.startsWith(`${canonicalText(t.short)} `));
    const other = batting === card.teams[0] ? card.teams[1] : card.teams[0];
    out.push(`${score} v ${canonicalText(other.short)}`);
  }
  return out;
}

/** The full ticker text: the host's own text first, then the other scores. */
export function composeTicker(ownText: string, segments: readonly string[]): string {
  const parts = [canonicalText(ownText), ...segments.map((s) => canonicalText(s))].filter((s) => s.length > 0);
  return parts.join('  •  ');
}
