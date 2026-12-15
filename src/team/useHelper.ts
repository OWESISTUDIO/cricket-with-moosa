import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLive } from '@/live/useLive';
import { FEED_PORT, getCameraId, type CameraAngle } from '@/live/cameraAngles';
import type { ScoreActions } from '@/scoring/ScoringPanel';
import type { StoredMatch } from '@/store/matches';
import { controlAckRetryable, withRetries } from '@/engine/replayReliability';
import { TeamHelper } from './link';
import type { FbChatRelayTransport } from '@/live/facebookChat';
import { parseJoinCode, type CamOrder, type CameraAdCatalog, type CameraControl, type HelperRole } from './protocol';

export interface HelperView {
  /** False when the code is not a join code. */
  valid: boolean;
  liveCode: string;
  status: 'connecting' | 'waiting' | 'live';
  connected: boolean;
  /** The owner's match, rebuilt from the live feed (for the scoreboard and scoring panel). */
  match: StoredMatch | null;
  role: HelperRole | null;
  /** Balls and undo go to the owner's phone. */
  actions: ScoreActions;
  /** The latest locked order for a camera phone (stream addresses), once the owner sends one. */
  cam: CamOrder | null;
  askCam: (ask: 'request' | 'stop') => Promise<string | null>;
  reportAds: (catalog: CameraAdCatalog) => Promise<boolean>;
  loadCameraCatalog: () => Promise<CameraAdCatalog | null>;
  controlCamera: (control: CameraControl) => Promise<string | null>;
  /** An auto-measured ball speed from this camera phone, for the owner's next ball. */
  reportSpeed: (speedKmh: number, confidence: 'high' | 'medium' | 'low') => Promise<string | null>;
  /** The current viewer poll, as the owner's snapshot last published it. */
  poll: import('@/live/sync').PollSnapshot | null;
  /** Ask the owner's phone to start a viewer poll; resolves with a problem or null. */
  pollStart: (question: string, options: string[]) => Promise<string | null>;
  /** Ask the owner's phone to end the viewer poll. */
  pollEnd: () => Promise<string | null>;
  /** Whether the owner's phone has answered this phone yet. */
  ownerHeard: boolean;
  /** This phone's stable camera id (for two angles). */
  cameraId: string | null;
  /** The port this phone listens on for a second camera's feed. */
  feedPort: number;
  /** Tell the owner "here I am" for two angles (LAN address from the camera screen). */
  announceCamera: (ip: string) => Promise<boolean>;
  /**
   * Facebook chat relayed through the owner's phone (its account, its token —
   * this phone only ever receives comment lines). Stable identity, so the
   * camera screen's poll loop is not restarted by re-renders.
   */
  fbChat: FbChatRelayTransport;
  /** Tell the owner which angle is live and how the second link is doing (main camera only). */
  reportAngle: (angle: CameraAngle, feed: 'connected' | 'connecting' | 'lost' | 'off', fps?: number, kbps?: number) => Promise<boolean>;
}

/** The helper phone: follows the owner's match by its join code and sends signed commands. */
export function useHelper(code: string | undefined): HelperView {
  const parsed = useMemo(() => (code ? parseJoinCode(code) : null), [code]);
  const live = useLive(parsed?.liveCode);
  const [cam, setCam] = useState<CamOrder | null>(null);
  const [ownerHeard, setOwnerHeard] = useState(false);
  const [cameraId, setCameraId] = useState<string | null>(null);
  const cameraIdRef = useRef<string | null>(null);
  const helper = useRef<TeamHelper | null>(null);
  const count = useRef(0);
  // A new join code is a new match: the previous match's order (its
  // replay nonce, graphic, record setting, stream addresses) must not
  // sit in state and be applied to this match's camera screen.
  // Full join identity, secret included: the same live code re-joined
  // under a rotated secret is a new join, and the old order/owner state
  // must not carry into it.
  const joinId = parsed ? `${parsed.liveCode}:${parsed.secret}` : undefined;
  const [joinedCode, setJoinedCode] = useState(joinId);
  if (joinedCode !== joinId) {
    setJoinedCode(joinId);
    setCam(null);
    setOwnerHeard(false);
  }

  useEffect(() => {
    let alive = true;
    void getCameraId().then((id) => {
      if (alive) {
        cameraIdRef.current = id;
        setCameraId(id);
      }
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    helper.current?.setCameraId(cameraId);
  }, [cameraId]);

  const snapshot = live.status === 'live' ? live.snapshot : null;
  // The latest event count, for the base of the next ball/undo the helper sends. Synced in
  // an effect (not during render) because the send callbacks read it at tap time.
  useEffect(() => {
    count.current = snapshot?.events.length ?? 0;
  }, [snapshot]);

  useEffect(() => {
    if (!parsed) return;
    const h = new TeamHelper(parsed.liveCode, parsed.secret, setCam);
    // A recreated helper (new join code) must learn the camera id at once: the
    // [cameraId] effect above does not re-run for it, and without the id every
    // addressed order (graphic, replay, live) is held forever.
    h.setCameraId(cameraIdRef.current);
    helper.current = h;
    let alive = true;
    // Say hello until the owner's phone answers, then keep saying it: the
    // loop used to stop at the first answer, so "Connected" stayed on screen
    // for the rest of the match after the owner's phone died, its app was
    // closed, or it lost signal — every tap then failed after a 9 s wait
    // with no warning. A hello every 20 s (the camera announce cadence)
    // turns the status honest within half a minute, and back on when the
    // owner returns.
    const hello = async () => {
      while (alive) {
        const a = await h.send({ op: 'hello' }, 6000);
        if (!alive) return;
        setOwnerHeard(a.ok);
        await new Promise((r) => setTimeout(r, a.ok ? 20_000 : 4000));
      }
    };
    void hello();
    return () => {
      alive = false;
      h.close();
      // Only clear the ref if it still points at THIS helper: a newer
      // join's helper must not be orphaned by the old one's cleanup.
      if (helper.current === h) helper.current = null;
    };
  }, [parsed]);

  const match = useMemo<StoredMatch | null>(
    () =>
      snapshot
        ? {
            setup: snapshot.setup,
            events: snapshot.events,
            liveCode: parsed?.liveCode ?? '',
            designId: snapshot.designId,
            teamColours: snapshot.teamColours,
            createdAt: snapshot.updatedAt,
            updatedAt: snapshot.updatedAt,
            ...(snapshot.poll ? { poll: snapshot.poll } : {}),
            // The camera phone's scoreboard shows the venue like the
            // owner's does; dropping it here left the joined camera's
            // stream without the ground name the owner published.
            ...(snapshot.venue ? { venue: snapshot.venue } : {}),
            ...(snapshot.watch ? { watch: snapshot.watch } : {}),
            ...(snapshot.scheduledDay != null ? { scheduledDay: snapshot.scheduledDay } : {}),
            ...(snapshot.scheduledTime ? { scheduledTime: snapshot.scheduledTime } : {}),
          }
        : null,
    [snapshot, parsed],
  );

  const actions = useMemo<ScoreActions>(() => {
    const send = async (body: Parameters<TeamHelper['send']>[0]) => {
      const h = helper.current;
      if (!h) return 'Not connected yet. Tap again in a moment.';
      const a = await h.send(body);
      if (a.ok && helper.current === h) setOwnerHeard(true);
      return a.ok ? null : (a.why ?? 'That did not work. Tap again.');
    };
    return {
      record: (ev) => send({ op: 'ball', base: count.current, ev }),
      undo: () => send({ op: 'undo', base: count.current }),
    };
  }, []);

  const askCam = async (ask: 'request' | 'stop') => {
    const h = helper.current;
    if (!h) return 'Not connected yet.';
    const a = await h.send({ op: 'cam', cam: ask });
    return a.ok ? null : (a.why ?? 'No answer.');
  };
  const reportAds = useCallback(async (catalog: CameraAdCatalog) => {
    const h = helper.current;
    if (!h) return false;
    return (await h.sendAds(catalog)).ok;
  }, []);
  const loadCameraCatalog = useCallback(async () => (await helper.current?.cameraCatalog()) ?? null, []);
  // The newest replay/hide tap supersedes any older one's retry loop:
  // without this, a Replay whose ack was lost kept re-sending after the
  // scorer had already tapped Hide, and the replay came back unasked.
  const replayGen = useRef(0);
  const controlCamera = useCallback(async (control: CameraControl) => {
    // Captured once: a retry must never cross into the next join's
    // helper if the code changes mid-retry (the old helper's close
    // settles its waiters as non-retryable, ending the loop).
    const h = helper.current;
    if (!h) return 'The scoring phone is connecting. Try again in a moment.';
    const sendOnce = async (c: CameraControl) => {
      const ack = await h.send({ op: 'camera-control', control: c });
      return ack?.ok ? null : ack?.why ?? 'The camera phone did not accept this control.';
    };
    // Replay must land every time (FAISAL, 2026-12-14): a lost ack re-sends
    // the trigger (fresh timestamp each time; the camera queues it behind
    // a playing replay), while a plain refusal — no Pro, camera closed —
    // is shown at once and never retried. If the first trigger did land
    // and only its ack was lost, the replay simply shows again, which is
    // what the scorer asked for.
    if (control.replayAt || control.replayStopAt) {
      const gen = ++replayGen.current;
      try {
        return await withRetries(
          async (attempt) => {
            if (gen !== replayGen.current) throw new Error('superseded');
            const fresh: CameraControl = control.replayStopAt
              ? { replayStopAt: Date.now() + attempt }
              : { replayAt: Date.now() + attempt };
            const problem = await sendOnce(fresh);
            if (problem) throw new Error(problem);
            return null;
          },
          { attempts: 3, delaysMs: [800, 2000], shouldRetry: (e) => gen === replayGen.current && controlAckRetryable(e instanceof Error ? e.message : null) },
        );
      } catch (e) {
        // Superseded by a newer Replay/Hide tap: that tap's result is
        // the one the scorer sees; this loop ends quietly.
        if (gen !== replayGen.current) return null;
        return e instanceof Error ? e.message : 'The camera phone did not accept this control.';
      }
    }
    return sendOnce(control);
  }, []);

  const reportSpeed = useCallback(async (speedKmh: number, confidence: 'high' | 'medium' | 'low') => {
    if (!helper.current) return 'The scoring phone is connecting. Try again in a moment.';
    const ack = await helper.current.send({ op: 'speed', speedKmh, confidence, at: Date.now() });
    return ack.ok ? null : ack.why ?? 'The scoring phone did not accept the speed.';
  }, []);

  const pollStart = useCallback(async (question: string, options: string[]) => {
    if (!helper.current) return 'The scoring phone is connecting. Try again in a moment.';
    const ack = await helper.current.send({ op: 'poll', action: 'start', question, options });
    return ack.ok ? null : ack.why ?? 'The owner’s phone did not start the poll.';
  }, []);

  const pollEnd = useCallback(async () => {
    if (!helper.current) return 'The scoring phone is connecting. Try again in a moment.';
    const ack = await helper.current.send({ op: 'poll', action: 'end' });
    return ack.ok ? null : ack.why ?? 'The owner’s phone did not end the poll.';
  }, []);

  const fbChat = useMemo<FbChatRelayTransport>(
    () => ({
      poll: async () => {
        if (!helper.current) return { problem: 'Connecting to the owner’s phone…' };
        const h = helper.current;
        const answer = await h.fbChatSnapshot();
        if ('snapshot' in answer && helper.current === h) setOwnerHeard(true);
        return answer;
      },
      send: async (text: string) => {
        if (!helper.current) return 'Not connected yet. Tap again in a moment.';
        return helper.current.fbChatSend(text);
      },
    }),
    [],
  );

  const announceCamera = useCallback(async (ip: string) => {
    if (!helper.current || !cameraId) return false;
    const ack = await helper.current.send({ op: 'cam-announce', cameraId, ip, port: FEED_PORT });
    return ack.ok;
  }, [cameraId]);

  const reportAngle = useCallback(async (angle: CameraAngle, feed: 'connected' | 'connecting' | 'lost' | 'off', fps?: number, kbps?: number) => {
    if (!helper.current || !cameraId) return false;
    const ack = await helper.current.send({ op: 'angle', cameraId, angle, feed, fps, kbps });
    return ack.ok;
  }, [cameraId]);

  return {
    valid: !!parsed,
    liveCode: parsed?.liveCode ?? '',
    status: live.status,
    connected: live.status === 'live' ? live.connected : live.status === 'waiting',
    match,
    role: snapshot?.helper ?? null,
    actions,
    cam,
    askCam,
    reportAds,
    loadCameraCatalog,
    controlCamera,
    reportSpeed,
    poll: snapshot?.poll ?? null,
    pollStart,
    pollEnd,
    ownerHeard,
    cameraId,
    feedPort: FEED_PORT,
    announceCamera,
    fbChat,
    reportAngle,
  };
}
