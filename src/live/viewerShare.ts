import { summaryText } from '@/engine/summary';
import type { MatchEvent, MatchState } from '@/engine/types';
import { canonicalTrim } from './inputLimits';

/**
 * The viewer's WhatsApp share (item 90): the same score text the organizer
 * shares (engine/summary's summaryText — totals, top performers, the result
 * or the chase), with two links a viewer can pass on: the YouTube watch
 * link when this match is (or was) streamed to YouTube, and always the
 * live-score link (the caller passes liveUrl(code)). The YouTube line
 * comes only from the link the snapshot itself carries — a match that was
 * never streamed gets no YouTube line; a link is never invented here.
 */
export function viewerShareText(state: MatchState, liveLink: string, youTubeUrl?: string | null, events?: readonly MatchEvent[]): string {
  const lines = summaryText(state, undefined, events).split('\n');
  // summaryText always ends with the "_Cricket with Moosa_" footer; the
  // links belong above it, where a forwarded message keeps them tappable.
  const footer = lines.pop() ?? '';
  if (youTubeUrl && canonicalTrim(youTubeUrl)) lines.push('', `▶️ Watch on YouTube: ${canonicalTrim(youTubeUrl)}`);
  if (canonicalTrim(liveLink)) lines.push('', `📺 Live score: ${canonicalTrim(liveLink)}`);
  lines.push('', footer);
  return lines.join('\n');
}
