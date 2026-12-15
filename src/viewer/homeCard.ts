import type { PublicCard } from '@/live/sync';
import { nameKeyOf } from '@/live/inputLimits';

/**
 * The viewer home's live logic (item 88), kept pure so it is testable: which
 * card the followed team gets, and which other live matches sit under it.
 * A live match is matched to the team by NAME — the public card carries the
 * teams' names, and the followed page carries the team's; there is no other
 * honest link between the two publications.
 */
const norm = (s: string): string => nameKeyOf(s);

export const sameTeamName = (a: string, b: string): boolean => norm(a) !== '' && norm(a) === norm(b);

/** Does this public card involve the named team (either side)? */
export const cardInvolvesTeam = (card: PublicCard, teamName: string): boolean =>
  card.teams.some((t) => sameTeamName(t.name, teamName));

/** The followed team's live match, when one of the public cards is theirs. */
export function liveCardForTeam(cards: readonly PublicCard[], teamName: string): PublicCard | undefined {
  return cards.find((card) => cardInvolvesTeam(card, teamName));
}

/** Everyone else's live matches for the home's "Live now" strip (the team's own match already has the big card). */
export function otherLiveCards(cards: readonly PublicCard[], excludeCode?: string, limit = 3): PublicCard[] {
  return cards.filter((card) => card.code !== excludeCode).slice(0, limit);
}
