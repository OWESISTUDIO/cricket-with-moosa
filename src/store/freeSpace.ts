import { Paths } from 'expo-file-system';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';

/**
 * The phone's free disk space, from the SDK's own figure (Paths.availableDiskSpace).
 * Null when the platform cannot say — on web the getter answers 0, which must
 * never be read as "the disk is full". On a phone 0 is the real figure at
 * exactly-full, and reading it as unknown switched the storage warning off
 * at the moment it mattered most, so only web's 0 is unknown.
 */
export function freeDiskBytes(): number | null {
  try {
    const v = Paths.availableDiskSpace;
    return typeof v === 'number' && Number.isFinite(v) && (v > 0 || (v === 0 && Platform.OS !== 'web')) ? v : null;
  } catch {
    return null;
  }
}

/**
 * Free space now, and — while `active` — re-read every `intervalMs`. Reading is
 * a cheap synchronous getter, so the poll is only about freshness: space only
 * shrinks while a recording is writing, which is when the guard watches it.
 */
export function useFreeSpace(active: boolean, intervalMs = 30_000): number | null {
  const [free, setFree] = useState<number | null>(() => freeDiskBytes());
  useEffect(() => {
    // A fresh read on (re)activation: the value must reflect the disk as the
    // guard starts watching, not whenever the screen first mounted.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a synchronous external read, not derived state
    setFree(freeDiskBytes());
    if (!active) return;
    const t = setInterval(() => setFree(freeDiskBytes()), intervalMs);
    return () => clearInterval(t);
  }, [active, intervalMs]);
  return free;
}
