import type { BallMark, InningsState, PlayerId } from './types';

/**
 * The deliveries of the stand in progress: every mark since the last wicket
 * fell (the whole innings so far for the first-wicket pair). A dismissal on a
 * delivery leaves a wicket mark, so the stand starts right after the last
 * one. A retirement happens between deliveries and leaves no mark, so there
 * the stand is walked back by the legal balls bowled since it fell (a
 * no-ball bowled before the stand's first legal ball after a retirement
 * cannot be told apart from one bowled just before it, and is left out).
 */
function standMarks(inn: InningsState): BallMark[] {
  const marks = [...inn.overs.flat(), ...inn.thisOver];
  const last = inn.fallOfWickets[inn.fallOfWickets.length - 1];
  if (!last) return marks;
  if (last.dismissal !== 'retired') {
    for (let i = marks.length - 1; i >= 0; i--) {
      if (marks[i].kind === 'wicket') return marks.slice(i + 1);
    }
  }
  let legalLeft = inn.legalBalls - last.balls;
  if (legalLeft <= 0) return [];
  for (let i = marks.length - 1; i >= 0; i--) {
    if (marks[i].legal && --legalLeft === 0) return marks.slice(i);
  }
  return marks;
}

/**
 * The stand in progress: team runs and balls faced since the last wicket
 * fell (the whole innings so far for the first-wicket pair). Extras bowled
 * during the stand count in its runs, as they do on a broadcast graphic.
 * Balls are balls faced — a no-ball counts, a wide does not (the same
 * accounting as a batter's balls) — not legal balls alone.
 */
export function partnership(inn: InningsState): { runs: number; balls: number } {
  const last = inn.fallOfWickets[inn.fallOfWickets.length - 1];
  return {
    runs: inn.runs - (last?.runs ?? 0),
    balls: standMarks(inn).filter((m) => !m.label.startsWith('Wd')).length,
  };
}

/**
 * Each named batter's runs in the stand in progress alone — what the
 * partnership graphic's contribution bar splits by. A batter who was
 * already in when his partner fell is credited only with what he has scored
 * since, not his whole innings. Byes, leg-byes and wides are nobody's
 * contribution; runs off the bat on a no-ball are the striker's. Aligned
 * with `ids`.
 */
export function standContributions(inn: InningsState, ids: readonly PlayerId[]): number[] {
  const marks = standMarks(inn);
  return ids.map((id) =>
    marks.reduce((sum, m) => {
      if (m.batter !== id) return sum;
      if (m.batRuns !== undefined) return sum + m.batRuns;
      if (m.label.startsWith('Wd') || /^\d+(?:B|Lb)(?:\+W)?$/.test(m.label)) return sum;
      return sum + m.runs;
    }, 0),
  );
}

/**
 * How the partnership graphic's contribution bar splits between the two
 * batters, by their runs: each side's flex share of the pair's combined
 * runs, with a floor so a scoreless partner still shows a sliver of bar.
 * `labelled` says whether a share is wide enough to carry its name inside
 * the bar (a narrow side's name lives in its batter block below instead).
 * A pair with no runs between them gets no bar at all (null).
 */
export function contributionSplit(
  aRuns: number,
  bRuns: number,
): { aFlex: number; bFlex: number; aLabelled: boolean; bLabelled: boolean } | null {
  const total = aRuns + bRuns;
  if (total <= 0) return null;
  const aShare = aRuns / total;
  const bShare = bRuns / total;
  return {
    aFlex: Math.max(aShare, 0.055),
    bFlex: Math.max(bShare, 0.055),
    aLabelled: aShare >= 0.2,
    bLabelled: bShare >= 0.2,
  };
}
