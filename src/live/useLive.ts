import { useEffect, useMemo, useState } from 'react';
import { replay } from '@/engine/replay';
import type { MatchState } from '@/engine/types';
import { watchLive, type LiveSnapshot } from './sync';

export type LiveView =
  | { status: 'connecting' }
  | { status: 'waiting' }
  | { status: 'live'; snapshot: LiveSnapshot; state: MatchState; connected: boolean };

/**
 * Follows a live code. "connecting" until a broker answers, "waiting" when connected but no
 * scoreboard has been published under this code yet, then "live" — and it stays live with the
 * last known score if the connection drops, showing that it is reconnecting.
 */
export function useLive(code: string | undefined, retry = 0): LiveView {
  const [snapshot, setSnapshot] = useState<LiveSnapshot | null>(null);
  const [connected, setConnected] = useState(false);

  // A new code means a new match: drop the old scoreboard while rendering, so the screen
  // shows "connecting" instead of the previous match's score. (Adjusting state during
  // render is the documented replacement for resetting it in an effect.)
  const [prevCode, setPrevCode] = useState(code);
  if (prevCode !== code) {
    setPrevCode(code);
    setSnapshot(null);
    setConnected(false);
  }

  useEffect(() => {
    if (!code) return;
    return watchLive(code, setSnapshot, setConnected);
  }, [code,retry]);

  // A snapshot is shape-checked in isSnapshot, but a rule-breaking event sequence can still
  // surprise the engine — never let a bad snapshot take the viewer screen down with it.
  const state = useMemo(() => {
    if (!snapshot) return null;
    try {
      return replay(snapshot.setup, snapshot.events);
    } catch {
      return null;
    }
  }, [snapshot]);

  if (snapshot && state) return { status: 'live', snapshot, state, connected };
  return connected ? { status: 'waiting' } : { status: 'connecting' };
}
