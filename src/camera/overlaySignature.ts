import type { MatchState } from '@/engine/types';
import type { Graphic } from './Graphics';

/**
 * Everything that decides what the overlay frame looks like, as one cheap string.
 * OverlayCapture compares this against the last signature it actually captured, so a
 * re-render that changes nothing visible — a new `state` object with the same score,
 * a new `onImage` identity — costs a stringify, not a full PNG snapshot. The whole
 * `state` is included (not just the score line) because the bar and the graphics read
 * far more than runs/wickets: batters, bowler, overs, target, result. Any genuine
 * score change changes the signature, so no real update is ever dropped.
 */
export function overlaySignature(input: {
  state: MatchState;
  designId: string;
  teamColours: [string, string];
  w: number;
  h: number;
  scale: number;
  graphic: Graphic | null;
  natural: { w: number; h: number } | null;
  hideBar: boolean;
  badge?: string;
  tickerText?: string;
  tickerPos?: 'top' | 'bottom';
  /** The dragged ticker anchor (fractions of the frame), when the host parked it. */
  tickerSpot?: { x: number; y: number } | null;
  /** The ticker loop's phase: each phase is a different still of the animation, so
   * a phase change must re-capture or the stream ticker would sit frozen. */
  tickerPhase?: number;
  adImageUri?: string | null;
  adLoaded: boolean;
  breakTitle?: string;
  breakScore?: string;
  /** The viewer poll as the overlay shows it (id, counts, status), or null. */
  pollSig?: string | null;
  /** The corner sponsor logo as the overlay shows it (image uri + corner), or null. */
  bugSig?: string | null;
  /** The tournament logo shown on the scorecard/summary graphics, or null. */
  tLogo?: string | null;
  /** The striker's form line shown by the 'form' graphic, or null. */
  formSig?: string | null;
  /** The points table shown by the 'table' graphic, or null. */
  tableSig?: string | null;
  /** The career line shown by the 'profile'/'profileNS' graphic, or null. */
  profileSig?: string | null;
  /** The scoreboard size factor (item 85): a size change must recapture. */
  barScale?: number;
  /** The FOUR/SIX/WICKET word standing in the score's slot in this still. */
  flipShown?: boolean;
}): string {
  return JSON.stringify([
    input.state,
    input.designId,
    input.teamColours,
    input.w,
    input.h,
    input.scale,
    input.graphic,
    input.natural,
    input.hideBar,
    input.badge ?? null,
    input.tickerText ?? null,
    input.tickerPos ?? null,
    input.tickerSpot ?? null,
    input.tickerPhase ?? null,
    input.adImageUri ?? null,
    input.adLoaded,
    input.breakTitle ?? null,
    input.breakScore ?? null,
    input.pollSig ?? null,
    input.bugSig ?? null,
    input.tLogo ?? null,
    input.formSig ?? null,
    input.tableSig ?? null,
    input.profileSig ?? null,
    input.barScale ?? 1,
    input.flipShown ?? false,
  ]);
}

/**
 * True when a graphic layout measurement is a real size change worth re-measuring
 * for. `onLayout` fires on every layout pass, so a <=1px wobble or a repeat of the
 * size already measured must not setState (which would re-render and re-capture
 * the same frame). A different graphic always counts as a change: its natural size
 * has not been measured yet.
 */
export function sizeChanged(
  prev: { g: Graphic; w: number; h: number } | null,
  graphic: Graphic,
  width: number,
  height: number,
): boolean {
  if (width <= 0 || height <= 0) return false;
  return !prev || prev.g !== graphic || Math.abs(prev.w - width) > 1 || Math.abs(prev.h - height) > 1;
}
