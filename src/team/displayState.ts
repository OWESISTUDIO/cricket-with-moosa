import type { CameraAdCatalog, CameraControl } from './protocol';

// A relay acknowledgement alone cannot tell us what the camera applied.
export function applied(c: CameraAdCatalog, request: CameraControl): boolean {
  if (c.mirroring) return false;
  if (request.angle) return c.angle === request.angle;
  if (request.adPick) return c.active === request.adPick.id;
  if (request.sponsorBug) return c.sponsorBug?.id === request.sponsorBug.id && c.sponsorBug.corner === request.sponsorBug.corner;
  if (request.ticker) return c.ticker?.on === request.ticker.on && c.ticker.text === request.ticker.text && c.ticker.pos === request.ticker.pos;
  if (request.replayAt) return c.replayFeedback === 'preparing' || c.replayFeedback === 'playing';
  if (request.replayStopAt) return !!c.replayFeedback && !['playing','preparing'].includes(c.replayFeedback);
  for (const key of ['graphic','graphicSounds','breakSlate','endOfOver','breakHighlights','tickerScores'] as const) {
    if (request[key] !== undefined) return c[key] === request[key];
  }
  return false;
}
