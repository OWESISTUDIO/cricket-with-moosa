import type { MatchEvent } from '@/engine/types';
import { dayText, formatLabel } from '@/engine/labels';
import type { LiveSnapshot } from './sync';
import { canonicalEnum, canonicalId, canonicalText, canonicalTime } from './inputLimits';

/**
 * The live viewer's pre-start panel, as pure data: what a viewer who joins before the
 * first ball is shown (when and where the match starts), and the rule that retires it —
 * the moment a ball exists, there is no panel and the normal live view takes over.
 * Everything here is display-only and derived from the snapshot; absent schedule fields
 * stay absent (null), never invented.
 */
export interface PreStartDetails {
  /** The match title, trimmed; '' when the scorer gave none. */
  title: string;
  /** 'Aaj' / 'Kal' / 'Sun, Dec 20, 2026' — null when no day was planned. */
  dayLabel: string | null;
  /** The day as the panel prints it: 'Kal · Tue, 8 Dec 2026', or the full date. Null when no day was planned. */
  dayText: string | null;
  /** '5:30 PM' — null when no start time was planned. */
  timeText: string | null;
  /** The ground, or null when none was named. */
  venue: string | null;
  /** 'T20 · 20 overs' — the wizard's format names, as on the poster. */
  formatText: string;
}

/**
 * A match has started for a viewer when its first ball exists. Setting the openers,
 * naming a bowler or swapping ends does not start it — the store starts a match on its
 * first recorded ball too (see record() in src/store/matches.ts).
 */
export function hasFirstBall(events: readonly MatchEvent[]): boolean {
  return events.some((e) => typeof e.type === 'string' && canonicalEnum(e.type) === 'ball');
}

const startOfDay = (ms: number): number => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

/**
 * The friendly name of a planned day, from the viewer's clock: 'Aaj' for today, 'Kal'
 * for tomorrow, otherwise the weekday and date ('Sun, Dec 20, 2026'). A day already
 * past gets its plain date — it is neither Aaj nor Kal.
 */
export function scheduleDayLabel(dayMs: number, nowMs: number): string {
  const days = Math.round((startOfDay(dayMs) - startOfDay(nowMs)) / 86_400_000);
  if (days === 0) return 'Aaj';
  if (days === 1) return 'Kal';
  return new Date(dayMs).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

/** 'HH:MM' (24h, as stored) → '5:30 PM' for display. */
export function scheduledTimeText(t: string): string {
  const clean = canonicalTime(t) || canonicalId(t);
  if (!clean) return '';
  const [hRaw, mRaw] = clean.split(':');
  const h = Number(hRaw);
  const minute = Number(mRaw ?? '0');
  const mm = (mRaw ?? '00').padStart(2, '0');
  if (!Number.isInteger(h) || h < 0 || h > 23 || !Number.isInteger(minute) || minute < 0 || minute > 59) return clean;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${String(h12)}:${mm} ${suffix}`;
}

/**
 * The panel's contents for a snapshot, or null once the match has started (first ball
 * bowled) — the viewer renders the panel exactly when this is non-null, so the switch
 * is purely data-driven from the live state.
 */
export function preStartDetails(snapshot: LiveSnapshot, nowMs: number): PreStartDetails | null {
  if (hasFirstBall(snapshot.events)) return null;
  const dayLabel = snapshot.scheduledDay != null ? scheduleDayLabel(snapshot.scheduledDay, nowMs) : null;
  return {
    title: canonicalText(snapshot.setup.title),
    dayLabel,
    dayText:
      snapshot.scheduledDay != null
        ? dayLabel === 'Aaj' || dayLabel === 'Kal'
          ? `${dayLabel} · ${dayText(snapshot.scheduledDay)}`
          : dayText(snapshot.scheduledDay)
        : null,
    timeText: snapshot.scheduledTime && canonicalId(snapshot.scheduledTime) ? scheduledTimeText(snapshot.scheduledTime) : null,
    venue: snapshot.venue && canonicalText(snapshot.venue) ? canonicalText(snapshot.venue) : null,
    formatText: `${formatLabel(snapshot.setup.overs)} · ${String(snapshot.setup.overs)} overs`,
  };
}
