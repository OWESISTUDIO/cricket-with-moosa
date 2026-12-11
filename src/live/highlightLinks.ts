import { moments, type Recording } from '@/engine/clips';
import { highlights } from '@/engine/highlights';
import type { MatchEvent, MatchSetup } from '@/engine/types';
import type { SnapshotHighlight } from './sync';
import { youTubeVideoId } from './youtubeEmbed';

/**
 * Highlights for viewers (item 93) — no server anywhere in this: the scorer's
 * phone works the list out and it rides inside the live snapshot it already
 * publishes; a viewer taps a moment and lands in the YouTube video.
 *
 * The moment→second mapping, honestly: the phone knows when each ball was
 * scored (the match's `times`) and when its stream recording started (the
 * earliest recording piece — the recording and the YouTube broadcast
 * start together, from the same Go Live). A moment's second is the gap
 * between the two, less a few seconds of lead-in so the viewer lands just
 * BEFORE the shot, not after it. What this cannot know: YouTube's own
 * ingest delay (a second or two either way) and any mid-match stream
 * restart (the video is one broadcast; a restarted recording's later
 * moments can drift by the gap). A moment scored before the recording
 * began is not in the video at all, and a match with no recordings gets
 * no timestamps — those moments carry no `t` and just open the video.
 */

/** Land this many seconds before the moment itself (the ball is scored a few seconds after the shot). */
export const HIGHLIGHT_LEAD_SECONDS = 4;
/** A long match's list stays a list, not a scroll of every boundary: the most recent 60 moments. */
export const MAX_HIGHLIGHTS = 60;

export interface HighlightSource {
  setup: MatchSetup;
  events: readonly MatchEvent[];
  /** When each event was scored on this phone (ms), lined up with `events`; 0/absent where unknown. */
  times?: readonly number[];
  /** This phone's clean recordings of the match (their start anchors the stream timeline). */
  recordings?: readonly Recording[];
  /** Where the match is live on video (YouTube, Facebook), when it is. */
  watch?: [string, string];
}

/**
 * The snapshot's highlights list, computed on the SCORER's phone (the only
 * phone holding the times and the recordings). Empty unless the match has
 * a YouTube video to point into — highlights of an unstreamed match cannot
 * exist for a viewer, and the list is never published without one.
 */
export function snapshotHighlights(src: HighlightSource): SnapshotHighlight[] {
  if (!youTubeVideoId(src.watch?.[0])) return [];
  const ms = moments(src.setup, src.events, src.times ? [...src.times] : undefined);
  if (!ms.length) return [];
  const names = new Map(src.setup.teams.flatMap((t) => t.players.map((p) => [p.id, p.name] as const)));
  const name = (id: string | null | undefined) => names.get(id ?? '') ?? 'Player';
  // The video's second 0: when recording started alongside the broadcast.
  // The clean local recording and the YouTube stream start together, so the
  // earliest piece anchors the same timeline (legacy pieces included).
  const starts = (src.recordings ?? []).map((r) => r.start).filter((s) => s > 0);
  const anchor = starts.length ? Math.min(...starts) : null;
  return ms.slice(-MAX_HIGHLIGHTS).map((m) => {
    const text =
      m.kind === 'six'
        ? `${name(m.batter)} hits ${name(m.bowler)} for six.`
        : m.kind === 'four'
          ? `${name(m.batter)} hits ${name(m.bowler)} for four.`
          : `${name(m.out ?? m.batter)} out — wicket for ${name(m.bowler)}.`;
    // Before the anchor = before the stream: not in the video, no second.
    const t = anchor !== null && m.at >= anchor ? Math.max(0, Math.round((m.at - anchor) / 1000) - HIGHLIGHT_LEAD_SECONDS) : undefined;
    return { kind: m.kind, over: m.over, text, ...(t !== undefined ? { t } : {}) };
  });
}

/**
 * The viewer-side fallback for a snapshot from an older organizer app (one
 * that predates the published list): the moments are still in the events
 * every snapshot carries, so the list can be shown — but this phone holds
 * neither the ball times nor the stream's start, so NO moment gets a
 * second. Each row just opens the video. Never guess a timestamp here.
 */
export function derivedHighlights(setup: MatchSetup, events: readonly MatchEvent[]): SnapshotHighlight[] {
  return highlights(setup, events)
    .filter((m) => m.kind === 'four' || m.kind === 'six' || m.kind === 'wicket')
    .slice(-MAX_HIGHLIGHTS)
    .map((m) => ({ kind: m.kind as SnapshotHighlight['kind'], over: m.over, text: m.text }));
}
