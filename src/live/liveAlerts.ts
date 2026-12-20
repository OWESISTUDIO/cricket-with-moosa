import type { PublicCard } from './sync';
import { cardInvolvesTeam } from '@/viewer/homeCard';
import { canonicalCode, canonicalText } from './inputLimits';

/**
 * Live alerts (item 89) — the pure half: given the live cards this session
 * has already seen and the cards on the public list now, which of them are
 * NEW and involve the followed team? The watcher (LiveAlertWatcher) feeds
 * every directory update through here and fires one local notification per
 * card this returns.
 *
 * Why "this session": there is no server and no push service in this app,
 * so an alert can only be raised by the app itself hearing the public list
 * — which it does while it is running (foreground, or background while the
 * OS keeps its connections alive). The first list a session sees is the
 * baseline: matches that were already live when the app opened are not
 * "just went live", and a match that went live while the app was fully
 * closed is never announced. That limit is stated on the My Team screen,
 * not hidden.
 */
export interface AlertTransition {
  fresh: PublicCard[];
  seen: Set<string>;
}

/**
 * One directory update through the alert state (issue 41). The first
 * list a session sees is the baseline WHOEVER asks first: the watcher
 * used to skip baseline while the followed team's name was still
 * loading, so matches already live at app-open notified as "is live!"
 * a moment later. And `seen` is exactly the cards live NOW — a match
 * that ended and went live again (same code) is news again, where
 * the old ever-growing seen set swallowed its second notification.
 */
export function alertTransition(
  seen: ReadonlySet<string> | null,
  cards: readonly PublicCard[],
  teamName: string,
  teamCode?: string | readonly string[],
): AlertTransition {
  const nowSeen = new Set(cards.map((card) => canonicalCode(card.code)));
  if (!seen) return { fresh: [], seen: nowSeen };
  return { fresh: appearedForTeam(seen, cards, teamName, teamCode), seen: nowSeen };
}

export function appearedForTeam(seen: ReadonlySet<string>, cards: readonly PublicCard[], teamName: string, teamCode?: string | readonly string[]): PublicCard[] {
  if (!canonicalText(teamName) && !(Array.isArray(teamCode) ? teamCode.length : teamCode)) return [];
  const seenCodes = new Set([...seen].map((code) => canonicalCode(code)));
  return cards.filter((card) => !seenCodes.has(canonicalCode(card.code)) && cardInvolvesTeam(card, teamName, teamCode));
}
