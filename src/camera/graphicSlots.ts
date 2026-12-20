import type { Ionicons } from '@expo/vector-icons';
import { tossText } from '@/engine/summary';
import type { MatchState } from '@/engine/types';

export type Graphic = 'toss' | 'teams' | 'card' | 'bowling' | 'batter' | 'bowler' | 'partnership' | 'stats' | 'target' | 'summary' | 'potm' | 'over' | 'form' | 'table' | 'profile' | 'profileNS';

export type GraphicSlot = { slot: string; id: Graphic; label: string; icon: keyof typeof Ionicons.glyphMap; available: boolean };

/**
 * FIXED graphic-button slots (FAISAL, 2026-12-18: "graphics dikhane wale
 * buttons kabhi kabhi ooper aajate hain — kabhi bhi na ayen, jese hain
 * wese hi rahen, over ke bad ya kisi bhi cheez se idhar udhar na hoon",
 * scoring phone, web and mobile alike).
 *
 * The old list only contained the graphics that made sense right now, so
 * a wicket (no striker until the pick), the end of an over (no bowler
 * until the pick), the innings break and the result each REMOVED tiles
 * and every button after them jumped up/left into the gap — Break /
 * Replay / Hide replay included. Now every surface renders this one
 * canonical order, always complete: a graphic that cannot show right
 * now stays in its own slot, dimmed and unpressable, instead of
 * vanishing. Availability is exactly the old graphicsFor() rule; only
 * the layout stopped moving. The target/run-rate pair shares one slot
 * (its label/id change with the chase, its place never does), as does
 * the summary slot (innings summary / match result).
 */
export function graphicSlotsFor(state: MatchState, opts?: { tableAvailable?: boolean }): GraphicSlot[] {
  const inn = state.current;
  const started = inn.order.length > 0;
  const firstBall = state.innings.length === 1 && !started;
  const live = started && !state.result;
  const breakTime = !started && !firstBall && !state.result;
  return [
    { slot: 'card', id: 'card', label: state.result ? 'Last innings scorecard' : 'Batting scorecard', icon: 'list', available: live || !!state.result },
    { slot: 'batter', id: 'batter', label: 'Batter on strike', icon: 'person', available: live && !!inn.striker },
    { slot: 'form', id: 'form', label: 'Batter form — last 5 innings', icon: 'trending-up', available: live && !!inn.striker },
    { slot: 'profile', id: 'profile', label: 'Batsman profile', icon: 'person-circle', available: live && !!inn.striker },
    { slot: 'profileNS', id: 'profileNS', label: 'Batsman profile — non-striker', icon: 'person-circle-outline', available: live && !!inn.nonStriker },
    { slot: 'bowler', id: 'bowler', label: 'Bowler', icon: 'baseball', available: live && !!inn.bowler },
    { slot: 'partnership', id: 'partnership', label: 'Partnership', icon: 'git-merge', available: live },
    state.target || breakTime
      ? { slot: 'rate', id: 'target', label: breakTime ? 'Target' : 'Target and rate needed', icon: 'flag', available: live || breakTime }
      : { slot: 'rate', id: 'stats', label: 'Run rate', icon: 'stats-chart', available: live },
    { slot: 'bowling', id: 'bowling', label: 'Bowling figures', icon: 'podium', available: live },
    { slot: 'teams', id: 'teams', label: 'Teams', icon: 'people', available: firstBall || breakTime },
    { slot: 'toss', id: 'toss', label: 'Toss', icon: 'disc', available: firstBall && !!tossText(state.setup) },
    { slot: 'summary', id: 'summary', label: state.result ? 'Match result' : 'Innings summary', icon: state.result ? 'trophy' : 'reader', available: breakTime || !!state.result },
    { slot: 'potm', id: 'potm', label: 'Player of the match', icon: 'star', available: !!state.result },
    // Points table (issue 22): it used to exist only as an extra tile the
    // camera sheet appended itself, so the joining scorer and the web
    // never saw it. It is a fixed slot on every surface now, dimmed when
    // this match has no tournament table on the camera phone.
    { slot: 'table', id: 'table', label: 'Points table', icon: 'podium', available: !!opts?.tableAvailable },
  ];
}

/** The graphics that make sense right now (the available fixed slots). */
export function graphicsFor(state: MatchState): { id: Graphic; label: string; icon: keyof typeof Ionicons.glyphMap }[] {
  return graphicSlotsFor(state).filter((g) => g.available).map(({ id, label, icon }) => ({ id, label, icon }));
}

