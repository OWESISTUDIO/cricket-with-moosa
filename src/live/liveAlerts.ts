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
export function appearedForTeam(seen: ReadonlySet<string>, cards: readonly PublicCard[], teamName: string): PublicCard[] {
  if (!canonicalText(teamName)) return [];
  const seenCodes = new Set([...seen].map((code) => canonicalCode(code)));
  return cards.filter((card) => !seenCodes.has(canonicalCode(card.code)) && cardInvolvesTeam(card, teamName));
}
