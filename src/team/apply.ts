import type { MatchEvent } from '@/engine/types';
import { cleanCameraId, isLanIp } from '@/live/cameraAngles';
import { cleanMatchEvent } from '@/live/sync';
import { STALE_SCORE_MESSAGE, type Command } from './protocol';
import { canonicalId, canonicalEnum } from '@/live/inputLimits';

export interface ApplyDeps {
  /** Balls recorded so far on the owner's phone, or null when the match is gone. */
  count: () => number | null;
  /** Record only if the owner's count is still `base` when the write runs (atomic in the store queue). */
  record: (ev: MatchEvent, base: number) => Promise<string | null>;
  /** Undo only if the owner's count is still `base` when the write runs. */
  undo: (base: number) => Promise<string | null>;
  camera: (ask: 'request' | 'stop') => void;
  /** An auto-measured ball speed from the camera phone, for the ball at ballIndex. */
  suggestSpeed: (speedKmh: number, confidence: 'high' | 'medium' | 'low', at: number, ballIndex?: number, ballKey?: string) => void;
  /** A camera phone announcing itself for two angles (id, LAN address, feed port). */
  announceCamera: (cameraId: string, ip: string, port: number) => void;
  /** The main camera reporting which angle is live and how the second link is doing. */
  reportAngle: (cameraId: string, angle: 1 | 2, feed: 'connected' | 'connecting' | 'lost' | 'off', fps?: number, kbps?: number) => void;
}

export const STALE = STALE_SCORE_MESSAGE;

/**
 * What the owner's phone does with a helper's signed command. A ball or undo is taken only if the
 * helper saw the same score the owner has (`base`), so two phones tapping at once never stack
 * the same ball twice, and a repeated message is turned away.
 */
export async function applyCommand(c: Command, d: ApplyDeps): Promise<{ ok: boolean; why?: string }> {
  const count = d.count();
  if (count === null) return { ok: false, why: 'This match is no longer on the owner’s phone.' };
  // A signed command from a build that padded/cased its enum strings is
  // still that command; canonicalise before dispatch.
  if (typeof c.op === 'string') c = { ...c, op: canonicalEnum(c.op) } as Command;
  switch (c.op) {
    case 'hello':
      return { ok: true };
    case 'cam-announce': {
      // A camera phone saying "here I am" for two angles. The id is its stable
      // camera id, the address is its LAN address — a public or mobile-data address
      // is not a feed target, so it is refused rather than stored.
      const cameraId = cleanCameraId(c.cameraId);
      if (!cameraId) {
        return { ok: false, why: 'Unknown camera.' };
      }
      // Empty ip = internet-only camera (different network): it is
      // still a camera, reached over WebRTC instead of the LAN.
      if ((c.ip !== '' && !isLanIp(c.ip)) ||
        typeof c.port !== 'number' || !Number.isInteger(c.port) || c.port <= 0 || c.port > 65535) {
        return { ok: false, why: 'That camera address is not valid.' };
      }
      d.announceCamera(cameraId, c.ip === '' ? '' : canonicalId(c.ip), c.port);
      return { ok: true };
    }
    case 'angle': {
      const cameraId = cleanCameraId(c.cameraId);
      if (!cameraId) {
        return { ok: false, why: 'Unknown camera.' };
      }
      if (c.angle !== 1 && c.angle !== 2) return { ok: false, why: 'Unknown angle.' };
      const feed = typeof c.feed === 'string' ? canonicalEnum(c.feed) : '';
      if (feed !== 'connected' && feed !== 'connecting' && feed !== 'lost' && feed !== 'off') {
        return { ok: false, why: 'Unknown feed state.' };
      }
      if (c.fps !== undefined && (!Number.isInteger(c.fps) || c.fps < 0 || c.fps > 60)) {
        return { ok: false, why: 'Bad feed rate.' };
      }
      if (c.kbps !== undefined && (!Number.isInteger(c.kbps) || c.kbps < 0 || c.kbps > 20000)) {
        return { ok: false, why: 'Bad feed rate.' };
      }
      d.reportAngle(cameraId, c.angle, feed, c.fps, c.kbps);
      return { ok: true };
    }
    case 'ads':
      return { ok: false, why: 'Sponsor ads belong to the camera connection.' };
    case 'camera-catalog':
    case 'camera-control':
      return { ok: false, why: 'Camera controls need the camera connection.' };
    case 'fb-chat':
    case 'fb-chat-send':
      // Answered by the host itself (it holds the Facebook account); reaching
      // here means that path is not wired, so refuse plainly.
      return { ok: false, why: 'Facebook chat relay is not available on the owner’s phone.' };
    case 'cam':
      // Anything that is not exactly 'request' used to fall through to the
      // host's stop path: a malformed (or newer-version) ask ended the live.
      const cam = typeof c.cam === 'string' ? canonicalEnum(c.cam) : '';
      if (cam !== 'request' && cam !== 'stop') return { ok: false, why: 'Unknown camera ask.' };
      d.camera(cam);
      return { ok: true };
    case 'speed': {
      // A suggestion, not a ball: no base check, but the speed must be plausible
      // and the confidence one of the three bands the detector reports.
      if (!Number.isInteger(c.speedKmh) || c.speedKmh < 40 || c.speedKmh > 200) {
        return { ok: false, why: 'That speed is not plausible.' };
      }
      const confidence = typeof c.confidence === 'string' ? canonicalEnum(c.confidence) : '';
      if (confidence !== 'high' && confidence !== 'medium' && confidence !== 'low') {
        return { ok: false, why: 'Unknown confidence.' };
      }
      // The measurement time is the camera's, unchecked by the command
      // gate: a stale one attached to the wrong ball, a future one
      // stayed "fresh" for as long as its clock was ahead.
      // Background measurement names its ball, so a queued measure
      // landing minutes later still attaches to the right delivery;
      // an unnamed suggestion keeps the old one-minute freshness.
      const ballIndex = Number.isInteger(c.ballIndex) && (c.ballIndex as number) >= 0 ? c.ballIndex : undefined;
      // The exact ball's identity (speedBall.ts): bounded plain text,
      // carried unchanged — the host re-derives and compares it.
      const ballKey = typeof c.ballKey === 'string' && c.ballKey.length > 0 && c.ballKey.length <= 200 && !/[\u0000-\u001f]/.test(c.ballKey) ? c.ballKey : undefined;
      const freshMs = ballIndex !== undefined ? 300_000 : 60_000;
      if (!Number.isFinite(c.at) || c.at < Date.now() - freshMs || c.at > Date.now() + 120_000) {
        return { ok: false, why: 'That speed is too old.' };
      }
      d.suggestSpeed(c.speedKmh, confidence, c.at, ballIndex, ballKey);
      return { ok: true };
    }
    case 'ball': {
      // Shape first, rebuilt clean: a malformed event stored as sent
      // poisoned every later snapshot for viewers (see cleanMatchEvent).
      // A signed helper's text-typed fields heal like a stored copy
      // (pass 36); type-strictness is for the public wire validators.
      const ev = cleanMatchEvent(c.ev);
      if (!ev) return { ok: false, why: 'That ball could not be read.' };
      if (c.base !== count) return { ok: false, why: STALE };
      const problem = await d.record(ev, c.base);
      return problem ? { ok: false, why: problem } : { ok: true };
    }
    case 'undo': {
      if (c.base !== count) return { ok: false, why: STALE };
      if (count === 0) return { ok: false, why: 'There is no ball to undo.' };
      const problem = await d.undo(c.base);
      return problem ? { ok: false, why: problem } : { ok: true };
    }
    default:
      // A signed command from a newer app version: refuse it plainly so the
      // helper gets an answer, instead of falling off the switch and
      // leaving it waiting for an ack that never comes.
      return { ok: false, why: 'Update the owner’s app — it does not know this command yet.' };
  }
}
